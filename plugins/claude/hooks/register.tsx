// yapping for Claude Code: a messenger in the side pane. People text people;
// Claude shows up only as a small chibi under a message it is handling, in
// chats you let it see, and nothing it prepares is sent until you say so.
// Drawn in the host's own colours so it reads as part of Claude.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Assist, Chat, Msg, Payload, Snap, User, View } from '../types'
import { chibi } from './chibi'

const PANE = 'yapping'
const snapA = atom({ plugin: 'yapping', key: 'snap' } as const, null, { shape: 'snap-2' })
const viewA = atom({ plugin: 'yapping', key: 'view' } as const, { chat: null, open: [], band: null }, { shape: 'view-2' })
const tickA = atom({ plugin: 'yapping', key: 'tick' } as const, 0)
const liveA = atom({ plugin: 'yapping', key: 'live' } as const, false)
// The person closed the pane: it stays closed this session until /yap.
const closedA = atom({ plugin: 'yapping', key: 'closed' } as const, false)
// The node's home (~/.yapping: messages, keys, the local API token) and its
// local API port. ~/repos/yapping (no dot) is code, not data, and stays open.
const PRIVATE_PATH = /(^|[\s"'=/~])\.yapping(\/|\b)|local-token|node\.db/
// The node's local API ports (7790 and the next few it falls back to); the demo
// relay on 7788 holds no one's real chats and stays open.
const NODE_URL = /https?:\/\/(127\.0\.0\.1|localhost|\[::1\]):779\d\b/
const TAGLINE ='Chat with people here. Claude helps only in chats you switch on, and sends nothing without you.'

const ACTIVE = ['reading', 'waiting', 'talking', 'working']
const ATTACH_ICON: Record<string, string> = { link: '🔗', file: '📄', event: '📅' }
// Each bridged network wears its own colour, so it's never mistaken for ours.
const NET_COLOR: Record<string, string> = { whatsapp: '#1FA855', slack: '#611F69', imessage: '#2F9E44', telegram: '#229ED9' }

type $ = EngineInterface

let base = 'http://127.0.0.1:7790'
let home = ''
let token = ''
let me = ''
let seq = 0
let busy = false
let lastCols = 0

// The node on this Mac holds the messages; its local API is gated by a
// token it writes to ~/.yapping/local-token.
// The node may not be on its usual port (another app can hold 7790); it says
// which one in ~/.yapping/api.json. An explicit `node` option wins.
let pinned = false
async function nodeToken($: $) {
  if (token) return token
  const dir = home || `${(await $.env.get('HOME')) ?? ''}/.yapping`
  token = (await $.fs.read(`${dir}/local-token`)).trim()
  if (!pinned) {
    const port = await $.fs.read(`${dir}/api.json`).then((t) => Number(JSON.parse(t).port)).catch(() => 0)
    if (port > 0) base = `http://127.0.0.1:${port}`
  }
  return token
}

async function rpc($: $, method: string, params: Record<string, unknown> = {}) {
  const r = await $.http.fetch(`${base}/rpc`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-yap-token': await nodeToken($) },
    body: JSON.stringify({ method, params: { ...params, harness: 'claude' } }),
  })
  const out = JSON.parse(r.text || '{}')
  if (!r.ok || out.error) throw new Error(out.error?.message ?? `node ${r.status}`)
  return out.result
}

function trim(s: any): Snap {
  return {
    me: s.me,
    seq: s.seq,
    users: s.users,
    chats: s.chats,
    messages: Object.fromEntries(Object.entries(s.messages as Record<string, Msg[]>).map(([k, v]) => [k, v.slice(-40)])),
    assists: Object.values(s.assists as Record<string, Assist>),
    bridges: s.bridges,
    // Whether this Mac's node can reach the server right now.
    online: s.node?.connected !== false,
  }
}

const unreadOf = (snap: Snap) => snap.chats.reduce((n, c) => n + (c.unread?.[snap.me] ?? 0), 0)
const readyOf = (snap: Snap) => snap.assists.filter(a => a.state === 'ready')

async function refresh($: $) {
  const snap = trim(await rpc($, 'state'))
  me = snap.me
  seq = snap.seq
  await update($, snapA, () => snap)
  await update($, liveA, () => true)
  const unread = unreadOf(snap)
  const ready = readyOf(snap).length
  const parts = [unread ? `${unread} unread` : '', ready ? `${ready} waiting for you` : ''].filter(Boolean)
  $.ui.status(parts.length ? `✳ ${parts.join(' · ')}` : undefined)
  return snap
}

// New messages from people raise the reply band; proposals stay in the pane.
async function poll($: $) {
  if (busy) return
  busy = true
  try {
    const out = await rpc($, 'sync', { since: seq })
    const events: any[] = out.reset ? [] : out.events ?? []
    const view = await read($, viewA)
    const showing = view.chat ? await paneShown($) : false
    let landed = false
    for (const ev of events) {
      if (ev.type === 'assist' && ev.assist?.state === 'ready' && showing && ev.assist.chatId === view.chat) landed = true
      if (ev.type !== 'message' || ev.message.from === me) continue
      if (showing && ev.message.chatId === view.chat) {
        landed = true
        await rpc($, 'mark_read', { chat: view.chat }).catch(() => {})
      } else if (ev.message.kind === 'text') {
        await update($, viewA, v => ({ ...v, band: ev.message.id }))
      }
    }
    if (out.reset || events.length) await refresh($)
    if (landed) void $.ui.scroll({ in: PANE, to: 'end' }).catch(() => {})
    else await update($, liveA, () => true)
  } catch {
    token = ''
    await update($, liveA, () => false)
  } finally {
    busy = false
  }
}

// A press while the node is down says so instead of throwing.
async function offlineNotice($: $) {
  await update($, liveA, () => false)
  $.ui.toast("yapping isn't running on this Mac, so that didn't go through")
}

// What the person typed into a chat's box. A leading "/" is a command meant
// for Claude, not a message for a person: say so instead of sending it.
async function submit($: $, chatId: string, text: string) {
  if (!text.trim()) return
  if (/^\/[a-z]/i.test(text.trim())) {
    $.ui.toast(`"${text.trim().split(/\s/)[0]}" looks like a command, so it wasn't sent. Press esc to go back to Claude's prompt.`)
    return
  }
  await send($, chatId, text)
}

async function send($: $, chatId: string, text: string) {
  try {
    await rpc($, 'send', { chat: chatId, text })
    await refresh($)
  } catch {
    await offlineNotice($)
  }
}

async function act($: $, method: string, params: Record<string, unknown>) {
  if ((method === 'approve' || method === 'dismiss') && typeof params.id === 'string') {
    const id = params.id
    await update($, viewA, v => ({ ...v, open: v.open.filter(x => x !== id) }))
  }
  try {
    await rpc($, method, params)
    await refresh($)
  } catch {
    await offlineNotice($)
  }
}

async function select($: $, chatId: string | null) {
  await update($, viewA, v => ({ ...v, chat: chatId, band: chatId ? null : v.band }))
  if (chatId) await rpc($, 'mark_read', { chat: chatId }).catch(() => {})
  await refresh($).catch(() => {})
  if (chatId) await landOn($, chatId)
}

// The newest message in view and the keys in the composer, so typing goes to
// the person, never into Claude's prompt.
async function landOn($: $, chatId: string) {
  await $.ui.scroll({ in: PANE, to: 'end' }).catch(() => {})
  await $.ui.focus({ requestId: PANE, key: `compose-${chatId}` }).catch(() => {})
}

async function paneShown($: $) {
  const panes = await $.ui.panes().catch(() => [] as readonly any[])
  return panes.some((p: any) => p.id === PANE && p.isShown)
}

// An invite link to send the person, copied for pasting into their app.
async function invite($: $, surface: 'terminal' | 'desktop') {
  try {
    const out = await rpc($, 'invite', {})
    const url = String(out?.url ?? out)
    await $.ui.copy({ text: url, surface }).catch(() => {})
    $.ui.toast(`Invite link copied: ${url}`)
  } catch {
    await offlineNotice($)
  }
}

// A tool's answer: the node's reply as JSON, or its refusal in words.
async function answer($: $, method: string, params: Record<string, unknown>) {
  try {
    return { result: JSON.stringify(await rpc($, method, params), null, 1) }
  } catch (err) {
    return { result: `yapping: ${(err as Error).message}` }
  }
}

// Contacts on yapping you have no DM with yet: tapping one starts it.
function people(snap: Snap): User[] {
  const withDm = new Set(snap.chats.filter(c => c.kind === 'dm').flatMap(c => c.members))
  return Object.values(snap.users)
    .filter(u => u.id !== snap.me && !u.bridge && !withDm.has(u.id))
    .sort((a, b) => a.name.localeCompare(b.name))
}

// The node makes (or finds) the DM; the pane then opens it on the composer.
async function startChat($: $, userId: string) {
  try {
    const out = await rpc($, 'create_chat', { members: [userId] })
    await select($, out?.chat?.id ?? null)
  } catch {
    await offlineNotice($)
  }
}

async function flip($: $, id: string) {
  await update($, viewA, v => ({ ...v, open: v.open.includes(id) ? v.open.filter(x => x !== id) : [...v.open, id] }))
}

async function openPane($: $, chatId?: string) {
  await update($, viewA, v => ({ ...v, band: null }))
  if (chatId) await select($, chatId)
  await update($, closedA, () => false)
  await $.ui.open({ id: PANE, title: 'yapping', focus: true, columns: 64 })
}

async function closePane($: $) {
  await update($, closedA, () => true)
  await $.ui.close({ id: PANE }).catch(() => {})
}

function resolveChat(snap: Snap | null, q: string): Chat | undefined {
  if (!snap) return
  const s = q.toLowerCase().replace(/^[#@]/, '')
  return snap.chats.find(c => c.id === q) ?? snap.chats.find(c => c.title.toLowerCase() === s) ?? snap.chats.find(c => c.title.toLowerCase().includes(s))
}

const other = (snap: Snap, chat: Chat): User | undefined => snap.users[chat.members.find(id => id !== snap.me) ?? '']
const sees = (snap: Snap, chat: Chat) => !!chat.sees?.[snap.me]
const bridgeName = (snap: Snap, t: string) => snap.bridges[t]?.name ?? t
const time = (ts: number) => new Date(ts).toTimeString().slice(0, 5)

export const register: Register = (on, options) => {
  pinned = !!options.node && options.node !== 'http://127.0.0.1:7790'
  base = String(options.node || 'http://127.0.0.1:7790').replace(/\/$/, '')
  home = String(options.home ?? '')

  // ── lifecycle ────────────────────────────────────────────────────────
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'yap', description: 'Open your chats', argumentHint: '[person]' })
    await $.tool.register({
      name: 'yap_inbox',
      description: "List the user's chats: who, which network (yapping, WhatsApp, Slack), unread counts, the latest message in chats the user lets you see, and anything you've proposed that's waiting for them.",
      isDeferred: false,
    })
    await $.tool.register({
      name: 'yap_read',
      description: 'Read recent messages of one chat. `chat` is a chat id or a person\'s name. Only works for chats the user has let you see; otherwise tell them they can switch it on in the chat header.',
      inputSchema: { type: 'object', properties: { chat: { type: 'string' }, limit: { type: 'number' } }, required: ['chat'] },
      isDeferred: false,
    })
    await $.tool.register({
      name: 'yap_send',
      description: "Send a message as the user. Only when the user asked you to message someone, and send exactly the words they gave you (fix nothing, add nothing): messages between people stay human.",
      inputSchema: { type: 'object', properties: { chat: { type: 'string' }, text: { type: 'string' } }, required: ['chat', 'text'] },
      isDeferred: false,
    })
    await $.tool.register({
      name: 'yap_propose',
      description: 'Offer to send something for the user in a chat you can see (a link, a file, an invite, a short text they dictated). It appears under the message in their sidebar with Send / Not now; nothing goes out until they press Send. `label` is the question, e.g. "Send Finn the demo link?".',
      inputSchema: {
        type: 'object',
        properties: {
          chat: { type: 'string' },
          msgId: { type: 'string', description: 'the message this is about (optional)' },
          label: { type: 'string' },
          detail: { type: 'string' },
          action: { type: 'string', description: 'button text, e.g. "Send"' },
          payload: { type: 'object', description: '{kind:"text"|"link"|"file"|"event", text?, title?, subtitle?, url?}' },
        },
        required: ['chat', 'label', 'payload'],
      },
      isDeferred: false,
    })
    const snap = await refresh($).catch(() => { void update($, liveA, () => false); return null })
    $.clock.every(1500, () => void poll($))
    $.clock.every(400, async () => {
      const snap = await read($, snapA)
      if (snap?.assists.some(a => ACTIVE.includes(a.state))) await update($, tickA, t => (t + 1) % 1000)
    })
    // Open on its own only when something is waiting, and never once the
    // person has closed it this session (a reload runs this again).
    if (snap && (unreadOf(snap) || readyOf(snap).length) && !(await read($, closedA))) {
      void $.ui.open({ id: PANE, title: 'yapping', columns: 64 })
    }
    return next(e)
  })

  on('ui.close', async ($, e, next) => {
    if (e.id === PANE && e.origin.kind === 'person') await update($, closedA, () => true)
    return next(e)
  })

  on('command.run', { command: 'yap' }, async ($, e) => {
    const chat = e.args ? resolveChat(await read($, snapA), String(e.args).trim()) : undefined
    if (!chat) await update($, viewA, v => ({ ...v, chat: null }))
    await openPane($, chat?.id)
    // The prompt still holds "/yap …" while this runs, and a surface won't hand
    // the keys to a pane over a prompt with text in it. Ask again once it has
    // cleared and the pane is drawn, so typing goes to the person.
    void (async () => {
      await $.clock.sleep(150)
      await $.ui.open({ id: PANE, title: 'yapping', focus: true, columns: 64 }).catch(() => {})
      if (chat) await landOn($, chat.id)
    })().catch(() => {}) // unloaded meanwhile: nothing left to focus
    return { text: chat ? `Opened ${chat.title}` : e.args ? `No chat called "${String(e.args).trim()}"; opened your chats` : 'Opened your chats' }
  })

  // ── tools for Claude: all answered by the node, which enforces "sees" ──
  on('tool.call', { tool: 'mcp__yapping__yap_inbox' }, async $ => answer($, 'inbox', {}))
  on('tool.call', { tool: 'mcp__yapping__yap_read' }, async ($, e) => {
    const input = e as unknown as { chat: string; limit?: number }
    return answer($, 'read', { chat: input.chat, limit: input.limit ?? 15 })
  })
  on('tool.call', { tool: 'mcp__yapping__yap_send' }, async ($, e) => {
    const input = e as unknown as { chat: string; text: string }
    const out = await answer($, 'send', { chat: input.chat, text: input.text, agent: true })
    await refresh($).catch(() => {})
    return out
  })
  on('tool.call', { tool: 'mcp__yapping__yap_propose' }, async ($, e) => {
    const input = e as unknown as Record<string, unknown>
    const { tool, tool_use_id, ...params } = input
    const out = await answer($, 'propose', { action: 'Send', ...params })
    await refresh($).catch(() => {})
    return out
  })

  // ── keep Claude's own tools out of the node's store ─────────────────
  // "Hidden from Claude" means more than the yap_* tools refusing: Claude's
  // shell and file tools mustn't reach the messages, keys or local API token
  // behind them either. A best-effort wall, not a sandbox.
  // Only where a call reaches (a path, a shell command), never what it
  // writes: source code that mentions the node's address is fine.
  const DENY = { deny: "yapping: your chats on this Mac are private. Use the yap_* tools, which only open chats the person has let Claude see." }
  on('tool.call', { tool: 'Bash' }, async ($, e, next) =>
    PRIVATE_PATH.test(e.command) || NODE_URL.test(e.command) ? DENY : next(e))
  for (const tool of ['Read', 'Grep', 'Glob', 'Edit', 'Write', 'NotebookEdit'] as const) {
    on('tool.call', { tool }, async ($, e, next) => {
      const where = e as unknown as { file_path?: string; path?: string; notebook_path?: string; pattern?: string }
      const paths = [where.file_path, where.path, where.notebook_path, tool === 'Glob' ? where.pattern : undefined]
      return paths.some(p => typeof p === 'string' && PRIVATE_PATH.test(p)) ? DENY : next(e)
    })
  }

  // ── the reply band above the prompt: new messages from people only ──
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const snap = await read($, snapA)
    if (!snap || e.props.hasSurvey) return next(e)
    const view = await read($, viewA)
    const { Box, Text, Button } = $.ui.resolve(e)
    // Something waiting for you outranks a message: it can't hide behind one.
    const waiting = readyOf(snap).filter(a => snap.chats.some(c => c.id === a.chatId && sees(snap, c)))
    const m = !waiting.length && view.band ? Object.values(snap.messages).flat().find(x => x.id === view.band) : undefined
    if (!m) {
      // Something waiting for you, shown like a permission ask. Reviewing it
      // opens the card in the pane: a proposal is only ever sent from there.
      const ready = readyOf(snap).filter(a => snap.chats.some(c => c.id === a.chatId && sees(snap, c)))
      const a = ready[0]
      if (!a || (await paneShown($))) return next(e)
      const c = snap.chats.find(x => x.id === a.chatId)
      return (
        <Box flexDirection="row" gap={1}>
          <Text color="claude">✳</Text>
          <Text bold>{c?.title}</Text>
          <Text wrap="truncate-end">{a.proposal?.label}{ready.length > 1 ? ` (+${ready.length - 1} more)` : ''}</Text>
          <Button key="band-review" label="Review" variant="primary" onPress={() => openPane($, a.chatId)} />
        </Box>
      )
    }
    const chat = snap.chats.find(c => c.id === m.chatId)
    const via = chat && chat.transport !== 'yap' ? ` on ${bridgeName(snap, chat.transport)}` : ''
    const inGroup = chat && chat.kind === 'group' ? ` in ${chat.title}` : ''
    return (
      <Box flexDirection="row" gap={1}>
        <Text bold>{snap.users[m.from]?.name}{inGroup}{via}</Text>
        <Text wrap="truncate-end">{m.text}</Text>
        <Button key="band-reply" label="Reply" variant="primary" onPress={() => openPane($, m.chatId)} />
        <Button key="band-hide" label="×" plain onPress={() => update($, viewA, v => ({ ...v, band: null }))} />
      </Box>
    )
  })

  // ── the terminal's hint line under the prompt: an unread count ──────

  // ── the pane ────────────────────────────────────────────────────────
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const snap = await read($, snapA)
    const view = await read($, viewA)
    const tick = await read($, tickA)
    const live = await read($, liveA)
    const els = $.ui.resolve(e) as any
    const isTerminal = e.surface === 'terminal'
    const cols = Number((e.props as any)?.bodyColumns) || 52
    if (lastCols && cols !== lastCols && view.chat) void $.ui.scroll({ in: PANE, to: 'end' }).catch(() => {})
    lastCols = cols
    // Wide enough on desktop: the people rail beside the open chat, as in the
    // mockup. Narrow, or in a terminal: the list, then the chat.
    const wide = !isTerminal && e.surface !== 'mobile' && cols >= 56
    const ctx: Ctx = { els, snap, view, tick, live, isTerminal, wide, hasSvg: !isTerminal && !!els.Svg }
    if (!snap) return frame($, ctx, offline(ctx), true)
    if (wide) {
      const chat = currentChat(snap, view)
      return frame($, ctx, split($, ctx, snap, chat), !chat)
    }
    const chat = view.chat ? snap.chats.find(c => c.id === view.chat) : undefined
    return frame($, ctx, chat ? conversation($, ctx, snap, chat) : inbox($, ctx, snap), !chat)
  })
}

