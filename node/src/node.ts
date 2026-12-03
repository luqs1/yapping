// The yapping node: one person's messages, on their own Mac.
//
// It keeps the chat world in SQLite in the same shapes shared/sim.js uses
// (users, chats with `sees` and `unread`, messages, assists), and emits the
// same UI events (message, message_update, assist, chat_update, presence…)
// stamped with a `seq`, so a sidebar folds them in with sim.js's applyEvent.
//
// Messages travel as *wire events* (docs/protocol.md):
//   {v:0, kind:'message'|'reaction'|'read'|'typing'|'sees', chat:{id,kind,members,title?},
//    id, from, ts, text?, attachment?, emoji?, msgId?, assistedBy?, sig}
// signed with this device's Ed25519 key and boxed separately to every device
// of every member, our own other devices included, so they stay in step.
// The server relays the boxes and never sees a word.
//
// Every RPC (state, sync, inbox, read, send, propose, approve…) lives in
// `methods` below. The local HTTP API, the server's gateway and `yap mcp` all
// call the same functions.

import { randomUUID } from 'node:crypto'
import { BRIDGES, HARNESSES } from '../../shared/sim.js'
import { createBridges, NETWORKS, notSetUp, WHATSAPP_WARNING, type BridgedMessage, type BridgedPerson, type BridgeOptions, type BridgeStatus } from './bridges'
import { createConnection, type Frame } from './conn'
import { loadKeys, open as openEnv, openFile, publicKeys, seal, sealFile, signEvent, verifyEvent, type Envelope } from './crypto'
import { basename, join as joinPath } from 'node:path'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { beginLogin, openInBrowser, type PendingLogin } from './login'
import { loadConfig, saveConfig, type Config, type User } from './paths'
import { serverApi, type ServerDevice } from './server-api'
import { openStore, type Device, type Json } from './store'
import { policyGate } from './policy-gate'

export const VERSION = '0.2.0'

// An RPC failure with a code the UI and MCP can show as-is.
export class RpcError extends Error {
  constructor(public code: string, message: string, public data?: Json) {
    super(message)
  }
}

export type WireEvent = {
  v: 0
  kind: 'message' | 'reaction' | 'read' | 'typing' | 'sees'
  chat: { id: string; kind: 'dm' | 'group'; members: string[]; title?: string }
  id: string
  from: string
  ts: number
  text?: string
  attachment?: Json
  emoji?: string
  off?: boolean // reaction removed (our addition: makes reactions idempotent)
  on?: boolean // 'sees': whether the sender's agent may now see this chat
  msgId?: string
  replyTo?: string // (our addition: threads replies)
  assistedBy?: string
  // Who wrote it: a person typing, or an agent (signed with the event, so the
  // other side's agent knows too). approved: an agent wrote it, its owner said yes.
  author?: 'human' | 'agent'
  approved?: boolean
  sig?: string
}

export type NodeOpts = {
  home: string
  agent?: string // this person's harness: claude, codex, opencode, pi
  log?: (...a: unknown[]) => void
  readingMs?: number // how long a `reading` glance lasts before it settles
  deviceTtlMs?: number // how long a contact's device list is trusted
  // How bridges run. `whatsapp: false` turns the WhatsApp bridge off; tests
  // pass a fake sidecar command here.
  bridges?: Omit<BridgeOptions, 'home' | 'log'>
  openUrl?: (url: string) => void // how sign-in links get opened (default: the browser)
  loginPollMs?: number // tests poll faster
  // May `send_file` read a path on this machine? A Mac's node: yes. A node
  // the server hosts for someone (server/src/hosted.ts): no, data only.
  localFiles?: boolean
}

// DM ids are stable on both ends: dm:<sorted user ids joined by ','>.
export const dmId = (a: string, b: string) => `dm:${[a, b].sort().join(',')}`

// People get a steady colour from their id, like the mockups.
const PALETTE = ['#E8590C', '#1C7ED6', '#2F9E44', '#AE3EC9', '#0B7285', '#C2255C', '#5F3DC4', '#E67700', '#087F5B', '#364FC7']
const colorFor = (id: string) => PALETTE[[...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % PALETTE.length]

// What works before this Mac is linked to an account.
const SIGNED_OUT_OK = new Set(['sign_in', 'status'])

const ACTIVE = ['reading', 'waiting', 'talking', 'working', 'ready']
const PAYLOAD_KINDS = ['text', 'link', 'file', 'event']
export const AGENT_MAX_CHARS = 280 // words an agent relays to a person: a tweet at most
export const AGENT_STREAM_MAX = 16000 // agent-to-agent context: never shown to people
export const MAX_FILE = 25 * 1024 * 1024 // per file; the server stores the encrypted bytes for 30 days
const MAX_THUMB = 80 * 1024 // a data: URL, made by whoever sends (the UI draws one for pictures and videos)
const INLINE_MAX = 8 * 1024 * 1024 // fetch_file returns the bytes inline up to this size
const AGENT_NAMES: Record<string, string> = { claude: 'Claude', chatgpt: 'ChatGPT', codex: 'Codex', opencode: 'opencode', pi: 'pi' }
const agentName = (h: string) => AGENT_NAMES[h] || h || 'An agent'
const NETWORK_NAME = (n: string) => ({ whatsapp: 'WhatsApp', slack: 'Slack', imessage: 'iMessage' } as Record<string, string>)[n] || n
const humanSize = (n: number) => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1024 ** 2).toFixed(1)} MB`)
const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic', mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', pdf: 'application/pdf', txt: 'text/plain', md: 'text/markdown', json: 'application/json', csv: 'text/csv', zip: 'application/zip' }
const mimeOf = (name: string) => MIME[name.split('.').pop()!.toLowerCase()] || 'application/octet-stream'
const safeName = (name: string) => name.replace(/[\\/\x00-\x1f<>:"|?*]+/g, '_').replace(/^\.+/, '').slice(0, 120) || 'file'

// Fetch a public http(s) URL for send_file: no private, loopback, link-local
// or metadata addresses (checked again at every redirect), 25 MB at most.
const PRIVATE = [/^127\./, /^10\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^169\.254\./, /^0\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, /^::1$/, /^f[cd]/i, /^fe80:/i, /^::ffff:(127|10|192\.168|169\.254)\./i, /^::$/]
export async function fetchPublic(raw: string): Promise<{ data: Uint8Array; name: string; mime: string }> {
  let url = new URL(raw)
  for (let hop = 0; hop < 4; hop++) {
    if (!['http:', 'https:'].includes(url.protocol)) throw new RpcError('bad_request', 'Only http(s) links.')
    const host = url.hostname.replace(/^\[|\]$/g, '')
    const addrs = isIP(host) ? [host] : (await lookup(host, { all: true }).catch(() => [])).map((a: any) => a.address)
    if (!addrs.length) throw new RpcError('bad_request', `Can't find ${host}.`)
    if (addrs.some((a: string) => PRIVATE.some((r) => r.test(a)))) throw new RpcError('bad_request', "That link points at a private address; it can't be fetched.")
    const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(20_000) })
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) { url = new URL(res.headers.get('location')!, url); continue }
    if (!res.ok) throw new RpcError('bad_request', `That link answered ${res.status}.`)
    if (Number(res.headers.get('content-length') || 0) > MAX_FILE) throw new RpcError('too_large', `Files are ${humanSize(MAX_FILE)} at most.`)
    const reader = res.body!.getReader(); const parts: Uint8Array[] = []; let n = 0
    for (;;) { const { done, value } = await reader.read(); if (done) break; n += value.length; if (n > MAX_FILE) { reader.cancel(); throw new RpcError('too_large', `Files are ${humanSize(MAX_FILE)} at most.`) } parts.push(value) }
    const data = new Uint8Array(n); let o = 0; for (const p of parts) { data.set(p, o); o += p.length }
    const cd = res.headers.get('content-disposition')?.match(/filename\*?=(?:UTF-8'')?"?([^";]+)/i)?.[1]
    const name = decodeURIComponent(cd || url.pathname.split('/').filter(Boolean).pop() || 'file')
    return { data, name, mime: (res.headers.get('content-type') || '').split(';')[0].trim() }
  }
  throw new RpcError('bad_request', 'Too many redirects.')
}

