// Shared by the server plugin (agent tools) and the TUI plugin (sidebar/route).
// Talks to the yapping node on this Mac (its local API) by default, or to the
// demo relay when YAP_RELAY is set, and folds events with the same reducer
// every yapping client uses (lib/sim.js is a copy of shared/sim.js so the
// plugin folder is self-contained).

import { readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
// @ts-ignore -- plain ESM, no types
import { applyEvent, helpers, HARNESSES, BRIDGES } from "./sim.js"

export { applyEvent, helpers, HARNESSES, BRIDGES }

/** Inside opencode, "your agent" is opencode. */
export const LOCAL = "opencode"

export type Payload = { kind: "text" | "link" | "file" | "event"; text?: string; title?: string; subtitle?: string; url?: string }
export type Attachment = { type: "link" | "file" | "event"; title: string; subtitle?: string; url?: string }
export type Msg = {
  id: string
  chatId: string
  from: string
  kind: "text" | "attachment" | "system"
  text: string
  ts: number
  via?: string
  reactions?: Record<string, string[]>
  replyTo?: string
  attachment?: Attachment
  assistedBy?: string
}
export type Chat = {
  id: string
  kind: "dm" | "group"
  title: string
  transport: string
  members: string[]
  pinned?: boolean
  unread?: Record<string, number>
  sees?: Record<string, boolean>
}
export type Assist = {
  id: string
  chatId: string
  msgId: string
  owner: string
  agents: { owner: string; harness: string }[]
  state: "reading" | "waiting" | "talking" | "working" | "ready" | "done" | "dismissed"
  line: string
  proposal?: { label: string; detail?: string; action: string; payload?: Payload }
  log: { who: "mine" | "them"; text: string; at: number }[]
  startedAt: number
}
export type State = {
  seq: number
  me: string
  users: Record<string, any>
  chats: Chat[]
  messages: Record<string, Msg[]>
  assists: Record<string, Assist>
  insights: Record<string, any>
  bridges: Record<string, any>
  harnesses: Record<string, any>
  typing?: Record<string, Record<string, number>>
  /** Whether the node can reach the yapping server; offlineSince is when it lost it. */
  node?: { connected?: boolean; offlineSince?: number; [k: string]: unknown }
}

export type YapOptions = { relay?: string; user?: string; node?: string; home?: string }

export function settings(options: YapOptions = {}) {
  const relay = (options.relay || process.env.YAP_RELAY || "").replace(/\/$/, "")
  const user = options.user || process.env.YAP_USER || "luqmaan"
  return { relay, user }
}

/** A socket-shaped live feed, so the TUI doesn't care which one it has. */
export type Feed = { onopen?: () => void; onmessage?: (e: { data: string }) => void; onclose?: () => void; onerror?: () => void; close(): void }

/** The relay when asked for (YAP_RELAY or `relay`), else this Mac's yapping node. */
export function relayClient(options: YapOptions = {}) {
  return settings(options).relay ? relayOnly(options) : nodeClient(options)
}

// The relay speaks sim.js actions; the node speaks RPC with the same shapes.
function toRpc(a: Record<string, any>): [string, Record<string, unknown>] | null {
  switch (a.t) {
    case "send": return ["send", { chat: a.chatId, text: a.text, ...(a.replyTo ? { replyTo: a.replyTo } : {}), ...(a.agent ? { agent: true } : {}) }]
    case "read": return ["mark_read", { chat: a.chatId }]
    case "react": return ["react", { chat: a.chatId, msgId: a.msgId, emoji: a.emoji }]
    case "typing": return ["typing", { chat: a.chatId }]
    case "set_sees": return ["set_sees", { chat: a.chatId, on: !!a.on }]
    case "approve": return ["approve", { id: a.assistId }]
    case "dismiss": return ["dismiss", { id: a.assistId }]
    case "invite_p2p": return ["invite", {}]
    case "create_chat": return ["create_chat", { members: a.members, ...(a.title ? { title: a.title } : {}) }]
    default: return null
  }
}

export function nodeClient(options: YapOptions = {}) {
  const home = options.home || process.env.YAP_HOME || join(homedir(), ".yapping")
  const read = (f: string) => { try { return readFileSync(join(home, f), "utf8") } catch { return "" } }
  let port = 7790
  try { port = Number(JSON.parse(read("api.json")).port) || 7790 } catch {}
  const node = (options.node || process.env.YAP_NODE || `http://127.0.0.1:${port}`).replace(/\/$/, "")
  const token = () => read("local-token").trim()
  const rpc = async (method: string, params: Record<string, unknown> = {}) => {
    const res = await fetch(`${node}/rpc`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-yap-token": token() },
      body: JSON.stringify({ method, params: { ...params, harness: LOCAL } }),
    })
    const out: any = await res.json().catch(() => ({}))
    if (!res.ok || out?.error) throw new Error(out?.error?.message || `yapping node → HTTP ${res.status}`)
    return out.result
  }
  // A snapshot, then the node's events from its seq: delivered like socket messages.
  const connect = (): Feed => {
    const ctl = new AbortController()
    const feed: Feed = { close: () => { ctl.abort(); feed.onclose?.() } }
    ;(async () => {
      try {
        const state = await rpc("state")
        state.typing ||= {}
        feed.onopen?.()
        feed.onmessage?.({ data: JSON.stringify({ type: "snapshot", state }) })
        const res = await fetch(`${node}/events?since=${state.seq ?? 0}`, { headers: { "x-yap-token": token() }, signal: ctl.signal })
        if (!res.ok || !res.body) throw new Error(`events ${res.status}`)
        const reader = res.body.getReader()
        const dec = new TextDecoder()
        let buf = ""
        for (;;) {
          const { value, done } = await reader.read()
          if (done) break
          buf += dec.decode(value, { stream: true })
          let i: number
          while ((i = buf.indexOf("\n\n")) >= 0) {
            const data = buf.slice(0, i).split("\n").filter((l) => l.startsWith("data: ")).map((l) => l.slice(6)).join("\n")
            buf = buf.slice(i + 2)
            if (data) feed.onmessage?.({ data })
          }
        }
      } catch {}
      if (!ctl.signal.aborted) { ctl.abort(); feed.onclose?.() }
    })()
    return feed
  }
  return {
    relay: `yapping on this Mac (${node})`,
    user: "",
    connect,
    snapshot: async (): Promise<State> => { const s = await rpc("state"); s.typing ||= {}; return s },
    action: async (action: Record<string, unknown>) => {
      const call = toRpc(action)
      if (!call) return { error: `${String(action.t)} isn't something the node does` }
      return rpc(call[0], call[1])
    },
    presence: async (_status: "online" | "offline", _client = LOCAL) => ({ ok: true }), // the node keeps its own presence
  }
}