type Ctx = { els: any; snap: Snap | null; view: View; tick: number; live: boolean; isTerminal: boolean; wide: boolean; hasSvg: boolean }

const ACCENT = '#D97757'
const ONLINE = '#2F9E44'

// ── small pictures ─────────────────────────────────────────────────────

const initial = (name?: string) => (name ?? '?').trim().slice(0, 1).toUpperCase() || '?'

// A person's round avatar: their initial on a soft wash of their colour, with
// an unread count (or a ✳ when Claude has something ready) in the corner.
function avatar(u: Pick<User, 'name' | 'color'> | undefined, size = 32, badge?: number | 'ready', dim = false) {
  const s = size, r = s / 2, pad = badge ? 6 : 0, W = s + pad
  const color = u?.color ?? '#868E96'
  const face = `<circle cx="${r}" cy="${r + pad}" r="${r}" fill="${color}" fill-opacity="${dim ? 0.12 : 0.18}"/><text x="${r}" y="${r + pad + s * 0.16}" text-anchor="middle" font-family="-apple-system,system-ui,sans-serif" font-size="${s * 0.42}" font-weight="600" fill="${color}" fill-opacity="${dim ? 0.6 : 1}">${esc(initial(u?.name))}</text>`
  const b = !badge ? '' : badge === 'ready'
    ? `<circle cx="${W - 7}" cy="7" r="7" fill="${ACCENT}"/><text x="${W - 7}" y="10.5" text-anchor="middle" font-family="-apple-system,system-ui,sans-serif" font-size="10" font-weight="700" fill="#fff">✳</text>`
    : `<circle cx="${W - 7}" cy="7" r="7" fill="${ACCENT}"/><text x="${W - 7}" y="10.5" text-anchor="middle" font-family="-apple-system,system-ui,sans-serif" font-size="9.5" font-weight="700" fill="#fff">${badge > 9 ? '9+' : badge}</text>`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${s + pad}" viewBox="0 0 ${W} ${s + pad}">${face}${b}</svg>`
}

