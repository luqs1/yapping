// Groups: one link onboards a whole group (docs/launch/relationships-and-groups.md).
//
//   POST /api/groups                 {title}  → {id, chat, title, url, members}   you're its first member
//   GET  /api/groups                 [{id, chat, title, url, owner, members:[userId]}]  yours
//   POST /api/groups/:code/join      → the group    (a node or a signed-in browser)
//   POST /api/groups/:id/leave       → {ok}
//   POST /api/groups/:id/reset       → the group with a new link; the old one stops working (owner only)
//   GET  /g/:code                    the page behind the link: who's in it, "Continue with Google", Join
//   POST /g/:code                    join, then on to the group chat
//   POST /g/:code/reset              the owner's "Reset link" button
//   GET  /groups/new, POST /groups/new   make a group and get its link (with "Send on WhatsApp")
//
// Joining makes you a contact of everyone already in it, at the `group` tier
// (node/src/policy.ts; acquaintance in a group over BIG_GROUP), unless you
// already know them better. Every member's node then hears {t:'group'} and
// keeps one group chat, id `grp:<id>`, whose messages are sealed between
// members like any other chat. The server knows who is in a group, never what
// they say. The link doesn't expire: it lives pinned in a WhatsApp group.

import type { Ctx } from './ctx'
import { avatar, page, platformOf } from './pages'
import { type UserRow, apiCaller, connect, sessionUser } from './users'
import { body, crossSite, err, esc, id, json, limited, now, redirect } from './util'
import { groupTier } from '../../node/src/policy'

export type GroupRow = { id: string; title: string; owner_id: string; code: string; created_at: number }

export const groupChatId = (g: { id: string }) => `grp:${g.id}`
const groupUrl = (ctx: Ctx, g: GroupRow) => `${ctx.cfg.origin}/g/${g.code}`
const byCode = (ctx: Ctx, code: string) => ctx.db.query<GroupRow, [string]>('SELECT * FROM groups WHERE code = ?').get(code)
const byId = (ctx: Ctx, gid: string) => ctx.db.query<GroupRow, [string]>('SELECT * FROM groups WHERE id = ?').get(gid)
export const memberIds = (ctx: Ctx, gid: string) =>
  ctx.db.query<{ user_id: string }, [string]>('SELECT user_id FROM group_members WHERE group_id = ? ORDER BY joined_at, rowid').all(gid).map((r) => r.user_id)
const isMember = (ctx: Ctx, gid: string, userId: string) => !!ctx.db.query('SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?').get(gid, userId)
const members = (ctx: Ctx, gid: string) =>
  ctx.db.query<UserRow, [string]>('SELECT u.* FROM group_members m JOIN users u ON u.id = m.user_id WHERE m.group_id = ? ORDER BY m.joined_at, m.rowid').all(gid)

const shape = (ctx: Ctx, g: GroupRow) => ({ id: g.id, chat: groupChatId(g), title: g.title, url: groupUrl(ctx, g), owner: g.owner_id, members: memberIds(ctx, g.id) })

// Tell every member's nodes what the group looks like now.
function announce(ctx: Ctx, g: GroupRow, extra: string[] = []) {
  const s = shape(ctx, g)
  const frame = { t: 'group', group: { id: s.chat, title: s.title, members: s.members } }
  for (const u of new Set([...s.members, ...extra])) ctx.hub.notify(u, frame)
}

export function createGroup(ctx: Ctx, owner: UserRow, title: string): GroupRow {
  const g: GroupRow = { id: id(9), title: title.trim().slice(0, 80) || 'Group', owner_id: owner.id, code: id(9), created_at: now() }
  ctx.db.transaction(() => {
    ctx.db.query('INSERT INTO groups (id, title, owner_id, code, created_at) VALUES (?, ?, ?, ?, ?)').run(g.id, g.title, g.owner_id, g.code, g.created_at)
    ctx.db.query('INSERT INTO group_members (group_id, user_id, joined_at) VALUES (?, ?, ?)').run(g.id, owner.id, now())
  })()
  announce(ctx, g)
  return g
}

// Join: you and everyone in it become contacts (group tier), then the group
// chat appears on every member's node.
export function joinGroup(ctx: Ctx, user: UserRow, g: GroupRow): { joined: boolean } {
  if (isMember(ctx, g.id, user.id)) return { joined: false }
  const already = memberIds(ctx, g.id)
  const tier = groupTier(already.length + 1)
  ctx.db.query('INSERT OR IGNORE INTO group_members (group_id, user_id, joined_at) VALUES (?, ?, ?)').run(g.id, user.id, now())
  for (const m of already) if (connect(ctx.db, m, user.id, tier)) ctx.hub.contactAdded(m, user.id)
  announce(ctx, g)
  return { joined: true }
}

// ---- JSON API ------------------------------------------------------------

const unauthorized = () => err(401, 'unauthorized', 'Sign in, or send a device token')