function relayOnly(options: YapOptions = {}) {
  const { relay, user } = settings(options)
  const q = `user=${encodeURIComponent(user)}`
  const call = async (path: string, init?: RequestInit) => {
    const res = await fetch(`${relay}${path}`, init)
    if (!res.ok) throw new Error(`yapping relay ${path} → HTTP ${res.status}`)
    return res.json()
  }
  const post = (path: string, body: unknown) =>
    call(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
  return {
    relay,
    user,
    connect: (client: string): Feed => new WebSocket(`${relay.replace(/^http/, "ws")}/ws?${q}&client=${encodeURIComponent(client)}`) as unknown as Feed,
    snapshot: (): Promise<State> => call(`/api/snapshot?${q}`),
    action: (action: Record<string, unknown>) => post(`/api/action?${q}`, action),
    presence: (status: "online" | "offline", client = LOCAL) => post(`/api/presence?${q}`, { status, client }),
  }
}

// ── naming ────────────────────────────────────────────────────────────────

export function name(state: State, id: string) {
  if (id === state.me) return "you"
  return state.users[id]?.name || id
}

export function chatTitle(state: State, chat: Chat): string {
  return helpers.chatTitle(state, chat)
}

export function unread(state: State, chat: Chat) {
  return chat.unread?.[state.me] || 0
}

export function sees(state: State, chat: Chat) {
  return helpers.canSee(state, chat) as boolean
}

export function bridgeName(transport: string) {
  return transport === "yap" ? "" : (BRIDGES as any)[transport]?.name || transport
}

export function bridgeNote(transport: string): string {
  return (BRIDGES as any)[transport]?.note || ""
}

/** The harness shown for an agent: the one that did the work (the node records it), so a
 *  proposal Claude or pi made looks like Claude or pi here too; else the harness you're in. */
export function harnessOf(state: State, agent?: { owner: string; harness: string }) {
  if (!agent) return LOCAL
  return agent.owner === state.me ? agent.harness || LOCAL : agent.harness
}

/** One cell per harness, for where a chibi doesn't fit (a settled mark). */
export const GLYPH: Record<string, string> = { opencode: "◧", claude: "✳", pi: "π", codex: "◎" }

/** The word under a message an agent finished with. */
export function settledWord(a: Assist) {
  if (a.state === "dismissed") return "Not now"
  if ((a as any).sentMsgId || /^sent\b/i.test(a.line ?? "")) return "Sent"
  return "Read"
}

/** A finished look with nothing sent or skipped ("Read it"). */
export function isGlance(a: Assist) {
  return a.state === "done" && settledWord(a) === "Read"
}

/** The newest message in a chat that one of your agents has read (a glance), if any. */
export function lastRead(state: State, chatId: string): string | undefined {
  const at = new Map((state.messages[chatId] ?? []).map((m, i) => [m.id, i] as [string, number]))
  let best: string | undefined
  let bi = -1
  for (const a of Object.values(state.assists)) {
    if (a.chatId !== chatId || !isGlance(a)) continue
    const i = at.get(a.msgId) ?? -1
    if (i > bi) [best, bi] = [a.msgId, i]
  }
  return best
}

export function harnessName(harness: string) {
  return (HARNESSES as any)[harness]?.name || harness
}

/** "Your opencode" / "Finn's opencode" */
export function agentLabel(state: State, a: Assist, who: "mine" | "them") {
  if (who === "mine") return `Your ${LOCAL}`
  const them = a.agents.find((x) => x.owner !== state.me)
  return them ? `${state.users[them.owner]?.name}'s ${harnessName(them.harness)}` : "Their agent"
}

export function presence(state: State, chat: Chat) {
  if (chat.kind !== "dm") return `${chat.members.length} people`
  const other = helpers.otherPerson(state, chat)
  if (!other) return ""
  if (other.bridge) return `on ${bridgeName(other.bridge)}`
  // A real node may not know which harness someone is in yet: say what we know.
  if (!other.harness) return other.status === "online" ? "online" : "away"
  const h = harnessName(other.harness)
  return other.status === "online" ? `in ${h}` : `away · usually ${h}`
}

/** Resolve "Finn", "dm-finn", "cohort", "mum" … to a chat. */
export function resolveChat(state: State, query: string): Chat | undefined {
  const q = query.trim().toLowerCase().replace(/^@/, "")
  if (!q) return undefined
  const rows = state.chats.map((c) => ({ c, keys: [c.id, c.title, chatTitle(state, c)].map((k) => k.toLowerCase()) }))
  return (
    rows.find((r) => r.keys.includes(q))?.c ||
    rows.find((r) => r.keys.some((k) => k.startsWith(q)))?.c ||
    rows.find((r) => r.keys.some((k) => k.includes(q)))?.c ||
    state.chats.find((c) => c.members.some((m) => m !== state.me && state.users[m]?.name?.toLowerCase() === q))
  )
}

export function sortedChats(state: State) {
  return [...state.chats].sort((a, b) => {
    if (!!b.pinned !== !!a.pinned) return b.pinned ? 1 : -1
    const la = helpers.lastMessage(state, a.id)?.ts || 0
    const lb = helpers.lastMessage(state, b.id)?.ts || 0
    return lb - la
  })
}

// ── messages and assists ─────────────────────────────────────────────────

const ICON: Record<string, string> = { link: "🔗", file: "📎", event: "📅" }

export function attachmentLine(a: Attachment) {
  return `${ICON[a.type] ?? "📎"} ${a.title}${a.subtitle ? ` · ${a.subtitle}` : ""}${a.url ? ` · ${shortUrl(a.url)}` : ""}`
}

export function messageText(state: State, m: Msg) {
  if (m.kind === "attachment" && m.attachment) return attachmentLine(m.attachment)
  return m.text
}

/** "https://www.docs.example.test/review/" → "docs.example.test/review" */
export function shortUrl(url?: string) {
  if (!url) return ""
  return String(url).replace(/^[a-z]+:\/\//i, "").replace(/^www\./, "").replace(/[?#].*$/, "").replace(/\/$/, "")
}

/** What a proposal will send, in one line: `🔗 Design review notes · docs.example.test/review` or `"the words"`. */
export function payloadLine(p?: Payload) {
  if (!p) return ""
  if (p.kind === "text") return `“${String(p.text ?? "").replace(/\s+/g, " ").trim()}”`
  return [`${ICON[p.kind] ?? "📎"} ${p.title ?? p.kind}`, p.subtitle, shortUrl(p.url)].filter(Boolean).join(" · ")
}

/** "sent with Claude": the message's own harness, whoever sent it. */
export function sentWith(m: Msg) {
  return m.assistedBy ? `sent with ${harnessName(m.assistedBy)}` : ""
}

/** Cut at the end with an ellipsis (opentui's own truncate cuts in the middle). */
export function clip(text: string, width: number) {
  const chars = [...text]
  return chars.length <= width ? text : chars.slice(0, Math.max(0, width - 1)).join("") + "…"
}

/** People with no DM yet (yapping contacts, not bridged ones), to start a chat with. */
export function contacts(state: State): any[] {
  const dm = new Set(state.chats.filter((c) => c.kind === "dm").flatMap((c) => c.members))
  return Object.entries(state.users || {})
    .map(([id, u]: [string, any]) => ({ ...u, id: u?.id ?? id }))
    .filter((u) => u.id !== state.me && !u.bridge && !dm.has(u.id))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)))
}

