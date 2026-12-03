// Signing in, in a browser. Clerk does the signing in (Google, email, phone,
// passkeys: whatever the Clerk dashboard has switched on) with its own
// component on /signin. The page then hands the Clerk session token to
// POST /auth/clerk, which verifies it and starts our own session cookie, so
// everything else here (linking a Mac, invites, the connector consent page)
// keeps working on that one cookie.
// Plus /dev/login?email= when YAP_DEV=1, so tests can make users.

import { createClerkClient, verifyToken } from '@clerk/backend'
import type { Ctx } from './ctx'
import { addToClaude, avatar, copyLine, page, platformOf } from './pages'
import { type UserRow, contactSummaries, endSession, inviterByCode, publicDevice, publicUser, sessionUser, startSession, upsertUser } from './users'
import { body, err, esc, json, redirect, safeNext, crossSite } from './util'
import { reviewEnabled } from './review'

// ---- helpers -------------------------------------------------------------

// Pages that need a signed-in person send everyone else to sign in first,
// and back here afterwards.
export function signinRedirect(req: Request) {
  const u = new URL(req.url)
  return redirect(`/signin?next=${encodeURIComponent(u.pathname + u.search)}`)
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// Personal mail providers don't make people teammates; a work domain does.
const PERSONAL = new Set(['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'icloud.com', 'me.com', 'yahoo.com', 'proton.me', 'protonmail.com', 'aol.com', 'gmx.com'])
const workDomain = (email: string) => {
  const d = email.split('@')[1]?.toLowerCase()
  return d && !PERSONAL.has(d) ? d : null
}

// ClerkJS, loaded from the app's own Frontend API: the UI bundle, then the
// SDK, as Clerk's no-bundler quickstart has it.
function clerkScripts(ctx: Ctx) {
  const c = ctx.cfg.clerk!
  return `<script crossorigin="anonymous" src="https://${esc(c.frontendApi)}/npm/@clerk/ui@1/dist/ui.browser.js"></script>
<script crossorigin="anonymous" data-clerk-publishable-key="${esc(c.publishableKey)}" src="https://${esc(c.frontendApi)}/npm/@clerk/clerk-js@6/dist/clerk.browser.js"></script>`
}

const CLERK_LOAD = `await Clerk.load({ ui: { ClerkUI: window.__internal_ClerkUICtor } })`

// ---- the sign-in page ----------------------------------------------------

export function signinPage(ctx: Ctx, req: Request) {
  const url = new URL(req.url)
  const next = safeNext(url.searchParams.get('next'))
  const leaving = url.searchParams.has('signedout')
  if (!leaving && sessionUser(ctx.db, req)) return redirect(next)
  const invite = inviteHeader(ctx, next)
  const review = reviewEnabled(ctx) ? `<p class="muted" style="text-align:center;margin-top:24px"><a href="/review?next=${encodeURIComponent(next)}">App reviewer? Sign in with a password</a></p>` : ''
  if (!ctx.cfg.clerk) return page('Sign in', `${invite}<h1>Sign-in isn't set up</h1><p>This server has no Clerk keys yet.</p>${review}`, { status: review ? 200 : 503 })
  return page('Sign in', `
    ${invite || `<h1>Sign in to yapping</h1>
    <p>Chat with the people you work with, right next to your AI.</p>`}
    <div id="clerk" style="margin-top:28px;min-height:420px"></div>
    <p class="err" id="e"></p>
    ${review}
    ${clerkScripts(ctx)}`, {
    script: `
      const next = ${JSON.stringify(next)}
      // Our session from Clerk's: the server checks the token and sets its cookie.
      async function enter() {
        const token = await Clerk.session.getToken()
        const r = await fetch('/auth/clerk', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, next }) })
        const j = await r.json().catch(() => ({}))
        if (r.ok) location.href = j.next
        else document.getElementById('e').textContent = j.message || "That didn't work. Please try again."
      }
      window.addEventListener('load', async () => {
        ${CLERK_LOAD}
        if (${leaving ? 'true' : 'false'} && Clerk.isSignedIn) await Clerk.signOut()
        if (Clerk.isSignedIn) return enter()
        // Come back here after Google/Apple or an email link, so we finish the
        // sign-in and send you where you were going (next), not to /.
        const back = location.href
        Clerk.mountSignIn(document.getElementById('clerk'), { appearance: { variables: { colorPrimary: '#0d2531', fontFamily: '"Instrument Sans", -apple-system, sans-serif', borderRadius: '14px' } }, withSignUp: true, forceRedirectUrl: back, fallbackRedirectUrl: back, signUpForceRedirectUrl: back, signUpFallbackRedirectUrl: back })
        Clerk.addListener(({ session }) => { if (session) enter() })
      })`,
  })
}

// Signing in on the way to an invite (/i/<code>): say who sent it. Only a
// real, unexpired code says anything; any other code gets the plain page.
function inviteHeader(ctx: Ctx, next: string) {
  const code = next.match(/^\/i\/([A-Za-z0-9_-]{1,64})$/)?.[1]
  const inviter = code ? inviterByCode(ctx.db, code) : null
  if (!inviter) return ''
  return `<div class="who">${avatar(inviter)}<div><b>${esc(inviter.name)}</b><div class="muted">sent you an invite</div></div></div>
    <h1>${esc(inviter.name)} invited you to yapping</h1>
    <p>yapping is team chat that sits right beside your AI. Sign in to connect with ${esc(inviter.name.split(' ')[0])}.</p>`
}

// POST /auth/clerk {token, next}: a Clerk session token in, our session out.
export async function clerkExchange(ctx: Ctx, req: Request) {
  if (!ctx.cfg.clerk) return err(503, 'not_configured')
  if (crossSite(req, ctx.cfg.origin)) return err(403, 'bad_origin')
  const b = await body(req)
  let claims
  try {
    claims = await verifyToken(String(b.token || ''), { secretKey: ctx.cfg.clerk.secretKey, authorizedParties: [ctx.cfg.origin] })
  } catch {
    return err(401, 'bad_token', "That sign-in didn't check out. Please try again.")
  }
  const clerk = createClerkClient({ secretKey: ctx.cfg.clerk.secretKey })
  const cu = await clerk.users.getUser(claims.sub)
  const email = cu.primaryEmailAddress?.emailAddress ?? cu.emailAddresses[0]?.emailAddress
  const phone = cu.primaryPhoneNumber?.phoneNumber ?? cu.phoneNumbers[0]?.phoneNumber
  const handle = email || phone
  if (!handle) return err(400, 'no_contact', 'Add an email or phone number to your account first.')
  const user = upsertUser(ctx.db, {
    email: handle,
    name: cu.fullName || cu.username || undefined,
    avatar: cu.hasImage ? cu.imageUrl : null,
    clerkId: cu.id,
    domain: email ? workDomain(email) : null,
  })
  return json({ next: safeNext(b.next) }, 200, { 'set-cookie': startSession(ctx.cfg, ctx.db, user.id) })
}

// YAP_DEV=1 only: /dev/login?email=a@b.c[&name=&domain=&next=]. Signs in (making
// the user if needed) with no checks at all. `domain` stands in for a work
// email's domain.
export function devLogin(ctx: Ctx, req: Request) {
  if (!ctx.cfg.dev) return new Response('Not found', { status: 404 })
  const q = new URL(req.url).searchParams
  const email = q.get('email') || ''
  if (!EMAIL_RE.test(email)) return err(400, 'bad_email')
  const user = upsertUser(ctx.db, { email, name: q.get('name') || undefined, domain: q.get('domain') || null })
  const setCookie = startSession(ctx.cfg, ctx.db, user.id)
  const next = q.get('next')
  if (next) return redirect(safeNext(next), { 'set-cookie': setCookie })
  return json({ user: publicUser(user) }, 200, { 'set-cookie': setCookie })
}

// Ends our session, then the sign-in page ends Clerk's too.
export function signout(ctx: Ctx, req: Request) {
  return redirect('/signin?signedout', { 'set-cookie': endSession(ctx.cfg, ctx.db, req) })
}

// ---- the account page ----------------------------------------------------

// "Add a passkey": shown only when this browser can make one and the Clerk
// instance has passkeys switched on (Dashboard › User & authentication ›
// Passkeys; production needs Clerk Pro). If Clerk doesn't say, show it and
// let createPasskey's own error explain. Google sign-in is untouched.
const PASSKEY_JS = `
  const box = document.getElementById('passkey'), note = document.getElementById('passkey-note'), btn = document.getElementById('add-passkey')
  const on = Clerk.__internal_environment?.userSettings?.attributes?.passkey?.enabled
  if (Clerk.user && window.PublicKeyCredential && on !== false) {
    const have = Clerk.user.passkeys?.length || 0
    if (have) { btn.textContent = 'Add another passkey'; note.textContent = 'You have ' + have + ' passkey' + (have > 1 ? 's' : '') + '. Add one for each device you use.' }
    box.hidden = false
    btn.onclick = async () => {
      btn.disabled = true
      try {
        await Clerk.user.createPasskey()
        btn.textContent = 'Passkey added'
        note.textContent = 'Next time, choose “Use passkey” on the sign-in page.'
      } catch (e) {
        btn.disabled = false
        const code = e?.errors?.[0]?.code || e?.name || ''
        note.textContent = /NotAllowed|Abort|cancel/i.test(code) ? 'No passkey was added. Try again when you’re ready.'
          : /not_allowed|disabled|feature/i.test(code) ? 'Passkeys aren’t switched on for yapping yet. Keep using Google.'
          : (e?.errors?.[0]?.longMessage || 'That didn’t work. Please try again.')
      }
    }
  }`

// Where `yap open` points: the node's own page on the person's Mac, on the
// node's default port (node/src/paths.ts DEFAULT_PORT). The server can't know
// if it moved, so the page also says to run `yap open`.
const NODE_PORT = 7790
const LOCAL_PAGE = `http://127.0.0.1:${NODE_PORT}/`

const shortDate = (t: number) => new Date(t).toUTCString().slice(5, 16)

export function accountPage(ctx: Ctx, req: Request) {
  const user = sessionUser(ctx.db, req)
  if (!user) return signinRedirect(req)
  const devices = ctx.db.query<any, [string]>('SELECT * FROM devices WHERE user_id = ? ORDER BY created_at').all(user.id).map(publicDevice)
  const ownDevices = devices.filter((d) => !d.hosted)
  const status = (d: ReturnType<typeof publicDevice>) => ctx.hub.isConnected(d.deviceId) ? 'Online now' : d.lastSeen ? `Last seen ${new Date(d.lastSeen).toUTCString().slice(5, 22)} UTC` : 'Never connected'
  const macs = devices.length
    ? devices.map((d) => `<div class="row"><div>${esc(d.hosted ? 'yapping cloud' : d.name)}<div class="muted">${d.hosted ? 'For the Claude and ChatGPT apps, no Mac needed. Your messages are kept on our server.' : status(d)}</div></div>
        <form method="post" action="/account/devices/${esc(d.deviceId)}/remove"><button class="link" type="submit">Remove</button></form></div>`).join('')
    : `<p class="muted" style="margin:0 0 12px">No devices yet. On a Mac, add yapping to Claude to keep your chats on it, end-to-end encrypted.</p>${addToClaude(ctx.cfg.origin, { macOnly: true })}`
  const phone = ownDevices.length ? '' : `<div style="margin:0 0 28px"><a class="btn" href="/chats">Open my chats</a>
      <p class="muted" style="margin:8px 0 0">Works in any browser. On your phone, add it to your home screen.</p></div>${phoneSetup(ctx.cfg.origin)}`
  // Everyone you're connected with, newest first: an inviter sees here that
  // their invite was taken.
  const people = contactSummaries(ctx.db, user.id)
  const contacts = people.length
    ? people.map((p) => {
        const state = ctx.hub.online(p.id) ? 'Online now' : p.has_mac ? 'On yapping' : 'No Mac linked yet'
        return `<div class="row contact"><div class="who" style="margin:0;min-width:0">${avatar(p)}<div style="min-width:0"><b>${esc(p.name)}</b><div class="muted" style="overflow-wrap:anywhere">${esc(p.email)}</div><div class="muted">${state}</div></div></div>
          <div style="text-align:right;flex:none"><span class="pill">Joined</span><div class="muted">${esc(shortDate(p.connected_at))}</div></div></div>`
      }).join('')
    : `<p class="muted" style="margin:0">No contacts yet. Make an invite link below: when someone opens it and signs in, they show up here.</p>`
  const open = ownDevices.length
    ? `<div class="mac-only" style="margin:0 0 28px">
        <a class="btn" href="${LOCAL_PAGE}" target="_blank" rel="noopener">Open my chats</a>
        <p class="muted" style="margin:8px 0 4px">Opens yapping on this Mac. Nothing? Run this in Terminal, or say “open my chats” in Claude.</p>
        ${copyLine('yap open')}
      </div>
      <div class="not-mac card"><b>Your chats live on your Mac.</b><p class="muted" style="margin:4px 0 0">Open them there: say “open my chats” in Claude, or run <b>yap open</b> in Terminal.</p></div>`
    : ''
  const manage = ctx.cfg.clerk
    ? `<h1 style="font-size:18px">Signing in</h1>
    <p>Your email, phone, passkeys and connected accounts.</p>
    <div id="passkey" hidden style="margin:0 0 12px">
      <button type="button" id="add-passkey">Add a passkey</button>
      <p class="muted" id="passkey-note" style="margin:8px 0 0">Sign in with Face ID, Touch ID or your phone next time. Google keeps working.</p>
    </div>
    <button type="button" class="secondary" id="manage">Manage how you sign in</button>${clerkScripts(ctx)}`
    : ''
  return page('Your account', `
    <style>.pill{display:inline-block;font-size:12px;font-weight:600;padding:2px 8px;border-radius:999px;background:#e8f5ec;color:#1d6b3a}</style>
    <div class="who">${avatar(user)}<div><b>${esc(user.name)}</b><div class="muted">${esc(user.email)}</div></div></div>
    ${open}
    ${phone}
    <h1 style="font-size:18px">Your devices</h1>
    <div class="card">${macs}</div>
    <h1 style="font-size:18px">Contacts</h1>
    <div class="card">${contacts}</div>
    <h1 style="font-size:18px">Invite someone</h1>
    <p>Send them a link. When they open it, you'll be in each other's contacts.</p>
    <form method="post" action="/account/invite" style="margin-bottom:28px"><button type="submit" class="secondary">Make an invite link</button></form>
    ${manage}
    <form method="post" action="/signout" style="margin-top:40px"><button class="link" type="submit">Sign out</button></form>`,
    { platform: platformOf(req), ...(ctx.cfg.clerk ? { script: `window.addEventListener('load', async () => { ${CLERK_LOAD}; document.getElementById('manage').onclick = () => Clerk.openUserProfile(); ${PASSKEY_JS} })` } : {}) })
}

export async function removeDevice(ctx: Ctx, req: Request, deviceId: string) {
  const user = sessionUser(ctx.db, req)
  if (!user) return signinRedirect(req)
  if (crossSite(req, ctx.cfg.origin)) return err(403, 'bad_origin')
  // The hosted node: stop it and delete its keys and messages too.
  const hosted = ctx.hosted.deviceOf(user.id)
  if (hosted?.id === deviceId) await ctx.hosted.remove(user.id)
  const gone = ctx.db.query('DELETE FROM devices WHERE id = ? AND user_id = ?').run(deviceId, user.id).changes
  if (gone) {
    ctx.db.query('DELETE FROM mailbox WHERE to_device = ?').run(deviceId)
    ctx.hub.drop(deviceId)
  }
  return redirect('/account')
}

// No Mac: use yapping from the Claude or ChatGPT app, on a phone or the web.
export function phoneSetup(origin: string) {
  return `<div class="card" style="margin:0 0 28px"><b>No Mac? Use yapping in the Claude or ChatGPT app</b>
    <p class="muted" style="margin:6px 0 10px">Add it once and it works on your phone too.</p>
    <a class="btn" href="/add">Add to Claude or ChatGPT</a>
    <p class="muted" style="margin:10px 0 4px">Or paste this address yourself:</p>
    ${copyLine(`${origin}/mcp`)}
    <p class="muted" style="margin:8px 0 0">Then say “open my chats”. Without a Mac, your messages are kept on our server so the apps can reach them.</p></div>`
}

export type { UserRow }