export async function apiCreateGroup(ctx: Ctx, req: Request) {
  const c = apiCaller(ctx.cfg, ctx.db, req)
  if (!c) return unauthorized()
  if (limited(`group:${c.user.id}`, 20, 86_400_000)) return err(429, 'slow_down', 'That\'s a lot of new groups today. Try again tomorrow.')
  const b = await body(req)
  if (typeof b.title !== 'string' || !b.title.trim()) return err(400, 'invalid_request', 'title: the group\'s name')
  return json(shape(ctx, createGroup(ctx, c.user, b.title)))
}

export function apiGroups(ctx: Ctx, req: Request) {
  const c = apiCaller(ctx.cfg, ctx.db, req)
  if (!c) return unauthorized()
  const rows = ctx.db.query<GroupRow, [string]>('SELECT g.* FROM groups g JOIN group_members m ON m.group_id = g.id WHERE m.user_id = ? ORDER BY g.created_at').all(c.user.id)
  return json(rows.map((g) => shape(ctx, g)))
}

export function apiJoinGroup(ctx: Ctx, req: Request, code: string) {
  const c = apiCaller(ctx.cfg, ctx.db, req)
  if (!c) return unauthorized()
  const g = byCode(ctx, code)
  if (!g) return err(404, 'no_group', 'That group link doesn\'t work any more')
  joinGroup(ctx, c.user, g)
  return json(shape(ctx, g))
}

export function apiLeaveGroup(ctx: Ctx, req: Request, gid: string) {
  const c = apiCaller(ctx.cfg, ctx.db, req)
  if (!c) return unauthorized()
  const g = byId(ctx, gid)
  if (!g || !isMember(ctx, g.id, c.user.id)) return err(404, 'not_a_member')
  ctx.db.query('DELETE FROM group_members WHERE group_id = ? AND user_id = ?').run(g.id, c.user.id)
  announce(ctx, g, [c.user.id]) // the leaver's nodes hear they're out
  return json({ ok: true })
}

// A new link for the group; the old one stops working. Members stay.
export function resetLink(ctx: Ctx, g: GroupRow): GroupRow {
  const code = id(9)
  ctx.db.query('UPDATE groups SET code = ? WHERE id = ?').run(code, g.id)
  return { ...g, code }
}

export function apiResetLink(ctx: Ctx, req: Request, gid: string) {
  const c = apiCaller(ctx.cfg, ctx.db, req)
  if (!c) return unauthorized()
  const g = byId(ctx, gid)
  if (!g || g.owner_id !== c.user.id) return err(403, 'not_owner', 'Only whoever made the group can reset its link')
  return json(shape(ctx, resetLink(ctx, g)))
}

export function resetLinkPost(ctx: Ctx, req: Request, code: string) {
  const user = sessionUser(ctx.db, req)
  if (!user) return redirect('/signin')
  if (crossSite(req, ctx.cfg.origin)) return err(403, 'bad_origin')
  const g = byCode(ctx, code)
  if (!g || g.owner_id !== user.id) return page('Not yours', '<h1>Only whoever made the group can reset its link</h1>', { status: 403 })
  return redirect(`/g/${resetLink(ctx, g).code}?share=1`)
}

// ---- pages ---------------------------------------------------------------

const faces = (ctx: Ctx, g: GroupRow) => {
  const ms = members(ctx, g.id)
  const shown = ms.slice(0, 6)
  const names = shown.slice(0, 3).map((u) => esc(u.name.split(' ')[0]))
  const rest = ms.length - names.length
  return `<div class="who" style="gap:0">${shown.map((u) => `<span style="margin-right:-8px">${avatar(u)}</span>`).join('')}</div>
    <p class="muted" style="margin-top:8px">${names.join(', ')}${rest > 0 ? ` and ${rest} more` : ''} ${ms.length === 1 ? 'is' : 'are'} here.</p>`
}

// Where a member goes after joining: their chats (here, or on their Mac).
function landing(ctx: Ctx, user: UserRow, g: GroupRow) {
  if (ctx.hosted.hasOwnDevice(user.id)) return page(g.title, `
    <h1>You're in ${esc(g.title)}</h1>
    <p>Everyone in it is in your yapping contacts now. The group chat is on your Mac: say “open my chats” in Claude, or run <b>yap open</b>.</p>`)
  return redirect(`/chats?chat=${encodeURIComponent(groupChatId(g))}`)
}

