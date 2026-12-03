// /chats: your chats as a web page, for people with no Mac.
//
// The same sidebar bundle the Claude and ChatGPT apps show, served as an
// ordinary page (it works in any phone browser and can be added to the home
// screen), talking to the person's hosted node (hosted.ts) through the
// endpoints the sidebar's "local" adapter already speaks:
//   POST /chats/rpc     {method, params} → {result} | {error}
//   GET  /chats/events  server-sent events, live UI events
// Auth is the browser session cookie; POSTs must be same-origin.
//
// It's also how a phone-only person switches on which chats Claude may
// see, if their chat app doesn't show the sidebar.
//
// Someone with a Mac is sent there instead: their chats live on the Mac.

import { existsSync, readFileSync } from 'node:fs'
import type { Ctx } from './ctx'
import { signinRedirect } from './auth'
import { chatsBlocked } from './hosted-whatsapp'
import { page } from './pages'
import { sessionUser } from './users'
import { crossSite, err, json } from './util'

// Methods the page may not call: signing a hosted node in or out, and
// bridges unless WhatsApp on hosted nodes is switched on (hosted-whatsapp.ts).
const BLOCKED = chatsBlocked()
const enc = new TextEncoder()

const MANIFEST = JSON.stringify({
  name: 'yapping', short_name: 'yapping', start_url: '/chats', scope: '/chats', display: 'standalone',
  background_color: '#ffffff', theme_color: '#ffffff',
  icons: [{ src: '/static/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/static/icon-512.png', sizes: '512x512', type: 'image/png' }],
})

const onMac = () => page('Your chats', `<h1>Your chats are on your Mac</h1>
  <p>You've linked a Mac, so your chats stay on it, end-to-end encrypted. Open them there: say “open my chats” in Claude, or run <b>yap open</b> in Terminal.</p>
  <a class="btn secondary" href="/account" style="margin-top:24px">Your account</a>`)

// Who's asking, and their hosted node, running. A Response means stop.
type Hosted = { res: Response } | { user: NonNullable<ReturnType<typeof sessionUser>>; node: NonNullable<ReturnType<Ctx['hosted']['node']>> }
async function hostedFor(ctx: Ctx, req: Request): Promise<Hosted> {
  const user = sessionUser(ctx.db, req)
  if (!user) return { res: signinRedirect(req) }
  if (ctx.hosted.hasOwnDevice(user.id)) return { res: onMac() }
  try {
    await ctx.hosted.ensure(user.id)
  } catch (e) {
    console.error('[yapping] /chats', (e as Error).message)
    return { res: page('Not right now', `<h1>yapping couldn't start</h1><p>Try again in a minute.</p>`, { status: 503 }) }
  }
  const node = ctx.hosted.node(user.id)
  return node ? { user, node } : { res: page('Not right now', `<h1>yapping couldn't start</h1><p>Try again in a minute.</p>`, { status: 503 }) }
}

export async function chatsPage(ctx: Ctx, req: Request) {
  const h = await hostedFor(ctx, req)
  if ('res' in h) return h.res
  if (!existsSync(ctx.cfg.uiDist)) return page('Not right now', `<h1>The chat page isn't installed on this server yet.</h1>`, { status: 503 })
  let html = readFileSync(ctx.cfg.uiDist, 'utf8')
  const head = `<script>window.__YAP__=${JSON.stringify({ token: '', agent: 'claude', base: '/chats' })}</script>
<link rel="manifest" href="/chats/manifest.json"><meta name="theme-color" content="#ffffff">
<meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="yapping"><link rel="apple-touch-icon" href="/static/icon-192.png">
<style>#yap{height:100vh;height:100dvh}html,body{overscroll-behavior:none}</style>`
  // A full-screen app on a phone: the keyboard resizes the page rather than
  // scrolling the header away (Android Chrome; iOS ignores the hint).
  const viewport = '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,interactive-widget=resizes-content">'
  html = /<meta name="viewport"[^>]*>/.test(html) ? html.replace(/<meta name="viewport"[^>]*>/, viewport) : html.replace('<head>', `<head>${viewport}`)
  html = html.includes('</head>') ? html.replace('</head>', `${head}</head>`) : head + html
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY' } })
}

export function chatsManifest() {
  return new Response(MANIFEST, { headers: { 'content-type': 'application/manifest+json', 'cache-control': 'public, max-age=3600' } })
}

export async function chatsRpc(ctx: Ctx, req: Request) {
  if (crossSite(req, ctx.cfg.origin)) return err(403, 'bad_origin')
  const user = sessionUser(ctx.db, req)
  if (!user) return json({ error: { code: 'not_signed_in', message: 'Sign in to yapping again.' } }, 401)
  if (ctx.hosted.hasOwnDevice(user.id)) return json({ error: { code: 'on_mac', message: 'Your chats are on your Mac.' } }, 409)
  let body: any
  try { body = await req.json() } catch { return json({ error: { code: 'bad_request', message: 'Body must be JSON {method, params}.' } }, 400) }
  const method = String(body?.method || '').replace(/^yap_/, '')
  if (BLOCKED.has(method)) return json({ error: { code: 'not_allowed', message: 'Not from here.' } }, 403)
  try {
    await ctx.hosted.ensure(user.id)
    const node = ctx.hosted.node(user.id)!
    return json({ result: await node.call(method, body?.params || {}) })
  } catch (e: any) {
    if (e?.code) return json({ error: { code: e.code, message: e.message, ...(e.data ? { data: e.data } : {}) } }, 400)
    console.error('[yapping] /chats/rpc', method, e?.message)
    return json({ error: { code: 'offline', message: "yapping didn't answer. Try again in a moment." } }, 503)
  }
}

export async function chatsEvents(ctx: Ctx, req: Request) {
  const h = await hostedFor(ctx, req)
  if ('res' in h) return json({ error: { code: 'unavailable', message: 'No chats here.' } }, 409)
  const { node } = h
  const since = Number(new URL(req.url).searchParams.get('since') || 0)
  let unsub = () => {}
  let ping: ReturnType<typeof setInterval>
  const body = new ReadableStream({
    start(ctrl) {
      const send = (ev: unknown) => { try { ctrl.enqueue(enc.encode(`data: ${JSON.stringify(ev)}\n\n`)) } catch {} }
      ctrl.enqueue(enc.encode(': yapping\n\n'))
      if (since > 0) (node.call('sync', { since }) as Promise<any>).then((x) => x.events.forEach(send)).catch(() => {})
      unsub = node.subscribe(send)
      ping = setInterval(() => { try { ctrl.enqueue(enc.encode(': ping\n\n')) } catch {} }, 15000)
      req.signal.addEventListener('abort', () => { unsub(); clearInterval(ping); try { ctrl.close() } catch {} })
    },
    cancel() { unsub(); clearInterval(ping) },
  })
  return new Response(body, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' } })
}