// Two initials overlapping, for a group.
function groupAvatar(a: User | undefined, b: User | undefined, size = 32, badge?: number | 'ready') {
  const s = size, pad = badge ? 6 : 0, W = s + pad, small = s * 0.62
  const one = (u: User | undefined, x: number, y: number) => `<circle cx="${x + small / 2}" cy="${y + small / 2}" r="${small / 2}" fill="${u?.color ?? '#868E96'}" fill-opacity="0.18" stroke="#fff" stroke-width="1.5"/><text x="${x + small / 2}" y="${y + small / 2 + small * 0.16}" text-anchor="middle" font-family="-apple-system,system-ui,sans-serif" font-size="${small * 0.44}" font-weight="600" fill="${u?.color ?? '#868E96'}">${esc(initial(u?.name))}</text>`
  const mark = badge ? `<circle cx="${W - 7}" cy="7" r="7" fill="${ACCENT}"/><text x="${W - 7}" y="10.5" text-anchor="middle" font-family="-apple-system,system-ui,sans-serif" font-size="${badge === 'ready' ? 10 : 9.5}" font-weight="700" fill="#fff">${badge === 'ready' ? '✳' : badge > 9 ? '9+' : badge}</text>` : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${s + pad}" viewBox="0 0 ${W} ${s + pad}">${one(a, 0, pad)}${one(b, s - small, pad + s - small)}${mark}</svg>`
}