/** "Alice's agents can see this chat": the other people's switches. */
export function othersSee(state: State, chat?: Chat) {
  if (!chat) return ""
  const who = chat.members.filter((id) => id !== state.me && chat.sees?.[id]).map((id) => state.users[id]?.name ?? id)
  if (!who.length) return ""
  // "agents", as the notices in the chat say: one switch covers all of theirs
  if (who.length === 1) return `${who[0]}'s agents can see this chat`
  return `${who.slice(0, -1).join(", ")} and ${who.at(-1)}'s agents can see this chat`
}

export function assistFor(state: State, msgId: string): Assist | undefined {
  return helpers.assistFor(state, msgId)
}

export function pending(state: State, chatId?: string): Assist[] {
  return helpers.pending(state, chatId)
}

/** Proposals you can actually see: ready, in a chat your agents can see. */
export function waiting(state: State, chatId?: string): Assist[] {
  return pending(state, chatId).filter((a) => sees(state, state.chats.find((c) => c.id === a.chatId)!))
}

export function busy(state: State, chatId?: string): Assist[] {
  return helpers.busy(state, chatId)
}

export function time(ts: number) {
  return helpers.time(ts)
}

export function totalUnread(state: State | undefined) {
  if (!state) return 0
  return state.chats.reduce((n, c) => n + unread(state, c), 0)
}

// ── the node's link to the server ─────────────────────────────────────────

/** The node can't reach the yapping server right now. */
export function serverDown(state: State | undefined) {
  return state?.node?.connected === false
}

/** Yours, sent while the node was cut off: it waits in the node's outbox. */
export function unsent(state: State, m: Msg) {
  return serverDown(state) && m.from === state.me && m.ts >= (state.node?.offlineSince ?? 0)
}

export const OFFLINE_HINT = "Offline — can't reach yapping. What you send now goes out when you're back."

/** The newest thing a person said (yapping's own notices don't count). */
export function lastReal(state: State, chatId: string): Msg | undefined {
  return (state.messages[chatId] ?? []).filter((m) => m.kind !== "system").at(-1)
}