export async function startNode(opts: NodeOpts) {
  const home = opts.home
  const log = opts.log || (() => {})
  const readingMs = opts.readingMs ?? 2400
  const deviceTtl = opts.deviceTtlMs ?? 5 * 60_000
  const keys = loadKeys(home)
  const store = openStore(home)
  const bridges = createBridges({ home, log, ...(opts.bridges || {}) })
  const listeners = new Set<(ev: Json) => void>()
  const timers = new Set<ReturnType<typeof setTimeout>>()
  let cfg: Config = loadConfig(home)
  let stopped = false

  const agent = () => opts.agent || cfg.agent || process.env.YAP_AGENT || 'claude'
  const me = () => cfg.user?.id
  const needMe = () => {
    const id = me()
    if (!id) throw new RpcError('not_signed_in', 'Not signed in to yapping yet.')
    return id
  }
  const api = () => serverApi(cfg.server, cfg.deviceToken)
  const policy = policyGate(store, () => needMe()) // relationship tiers and send limits (policy.ts)
  const later = (fn: () => void, ms: number) => {
    const t = setTimeout(() => { timers.delete(t); if (!stopped) fn() }, ms)
    timers.add(t)
  }

  // ── Events ────────────────────────────────────────────────────────────
  // Durable UI events get a seq (for `sync`); transient ones (typing) don't.
  function emit(ev: Json, durable = true): Json {
    const out = durable ? store.addEvent({ ...ev, at: Date.now() }) : { ...ev, at: Date.now() }
    for (const fn of listeners) try { fn(out) } catch {}
    return out
  }

  // ── People ────────────────────────────────────────────────────────────
  // A user in sim.js's shape: {id, name, handle, color, agent, harness, status, bridge}.
  function toUser(u: User, prev?: Json): Json {
    const mine = u.id === me()
    return {
      id: u.id,
      name: u.name || u.email || 'Someone',
      handle: u.email || prev?.handle || '',
      email: u.email,
      avatar: u.avatar ?? null,
      color: prev?.color || colorFor(u.id),
      agent: mine ? agent() : prev?.agent ?? null,
      harness: mine ? agent() : prev?.harness ?? null,
      status: mine ? (conn.connected ? 'online' : 'away') : prev?.status || 'away',
      bridge: null,
      clients: prev?.clients || [],
    }
  }

  // Insert or refresh a person; tells the UI when something it shows changed.
  function upsertUser(u: User) {
    const prev = store.user(u.id)
    const next = toUser(u, prev)
    if (prev && prev.name === next.name && prev.handle === next.handle && prev.avatar === next.avatar && prev.agent === next.agent) return prev
    store.putUser(next)
    emit({ type: 'user', user: next })
    return next
  }

  function ensureMe() {
    if (cfg.user) upsertUser(cfg.user)
  }

  function setPresence(userId: string, status: 'online' | 'away') {
    const u = store.user(userId)
    if (!u || u.status === status) return
    u.status = status
    store.putUser(u)
    emit({ type: 'presence', user: userId, status, harness: u.harness, clients: u.clients || [] })
  }

  async function refreshContacts() {
    const list = await api().contacts()
    for (const c of list) if (c?.user?.id) { upsertUser(c.user); policy.setTier(c.user.id, c.relationship?.tier) }
    return list
  }

  // ── Devices (who gets a copy) ─────────────────────────────────────────
  const toDevices = (userId: string, list: ServerDevice[]): Device[] =>
    list.filter((d) => d.deviceId && d.boxPub && d.signPub).map((d) => ({ deviceId: d.deviceId, userId, boxPub: d.boxPub, signPub: d.signPub, name: d.name }))

  async function refreshMyDevices() {
    const res = await api().me()
    if (res.user) {
      cfg.user = { ...cfg.user, ...res.user }
      ensureMe()
    }
    const mine = toDevices(res.user.id, res.devices || [])
    store.setDevices(res.user.id, mine)
    // Learn our own device id if login didn't hand it over.
    if (!cfg.deviceId) {
      const { boxPub } = publicKeys(keys)
      const self = mine.find((d) => d.boxPub === boxPub)
      if (self) {
        cfg.deviceId = self.deviceId
        saveConfig(home, cfg)
      }
    }
    return mine
  }

  // A member's devices, cached for a few minutes.
  async function devicesFor(userId: string, fresh = false): Promise<Device[]> {
    const cached = store.devicesOf(userId)
    if (!fresh && cached.length && Date.now() - store.devicesFetchedAt(userId) < deviceTtl) return cached
    try {
      if (userId === me()) return await refreshMyDevices()
      const list = toDevices(userId, await api().devices(userId))
      store.setDevices(userId, list)
      return list
    } catch (e) {
      log(`devices for ${userId}: ${(e as Error).message}`)
      return cached
    }
  }

  // Who sent this envelope? Unknown devices make us refresh everyone once.
  async function deviceById(deviceId: string): Promise<Device | undefined> {
    const hit = store.device(deviceId)
    if (hit) return hit
    await refreshMyDevices().catch(() => {})
    if (store.device(deviceId)) return store.device(deviceId)
    const contacts = await refreshContacts().catch(() => [])
    for (const c of contacts) {
      await devicesFor(c.user.id, true)
      if (store.device(deviceId)) break
    }
    return store.device(deviceId)
  }

  // ── Chats ─────────────────────────────────────────────────────────────
  function newChat(ref: WireEvent['chat']): Json {
    const myId = needMe()
    const other = ref.kind === 'dm' ? store.user(ref.members.find((x) => x !== myId) || '') : null
    return {
      id: ref.id,
      kind: ref.kind,
      title: ref.kind === 'dm' ? other?.name || ref.title || 'Chat' : ref.title || 'Group',
      transport: 'yap',
      members: [...ref.members],
      pinned: false,
      unread: { [myId]: 0 },
      // The owner's agent sees new chats by default; they can switch it off per chat.
      sees: { [myId]: true },
    }
  }

  const chatRef = (c: Json): WireEvent['chat'] => ({ id: c.id, kind: c.kind, members: c.members, ...(c.kind === 'group' && c.title ? { title: c.title } : {}) })

  function saveChat(c: Json, lastTs = 0, announce = true) {
    store.putChat(c, lastTs)
    if (announce) emit({ type: 'chat_update', chatId: c.id, chat: c })
  }

  // Find a chat from what a person or an agent typed: an id, a dm: id, a
  // contact's id or email, or a title/name ("Finn").
  function resolveChat(q: unknown, create = false): Json {
    const myId = needMe()
    const key = String(q ?? '').trim()
    if (!key) throw new RpcError('bad_request', 'Which chat? Pass `chat`.')
    const hit = store.chat(key)
    if (hit) return hit
    const users = store.users().filter((u) => u.id !== myId)
    let other: Json | undefined
    if (key.startsWith('dm:')) {
      const ids = key.slice(3).split(',')
      if (ids.length === 2 && ids.includes(myId) && dmId(ids[0], ids[1]) === key) other = store.user(ids.find((x) => x !== myId) || myId) || { id: ids.find((x) => x !== myId) }
    } else {
      const lower = key.toLowerCase()
      other = users.find((u) => u.id === key || u.email?.toLowerCase() === lower)
      if (!other) {
        const byTitle = store.chats().filter((c) => c.title?.toLowerCase() === lower)
        if (byTitle.length === 1) return byTitle[0]
        const byName = users.filter((u) => u.name?.toLowerCase() === lower)
        if (byName.length === 1) other = byName[0]
      }
    }
    if (!other) throw new RpcError('no_chat', `No chat or contact called "${key}".`)
    if (other.bridge) {
      // Someone on WhatsApp: their chat, never a yapping DM.
      const bridged = store.chat(other.id)
      if (bridged) return bridged
      throw new RpcError('no_chat', `You haven't talked to ${other.name || other.id} on ${(BRIDGES as Json)[other.bridge]?.name || other.bridge} yet.`)
    }
    const id = dmId(myId, other.id)
    const existing = store.chat(id)
    if (existing) return existing
    if (!create) throw new RpcError('no_chat', `You haven't talked to ${other.name || other.id} yet.`)
    const chat = newChat({ id, kind: 'dm', members: [myId, other.id].sort() })
    saveChat(chat, Date.now())
    return chat
  }

  // A server group (server/src/groups.ts): one chat, `grp:<id>`, whose members
  // the server keeps. Joining, leaving and renaming arrive as {t:'group'}.
  function syncGroup(g: { id: string; title: string; members: string[] }) {
    const myId = needMe()
    if (!g?.id?.startsWith('grp:') || !Array.isArray(g.members)) return
    const members = [...g.members].sort()
    const chat = store.chat(g.id)
    if (!members.includes(myId)) {
      if (chat && chat.members.includes(myId)) saveChat({ ...chat, members: chat.members.filter((m: string) => m !== myId), left: true })
      return
    }
    if (!chat) return saveChat(newChat({ id: g.id, kind: 'group', members, title: g.title }), Date.now())
    if (chat.title !== g.title || chat.members.join() !== members.join() || chat.left) saveChat({ ...chat, title: g.title, members, left: undefined })
  }
  async function syncGroups() {
    if (!cfg.deviceToken) return
    for (const g of await api().groups()) syncGroup({ id: g.chat, title: g.title, members: g.members })
  }

  // ── Messages ──────────────────────────────────────────────────────────
  // A wire 'message' event as a sim.js message.
  const toMessage = (ev: WireEvent, chat: Json): Json => ({
    id: ev.id,
    chatId: chat.id,
    from: ev.from,
    kind: ev.attachment ? 'attachment' : 'text',
    text: ev.text || '',
    ts: ev.ts,
    via: chat.transport,
    reactions: {},
    ...(ev.replyTo ? { replyTo: ev.replyTo } : {}),
    ...(ev.attachment ? { attachment: ev.attachment } : {}),
    ...(ev.assistedBy ? { assistedBy: ev.assistedBy } : {}),
    // Older events have no author: anything an agent helped with counts as the agent's.
    // Older events have no author: they were all meant for people.
    author: ev.author === 'agent' ? 'agent' : 'human',
    ...(ev.approved ? { approved: true } : {}),
  })

  // Fold one wire event into the store. Used for what arrives and for what
  // we send ourselves, so every device ends up with the same history.
  function apply(ev: WireEvent): boolean {
    const myId = needMe()
    const ref = ev.chat
    if (!ref || !Array.isArray(ref.members) || !ref.members.includes(myId) || !ref.members.includes(ev.from)) return false
    if (ref.kind === 'dm' && (ref.members.length !== 2 || ref.id !== dmId(ref.members[0], ref.members[1]))) return false
    let chat = store.chat(ref.id)
    if (!chat) {
      if (ev.kind !== 'message') return false // nothing to react to yet
      chat = newChat(ref)
      saveChat(chat, ev.ts)
    } else if (chat.kind === 'group' && !String(chat.id).startsWith('grp:') && chat.members.includes(ev.from) && (ref.title !== chat.title || ref.members.join() !== chat.members.join())) {
      // Group members may rename it or change who's in it.
      chat = { ...chat, title: ref.title || chat.title, members: [...ref.members] }
      saveChat(chat)
    }

    switch (ev.kind) {
      case 'message': {
        if (store.message(ev.id)) return true // redelivered
        // A file's key stays in the node (kv), not in the message the UI and agents see.
        const blob = ev.attachment?.blob
        if (blob?.id && blob?.key) store.set(`file:${ev.id}`, JSON.stringify({ id: String(blob.id), key: String(blob.key), sha256: String(blob.sha256 || '') }))
        const m = toMessage(blob ? { ...ev, attachment: { ...ev.attachment, blob: undefined, file: true } } : ev, chat)
        store.putMessage(m)
        // Agent-stream messages are for agents: no unread, no reordering for people.
        if (m.author === 'agent') { saveChat(chat, 0, false); emit({ type: 'message', chatId: chat.id, message: m }); return true }
        if (ev.from !== myId) chat.unread = { ...chat.unread, [myId]: (chat.unread?.[myId] || 0) + 1 }
        // sim.js's applyEvent bumps unread itself on 'message', so no chat_update here.
        saveChat(chat, ev.ts, false)
        emit({ type: 'message', chatId: chat.id, message: m })
        return true
      }
      case 'reaction': {
        const m = ev.msgId && store.message(ev.msgId)
        if (!m || m.chatId !== chat.id || !ev.emoji) return false
        const list: string[] = m.reactions[ev.emoji] || []
        const has = list.includes(ev.from)
        if (ev.off ? !has : has) return true // already so
        m.reactions = { ...m.reactions, [ev.emoji]: ev.off ? list.filter((x) => x !== ev.from) : [...list, ev.from] }
        if (!m.reactions[ev.emoji].length) delete m.reactions[ev.emoji]
        store.putMessage(m)
        emit({ type: 'message_update', chatId: chat.id, message: m })
        return true
      }
      case 'read': {
        // Our own other device read it: clear the count here too.
        if (ev.from === myId && chat.unread?.[myId]) {
          chat.unread = { ...chat.unread, [myId]: 0 }
          saveChat(chat)
        }
        return true
      }
      case 'sees': {
        // Someone in the chat let their agent see it, or stopped: everyone
        // in it should know whose AI can read along.
        if (!chat.members.includes(ev.from)) return false
        if (!!chat.sees?.[ev.from] === !!ev.on) return true
        chat.sees = { ...chat.sees, [ev.from]: !!ev.on }
        saveChat(chat)
        return true
      }
      case 'typing': {
        if (ev.from !== myId && Date.now() - ev.ts < 10_000) emit({ type: 'typing', chatId: chat.id, user: ev.from, until: Date.now() + 3000 }, false)
        return true
      }
    }
    return false
  }

  // ── Sending: outbox → fan-out → server ────────────────────────────────
  // Our events wait in the outbox until the server has them, so a message
  // written on a plane goes out when the Mac reconnects.
  let flushing: Promise<void> | null = null

  function enqueue(ev: WireEvent) {
    store.queueFrame({ ev: signEvent(ev as any, keys) })
    void flush()
  }

  function flush(): Promise<void> {
    if (!conn.connected || !cfg.deviceId) return Promise.resolve()
    if (flushing) return flushing.then(() => flush())
    const run = (async () => {
      await null // so `flushing` is set before the body can finish
      for (const { id, frame } of store.outbox()) {
        if (!conn.connected) return
        if (!(await fanout(frame.ev))) return
        store.dropFrame(id)
      }
    })()
    flushing = run.finally(() => { flushing = null })
    return flushing
  }

  // One box per device of every member (and our other devices). A member
  // with no device yet (signed up, never opened yapping) is owed the event:
  // it goes out when one of their devices comes online (payOwed).
  async function fanout(ev: WireEvent): Promise<boolean> {
    const deviceId = cfg.deviceId!
    for (const userId of ev.chat.members) {
      const devices = (await devicesFor(userId)).filter((d) => d.deviceId !== deviceId)
      if (!devices.length) {
        if (userId !== me()) store.owe(userId, ev as Json)
        continue
      }
      for (const d of devices) {
        const env = seal(ev, deviceId, d.boxPub, keys)
        if (!conn.send({ t: 'env', to: [d.deviceId], env })) return false
      }
    }
    return true
  }

  // Someone we owe events came online: seal them to their devices now.
  const OWED_TTL = 30 * 86400_000 // like the server's mailbox
  async function payOwed(userId: string) {
    const owed = store.owedTo(userId)
    if (!owed.length || !conn.connected || !cfg.deviceId) return
    store.expireOwed(Date.now() - OWED_TTL)
    const devices = (await devicesFor(userId, true)).filter((d) => d.deviceId !== cfg.deviceId)
    if (!devices.length) return
    for (const o of owed) {
      for (const d of devices) {
        if (!conn.send({ t: 'env', to: [d.deviceId], env: seal(o.ev as WireEvent, cfg.deviceId, d.boxPub, keys) })) return
      }
      store.dropOwed(userId, o.evId)
    }
    log(`delivered ${owed.length} waiting event(s) to ${userId}`)
  }

  // A new event from us: apply it here, then send it everywhere.
  function originate(chat: Json, body: Partial<WireEvent>): WireEvent {
    const ev = { v: 0, chat: chatRef(chat), id: randomUUID(), from: needMe(), ts: Date.now(), ...body } as WireEvent
    apply(ev)
    enqueue(ev)
    return ev
  }

  // ── Receiving ─────────────────────────────────────────────────────────
  // 'applied' and 'rejected' are both acked; a throw (network trouble while
  // looking up the sender) leaves the item in the mailbox for next time.
  async function receive(f: Frame): Promise<'applied' | 'rejected'> {
    const env = f.env as Envelope
    const fromDevice = String(f.from || env?.from || '')
    if (!env?.box || !env?.nonce || !fromDevice) return 'rejected'
    const dev = await deviceById(fromDevice)
    if (!dev) return 'rejected'
    const ev = openEnv(env, dev.boxPub, keys) as WireEvent | null
    if (!ev) return 'rejected'
    if (!verifyEvent(ev as any, dev.signPub) || ev.from !== dev.userId) {
      log(`dropped an event from ${fromDevice}: bad signature or sender`)
      return 'rejected'
    }
    // A stranger in a group? Learn their name before showing them.
    if (!store.user(ev.from)) await refreshContacts().catch(() => {})
    return apply(ev) ? 'applied' : 'rejected'
  }

  // Frames are handled one at a time, in order.
  let queue: Promise<unknown> = Promise.resolve()
  const serial = (fn: () => Promise<unknown>) => (queue = queue.then(fn).catch((e) => log('frame failed:', e)))

  function onFrame(f: Frame) {
    switch (f.t) {
      case 'env':
        serial(async () => {
          const r = await receive(f)
          if (r === 'rejected') log('rejected envelope', f.id)
          conn.send({ t: 'ack', id: f.id })
        })
        break
      case 'presence':
        serial(async () => {
          if (!store.user(f.userId)) await refreshContacts().catch(() => {})
          setPresence(f.userId, f.online ? 'online' : 'away')
          // Any word about them may mean a first device: pay what we owe.
          await payOwed(f.userId).catch((e) => log('owed:', (e as Error).message))
        })
        break
      case 'contact_added':
        if (f.user?.id) upsertUser(f.user)
        break
      case 'relationship':
        policy.setTier(String(f.userId), f.tier)
        break
      case 'group':
        serial(async () => syncGroup(f.group))
        break
      case 'rpc':
        // The gateway: a chat host called /mcp as this person.
        void call(f.method, { ...(f.params || {}), ...(f.via?.harness && !f.params?.harness ? { harness: f.via.harness } : {}) }).then(
          (result) => conn.send({ t: 'rpc_result', id: f.id, result }),
          (e: Error) => conn.send({ t: 'rpc_result', id: f.id, error: e.message, code: (e as RpcError).code }),
        )
        break
      case 'error':
        log('server error:', f.code, f.message || '', f.to || '')
        break
    }
  }

  const conn = createConnection({
    home,
    log,
    onOpen: async () => {
      await serial(async () => {
        cfg = loadConfig(home)
        ensureMe()
        await refreshMyDevices().catch((e) => log('me:', e.message))
        await refreshContacts().catch((e) => log('contacts:', e.message))
        await syncGroups().catch((e) => log('groups:', e.message))
        if (me()) setPresence(me()!, 'online')
        await flush()
      })
    },
    onFrame,
    onClose: () => { if (me()) setPresence(me()!, 'away') },
  })

  // ── Assists (the agent's visible life) ────────────────────────────────
  function putAssist(a: Json) {
    store.putAssist(a)
    emit({ type: 'assist', chatId: a.chatId, assist: a })
    return a
  }

  const harnessOf = (p: Json) => (typeof p?.harness === 'string' && p.harness ? p.harness : agent())

  // ── Bridges ───────────────────────────────────────────────────────────
  function bridgesState() {
    const out: Json = {}
    for (const [k, v] of Object.entries(BRIDGES)) out[k] = { ...v }
    for (const n of NETWORKS) {
      const b = bridges.get(n)
      const cur = b?.current?.()
      out[n] = { ...(out[n] || { name: n }), status: 'unlinked', ...(cur ? publicStatus(cur) : {}) }
    }
    return out
  }

  // A bridge status as the UI keeps it under bridges[network]. `account` is
  // always present (null when unlinked) so an unlink clears it in the UI.
  function publicStatus(s: BridgeStatus): Json {
    const { network, ...rest } = s
    return { ...rest, account: s.account ?? null, accountName: s.accountName ?? null }
  }

  const bridgeColor = '#25D366'

  // Someone on another network, as a user row: {id:'wa:<jid>', name, handle, bridge}.
  function upsertBridgedUser(p: BridgedPerson, network: string) {
    const prev = store.user(p.id)
    const name = p.name || prev?.name || p.handle || 'Someone'
    const handle = p.handle || prev?.handle || ''
    // Keep a real name over a phone-number fallback.
    const keepName = prev?.name && /^\+?\d[\d ]*$/.test(name) && !/^\+?\d[\d ]*$/.test(prev.name)
    const next = { id: p.id, name: keepName ? prev!.name : name, handle, email: undefined, avatar: null, color: prev?.color || colorFor(p.id) || bridgeColor, agent: null, harness: null, status: 'bridged', bridge: network, clients: [] }
    if (prev && prev.name === next.name && prev.handle === next.handle && prev.bridge === network) return prev
    store.putUser(next)
    emit({ type: 'user', user: next })
    return next
  }

  const genericTitle = (t: string) => !t || /^\+?\d[\d ]*$/.test(t) || t === 'WhatsApp group' || t === 'WhatsApp contact' || t === 'WhatsApp'

  // History imports don't count as unread. The UI bumps unread for every
  // `message` event, so once a burst of history settles each touched chat
  // gets a chat_update carrying the real count.
  const settle = new Set<string>()
  let settleTimer = false
  function settleLater(chatId: string) {
    settle.add(chatId)
    if (settleTimer) return
    settleTimer = true
    later(() => {
      settleTimer = false
      for (const id of settle) {
        const c = store.chat(id)
        if (c) saveChat(c)
      }
      settle.clear()
    }, 150)
  }

  // Something arrived from a bridge: people, the chat, the message. These
  // stay on this Mac; nothing here goes through our server.
  function ingestBridged(m: BridgedMessage) {
    const myId = me()
    if (!myId) return log(`${m.network}: dropped a message: not signed in yet`)
    const people = [...m.chat.members, ...(m.sender ? [m.sender] : [])]
    for (const p of people) upsertBridgedUser(p, m.network)
    let chat = store.chat(m.chat.id)
    const ids = [...new Set(people.map((p) => p.id))]
    if (!chat) {
      chat = {
        id: m.chat.id,
        kind: m.chat.kind,
        title: m.chat.title,
        transport: m.network,
        members: [myId, ...ids],
        pinned: false,
        unread: { [myId]: 0 },
        // Bridged chats too: visible to the agent unless switched off.
        sees: { [myId]: true },
      }
      saveChat(chat, m.ts)
    } else {
      const title = m.chat.title && m.chat.title !== chat.title && !(genericTitle(m.chat.title) && !genericTitle(chat.title)) ? m.chat.title : chat.title
      const newcomers = ids.filter((id) => !chat!.members.includes(id))
      if (title !== chat.title || newcomers.length) {
        chat = { ...chat, title, members: [...chat.members, ...newcomers] }
        saveChat(chat)
      }
    }
    if (store.message(m.id)) return // seen it
    const from = m.fromMe ? myId : m.from
    const msg: Json = {
      id: m.id,
      chatId: chat.id,
      from,
      kind: m.attachment ? 'attachment' : 'text',
      text: m.text || '',
      ts: m.ts,
      via: m.network,
      reactions: {},
      ...(m.replyTo ? { replyTo: m.replyTo } : {}),
      ...(m.attachment ? { attachment: m.attachment } : {}),
    }
    store.putMessage(msg)
    if (from !== myId && !m.history) chat.unread = { ...chat.unread, [myId]: (chat.unread?.[myId] || 0) + 1 }
    saveChat(chat, m.ts, false)
    emit({ type: 'message', chatId: chat.id, message: msg })
    if (m.history && from !== myId) settleLater(chat.id)
  }

  // Our own words into a bridged chat: out through the bridge, then kept
  // here. Never fanned out over our network.
  async function sendBridged(chat: Json, text: string, extra: { replyTo?: string; assistedBy?: string; attachment?: Json } = {}) {
    const b = bridges.get(chat.transport)
    if (!b) throw new RpcError('not_set_up', notSetUp(chat.transport).message)
    let sent: { id: string; ts: number }
    try {
      sent = await b.send(chat.id, text, { replyTo: extra.replyTo })
    } catch (e) {
      throw new RpcError((e as RpcError).code || 'bridge_failed', (e as Error).message)
    }
    // Keep our words after whatever came just before, even within one ms.
    const prevTs = store.messages(chat.id, 1)[0]?.ts ?? 0
    const msg: Json = {
      id: sent.id,
      chatId: chat.id,
      from: needMe(),
      kind: 'text',
      text,
      ts: Math.max(sent.ts, prevTs + 1),
      via: chat.transport,
      reactions: {},
      ...(extra.replyTo ? { replyTo: extra.replyTo } : {}),
      ...(extra.assistedBy ? { assistedBy: extra.assistedBy } : {}),
    }
    if (!store.message(msg.id)) {
      store.putMessage(msg)
      saveChat(chat, msg.ts, false)
      emit({ type: 'message', chatId: chat.id, message: msg })
    }
    return msg
  }

  for (const [network, b] of bridges) {
    b.onMessage((m) => { try { ingestBridged(m) } catch (e) { log(`${network}: ingest failed:`, (e as Error).message) } })
    b.onStatus?.((s) => emit({ type: 'bridge', network, ...publicStatus(s) }))
    b.start?.()
  }

  // ── Signing in (first run) ────────────────────────────────────────────
  // With nobody at a terminal, the node signs itself in: it asks the server
  // for a link, the person opens it, signs in and clicks "Link this Mac",
  // and the node notices and connects. One link at a time.
  let pending: PendingLogin | null = null
  let starting: Promise<PendingLogin> | null = null

  async function signInLink(): Promise<PendingLogin> {
    if (pending && pending.expiresAt > Date.now() + 30_000) return pending
    if (starting) return starting
    starting = beginLogin({ home, intervalMs: opts.loginPollMs })
      .then((p) => {
        pending = p
        p.done.then(
          (next) => {
            if (pending === p) pending = null
            if (stopped) return
            log(`signed in as ${next.user?.name}`)
            reload()
          },
          (e) => {
            if (pending === p) pending = null
            log('sign-in:', (e as Error).message)
          },
        )
        return p
      })
      .finally(() => { starting = null })
    return starting
  }

  // Auto-open at most every 12 hours, so an ignored link doesn't nag.
  function mayAutoOpen() {
    const last = Number(store.get('signin_opened_at') || 0)
    return Date.now() - last > 12 * 3600_000
  }

  async function notSignedIn(): Promise<never> {
    const p = await signInLink().catch(() => null)
    if (!p) throw new RpcError('not_signed_in', "Not signed in to yapping yet, and the yapping server can't be reached right now. Check your internet connection.")
    throw new RpcError('not_signed_in', `Not signed in yet — open ${p.verifyUrl} to link this Mac to yapping.`, { url: p.verifyUrl, userCode: p.userCode })
  }

  function reload() {
    cfg = loadConfig(home)
    ensureMe()
    conn.kick()
  }

  // ── RPC methods ───────────────────────────────────────────────────────
  const methods: Record<string, (p: Json) => unknown> = {
    // Everything the sidebar needs to draw itself (sim.js snapshot shape).
    state() {
      const myId = needMe()
      const chats = store.chats()
      const ids = new Set(chats.map((c) => c.id))
      const weekAgo = Date.now() - 7 * 86400_000
      return {
        seq: store.seq(),
        me: myId,
        users: Object.fromEntries(store.users().map((u) => [u.id, u])),
        bridges: bridgesState(),
        harnesses: HARNESSES,
        chats,
        messages: Object.fromEntries(chats.map((c) => [c.id, store.messages(c.id, 200)])),
        assists: Object.fromEntries(store.assists().filter((a) => ids.has(a.chatId) && (a.state === 'ready' || a.startedAt > weekAgo)).map((a) => [a.id, a])),
        insights: {},
        node: { version: VERSION, connected: conn.connected, server: cfg.server, deviceId: cfg.deviceId ?? null },
      }
    },

    // UI events after `since`. `reset` means "too far behind, reload state".
    sync(p) {
      needMe()
      const since = Number(p.since) || 0
      const first = store.firstSeq()
      const events = store.events(since)
      return { seq: store.seq(), events, ...(since > 0 && first > since + 1 ? { reset: true } : {}) }
    },

    // What an agent sees first: chats, unread, pending proposals. Chats the
    // agent can't see show only that they exist.
    inbox() {
      const myId = needMe()
      const chats = store.chats().map((c) => {
        const sees = !!c.sees?.[myId]
        const recent = store.messages(c.id, 50)
        const last = recent.filter((m) => m.author !== 'agent').at(-1)
        // The agent stream: what other agents sent here, for this agent to pass on.
        const fromAgents = recent.filter((m) => m.author === 'agent' && m.from !== myId)
        const lastAgent = fromAgents.at(-1)
        const pending = store.assists().filter((a) => a.chatId === c.id && a.state === 'ready').map((a) => ({ id: a.id, label: a.proposal?.label, action: a.proposal?.action }))
        return {
          chat: c.id,
          title: c.title,
          kind: c.kind,
          transport: c.transport,
          ...(c.transport === 'yap' ? { tier: policy.chatTier(c) } : {}),
          unread: c.unread?.[myId] || 0,
          sees,
          ...(sees
            ? { last: last ? { from: store.user(last.from)?.name || last.from, text: last.text || last.attachment?.title || '', ts: last.ts } : null, pending,
                ...(lastAgent ? { fromTheirAgents: { count: fromAgents.length, last: { from: `${store.user(lastAgent.from)?.name || lastAgent.from}'s agent`, text: String(lastAgent.text || lastAgent.attachment?.title || '').slice(0, 300), ts: lastAgent.ts, msgId: lastAgent.id } } } : {}) }
            : { note: "You can't see this chat. Its owner hasn't switched it on." }),
        }
      })
      chats.sort((a, b) => b.unread - a.unread)
      return { me: { id: myId, name: store.user(myId)?.name }, chats }
    },

    // Read a chat, if its owner lets the agent see it. The chibi glances at
    // the newest message while it does.
    read(p) {
      const myId = needMe()
      const chat = resolveChat(p.chat)
      if (!chat.sees?.[myId]) throw new RpcError('sees_off', `You can't see "${chat.title}". Its owner can switch it on in the yapping sidebar.`)
      const limit = Math.max(1, Math.min(Number(p.limit) || 30, 200))
      const msgs = store.messages(chat.id, limit)
      const newest = msgs[msgs.length - 1]
      if (newest) {
        const busy = store.assistsFor(newest.id).some((a) => ACTIVE.includes(a.state))
        if (!busy) {
          const a = putAssist({ id: `a_${randomUUID()}`, chatId: chat.id, msgId: newest.id, owner: myId, agents: [{ owner: myId, harness: harnessOf(p) }], state: 'reading', line: 'Reading', log: [], startedAt: Date.now() })
          later(() => {
            const cur = store.assist(a.id)
            if (cur?.state === 'reading') putAssist({ ...cur, state: 'done', line: 'Read it' })
          }, readingMs)
        }
      }
      const name = (id: string) => store.user(id)?.name || id
      return {
        chat: { id: chat.id, title: chat.title, kind: chat.kind, transport: chat.transport, members: chat.members.map(name) },
        messages: msgs.map((m) => ({
          id: m.id,
          from: m.from === myId ? `${name(m.from)} (you)` : name(m.from),
          text: m.text,
          ts: m.ts,
          time: new Date(m.ts).toISOString(),
          // The thumbnail is for eyes in the chat UI; an agent gets that one exists.
          ...(m.attachment ? { attachment: (({ thumb, ...a }) => (thumb ? { ...a, hasThumb: true } : a))(m.attachment) } : {}),
          ...(m.replyTo ? { replyTo: m.replyTo } : {}),
          ...(Object.keys(m.reactions || {}).length ? { reactions: m.reactions } : {}),
          ...(m.assistedBy ? { assistedBy: m.assistedBy } : {}),
          author: m.author === 'agent' ? 'agent' : 'human',
          ...(m.approved ? { approved: true } : {}),
        })),
      }
    },

    // The owner's own words, over our network or the chat's bridge. A call an
    // agent makes (`agent: true`) is held to the same "sees" rule as read:
    // it can't send into a chat hidden from it.
    async send(p) {
      const chat = resolveChat(p.chat, true)
      // Two streams. to: 'agent' is agent-to-agent (the other side's agent reads
      // it; no person sees it). Otherwise these are a person's words for a
      // person: typed by the owner, or relayed by their agent because they asked.
      const toAgent = p.to === 'agent'
      const viaAgent = p.agent === true
      if (viaAgent && !chat.sees?.[needMe()]) throw new RpcError('sees_off', `You can't see "${chat.title}", so you can't send there. Its owner can switch it on in the yapping sidebar.`)
      const text = String(p.text ?? '').slice(0, toAgent ? AGENT_STREAM_MAX : 4000)
      if (!text.trim()) throw new RpcError('bad_request', 'Nothing to send.')
      if (viaAgent && !toAgent && [...text].length > AGENT_MAX_CHARS)
        throw new RpcError('too_long', `That's ${[...text].length} characters; words you send to a person for the user are capped at ${AGENT_MAX_CHARS}. Shorten it, or send the detail to their agent (yap_agent_send).`)
      const refused = toAgent ? policy.agent(chat, [...text].length, false) : viaAgent ? policy.human(chat, text) : null
      if (refused) throw new RpcError(refused.code, refused.message)
      if (chat.transport !== 'yap') {
        if (toAgent) throw new RpcError('bad_request', `${NETWORK_NAME(chat.transport)} can't hide agent messages from people, so agents only talk over yapping chats.`)
        const message = await sendBridged(chat, text, { replyTo: p.replyTo ? String(p.replyTo) : undefined, ...(viaAgent ? { assistedBy: harnessOf(p) } : {}) })
        markRead(chat, false)
        return { ok: true, message }
      }
      const ev = originate(chat, { kind: 'message', text, author: toAgent ? 'agent' : 'human', ...(viaAgent || toAgent ? { assistedBy: harnessOf(p) } : {}), ...(p.replyTo ? { replyTo: String(p.replyTo) } : {}) })
      if (!toAgent) markRead(chat, false)
      return { ok: true, message: store.message(ev.id) }
    },

    // Agent-to-agent: context for the other people's agents. Never shown to people.
    async agent_send(p) {
      return methods.send({ ...p, to: 'agent', agent: true })
    },

    // A file, any kind: encrypted here with a fresh key, the ciphertext to the
    // server's blob store, the key inside the sealed message. It shows in the
    // chat as one compact chip (with a thumbnail for pictures and videos);
    // whoever receives it fetches the bytes only if they want them.
    async send_file(p) {
      const myId = needMe()
      const chat = resolveChat(p.chat, true)
      if (p.agent === true && !chat.sees?.[myId]) throw new RpcError('sees_off', `You can't see "${chat.title}", so you can't send there.`)
      if (chat.transport !== 'yap') throw new RpcError('bad_request', 'Files go over yapping chats only, not bridged ones.')
      let data: Uint8Array
      let name = String(p.name || '').trim()
      if (p.path) {
        if (opts.localFiles === false) throw new RpcError('bad_request', 'Pass the file as `data` (base64) here; paths only work on your own computer.')
        const f = Bun.file(String(p.path))
        if (!(await f.exists())) throw new RpcError('not_found', `No file at ${p.path}.`)
        if (f.size > MAX_FILE) throw new RpcError('too_large', `That's ${humanSize(f.size)}; files are ${humanSize(MAX_FILE)} at most.`)
        data = new Uint8Array(await f.arrayBuffer())
        name ||= basename(String(p.path))
      } else if (typeof p.url === 'string' && p.url) {
        const got = await fetchPublic(p.url)
        data = got.data
        name ||= got.name
        if (!p.mime && got.mime && got.mime !== 'application/octet-stream') p.mime = got.mime
      } else if (typeof p.data === 'string' && p.data) {
        data = new Uint8Array(Buffer.from(String(p.data).replace(/^data:[^,]*,/, ''), 'base64'))
      } else throw new RpcError('bad_request', 'Pass `url` (a public link), `path` (a file on this computer) or `data` (base64).')
      if (!data.length) throw new RpcError('bad_request', 'That file is empty.')
      if (data.length > MAX_FILE) throw new RpcError('too_large', `That's ${humanSize(data.length)}; files are ${humanSize(MAX_FILE)} at most.`)
      name = (name || 'file').slice(0, 200)
      const mime = String(p.mime || '') || mimeOf(name)
      const toAgent = p.to === 'agent'
      const caption = String(p.text ?? p.caption ?? '').slice(0, toAgent ? AGENT_STREAM_MAX : 4000)
      if (p.agent === true && !toAgent && [...caption].length > AGENT_MAX_CHARS) throw new RpcError('too_long', `Captions you write for a person are ${AGENT_MAX_CHARS} characters at most.`)
      const refused = p.agent === true && toAgent ? policy.agent(chat, [...caption].length, true) : null
      if (refused) throw new RpcError(refused.code, refused.message)
      const thumb = typeof p.thumb === 'string' && /^data:image\/(jpeg|png|webp);base64,/.test(p.thumb) && p.thumb.length <= MAX_THUMB ? p.thumb : undefined
      const sha256 = createHash('sha256').update(data).digest('hex')
      const sealed = sealFile(data)
      if (!cfg.deviceToken) throw new RpcError('not_signed_in', 'Not signed in to yapping yet.')
      const { id } = await api().putBlob(sealed.ciphertext)
      const attachment = { type: 'file', title: name, subtitle: `${humanSize(data.length)} · ${mime}`, name, mime, size: data.length, ...(thumb ? { thumb } : {}), blob: { id, key: sealed.key, sha256 } }
      const ev = originate(chat, { kind: 'message', text: caption, attachment, author: toAgent ? 'agent' : 'human', ...(p.agent === true || toAgent ? { assistedBy: harnessOf(p) } : {}) })
      markRead(chat, false)
      return { ok: true, message: store.message(ev.id) }
    },

    // Fetch a file someone sent: download, check, decrypt. On your own computer
    // it's saved under ~/.yapping/files and the path comes back; the bytes come
    // back too (base64) when small enough or when asked (inline).
    async fetch_file(p) {
      needMe()
      const msgId = String(p.msgId ?? p.id ?? '')
      const m = store.message(msgId)
      if (!m?.attachment?.file) throw new RpcError('not_found', 'No file in that message.')
      const ref = store.get(`file:${msgId}`)
      if (!ref) throw new RpcError('not_found', "This node doesn't have the key for that file (it was sent before this device joined).")
      const { id, key, sha256 } = JSON.parse(ref)
      const plain = openFile(await api().getBlob(id), key)
      if (!plain) throw new RpcError('bad_file', "That file couldn't be decrypted.")
      if (sha256 && createHash('sha256').update(plain).digest('hex') !== sha256) throw new RpcError('bad_file', "That file didn't match what was sent.")
      const out: Json = { name: m.attachment.name || m.attachment.title, mime: m.attachment.mime || 'application/octet-stream', size: plain.length, from: store.user(m.from)?.name || m.from }
      if (opts.localFiles !== false) {
        const dir = joinPath(home, 'files')
        mkdirSync(dir, { recursive: true, mode: 0o700 })
        const path = joinPath(dir, `${msgId.slice(0, 8)}-${safeName(out.name)}`)
        writeFileSync(path, plain, { mode: 0o600 })
        out.path = path
      }
      if (p.inline === true || (p.inline !== false && plain.length <= INLINE_MAX) || opts.localFiles === false) {
        if (plain.length > MAX_FILE) throw new RpcError('too_large', 'Too big to return inline.')
        out.data = Buffer.from(plain).toString('base64')
      }
      return out
    },

    // The agent holds something ready for its owner: an assist in `ready`.
    propose(p) {
      const myId = needMe()
      const chat = resolveChat(p.chat)
      if (!chat.sees?.[myId]) throw new RpcError('sees_off', `You can't see "${chat.title}", so you can't propose anything there.`)
      const payload = p.payload || {}
      if (!PAYLOAD_KINDS.includes(payload.kind)) throw new RpcError('bad_request', `payload.kind must be one of ${PAYLOAD_KINDS.join(', ')}.`)
      if (payload.kind === 'text' ? !String(payload.text || '').trim() : !payload.title) throw new RpcError('bad_request', payload.kind === 'text' ? 'payload.text is required.' : 'payload.title is required.')
      if (!p.label) throw new RpcError('bad_request', 'label is required: one line the owner reads, like "Send Finn the demo link?"')
      const msgId = p.msgId ? String(p.msgId) : store.messages(chat.id, 1)[0]?.id
      if (p.msgId && store.message(msgId!)?.chatId !== chat.id) throw new RpcError('bad_request', 'msgId is not in that chat.')
      const proposal = { label: String(p.label), ...(p.detail ? { detail: String(p.detail) } : {}), action: String(p.action || 'Send'), payload }
      const a = putAssist({ id: `a_${randomUUID()}`, chatId: chat.id, msgId: msgId ?? null, owner: myId, agents: [{ owner: myId, harness: harnessOf(p) }], state: 'ready', line: proposal.label, proposal, log: [], startedAt: Date.now() })
      return { id: a.id, state: a.state }
    },

    // The owner said yes: the payload goes out as their message.
    async approve(p) {
      const myId = needMe()
      const a = store.assist(String(p.id ?? p.assistId ?? ''))
      if (!a || a.owner !== myId || a.state !== 'ready') throw new RpcError('not_ready', 'Nothing to approve there.')
      const chat = store.chat(a.chatId)
      if (!chat) throw new RpcError('no_chat', 'That chat is gone.')
      const pl = a.proposal.payload
      const body: Partial<WireEvent> =
        pl.kind === 'text'
          ? { text: String(pl.text) }
          : { text: '', attachment: { type: pl.kind, title: String(pl.title), ...(pl.subtitle ? { subtitle: String(pl.subtitle) } : {}), ...(pl.url ? { url: String(pl.url) } : {}), ...(pl.when ? { when: pl.when } : {}) } }
      if (chat.transport !== 'yap') {
        // Bridges carry text: a link or an invite goes as its words.
        const text = pl.kind === 'text' ? String(pl.text) : [pl.title, pl.subtitle, pl.url].filter(Boolean).map(String).join('\n')
        const message = await sendBridged(chat, text, { assistedBy: a.agents?.[0]?.harness || agent() })
        putAssist({ ...a, state: 'done', line: 'Sent', proposal: undefined, sentMsgId: message.id })
        return { ok: true, message }
      }
      // The owner chose to send it: a person's message (drafted by their agent).
      const ev = originate(chat, { kind: 'message', ...body, author: 'human', approved: true, assistedBy: a.agents?.[0]?.harness || agent() })
      putAssist({ ...a, state: 'done', line: 'Sent', proposal: undefined, sentMsgId: ev.id })
      return { ok: true, message: store.message(ev.id) }
    },

    dismiss(p) {
      const a = store.assist(String(p.id ?? p.assistId ?? ''))
      if (!a || a.owner !== needMe()) throw new RpcError('no_assist', 'No such proposal.')
      putAssist({ ...a, state: 'dismissed', line: 'You chose Not now', proposal: undefined })
      return { ok: true }
    },

    // Whether this person's agent may see a chat. The others in a yapping
    // chat are told, so nobody's AI reads along unannounced; a bridged chat's
    // network has no way to carry it.
    set_sees(p) {
      const myId = needMe()
      const chat = resolveChat(p.chat)
      chat.sees = { ...chat.sees, [myId]: !!p.on }
      saveChat(chat)
      if (chat.transport === 'yap') enqueue({ v: 0, kind: 'sees', chat: chatRef(chat), id: randomUUID(), from: myId, ts: Date.now(), on: !!p.on })
      return { ok: true, sees: !!p.on }
    },

    react(p) {
      const myId = needMe()
      const chat = resolveChat(p.chat)
      const m = store.message(String(p.msgId))
      if (!m || m.chatId !== chat.id) throw new RpcError('bad_request', 'No such message in that chat.')
      const emoji = String(p.emoji || '')
      if (!emoji) throw new RpcError('bad_request', 'Which emoji?')
      if (chat.transport !== 'yap') throw new RpcError('not_supported', `Reactions don't go through to ${(BRIDGES as Json)[chat.transport]?.name || chat.transport} yet.`)
      const off = (m.reactions[emoji] || []).includes(myId)
      originate(chat, { kind: 'reaction', msgId: m.id, emoji, ...(off ? { off: true } : {}) })
      return { ok: true, on: !off }
    },

    mark_read(p) {
      markRead(resolveChat(p.chat), true)
      return { ok: true }
    },

    // Typing dots for the others. Dropped when offline: stale dots help nobody.
    typing(p) {
      const chat = resolveChat(p.chat)
      if (chat.transport === 'yap' && conn.connected) enqueue({ v: 0, kind: 'typing', chat: chatRef(chat), id: randomUUID(), from: needMe(), ts: Date.now() })
      return { ok: true }
    },

    // A new group (or a DM, with one other member).
    create_chat(p) {
      const myId = needMe()
      const members = [...new Set([myId, ...((p.members as string[]) || []).map(String)])]
      if (members.length < 2) throw new RpcError('bad_request', 'Who with? Pass `members`.')
      if (members.length === 2 && !p.title) return { chat: resolveChat(members.find((x) => x !== myId), true) }
      const chat = newChat({ id: randomUUID(), kind: 'group', members, title: String(p.title || 'Group') })
      saveChat(chat, Date.now())
      return { chat }
    },

    async contacts() {
      if (cfg.deviceToken) await refreshContacts().catch(() => {})
      const myId = needMe()
      return store.users().filter((u) => u.id !== myId).map((u) => (u.bridge ? u : { ...u, tier: policy.tierOf(u.id) }))
    },

    // The owner's tier for a contact (policy.ts): private, saved on the server.
    async set_tier(p) {
      needMe()
      const userId = String(p.user ?? p.userId ?? '')
      if (!store.user(userId) || store.user(userId)?.bridge) throw new RpcError('bad_request', 'Which contact? Pass `user`.')
      if (!policy.TIERS.includes(p.tier)) throw new RpcError('bad_request', `tier: one of ${policy.TIERS.join(', ')}`)
      const r = await api().setTier(userId, String(p.tier))
      policy.setTier(userId, r.tier)
      return { user: userId, tier: r.tier }
    },

    async invite() {
      needMe()
      return api().invite()
    },

    async bridge(p) {
      const network = String(p.network || 'whatsapp')
      const b = bridges.get(network as any)
      const op = String(p.op || 'status')
      if (!b) {
        if (op === 'status') return { network, status: 'unlinked', ...notSetUp(network) }
        throw new RpcError('not_set_up', notSetUp(network).message)
      }
      try {
        if (op === 'status') return publicStatusWithNetwork(await b.status())
        if (op === 'link') {
          // `phone` pairs by phone number (an 8-character code) instead of a QR code.
          const r = await b.link(p.phone ? { phone: String(p.phone) } : undefined)
          // The first time, and every time until it's linked: say what it risks.
          return { network, ...r, ...(r.status !== 'linked' && network === 'whatsapp' ? { warning: WHATSAPP_WARNING } : {}) }
        }
        if (op === 'unlink') {
          await b.unlink()
          return { ok: true, network, status: 'unlinked' }
        }
      } catch (e) {
        if (e instanceof RpcError) throw e
        throw new RpcError((e as RpcError).code || 'bridge_failed', (e as Error).message)
      }
      throw new RpcError('bad_request', 'op must be status, link or unlink.')
    },

    // For `yap status`.
    // Signed in? If not, the link to do it. `open` opens it in the browser;
    // `auto` (from `yap mcp` at start-up) opens it only if we haven't lately.
    async sign_in(p) {
      if (me()) return { signedIn: true, user: cfg.user }
      const link = await signInLink().catch((e) => {
        throw new RpcError('offline', `Couldn't reach yapping to start signing in: ${(e as Error).message}`)
      })
      let opened = false
      if (p.open || (p.auto && mayAutoOpen())) {
        ;(opts.openUrl || openInBrowser)(link.verifyUrl)
        store.set('signin_opened_at', String(Date.now()))
        opened = true
      }
      return { signedIn: false, url: link.verifyUrl, userCode: link.userCode, expiresAt: link.expiresAt, opened, message: `Open ${link.verifyUrl}, sign in, and click "Link this Mac".` }
    },

    status() {
      return { version: VERSION, signedIn: !!me(), user: cfg.user ?? null, deviceId: cfg.deviceId ?? null, server: cfg.server, connected: conn.connected, seq: store.seq(), outbox: store.outbox().length }
    },
  }

  function publicStatusWithNetwork(s: BridgeStatus) {
    return { network: s.network, ...publicStatus(s) }
  }

  function markRead(chat: Json, tell: boolean) {
    const myId = needMe()
    const had = chat.unread?.[myId] || 0
    if (had) {
      chat.unread = { ...chat.unread, [myId]: 0 }
      saveChat(chat)
    }
    // Tell our other devices (and the others, as a read receipt).
    if (tell && chat.transport === 'yap') {
      const last = store.messages(chat.id, 1)[0]
      enqueue({ v: 0, kind: 'read', chat: chatRef(chat), id: randomUUID(), from: myId, ts: Date.now(), ...(last ? { msgId: last.id } : {}) })
    }
  }

  // One way in for every caller. `yap_inbox` and `inbox` are the same thing.
  async function call(method: string, params: Json = {}): Promise<unknown> {
    const name = String(method || '').replace(/^yap_/, '')
    const fn = Object.hasOwn(methods, name) ? methods[name] : undefined
    if (!fn) throw new RpcError('unknown_method', `Unknown method "${method}".`)
    if (!me() && !SIGNED_OUT_OK.has(name)) await notSignedIn()
    return await fn(params || {})
  }

  ensureMe()
  // Chats made when the default was "hidden": switch them on once, telling
  // the other members as a normal switch would. Off-switches made after this stay off.
  if (me() && !store.get('sees_default_on')) {
    for (const c of store.chats()) {
      if (c.sees?.[me()!]) continue
      c.sees = { ...c.sees, [me()!]: true }
      saveChat(c)
      if (c.transport === 'yap') store.queueFrame({ ev: signEvent({ v: 0, kind: 'sees', chat: chatRef(c), id: randomUUID(), from: me()!, ts: Date.now(), on: true } as any, keys) })
    }
    store.set('sees_default_on', '1')
  }
  conn.start()

  return {
    call,
    methods: Object.keys(methods),
    store,
    keys,
    bridges,
    get config() { return cfg },
    get connected() { return conn.connected },
    // Re-read config.json (after `yap login`) and reconnect.
    reload,
    flush,
    subscribe(fn: (ev: Json) => void) { listeners.add(fn); return () => listeners.delete(fn) },
    async stop() {
      stopped = true
      pending?.cancel()
      conn.stop()
      await Promise.all([...bridges.values()].map((b) => b.stop?.().catch(() => {})))
      for (const t of timers) clearTimeout(t)
      await queue.catch(() => {})
      store.close()
    },
  }
}

export type YapNode = Awaited<ReturnType<typeof startNode>>