// The "Your agents can see this chat" switch.
function toggle(on: boolean) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="30" height="18" viewBox="0 0 30 18"><rect x="0.5" y="0.5" width="29" height="17" rx="8.5" fill="${on ? '#2B2A27' : '#D9D6CF'}"/><circle cx="${on ? 21 : 9}" cy="9" r="6.5" fill="#fff"/></svg>`
}

function esc(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

// The terminal's chibi: the spark with a face, its eyes moving with the tick.
function glyph(state: string, tick: number) {
  const eyes = state === 'reading' ? ['•‿• ', ' •‿•'][tick % 2] : state === 'talking' ? ['°o° ', ' °o°'][tick % 2] : state === 'ready' ? '•ᴗ•!' : state === 'done' ? '^‿^ ' : '•‿• '
  return `✳${eyes}`
}

// ── words ───────────────────────────────────────────────────────────────

function chatFace(snap: Snap, c: Chat, size: number, badge?: number | 'ready') {
  if (c.kind === 'dm') return avatar(other(snap, c) ?? { name: c.title, color: '#495057' }, size, badge)
  const others = c.members.filter(id => id !== snap.me).map(id => snap.users[id])
  return groupAvatar(others[0], others[1], size, badge)
}

function badgeOf(snap: Snap, c: Chat): number | 'ready' | undefined {
  if (snap.assists.some(a => a.chatId === c.id && a.state === 'ready')) return 'ready'
  return c.unread?.[snap.me] || undefined
}

// Who they are and where, in a few words: "in opencode", "on WhatsApp", "away".
function presenceOf(snap: Snap, c: Chat): { text: string; online: boolean } {
  const who = c.kind === 'dm' ? other(snap, c) : undefined
  if (c.transport !== 'yap') return { text: `on ${bridgeName(snap, c.transport)}${who?.handle ? ` · ${who.handle}` : ''}`, online: false }
  if (!who) return { text: `${c.members.length} people`, online: false }
  const online = who.status === 'online'
  const h = who.harness ? (who.harness === 'claude' ? 'Claude' : who.harness) : ''
  return { text: online ? (h ? `in ${h}` : 'online') : 'away', online }
}

function sortedChats(snap: Snap) {
  return [...snap.chats].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || (snap.messages[b.id]?.at(-1)?.ts ?? 0) - (snap.messages[a.id]?.at(-1)?.ts ?? 0))
}

function currentChat(snap: Snap, view: View) {
  return (view.chat ? snap.chats.find(c => c.id === view.chat) : undefined) ?? sortedChats(snap)[0]
}

const DAY = 86_400_000
function dayLabel(ts: number) {
  const d = new Date(ts), now = new Date()
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const diff = Math.round((start(now) - start(d)) / DAY)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Yesterday'
  if (diff < 7) return d.toLocaleDateString('en-GB', { weekday: 'long' })
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })
}

// ── the frame ───────────────────────────────────────────────────────────

// The pane's own header: the app draws no title for a lone pane, so name it,
// say what it is for, and give it a way out.
function frame($: $, ctx: Ctx, body: any, withTagline: boolean) {
  const { Box, Text, Button } = ctx.els
  const snap = ctx.snap
  const waiting = snap ? readyOf(snap).length : 0
  return (
    <Box flexDirection="column" gap={ctx.isTerminal ? 0 : 'sm'}>
      <Box flexDirection="row" alignItems="center" gap={1}>
        <Text color="claude" bold>✳</Text>
        <Box flexGrow={1} flexShrink={1} flexDirection="row" gap={1} alignItems="center">
          <Text bold size="heading">yapping</Text>
          {waiting ? <Text size="caption" color="claude">{`${waiting} waiting for you`}</Text> : null}
          {ctx.live || !snap ? null : <Text size="caption" dimColor>offline</Text>}
        </Box>
        {ctx.isTerminal ? null : <Button key="pane-close" label="×" plain onPress={() => closePane($)} />}
      </Box>
      {snap && !snap.online ? <Text size="caption" color="warning">○ Offline: can't reach yapping's server. What you send now goes out when you're back.</Text> : null}
      {withTagline ? <Text dimColor size="caption">{TAGLINE}</Text> : null}
      {body}
    </Box>
  )
}

function offline(ctx: Ctx) {
  const { Box, Text } = ctx.els
  return (
    <Box flexDirection="column" gap={1} padding={1}>
      <Text bold>yapping isn't running on this Mac</Text>
      <Text dimColor>Start it, and sign in if you haven't yet:</Text>
      <Text color="claude" mono>yap service install</Text>
      <Text color="claude" mono>yap login</Text>
    </Box>
  )
}

function emptyState($: $, ctx: Ctx) {
  const { Box, Text, Button } = ctx.els
  return (
    <Box key="empty" flexDirection="column" gap={1} padding={1}>
      <Text bold>No chats yet</Text>
      <Text dimColor>Invite someone and your chat with them shows up here.</Text>
      <Button key="invite-first" label="Copy an invite link" variant="primary" onPress={() => invite($, ctx.isTerminal ? 'terminal' : 'desktop')} />
    </Box>
  )
}

// ── wide: the people rail beside the open chat ──────────────────────────

function split($: $, ctx: Ctx, snap: Snap, chat: Chat | undefined) {
  const { Box } = ctx.els
  const fresh = people(snap)
  if (!snap.chats.length && !fresh.length) return emptyState($, ctx)
  return (
    <Box flexDirection="row" gap={1} alignItems="flex-start">
      {rail($, ctx, snap, chat)}
      <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
        {chat ? conversation($, ctx, snap, chat) : startHere($, ctx, snap)}
      </Box>
    </Box>
  )
}

function rail($: $, ctx: Ctx, snap: Snap, current: Chat | undefined) {
  const { Box, Text, Button, Svg } = ctx.els
  const fresh = people(snap)
  return (
    <Box key="rail" flexDirection="column" alignItems="center" gap="xs" width={11} paddingY="xs" backgroundColor="surface-1">
      {sortedChats(snap).map(c => {
        const on = c.id === current?.id
        const n = c.unread?.[snap.me] ?? 0
        const first = (c.kind === 'dm' ? other(snap, c)?.name ?? c.title : c.title).split(' ')[0]
        return (
          <Box key={`rail-${c.id}`} flexDirection="column" alignItems="center" width={10} paddingY="xs" backgroundColor={on ? 'surface-3' : undefined} hover={{ backgroundColor: 'surface-2' }}>
            <Svg source={chatFace(snap, c, 34, badgeOf(snap, c))} alt={`${c.title}${n ? `, ${n} unread` : ''}`} width={40} height={40} />
            <Button key={`chat-${c.id}`} plain label={c.title} onPress={() => select($, c.id)}>
              <Text size="caption" weight={on || n ? 'semibold' : 'regular'} wrap="truncate-end">{first}</Text>
            </Button>
            {c.transport !== 'yap' ? <Text size="caption" dimColor wrap="truncate-end">{bridgeName(snap, c.transport)}</Text> : null}
          </Box>
        )
      })}
      {fresh.map(u => (
        <Box key={`rail-p-${u.id}`} flexDirection="column" alignItems="center" width={10} paddingY="xs" hover={{ backgroundColor: 'surface-2' }}>
          <Svg source={avatar(u, 34, undefined, true)} alt={u.name} width={34} height={34} />
          <Button key={`start-${u.id}`} plain label={`Start a chat with ${u.name}`} onPress={() => startChat($, u.id)}>
            <Text size="caption" dimColor wrap="truncate-end">{u.name.split(' ')[0]}</Text>
          </Button>
          <Text size="caption" color="claude">new</Text>
        </Box>
      ))}
      <Button key="invite-rail" plain label="Invite someone" onPress={() => invite($, 'desktop')}>
        <Text size="caption" color="claude">+ Invite</Text>
      </Button>
    </Box>
  )
}

function startHere($: $, ctx: Ctx, snap: Snap) {
  const { Box, Text } = ctx.els
  const fresh = people(snap)
  return (
    <Box flexDirection="column" gap={1} padding={1}>
      <Text bold>Start a chat</Text>
      <Text dimColor>{fresh.length ? `Pick someone on the left: ${fresh.map(u => u.name.split(' ')[0]).join(', ')}.` : 'Invite someone with + Invite on the left.'}</Text>
    </Box>
  )
}

// ── narrow / terminal: the list ─────────────────────────────────────────

function inbox($: $, ctx: Ctx, snap: Snap) {
  const { Box, Text, Button, Svg } = ctx.els
  const chats = sortedChats(snap)
  const fresh = people(snap)
  // No chats and no one to start one with: an empty tree counts as not drawn,
  // so say so and offer an invite.
  if (!chats.length && !fresh.length) return emptyState($, ctx)
  return (
    <Box flexDirection="column" gap={ctx.isTerminal ? 0 : 'xs'}>
      {chats.map(c => {
        const last = snap.messages[c.id]?.filter(m => m.kind !== 'system').at(-1)
        const n = c.unread?.[snap.me] ?? 0
        const ready = snap.assists.find(a => a.chatId === c.id && a.state === 'ready')
        const line = ready ? `✳ ${ready.proposal?.label}` : last ? `${last.from === snap.me ? 'You: ' : c.kind === 'group' ? `${snap.users[last.from]?.name?.split(' ')[0]}: ` : ''}${last.text || last.attachment?.title || ''}` : 'No messages yet'
        return (
          <Box key={`row-${c.id}`} flexDirection="row" gap={1} alignItems="center" paddingY={ctx.isTerminal ? 0 : 'xs'} hover={{ backgroundColor: 'surface-2' }}>
            {ctx.hasSvg ? <Svg source={chatFace(snap, c, 36, badgeOf(snap, c))} alt={c.title} width={42} height={42} /> : null}
            <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
              <Box flexDirection="row" gap={1} alignItems="center">
                <Box flexGrow={1} flexShrink={1} flexDirection="row" gap={1}>
                  <Button key={`chat-${c.id}`} plain label={c.title} onPress={() => select($, c.id)}>
                    <Text weight={n ? 'bold' : 'semibold'} bold={ctx.isTerminal && n > 0} wrap="truncate-end">{c.title}</Text>
                  </Button>
                  {c.transport !== 'yap' ? <Text size="caption" color="#FFFFFF" backgroundColor={NET_COLOR[c.transport] ?? '#495057'} bold>{` ${bridgeName(snap, c.transport)} `}</Text> : null}
                </Box>
                <Text size="caption" dimColor>{last ? time(last.ts) : ''}</Text>
                {ctx.isTerminal && n ? <Text color="claude" bold>{` ${n} `}</Text> : null}
              </Box>
              <Text size="caption" dimColor={!ready} color={ready ? 'claude' : undefined} wrap="truncate-end">{line}</Text>
            </Box>
          </Box>
        )
      })}
      <Button key="invite-list" plain label="Invite someone to yapping" onPress={() => invite($, ctx.isTerminal ? 'terminal' : 'desktop')}>
        <Text size="caption" color="claude">+ Invite someone</Text>
      </Button>
      {fresh.length ? (
        <Box key="people" flexDirection="column" gap={ctx.isTerminal ? 0 : 'xs'} paddingTop={chats.length ? 1 : 0}>
          <Text dimColor size="caption" bold>Start a chat</Text>
          {fresh.map(u => (
            <Box key={`person-${u.id}`} flexDirection="row" gap={1} alignItems="center" hover={{ backgroundColor: 'surface-2' }}>
              {ctx.hasSvg ? <Svg source={avatar(u, 36, undefined, true)} alt={u.name} width={36} height={36} /> : null}
              <Box flexDirection="column" flexGrow={1} flexShrink={1}>
                <Button key={`start-${u.id}`} plain label={`Start a chat with ${u.name}`} onPress={() => startChat($, u.id)}>
                  <Text bold>{u.name}</Text>
                </Button>
                <Text dimColor size="caption" wrap="truncate-end">{u.status === 'online' ? 'online · ' : ''}{u.handle ?? ''}</Text>
              </Box>
            </Box>
          ))}
        </Box>
      ) : null}
    </Box>
  )
}

// ── a chat ──────────────────────────────────────────────────────────────

function conversation($: $, ctx: Ctx, snap: Snap, chat: Chat) {
  const { Box, Text, Button, Input, Svg } = ctx.els
  const who = chat.kind === 'dm' ? other(snap, chat) : undefined
  const seen = sees(snap, chat)
  const msgs = (snap.messages[chat.id] ?? []).slice(-24)
  const bridge = chat.transport !== 'yap' ? snap.bridges[chat.transport] : undefined
  const net = chat.transport !== 'yap' ? bridgeName(snap, chat.transport) : ''
  const pres = presenceOf(snap, chat)
  // Others in the chat whose own AI can read along (they switched it on).
  const peers = chat.members.filter(id => id !== snap.me && chat.sees?.[id]).map(id => snap.users[id])
  const peerLine = peers.length ? `${peers.map(u => `${u?.name?.split(' ')[0] ?? 'Someone'}'s ${u?.harness === 'claude' || !u?.harness ? 'AI' : u.harness}`).join(', ')} can see this chat too` : ''

  // The agents switch: in the header on desktop; in a terminal, just above the
  // message box, where scrolling to the newest message keeps it in view.
  const seesRow = (
        <Box flexDirection="row" alignItems="center" gap={1}>
      {ctx.isTerminal ? <Text bold>{`${who?.name?.split(' ')[0] ?? chat.title}`}</Text> : null}
      {ctx.isTerminal ? <Text dimColor>{`${pres.online ? '● ' : ''}${pres.text} ·`}</Text> : null}
      <Button key="sees" plain label={seen ? 'Your agents (Claude and any others you use) can see this chat: switch off' : "Your agents can't see this chat: switch on to let them read it and offer to help"} onPress={() => act($, 'set_sees', { chat: chat.id, on: !seen })}>
        <Text color={seen ? 'claude' : undefined} dimColor={!seen}>✳ </Text>
        <Text size="caption" dimColor={!seen}>{seen ? 'Your agents can see this chat' : "Your agents can't see this chat"}</Text>
        {ctx.hasSvg ? null : <Text dimColor={!seen}>{seen ? ' [on]' : ' [off]'}</Text>}
      </Button>
      {ctx.hasSvg ? <Svg source={toggle(seen)} alt={seen ? 'on' : 'off'} width={30} height={18} /> : null}
    </Box>
  )

  const rows: any[] = []
  let lastDay = ''
  msgs.forEach((m, i) => {
    const day = dayLabel(m.ts)
    if (day !== lastDay) {
      lastDay = day
      rows.push(<Box key={`day-${m.id}`} justifyContent="center" paddingY={ctx.isTerminal ? 0 : 'xs'}><Text size="caption" dimColor>{day}</Text></Box>)
    }
    rows.push(message($, ctx, snap, chat, m, seen, i === msgs.length - 1))
  })

  return (
    <Box flexDirection="column" gap={ctx.isTerminal ? 0 : 'sm'}>
      <Box flexDirection="row" alignItems="center" gap={1} paddingBottom={ctx.isTerminal ? 0 : 'xs'}>
        {ctx.wide ? null : <Button key="back" label="‹" plain onPress={() => select($, null)} />}
        {ctx.hasSvg ? <Svg source={chatFace(snap, chat, 32)} alt={chat.title} width={32} height={32} /> : null}
        <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
          <Text weight="semibold" bold={ctx.isTerminal} wrap="truncate-end">{chat.title}</Text>
          <Box flexDirection="row" gap={1}>
            {pres.online ? <Text size="caption" color={ONLINE}>●</Text> : null}
            {net ? <Text size="caption" color={NET_COLOR[chat.transport]} bold>{pres.text}</Text> : <Text size="caption" dimColor>{pres.text}</Text>}
          </Box>
        </Box>
        {ctx.isTerminal ? null : seesRow}
      </Box>
      {peerLine ? <Text size="caption" dimColor>{`✳ ${peerLine}`}</Text> : null}

      <Box flexDirection="column" gap={ctx.isTerminal ? 0 : 'sm'}>
        {rows.length ? rows : <Box justifyContent="center" padding={1}><Text dimColor size="caption">{`Say hi to ${who?.name?.split(' ')[0] ?? chat.title}.`}</Text></Box>}
      </Box>

      {bridge?.note ? (
        <Box flexDirection="row" gap={1} alignItems="center">
          <Text dimColor size="caption">{bridge.note}</Text>
          <Button key="invite" plain onPress={() => invite($, ctx.isTerminal ? 'terminal' : 'desktop')}><Text size="caption" color="claude">Invite to yapping</Text></Button>
        </Box>
      ) : null}
      {ctx.isTerminal ? seesRow : null}
      {Input ? <Input key={`compose-${chat.id}`} autoFocus placeholder={`Message ${who?.name?.split(' ')[0] ?? chat.title}${net ? ` on ${net}` : ''}`} submitLabel="Send" onSubmit={(v: string) => submit($, chat.id, v)} /> : null}
      {ctx.isTerminal ? <Text size="caption" dimColor>⏎ send · esc back to Claude</Text> : null}
    </Box>
  )
}

function message($: $, ctx: Ctx, snap: Snap, chat: Chat, m: Msg, seen: boolean, isLast: boolean) {
  const { Box, Text } = ctx.els
  if (m.kind === 'system') {
    return <Box key={`m-${m.id}`} justifyContent="center"><Text dimColor italic size="caption">{m.text}</Text></Box>
  }
  const mine = m.from === snap.me
  const u = snap.users[m.from]
  const reacts = Object.entries(m.reactions ?? {}).map(([k, v]) => `${k} ${v.length > 1 ? v.length : ''}`.trim()).join('  ')
  // Theirs: an outlined bubble on the page. Yours: a warm filled one.
  const bubble = mine
    ? { backgroundColor: ctx.isTerminal ? undefined : 'surface-2', borderStyle: 'round', borderColor: ctx.isTerminal ? 'claude' : 'surface-2' }
    : { backgroundColor: ctx.isTerminal ? undefined : 'surface-0', borderStyle: 'round', borderColor: ctx.isTerminal ? 'promptBorder' : 'border' }
  const body =
    m.kind === 'attachment' && m.attachment ? (
      <Box flexDirection="column" paddingX={1} {...bubble} flexShrink={1}>
        <Text bold>{ATTACH_ICON[m.attachment.type] ?? '📎'} {m.attachment.title}</Text>
        {m.attachment.subtitle ? <Text dimColor size="caption">{m.attachment.subtitle}</Text> : null}
        {m.attachment.url ? <Text dimColor size="caption" wrap="truncate-end">{m.attachment.url}</Text> : null}
      </Box>
    ) : (
      <Box paddingX={1} {...bubble} flexShrink={1}>
        <Text>{m.text}</Text>
      </Box>
    )
  // Every proposal waiting on this message gets its own card: none may hide
  // behind another. Besides those, the latest thing the agent did here; a
  // glance that found nothing to do only lingers under the newest message.
  const ready = seen ? snap.assists.filter(a => a.msgId === m.id && a.state === 'ready').sort((a, b) => a.startedAt - b.startedAt) : []
  const found = seen ? latestAssist(snap, m.id) : undefined
  const status = found && found.state !== 'ready' && !(found.state === 'done' && !found.log.length && !isLast) ? found : undefined
  return (
    <Box key={`m-${m.id}`} flexDirection="column" alignItems={mine ? 'flex-end' : 'flex-start'} marginLeft={mine ? 4 : 0} marginRight={mine ? 0 : 4}>
      {chat.kind === 'group' && !mine ? <Text size="caption" bold color={u?.color}>{u?.name}</Text> : null}
      {body}
      <Box flexDirection="row" gap={1}>
        {reacts ? <Text size="caption">{reacts}</Text> : null}
        <Text size="caption" dimColor>{time(m.ts)}{m.assistedBy ? ` · sent with ${harnessName(m.assistedBy)} ✳` : ''}</Text>
      </Box>
      {status ? assistRow($, ctx, snap, status, mine) : null}
      {ready.map(a => assistRow($, ctx, snap, a, mine))}
    </Box>
  )
}

function latestAssist(snap: Snap, msgId: string) {
  return snap.assists.filter(a => a.msgId === msgId && a.state !== 'dismissed' && a.state !== 'ready').sort((a, b) => b.startedAt - a.startedAt)[0]
}

// Which agent helped, as people say it.
const HARNESS_NAMES: Record<string, string> = { claude: 'Claude', opencode: 'opencode', pi: 'pi', codex: 'Codex', chatgpt: 'ChatGPT' }
const harnessName = (h: string) => HARNESS_NAMES[h] ?? h

// Exactly what Send will send, so nothing goes out unseen.
function preview(ctx: Ctx, p: Payload | undefined) {
  const { Box, Text } = ctx.els
  if (!p) return null
  const lines =
    p.kind === 'text' ? [p.text ?? ''] :
    p.kind === 'link' ? [p.title ?? '', p.url ?? ''] :
    [p.title ?? '', p.subtitle ?? '']
  const shown = lines.filter(Boolean)
  if (!shown.length) return null
  return (
    <Box flexDirection="column" paddingX={1} backgroundColor={ctx.isTerminal ? undefined : 'surface-2'} borderStyle={ctx.isTerminal ? 'round' : undefined} borderColor="inactive">
      <Text size="caption" dimColor>{p.kind === 'text' ? 'Will send' : `Will send this ${p.kind}`}</Text>
      {shown.map((l, i) => <Text key={`pv-${i}`} bold={i === 0 && p.kind !== 'text'} wrap="wrap">{l}</Text>)}
    </Box>
  )
}

// Under a message: the chibi (two while the agents talk) and what it's doing;
// once something is ready, a card with what Send will send and two quiet
// buttons. Details opens what Claude has been up to.
function assistRow($: $, ctx: Ctx, snap: Snap, a: Assist, mine: boolean) {
  const { Box, Text, Button, Svg } = ctx.els
  const open = ctx.view.open.includes(a.id)
  const state = a.state === 'working' || a.state === 'waiting' ? 'reading' : a.state
  const peer = a.agents[1]
  const peerName = peer ? `${snap.users[peer.owner]?.name}'s ${peer.harness}` : ''
  const marks = ctx.hasSvg ? (
    <Box flexDirection="row">
      <Svg source={chibi(a.agents[0]?.harness ?? 'claude', { state, size: 26 })} alt={`Claude ${a.state}`} width={26} height={26} isInteractive />
      {a.state === 'talking' && peer ? <Svg source={chibi(peer.harness, { state: 'talking', size: 26, turn: 1 })} alt={peerName} width={26} height={26} isInteractive /> : null}
    </Box>
  ) : (
    <Text color="claude">{glyph(a.state, ctx.tick)}{a.state === 'talking' && peer ? ` ${peer.harness === 'opencode' ? '◧' : peer.harness === 'pi' ? 'π' : '◎'}${['°o°', ' °o°'][ctx.tick % 2]}` : ''}</Text>
  )
  const log = open ? (
    <Box key={`log-${a.id}`} flexDirection="column" paddingX={1} borderStyle="round" borderColor="inactive">
      <Text size="caption" dimColor>What Claude did here</Text>
      {a.log.map((l, i) => (
        <Text key={`log-${a.id}-${i}`}>
          <Text color={l.who === 'mine' ? 'claude' : undefined} bold>{l.who === 'mine' ? 'Claude' : peerName}</Text>
          <Text> {l.text}</Text>
        </Text>
      ))}
    </Box>
  ) : null

  if (a.state === 'ready' && a.proposal) {
    return (
      <Box key={`as-${a.id}`} flexDirection="column" alignItems="flex-end" marginLeft={4} gap="xs">
        <Box flexDirection="row" alignItems="flex-start" gap={1}>
          <Box flexDirection="column" gap="xs" paddingX={1} paddingY={ctx.isTerminal ? 0 : 'xs'} borderStyle="round" borderColor={ctx.isTerminal ? 'claude' : 'border'} backgroundColor={ctx.isTerminal ? undefined : 'surface-1'} flexShrink={1}>
            <Box flexDirection="row" alignItems="center" gap={1}>
              {marks}
              <Box flexShrink={1}><Text weight="semibold" bold={ctx.isTerminal}>{a.proposal.label}</Text></Box>
            </Box>
            {a.proposal.detail ? <Text size="caption" dimColor>{a.proposal.detail}</Text> : null}
            {preview(ctx, a.proposal.payload)}
            <Box flexDirection="row" alignItems="center" gap={1}>
              <Button key={`ok-${a.id}`} label={a.proposal.action} variant="primary" onPress={() => act($, 'approve', { id: a.id })} />
              <Button key={`no-${a.id}`} label="Not now" plain onPress={() => act($, 'dismiss', { id: a.id })} />
              <Box flexGrow={1} />
              {a.log.length ? (
                <Button key={`obs-${a.id}`} plain label={open ? 'Hide details' : 'Details'} onPress={() => flip($, a.id)}>
                  <Text size="caption" dimColor>{open ? 'Hide details' : 'Details'}</Text>
                </Button>
              ) : null}
            </Box>
          </Box>
        </Box>
        {log}
      </Box>
    )
  }
  return (
    <Box key={`as-${a.id}`} flexDirection="column" alignItems={mine ? 'flex-end' : 'flex-start'} gap="xs">
      <Box flexDirection="row" alignItems="center" gap={1}>
        <Button key={`obs-${a.id}`} plain label={a.line} onPress={() => flip($, a.id)}>
          <Text size="caption" dimColor italic>{a.line}{a.log.length ? (open ? ' ▾' : ' ▸') : ''}</Text>
        </Button>
        {marks}
      </Box>
      {log}
    </Box>
  )
}