export function groupPage(ctx: Ctx, req: Request, code: string) {
  const g = byCode(ctx, code)
  if (!g) return page('Link expired', '<h1>This group link doesn\'t work any more</h1><p>Ask whoever shared it for a new one.</p>', { status: 404 })
  const user = sessionUser(ctx.db, req)
  const owner = members(ctx, g.id).find((u) => u.id === g.owner_id)
  const intro = `
    ${faces(ctx, g)}
    <h1>Join ${esc(g.title)} on yapping</h1>
    <p>A group chat where your AI can help. Messages stay short and human; your Claude or ChatGPT shares the detail with the others' agents, so nobody gets a wall of text.</p>`
  if (!user) {
    // Straight back here after signing in, and straight in (?join=1).
    const next = `/g/${encodeURIComponent(code)}?join=1`
    return page(g.title, `${intro}
      <a class="btn" href="/signin?next=${encodeURIComponent(next)}" style="margin-top:20px">Continue with Google</a>
      <p class="muted" style="margin-top:12px">${owner ? `${esc(owner.name)} made this group. ` : ''}You'll be in each other's contacts. You choose later how much your AI shares with each person.</p>`, { platform: platformOf(req) })
  }
  if (isMember(ctx, g.id, user.id)) {
    if (new URL(req.url).searchParams.get('share') === '1' || user.id === g.owner_id) return sharePage(ctx, g, user.id === g.owner_id)
    return landing(ctx, user, g)
  }
  // Back from sign-in: join without a second tap. Only from our own pages
  // (Sec-Fetch-Site), so another site can't send someone into a group.
  if (new URL(req.url).searchParams.get('join') === '1' && req.headers.get('sec-fetch-site') === 'same-origin') {
    joinGroup(ctx, user, g)
    return landing(ctx, user, g)
  }
  return page(g.title, `${intro}
    <form method="post" action="/g/${esc(code)}" style="margin-top:20px"><button type="submit">Join ${esc(g.title)}</button></form>`, { platform: platformOf(req) })
}

export function groupPagePost(ctx: Ctx, req: Request, code: string) {
  const user = sessionUser(ctx.db, req)
  if (!user) return redirect(`/signin?next=${encodeURIComponent(`/g/${code}?join=1`)}`)
  if (crossSite(req, ctx.cfg.origin)) return err(403, 'bad_origin')
  const g = byCode(ctx, code)
  if (!g) return page('Link expired', '<h1>This group link doesn\'t work any more</h1>', { status: 404 })
  joinGroup(ctx, user, g)
  return landing(ctx, user, g)
}

// The link, ready for WhatsApp.
function sharePage(ctx: Ctx, g: GroupRow, owner = false) {
  const url = groupUrl(ctx, g)
  const text = `I made a yapping group for us, so our AIs can share context and our chats stay short. Tap to join: ${url}`
  return page(g.title, `
    <h1>${esc(g.title)}</h1>
    <p>Share this link in your WhatsApp group. Whoever taps it signs in with Google and lands in this group, already connected with everyone in it.</p>
    <pre id="u">${esc(url)}</pre>
    <a class="btn" style="background:#25d366;border-color:#25d366;color:#0b2b17;margin-bottom:12px" href="https://wa.me/?text=${encodeURIComponent(text)}">Send on WhatsApp</a>
    <button type="button" class="secondary" onclick="navigator.clipboard.writeText(document.getElementById('u').textContent).then(()=>this.textContent='Copied')">Copy link</button>
    ${faces(ctx, g)}
    <a class="btn secondary" href="/chats?chat=${esc(encodeURIComponent(groupChatId(g)))}" style="margin-top:12px">Open the group chat</a>
    ${owner ? `<form method="post" action="/g/${esc(g.code)}/reset" style="margin-top:28px" onsubmit="return confirm('Make a new link? This one stops working. Everyone already in the group stays.')">
      <button type="submit" class="secondary">Reset link</button>
      <p class="muted" style="margin-top:8px">If the link got shared somewhere it shouldn't have. People already in the group stay.</p></form>` : ''}`)
}

export function newGroupPage(ctx: Ctx, req: Request) {
  const user = sessionUser(ctx.db, req)
  if (!user) return redirect('/signin?next=%2Fgroups%2Fnew')
  return page('New group', `
    <h1>Bring a group to yapping</h1>
    <p>Name it, then share one link in your WhatsApp group. Everyone who taps it joins this group and is connected with everyone else in it.</p>
    <form method="post" action="/groups/new" style="margin-top:20px">
      <input name="title" required maxlength="80" placeholder="e.g. EF Fall 26 founders" style="width:100%;margin-bottom:12px">
      <button type="submit">Make the link</button>
    </form>`)
}

export async function newGroupPost(ctx: Ctx, req: Request) {
  const user = sessionUser(ctx.db, req)
  if (!user) return redirect('/signin?next=%2Fgroups%2Fnew')
  if (crossSite(req, ctx.cfg.origin)) return err(403, 'bad_origin')
  if (limited(`group:${user.id}`, 20, 86_400_000)) return page('Slow down', '<h1>That\'s a lot of new groups today</h1><p>Try again tomorrow.</p>', { status: 429 })
  const b = await body(req)
  const g = createGroup(ctx, user, String(b.title || ''))
  return redirect(`/g/${g.code}?share=1`)
}

// For the MCP: make a group and hand back the link (the person shares it).
export function groupForMcp(ctx: Ctx, userId: string, title: string) {
  const owner = ctx.db.query<UserRow, [string]>('SELECT * FROM users WHERE id = ?').get(userId)
  if (!owner) throw new Error('Not signed in to yapping.')
  if (limited(`group:${owner.id}`, 20, 86_400_000)) throw new Error('That\'s a lot of new groups today. Try again tomorrow.')
  return shape(ctx, createGroup(ctx, owner, title))
}
