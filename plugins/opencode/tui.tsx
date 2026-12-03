/** @jsxImportSource @opentui/solid */
// yapping — opencode v2 TUI plugin.
//
//   /yap  (or <leader>p)   full-screen yapping: chats, messages, composer
//   /yap-panel             the same as a side panel next to the current session
//   /yap-send finn hey     send without leaving the prompt
//   /yap-waiting           what opencode has ready for your approval
//   sidebar + prompt footer show unread counts and opencode's chibi when busy;
//   a band above the prompt keeps what's waiting for you; a short toast pops when
//   a message arrives or something is ready (never while yapping is open).
//
// People text people. opencode never posts: it shows up only as a tiny chibi
// of its logo under the message it's dealing with, in chats you let it see.
//
// `@opentui/solid`, `@opentui/core` and `solid-js` come from opencode's
// runtime plugin support, so this file has no install step.

import { TextAttributes, type InputRenderable } from "@opentui/core"
import { useTerminalDimensions } from "@opentui/solid"
import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js"
import { createStore, produce } from "solid-js/store"
import {
  agentLabel,
  applyEvent,
  assistFor,
  bridgeName,
  bridgeNote,
  busy,
  chatTitle,
  clip,
  contacts,
  othersSee,
  payloadLine,
  sentWith,
  shortUrl,
  waiting,
  harnessName,
  harnessOf,
  GLYPH,
  isGlance,
  lastRead,
  lastReal,
  OFFLINE_HINT,
  serverDown,
  unsent,
  settledWord,
  LOCAL,
  messageText,
  pending,
  presence,
  relayClient,
  type Feed,
  resolveChat,
  sees,
  sortedChats,
  time,
  totalUnread,
  unread,
  type Assist,
  type Chat,
  type Msg,
  type State,
} from "./lib/core.ts"

// PostHog-ish palette. A v2 plugin can only read the host theme (it can't
// install one), so yapping's own surfaces paint with these explicitly.
const PH = {
  beige: "#EEEFE9",
  beigeDim: "#E5E7E0",
  orange: "#F54E00",
  blue: "#1D4AFF",
  blueSoft: "#6E8BFF",
  yellow: "#F7A501",
  ink: "#23251D",
  gray: "#9EA096",
  line: "#4D4F46",
  white: "#FFFFFF",
}

// Chibi bodies: each harness's mark as a tiny face in three cells between two
// half blocks (▐ face ▌). opencode = dark rounded square with an orange bar.
const BODY: Record<string, { body: string; eye: string; mouth: string }> = {
  opencode: { body: "#3A3B36", eye: "#FFFFFF", mouth: "#F5A742" },
  claude: { body: "#D97757", eye: "#3D1F12", mouth: "#3D1F12" },
  pi: { body: "#5B6CF0", eye: "#FFFFFF", mouth: "#FFFFFF" },
  codex: { body: "#10A37F", eye: "#E8F7F1", mouth: "#E8F7F1" },
}
const SPIN = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"]
const TALK = ["⠂", "⠆", "⠖", "⠶", "⠖", "⠆"]
const SETTLE_MS = 6000
/** A card answers ctrl+y / ctrl+n only once it has been on screen (and the bottom card) this long. */
const READ_MS = 700

type Ctx = any
type Look = "idle" | "reading" | "waiting" | "talking" | "working" | "ready" | "done" | "sleeping"

export default {
  id: "yapping",
  setup(ctx: Ctx) {
    const yap = relayClient(ctx.options ?? {})
    const [store, setStore] = createStore({
      s: undefined as State | undefined,
      mode: "connecting" as "connecting" | "live" | "offline",
      selected: "",
      viewing: "",
    })
    const [frame, setFrame] = createSignal(0)
    const ticker = setInterval(() => setFrame((f) => (f + 1) % 6000), 140)
    const settledAt = new Map<string, number>() // assist id → when we saw it finish
    const toasted = new Set<string>()
    const answered = new Set<string>() // approved / skipped here; the node's echo may lag
    // While yapping is open (full screen or side panel), toasts would sit on its header:
    // it says things on its own notice line instead, and new messages show in its chat list.
    const [viewsOpen, setViewsOpen] = createSignal(0)
    const [notice, setNotice] = createSignal<{ text: string; until: number } | undefined>()
    const say = (text: string, ms = 3500) => setNotice(text ? { text, until: Date.now() + ms } : undefined)

    // ── live connection (node or relay) ─────────────────────────────────────────────────
    let ws: Feed | undefined
    let disposed = false
    let retry = 500
    const connect = () => {
      if (disposed) return
      try {
        ws = yap.connect(LOCAL)
      } catch {
        return schedule()
      }
      ws.onopen = () => (retry = 500)
      ws.onmessage = (e) => {
        let ev: any
        try {
          ev = JSON.parse(String(e.data))
        } catch {
          return
        }
        if (ev.type === "snapshot") {
          for (const a of Object.values(ev.state.assists as Record<string, Assist>)) if (a.state === "ready") toasted.add(a.id)
          if (ev.state.node?.connected === false) ev.state.node.offlineSince ??= store.s?.node?.offlineSince ?? Date.now()
          setStore("s", ev.state)
          setStore("mode", "live")
          if (!store.selected || (!ev.state.chats.some((c: Chat) => c.id === store.selected) && !store.selected.startsWith("new:")))
            setStore("selected", firstChat(ev.state))
          return
        }
        // an event for a chat we've never seen (a DM someone just started): the reducer
        // can't place it, so take a fresh snapshot
        const unknown = ev.chatId && store.s && !store.s.chats.some((c) => c.id === ev.chatId)
        setStore(
          produce((draft) => {
            if (!draft.s) return
            const was = draft.s.node?.connected !== false
            applyEvent(draft.s, ev)
            // cut off from the server since when: what you send from then waits in the node's outbox
            if (ev.type === "connection") {
              draft.s.node ||= {}
              if (!ev.connected && was) draft.s.node.offlineSince = Date.now()
              if (ev.connected) delete draft.s.node.offlineSince
            }
          }),
        )
        if (unknown) resync()
        if (ev.type === "message") onMessage(ev.message as Msg)
        if (ev.type === "assist") onAssist(ev.assist as Assist)
      }
      ws.onclose = () => {
        setStore("mode", "offline")
        schedule()
      }
      ws.onerror = () => ws?.close()
    }
    const schedule = () => {
      if (disposed) return
      setTimeout(connect, retry)
      retry = Math.min(retry * 2, 10_000)
    }
    connect()

    let resyncing = false
    const resync = () => {
      if (resyncing) return
      resyncing = true
      yap
        .snapshot()
        .then((snap: State) => {
          if (!store.s || (snap.seq ?? 0) >= (store.s.seq ?? 0)) {
            snap.typing = store.s?.typing ?? snap.typing ?? {}
            setStore("s", snap)
          }
        })
        .catch(() => {})
        .finally(() => (resyncing = false))
    }

    /** The newest proposal waiting for you (in a chat your agents can see). */
    const newestWaiting = (s?: State) => (s ? [...waiting(s)].sort((a, b) => b.startedAt - a.startedAt)[0] : undefined)
    /** Where /yap opens: the chat holding what's waiting, else the most recent chat, else a contact. */
    const firstChat = (s: State) => {
      const c = contacts(s)[0]
      return newestWaiting(s)?.chatId ?? sortedChats(s)[0]?.id ?? (c ? `new:${c.id}` : "")
    }

    const onMessage = (m: Msg) => {
      const s = store.s
      if (!s || m.from === s.me || m.kind === "system") return
      const chat = s.chats.find((c) => c.id === m.chatId)
      if (!chat) return
      if (store.viewing === m.chatId) return void yap.action({ t: "read", chatId: m.chatId }).catch(() => {})
      if (viewsOpen()) return // it's in the chat list, bold with its count
      const who = s.users[m.from]?.name ?? m.from
      const via = chat.transport === "yap" ? "" : ` · ${bridgeName(chat.transport)}`
      const title = `${who}${chat.kind === "dm" ? "" : ` in ${chatTitle(s, chat)}`}${via}`
      const text = messageText(s, m)
      ctx.ui.toast.show({ title, message: text.length > 140 ? text.slice(0, 139) + "…" : text, variant: "info", duration: 5000 })
      void ctx.attention?.notify({ title: `yapping · ${title}`, message: text, notification: { when: "blurred" }, sound: false }).catch(() => {})
    }

    const onAssist = (a: Assist) => {
      if ((a.state === "done" || a.state === "dismissed") && !settledAt.has(a.id)) settledAt.set(a.id, Date.now())
      if (a.state !== "ready" || !a.proposal || toasted.has(a.id)) return
      const chat = store.s?.chats.find((c) => c.id === a.chatId)
      if (!store.s || !chat || !sees(store.s, chat)) return
      toasted.add(a.id)
      if (viewsOpen()) return // under its message, or "N waiting for you" in the header
      // short and brief: the band above the prompt keeps it (label, what goes out, /yapping)
      ctx.ui.toast.show({ title: `Ready in ${chatTitle(store.s, chat)}`, message: clip(a.proposal.label, 60), variant: "info", duration: 3000 })
    }

    // ── actions ──────────────────────────────────────────────────────────
    const act = (a: Record<string, unknown>) =>
      yap.action({ client: LOCAL, ...a }).then(
        (res: any) => (res?.error ? ctx.ui.toast.show({ variant: "warning", title: "yapping", message: res.error }) : res),
        (err: unknown) => ctx.ui.toast.show({ variant: "error", title: "yapping", message: String(err) }),
      )
    const contactChat = (u: any): Chat & { contact: string } => ({ id: `new:${u.id}`, kind: "dm", transport: "yap", title: u.name ?? u.id, members: [store.s!.me, u.id], contact: u.id, sees: {}, unread: {} })
    const currentChat = (): (Chat & { contact?: string }) | undefined => {
      const s = store.s
      if (!s) return undefined
      const real = s.chats.find((c) => c.id === store.selected)
      if (real || !store.selected.startsWith("new:")) return real
      const id = store.selected.slice(4)
      const dm = s.chats.find((c) => c.kind === "dm" && c.members.includes(id) && c.members.includes(s.me))
      if (dm) return dm
      return s.users[id] ? contactChat({ ...s.users[id], id }) : undefined
    }
    const select = (id: string) => setStore("selected", id)
    const listed = (s: State) => [...sortedChats(s).map((c) => c.id), ...contacts(s).map((u) => `new:${u.id}`)]
    const move = (dir: number) => {
      if (!store.s) return
      const list = listed(store.s).map((id) => ({ id }))
      const i = list.findIndex((c) => c.id === store.selected)
      select(list[(i + dir + list.length) % list.length].id)
    }
    const latest = (list: Assist[]) => [...list].sort((a, b) => b.startedAt - a.startedAt)[0]
    /** Waiting proposals in a chat, in the order they're drawn: by message, then oldest first; unplaced ones last. */
    const cardsIn = (chatId: string) => {
      const s = store.s
      if (!s) return []
      // drawn under real messages; ones on a notice (or no message) go last, like they're drawn
      const at = new Map((s.messages[chatId] ?? []).flatMap((m, i) => (m.kind === "system" ? [] : [[m.id, i] as [string, number]])))
      return waiting(s, chatId)
        .filter((a) => !answered.has(a.id))
        .sort((a, b) => (at.get(a.msgId) ?? 1e9) - (at.get(b.msgId) ?? 1e9) || a.startedAt - b.startedAt)
    }
    const assistsIn = (chatId: string) => (store.s ? Object.values(store.s.assists).filter((a) => a.chatId === chatId) : [])
    const approve = (a?: Assist) => {
      if (!a || answered.has(a.id)) return
      answered.add(a.id)
      void act({ t: "approve", chatId: a.chatId, assistId: a.id })
    }
    const dismiss = (a?: Assist) => {
      if (!a || answered.has(a.id)) return
      answered.add(a.id)
      void act({ t: "dismiss", chatId: a.chatId, assistId: a.id })
    }
    // One switch for all of the person's agents (opencode, Claude, pi…), per chat.
    const toggleSees = (chat?: Chat & { contact?: string }) => {
      const s = store.s
      if (!chat || !s) return
      if (chat.contact) return say("Send a first message to start this chat")
      const on = !sees(s, chat)
      void act({ t: "set_sees", chatId: chat.id, on })
      const others = chat.members.filter((id) => id !== s.me).map((id) => s.users[id]?.name ?? id)
      say(
        on
          ? `Your agents can see this chat: opencode, Claude and pi can read it and suggest things; nothing is sent without your yes.${chat.transport === "yap" ? ` ${others.join(", ")} ${others.length > 1 ? "are" : "is"} told.` : ""}`
          : "Your agents can't see this chat: they won't read it or suggest anything here.",
        6000,
      )
    }

    /** What the chibi should look like for an assist right now. */
    const look = (a: Assist): Look => {
      if (a.state === "done" || a.state === "dismissed") {
        frame()
        const at = settledAt.get(a.id) ?? 0
        return Date.now() - at < SETTLE_MS ? "done" : "idle"
      }
      return a.state as Look
    }

    // ── observation view ─────────────────────────────────────────────────
    const observe = (a?: Assist) => {
      if (!a) return ctx.ui.toast.show({ variant: "info", message: `${LOCAL} hasn't done anything in this chat yet` })
      ctx.ui.dialog.show(() => <Observe id={a.id} />)
      ctx.ui.dialog.set({ size: "large" })
    }

    // ── route: full-screen yapping ───────────────────────────────────────
    let previous: any = { type: "home" }
    const open = () => {
      const current = ctx.ui.router.current()
      if (current.type === "plugin" && current.name === "yap") return
      previous = { ...current }
      ctx.ui.dialog.clear()
      ctx.ui.router.navigate({ type: "plugin", name: "yap" })
    }
    ctx.ui.router.register({
      name: "yap",
      render: () => <YapView active={() => true} onClose={() => ctx.ui.router.navigate(previous)} />,
    })

    const reviewPending = async () => {
      const s = store.s
      if (!s) return
      const list = waiting(s)
      if (!list.length) return ctx.ui.toast.show({ variant: "info", message: `Nothing waiting for you from ${LOCAL}` })
      const a = await ctx.ui.dialog.select({
        title: `${LOCAL} is waiting for you`,
        options: list.map((x) => ({
          title: x.proposal!.label,
          value: x,
          description: chatTitle(s, s.chats.find((c) => c.id === x.chatId)!),
          footer: [x.proposal!.detail, payloadLine(x.proposal!.payload)].filter(Boolean).join(" · "),
        })),
      })
      if (!a) return
      const what = await ctx.ui.dialog.select({
        title: a.proposal!.label,
        options: [
          { title: a.proposal!.action, value: "approve", description: payloadLine(a.proposal!.payload) || a.proposal!.detail },
          { title: "Not now", value: "dismiss" },
          { title: `Watch what ${LOCAL} did`, value: "observe" },
        ],
      })
      if (what === "approve") approve(a)
      if (what === "dismiss") dismiss(a)
      if (what === "observe") observe(a)
    }

    // ── commands (slash, palette, keybind) ───────────────────────────────
    ctx.ui.slot({
      append: "app",
      render() {
        ctx.keymap.layer(() => ({
          mode: "global",
          commands: [
            {
              id: "yap.open",
              title: "yapping: open chats",
              description: "Message people without leaving opencode",
              group: "yapping",
              palette: true,
              // `arguments: true` lets `/yap bob` open Bob's chat, but opencode's autocomplete then
              // treats Enter on "/yap" as "complete to `/yap `" and needs a second Enter (its own
              // behaviour for any command that takes arguments). `/yapping` below opens in one.
              slash: { name: "yap", arguments: true },
              bind: "<leader>p",
              run(raw?: string) {
                const s = store.s
                const q = raw?.trim()
                const chat = q && s ? resolveChat(s, q) : undefined
                const person = q && s && !chat ? contacts(s).find((u) => String(u.name ?? "").toLowerCase().startsWith(q.toLowerCase().replace(/^@/, ""))) : undefined
                if (chat) select(chat.id)
                else if (person) select(`new:${person.id}`)
                else if (s && newestWaiting(s)) select(newestWaiting(s)!.chatId) // what the "waiting" badge told you about
                open()
              },
            },
            {
              id: "yap.open.now",
              title: "yapping: open (one Enter)",
              description: "Open yapping on what's waiting for you",
              group: "yapping",
              palette: false,
              slash: { name: "yapping" },
              run() {
                const s = store.s
                if (s && newestWaiting(s)) select(newestWaiting(s)!.chatId)
                open()
              },
            },
            {
              id: "yap.panel",
              title: "yapping: side panel",
              description: "Open yapping beside the current session",
              group: "yapping",
              palette: true,
              slash: { name: "yap-panel" },
              run() {
                if (ctx.ui.panel.current()?.name === "yap") return ctx.ui.panel.close()
                if (!ctx.ui.panel.open("yap")) {
                  ctx.ui.toast.show({ variant: "info", message: "The side panel needs an open session; opening /yap instead" })
                  open()
                }
              },
            },
            {
              id: "yap.waiting",
              title: "yapping: waiting for you",
              description: `What ${LOCAL} has ready for your approval`,
              group: "yapping",
              palette: true,
              slash: { name: "yap-waiting" },
              run: reviewPending,
            },
            {
              id: "yap.send",
              title: "yapping: quick send",
              description: "/yap-send <person> <message>",
              group: "yapping",
              palette: true,
              slash: { name: "yap-send", arguments: true },
              async run(raw?: string) {
                const s = store.s
                if (!s) return ctx.ui.toast.show({ variant: "warning", message: `Can't reach ${yap.relay}` })
                let text = (raw ?? "").trim()
                if (!text) text = (await ctx.ui.dialog.prompt({ title: "yap-send", placeholder: "finn running late, sorry!" })) ?? ""
                const [who, ...rest] = text.trim().split(/\s+/)
                const chat = who ? resolveChat(s, who) : undefined
                if (!chat || !rest.length) return ctx.ui.toast.show({ variant: "warning", message: "Usage: /yap-send <person> <message>" })
                await act({ t: "send", chatId: chat.id, text: rest.join(" ") })
                ctx.ui.toast.show({ variant: "success", title: `→ ${chatTitle(s, chat)}`, message: rest.join(" "), duration: 2500 })
              },
            },
          ],
        }))
        return null
      },
    })

    // ── side panel, sidebar, prompt footer ───────────────────────────────
    ctx.ui.slot({
      append: "session.panel",
      render: (input: any) => (
        <Show when={input.name === "yap" && ctx.ui.panel.current()?.name === "yap"}>
          <YapView compact={() => input.width < 72} active={() => input.focused} onClose={() => input.close()} panel />
        </Show>
      ),
    })
    ctx.ui.slot({ append: "sidebar.content", render: () => <YapSidebar /> })
    ctx.ui.slot({ append: "prompt.footer.status", render: () => <YapStatus /> })
    // the band: what's waiting, kept above the session's prompt (and under the home prompt)
    ctx.ui.slot({ append: "session.composer.top", render: () => <YapBand /> })
    ctx.ui.slot({ append: "home.footer", render: () => <YapBand home /> })

    // ── components ───────────────────────────────────────────────────────

    /** A chibi in five cells: ▐°▂°▌, animated per state. */
    function Chibi(props: { harness: string; look: Look; phase?: number }) {
      const b = () => BODY[props.harness] ?? BODY.opencode
      const f = () => frame() + (props.phase ?? 0)
      const face = (): [string, string, string] => {
        switch (props.look) {
          case "reading":
            return f() % 8 < 4 ? ["•", "▂", "·"] : ["·", "▂", "•"] // eyes scan left/right
          case "talking":
            return ["°", f() % 2 ? "o" : "▂", "°"] // mouth moving
          case "ready":
            return ["°", "▿", "°"]
          case "done":
            return ["^", "▂", "^"]
          case "sleeping":
            return ["-", "▂", "-"]
          case "waiting":
            return f() % 24 === 0 ? ["-", "▂", "-"] : ["°", "▂", "°"] // blinks
          default:
            return ["°", "▂", "°"]
        }
      }
      const lead = () => {
        if (props.look === "talking") return f() % 4 < 2 ? "" : " " // jiggle
        if (props.look === "ready") return f() % 8 < 2 ? "" : " " // hop
        return ""
      }
      const trail = () => {
        if (props.look === "talking") return f() % 4 < 2 ? " " : ""
        if (props.look === "ready") return f() % 8 < 2 ? " " : ""
        return ""
      }
      const dim = () => props.look === "sleeping" || props.look === "idle"
      return (
        <span>
          {lead()}
          <span style={{ fg: dim() ? PH.line : b().body }}>▐</span>
          <span style={{ fg: dim() ? PH.gray : b().eye, bg: dim() ? PH.line : b().body }}>{face()[0]}</span>
          <span style={{ fg: dim() ? PH.gray : b().mouth, bg: dim() ? PH.line : b().body }}>{face()[1]}</span>
          <span style={{ fg: dim() ? PH.gray : b().eye, bg: dim() ? PH.line : b().body }}>{face()[2]}</span>
          <span style={{ fg: dim() ? PH.line : b().body }}>▌</span>
          {trail()}
        </span>
      )
    }

    type Cards = Map<string, any>
    function AssistRow(props: { a: Assist; indent: number; cards?: Cards; primary?: boolean }) {
      const s = () => store.s!
      const mine = () => props.a.agents.find((x) => x.owner === s().me) ?? props.a.agents[0]
      const theirs = () => props.a.agents.find((x) => x.owner !== s().me)
      const l = () => look(props.a)
      const id = props.a.id
      onCleanup(() => props.cards?.delete(id))
      return (
        <box
          ref={(el: any) => props.cards?.set(id, el)}
          paddingLeft={props.indent}
          flexDirection="column"
          flexShrink={0}
          onMouseUp={() => observe(props.a)}
        >
          <Show
            when={l() !== "idle"}
            fallback={
              <text fg={PH.line} wrapMode="none">
                {GLYPH[harnessOf(s(), mine())] ?? "◧"} {settledWord(props.a)}
              </text>
            }
          >
            <text wrapMode="none" truncate>
              <Chibi harness={harnessOf(s(), mine())} look={l()} />
              <Show when={l() === "talking" && theirs()}>
                <span style={{ fg: PH.gray }}>{TALK[frame() % TALK.length]}</span>
                <Chibi harness={harnessOf(s(), theirs()!)} look="talking" phase={2} />
              </Show>
              <Show when={l() === "ready"}>
                <span style={{ fg: frame() % 8 < 4 ? PH.orange : PH.yellow }}>
                  <b>!</b>
                </span>
              </Show>
              <Show when={l() === "working"}>
                <span style={{ fg: PH.gray }}> {SPIN[frame() % SPIN.length]}</span>
              </Show>
              <Show
                when={l() === "ready" && props.a.proposal}
                fallback={
                  <span style={{ fg: l() === "done" ? PH.line : PH.gray }}>
                    {" "}
                    {props.a.line}
                    {l() === "waiting" ? "…" : ""}
                  </span>
                }
              >
                <span style={{ fg: PH.beige }}>
                  {" "}
                  <b>{props.a.proposal!.label}</b>
                </span>
                {/* who made it, in words: a colour alone doesn't say pi or opencode */}
                <span style={{ fg: PH.gray }}> · from {harnessName(harnessOf(s(), mine()))}</span>
              </Show>
            </text>
            <Show when={l() === "ready" && props.a.proposal}>
              <box paddingLeft={7} flexDirection="column">
                <Show when={props.a.proposal!.detail}>
                  <text fg={PH.gray} wrapMode="word">
                    {props.a.proposal!.detail}
                  </text>
                </Show>
                {/* what exactly goes out */}
                <Show when={props.a.proposal!.payload}>
                  <text fg={PH.gray} wrapMode="word">
                    {clip(payloadLine(props.a.proposal!.payload), 160)}
                  </text>
                </Show>
                <box flexDirection="row" gap={2}>
                  <text fg={props.primary ? PH.white : PH.beige} bg={props.primary ? PH.orange : PH.line} onMouseUp={() => approve(props.a)}>
                    {` ${props.a.proposal!.action} `}
                    <Show when={props.primary}>
                      <span style={{ fg: PH.beigeDim }}>ctrl+y </span>
                    </Show>
                  </text>
                  <text fg={PH.beige} onMouseUp={() => dismiss(props.a)}>
                    Not now{" "}
                    <Show when={props.primary}>
                      <span style={{ fg: PH.line }}>ctrl+n</span>
                    </Show>
                  </text>
                  <text fg={PH.gray} onMouseUp={() => observe(props.a)}>
                    watch <span style={{ fg: PH.line }}>ctrl+l</span>
                  </text>
                </box>
              </box>
            </Show>
          </Show>
        </box>
      )
    }

    function Observe(props: { id: string }) {
      const s = () => store.s!
      const a = () => s()?.assists[props.id]
      const chat = () => s()?.chats.find((c) => c.id === a()?.chatId)
      const msg = () => (a() ? (s().messages[a()!.chatId] ?? []).find((m) => m.id === a()!.msgId) : undefined)
      return (
        <box paddingLeft={2} paddingRight={2} paddingBottom={1} gap={1} flexDirection="column">
          <Show when={a()} fallback={<text fg={PH.gray}>Gone.</text>}>
            <box flexDirection="row" justifyContent="space-between">
              <text>
                <Chibi harness={harnessOf(s(), a()!.agents[0])} look={look(a()!) === "idle" ? "done" : look(a()!)} />
                <b>
                  <span style={{ fg: PH.beige }}> What your {harnessName(harnessOf(s(), a()!.agents[0]))} is doing</span>
                </b>
                <span style={{ fg: PH.gray }}> · {chat() ? chatTitle(s(), chat()!) : ""}</span>
              </text>
              <text fg={PH.gray} onMouseUp={() => ctx.ui.dialog.clear()}>
                esc
              </text>
            </box>
            <Show when={msg()}>
              <text fg={PH.gray} wrapMode="word">
                re {msg()!.from === s().me ? "your" : `${s().users[msg()!.from]?.name}'s`} message at {time(msg()!.ts)}: "
                {messageText(s(), msg()!)}"
              </text>
            </Show>
            <box flexDirection="column">
              <For each={a()!.log} fallback={<text fg={PH.gray}>Nothing yet. {a()!.line}</text>}>
                {(entry) => (
                  <text wrapMode="word">
                    <span style={{ fg: PH.line }}>{time(entry.at)} </span>
                    <span style={{ fg: entry.who === "mine" ? PH.orange : PH.blueSoft }}>
                      {agentLabel(s(), a()!, entry.who)}
                    </span>
                    <span style={{ fg: PH.beige }}> {entry.text}</span>
                  </text>
                )}
              </For>
            </box>
            <text fg={PH.gray}>
              now: <span style={{ fg: PH.beige }}>{a()!.state === "ready" ? a()!.proposal?.label : a()!.line}</span>
            </text>
            <Show when={a()!.state === "ready" && a()!.proposal?.payload}>
              <text fg={PH.beige} wrapMode="word">
                would send:{" "}
                {a()!.proposal!.payload!.kind === "text"
                  ? `“${a()!.proposal!.payload!.text}”`
                  : [payloadLine(a()!.proposal!.payload), a()!.proposal!.payload!.url].filter(Boolean).join("  ")}
              </text>
            </Show>
          </Show>
        </box>
      )
    }

    function MessageView(props: { m: Msg; compact: boolean; chat: Chat; cards: Cards; primary?: string }) {
      const s = () => store.s!
      const user = () => s().users[props.m.from]
      const mine = () => props.m.from === s().me
      const indent = () => (props.compact ? 2 : 6)
      // under the message: its latest assist that isn't a proposal, then every proposal still waiting
      // A mark goes only under a message an agent actually handled, and always with its word
      // (Reading / Read / Sent / Not now). Reads aren't news on every line: a finished read
      // marks only the newest message read in the chat, like a read receipt.
      const assist = createMemo(() => {
        if (!sees(s(), props.chat) || props.m.kind === "system") return undefined // notices never carry a mark
        const a = Object.values(s().assists)
          .filter((x) => x.msgId === props.m.id && x.state !== "ready")
          .sort((x, y) => y.startedAt - x.startedAt)[0]
        if (a && isGlance(a) && lastRead(s(), props.chat.id) !== props.m.id) return undefined
        return a
      })
      // a notice never carries a card (those go at the end, with the ones whose message we don't have)
      const ready = createMemo(() =>
        sees(s(), props.chat) && props.m.kind !== "system"
          ? waiting(s(), props.chat.id).filter((a) => a.msgId === props.m.id).sort((a, b) => a.startedAt - b.startedAt)
          : [],
      )
      const reactions = () =>
        Object.entries(props.m.reactions ?? {})
          .map(([e, who]) => `${e}${(who as string[]).length > 1 ? (who as string[]).length : ""}`)
          .join(" ")
      const nameSpan = () => (
        <span style={{ fg: mine() ? PH.orange : (user()?.color ?? PH.beige) }}>
          <b>{mine() ? "you" : (user()?.name ?? props.m.from)}</b>
        </span>
      )
      return (
        <box flexDirection="column" flexShrink={0}>
          <Show when={props.m.kind === "system"}>
            <box flexDirection="row" justifyContent="center">
              <text fg={PH.line}>· {props.m.text} ·</text>
            </box>
          </Show>
          <Show when={props.m.kind === "text"}>
            <text wrapMode="word">
              <span style={{ fg: PH.line }}>{props.compact ? "" : time(props.m.ts) + " "}</span>
              {nameSpan()}
              <span style={{ fg: PH.beige }}> {props.m.text}</span>
              <Show when={reactions()}>
                <span style={{ fg: PH.gray }}> {reactions()}</span>
              </Show>
            </text>
            <Show when={props.m.assistedBy}>
              <text fg={PH.line} paddingLeft={indent()}>
                {sentWith(props.m)}
              </text>
            </Show>
          </Show>
          <Show when={props.m.kind === "attachment" && props.m.attachment}>
            <text wrapMode="none">
              <span style={{ fg: PH.line }}>{props.compact ? "" : time(props.m.ts) + " "}</span>
              {nameSpan()}
            </text>
            <box marginLeft={indent()} border={["left"]} borderColor={props.m.attachment!.type === "event" ? PH.blue : PH.yellow} paddingLeft={1}>
              <text fg={PH.beige} attributes={TextAttributes.BOLD} wrapMode="word">
                {messageText(s(), props.m).split(" · ")[0]}
              </text>
              <Show when={props.m.attachment!.subtitle}>
                <text fg={PH.gray} wrapMode="word">
                  {props.m.attachment!.subtitle}
                </text>
              </Show>
              <Show when={props.m.attachment!.url}>
                <text fg={PH.blueSoft} wrapMode="none" truncate>
                  {shortUrl(props.m.attachment!.url)}
                </text>
              </Show>
              <Show when={props.m.assistedBy}>
                <text fg={PH.line}>{sentWith(props.m)}</text>
              </Show>
            </box>
          </Show>
          {/* sent while cut off from the server: it hasn't gone out yet */}
          <Show when={unsent(s(), props.m)}>
            <text fg={PH.yellow} paddingLeft={indent()}>
              ◌ sending… <span style={{ fg: PH.gray }}>goes out when you're back online</span>
            </text>
          </Show>
          <Show when={assist()}>
            <AssistRow a={assist()!} indent={indent()} />
          </Show>
          <For each={ready()}>{(a) => <AssistRow a={a} indent={indent()} cards={props.cards} primary={props.primary === a.id} />}</For>
        </box>
      )
    }

    const LIST_W = 30 // chat list width, border and padding included
    function ChatRow(props: { chat: Chat & { contact?: string } }) {
      const s = () => store.s!
      const sel = () => store.selected === props.chat.id
      const n = () => unread(s(), props.chat)
      const other = () => (props.chat.kind === "dm" ? (s().users[props.chat.members.find((m) => m !== s().me)!] as any) : undefined)
      // the newest thing a person said: a notice ("Your agents can now see…") is never the preview
      const last = () => lastReal(s(), props.chat.id)
      const online = () => !serverDown(s()) && other()?.status === "online"
      const ready = () => (props.chat.contact ? 0 : waiting(s(), props.chat.id).length)
      const working = () => busy(s(), props.chat.id).length > 0
      // opentui's `truncate` cuts in the middle ("Hey Alice! ...sual place."): cut at the end ourselves
      const inner = LIST_W - 3
      const badges = () =>
        (props.chat.transport !== "yap" ? bridgeName(props.chat.transport).length + 1 : 0) + (ready() ? 2 : !ready() && working() ? 2 : 0) + (n() ? String(n()).length + 3 : 0)
      const title = () => clip(props.chat.contact ? props.chat.title : chatTitle(s(), props.chat), inner - 2 - badges())
      const preview = () => {
        const m = last()
        if (!m) return ""
        return clip(`${m.from === s().me ? "you: " : ""}${messageText(s(), m).replace(/\s+/g, " ")}`, inner - 2)
      }
      return (
        <box
          flexDirection="column"
          flexShrink={0}
          backgroundColor={sel() ? PH.beige : undefined}
          paddingLeft={1}
          paddingRight={1}
          onMouseUp={() => select(props.chat.id)}
        >
          <box flexDirection="row" gap={1}>
            <text fg={sel() ? PH.ink : n() ? PH.beige : PH.gray} wrapMode="none" flexGrow={1} flexShrink={1} minWidth={0}>
              <span style={{ fg: props.chat.contact ? (sel() ? PH.ink : PH.gray) : online() ? PH.blueSoft : sel() ? PH.ink : PH.line }}>
                {props.chat.contact ? "+" : props.chat.kind === "group" ? "#" : online() ? "●" : "○"}
              </span>{" "}
              <Show when={n()} fallback={title()}>
                <b>{title()}</b>
              </Show>
              <Show when={props.chat.pinned}>
                <span style={{ fg: PH.orange }}> ◆</span>
              </Show>
            </text>
            <Show when={props.chat.transport !== "yap"}>
              <text flexShrink={0} fg={PH.line}>
                {bridgeName(props.chat.transport)}
              </text>
            </Show>
            <Show when={ready()}>
              <text flexShrink={0} fg={PH.orange}>
                <b>!</b>
              </text>
            </Show>
            <Show when={!ready() && working()}>
              <text flexShrink={0} fg={sel() ? PH.ink : PH.gray}>
                {SPIN[frame() % SPIN.length]}
              </text>
            </Show>
            <Show when={n()}>
              <text flexShrink={0} fg={PH.white} bg={PH.orange}>
                <b>{` ${n()} `}</b>
              </text>
            </Show>
          </box>
          <Show when={preview()}>
            <box paddingLeft={2}>
              <text fg={sel() ? PH.line : PH.gray} wrapMode="none">
                {preview()}
              </text>
            </box>
          </Show>
        </box>
      )
    }

    function YapView(props: { active: () => boolean; onClose: () => void; compact?: () => boolean; panel?: boolean }) {
      const dims = useTerminalDimensions()
      const compact = () => props.compact?.() ?? dims().width < 90
      const s = () => store.s
      const chat = () => currentChat()
      let input: InputRenderable | undefined
      let lastTyping = 0

      createEffect(() => {
        const c = chat()
        setStore("viewing", c?.id ?? "")
        if (c && s() && unread(s()!, c)) void act({ t: "read", chatId: c.id })
      })
      onCleanup(() => setStore("viewing", ""))
      setViewsOpen((n) => n + 1)
      onCleanup(() => setViewsOpen((n) => Math.max(0, n - 1)))
      createEffect(() => {
        if (props.active()) setTimeout(() => input && !input.isDestroyed && input.focus(), 1)
      })
      onMount(() => setTimeout(() => props.active() && input && !input.isDestroyed && input.focus(), 1))

      const send = (value: string) => {
        const c = chat()
        const text = value.trim()
        if (!text) return
        if (!c) return ctx.ui.toast.show({ variant: "info", message: "Pick someone first: tab moves through your chats" })
        if (input) input.value = ""
        if (!c.contact) return void act({ t: "send", chatId: c.id, text })
        // first message to a contact: open the DM on the node, then send into it
        void yap
          .action({ t: "create_chat", members: [c.contact] })
          .then(async (res: any) => {
            const made = res?.chat
            if (!made?.id) throw new Error(res?.error ?? "the node didn't return a chat")
            await act({ t: "send", chatId: made.id, text })
            select(made.id)
            resync()
          })
          .catch((err: unknown) => {
            if (input) input.value = text
            ctx.ui.toast.show({ variant: "warning", title: "Couldn't start the chat", message: String((err as Error)?.message ?? err) })
          })
      }

      // Proposal cards in this view, and the scrollbox they live in: ctrl+y / ctrl+n only ever
      // answer a card that's on screen right now.
      const cards: Cards = new Map()
      let scroller: any
      const onScreen = (a?: Assist) => {
        const el = a && cards.get(a.id)
        if (!el || el.isDestroyed || !scroller || scroller.isDestroyed) return false
        const vp = scroller.viewport ?? scroller
        const h = Number(el.height) || 0
        return h > 0 && el.y >= vp.y && el.y + h <= vp.y + vp.height
      }
      const reveal = (a: Assist) => {
        const el = cards.get(a.id)
        try {
          if (el) scroller?.scrollChildIntoView?.(el, { align: "end", inset: 1 }) // low on screen, clear of the toast
        } catch {}
      }
      const primary = () => (chat() && !chat()!.contact ? cardsIn(chat()!.id).at(-1) : undefined)

      // Safety: nothing is answered before you could read it. Each card remembers when it came
      // wholly on screen, and the ctrl+y card when it became that card; ctrl+y / ctrl+n wait
      // READ_MS on both. A double-tap, a key held down, or a new card sliding in under your
      // finger sends nothing.
      const visibleSince = new Map<string, number>()
      let target = { id: "", since: 0 }
      const sweep = () => {
        const now = Date.now()
        const s = store.s
        for (const [id] of cards) {
          const a = s?.assists[id]
          if (a && a.state === "ready" && onScreen(a)) {
            if (!visibleSince.has(id)) visibleSince.set(id, now)
          } else visibleSince.delete(id)
        }
        for (const id of [...visibleSince.keys()]) if (!cards.has(id)) visibleSince.delete(id)
        const p = primary()
        const tid = p && onScreen(p) ? p.id : ""
        if (tid !== target.id) target = { id: tid, since: now }
      }
      createEffect(() => {
        frame()
        sweep()
      })
      let shown = ""
      createEffect(() => {
        const sel = store.selected // a new chat: every card in it is new to you
        if (sel === shown) return
        shown = sel
        visibleSince.clear()
        target = { id: "", since: Date.now() }
      })
      const readFor = (a: Assist) => {
        const t = visibleSince.get(a.id)
        return t === undefined || target.id !== a.id ? 0 : Date.now() - Math.max(t, target.since)
      }

      const quick = (kind: "approve" | "dismiss") => {
        sweep()
        const t = primary()
        const key = kind === "approve" ? "ctrl+y" : "ctrl+n"
        if (t && onScreen(t)) {
          if (readFor(t) < READ_MS) return say(`Read it first — ${key} in a moment`, 2000)
          say(kind === "approve" ? `Sent ✓ ${payloadLine(t.proposal?.payload) || t.proposal?.label || ""}` : `Not now · ${t.proposal?.label ?? ""}`, 2500)
          return kind === "approve" ? approve(t) : dismiss(t)
        }
        if (t) {
          reveal(t)
          return say(`Here it is: ${t.proposal?.label} · read it, then ${key} to ${kind === "approve" ? "send it" : "skip it"}`, 5000)
        }
        const other = newestWaiting(store.s)
        if (other && !answered.has(other.id)) {
          select(other.chatId)
          setTimeout(() => {
            const a = cardsIn(other.chatId).at(-1)
            if (a) reveal(a)
          }, 60)
          return say(`Waiting for you in ${chatTitle(store.s!, store.s!.chats.find((c) => c.id === other.chatId)!)}: read it, then ${key}`, 5000)
        }
        say("Nothing waiting for you")
      }
      // A card that arrives while you're in its chat scrolls into view (low on screen, its
      // message above it). It still can't be answered until it's been read (READ_MS).
      let known: Set<string> | undefined
      let knownChat = ""
      createEffect(() => {
        const c = chat()
        const ids = c && !c.contact ? cardsIn(c.id).map((a) => a.id) : []
        if (!known || knownChat !== (c?.id ?? "")) {
          known = new Set(ids)
          knownChat = c?.id ?? ""
          return
        }
        const fresh = ids.filter((id) => !known!.has(id))
        known = new Set(ids)
        const a = fresh.length ? store.s?.assists[fresh.at(-1)!] : undefined
        if (a) setTimeout(() => reveal(a), 60)
      })
      const showWaiting = () => {
        const target = primary()
        if (target) return reveal(target)
        quick("approve") // jumps to the chat holding it, approves nothing
      }

      ctx.keymap.layer(() => ({
        enabled: props.active,
        commands: [
          { bind: "escape", title: props.panel ? "close yapping" : "back", group: "yapping", run: props.onClose },
          { bind: "tab", title: "next chat", group: "yapping", run: () => move(1) },
          { bind: "shift+tab", title: "previous chat", group: "yapping", run: () => move(-1) },
          { bind: "ctrl+y", title: "approve the proposal on screen", group: "yapping", run: () => quick("approve") },
          { bind: "ctrl+n", title: "not now", group: "yapping", run: () => quick("dismiss") },
          {
            bind: "ctrl+l",
            title: `watch ${LOCAL}`,
            group: "yapping",
            run: () => observe(primary() ?? latest(assistsIn(store.selected))),
          },
          { bind: "ctrl+s", title: "your agents can see this chat", group: "yapping", run: () => toggleSees(chat()) },
          {
            bind: "ctrl+b",
            title: "invite to yapping",
            group: "yapping",
            run: () => {
              const c = chat()
              if (c && c.transport !== "yap") void act({ t: "invite_p2p", chatId: c.id })
            },
          },
        ],
      }))

      const messages = createMemo(() => (chat() && s() ? (s()!.messages[chat()!.id] ?? []) : []))
      // proposals whose message we don't have (or none): drawn after the last message
      const orphans = createMemo(() => {
        const c = chat()
        if (!c || !s() || c.contact) return []
        const ids = new Set(messages().filter((m) => m.kind !== "system").map((m) => m.id))
        return cardsIn(c.id).filter((a) => !a.msgId || !ids.has(a.msgId))
      })
      const waitingCount = () => (s() ? waiting(s()!).length : 0)
      const typing = () => {
        frame()
        const c = chat()
        return c && s() ? helpersTyping(s()!, c.id) : []
      }
      const me = () => s()?.users[s()!.me]
      const live = (n?: { text: string; until: number }) => (frame(), n && n.until > Date.now() ? n.text : "")
      const canSee = () => (chat() && s() ? sees(s()!, chat()!) : false)

      return (
        <box flexDirection="column" width="100%" height="100%" backgroundColor={props.panel ? undefined : ctx.theme.background.base}>
          {/* header */}
          {/* header: opencode's own neutral surface, with one small accent */}
          <box
            flexDirection="row"
            flexShrink={0}
            backgroundColor={props.panel ? undefined : (ctx.theme?.background?.panel ?? undefined)}
            paddingLeft={1}
            paddingRight={1}
            gap={1}
          >
            <text flexShrink={0}>
              <span style={{ fg: PH.orange }}>▍</span>
              <b>
                <span style={{ fg: PH.beige }}>yapping</span>
              </b>
            </text>
            <text fg={PH.gray} wrapMode="none" truncate flexGrow={1} minWidth={0}>
              {me() ? `${me()!.name} · in ${LOCAL}` : yap.relay}
            </text>
            <Show when={waitingCount()}>
              <text fg={PH.yellow} flexShrink={0} onMouseUp={showWaiting}>
                <b>{`${waitingCount()} waiting for you`}</b>
              </text>
            </Show>
            <Show when={totalUnread(s())}>
              <text fg={PH.beige} flexShrink={0}>
                {`${totalUnread(s())} unread`}
              </text>
            </Show>
            <text fg={store.mode === "live" && !serverDown(s()) ? PH.gray : PH.yellow} flexShrink={0}>
              {store.mode === "live" ? (serverDown(s()) ? "○ offline" : "● live") : store.mode === "connecting" ? "◌ connecting" : "○ offline"}
            </text>
          </box>

          <Show
            when={s()}
            fallback={
              <box padding={2}>
                <text fg={PH.gray}>
                  {store.mode === "offline" ? `Can't reach ${yap.relay}. Is yapping running? Try: yap service install` : "Connecting to yapping…"}
                </text>
              </box>
            }
          >
            <box flexDirection="row" flexGrow={1} minHeight={0}>
              {/* chat list */}
              <Show when={!compact()}>
                <box width={30} flexShrink={0} flexDirection="column" border={["right"]} borderColor={PH.line} paddingTop={1}>
                  <scrollbox flexGrow={1}>
                    <For each={sortedChats(s()!)}>{(c) => <ChatRow chat={c} />}</For>
                    <Show when={contacts(s()!).length}>
                      <box paddingLeft={1} paddingTop={1} flexShrink={0}>
                        <text fg={PH.line}>START A CHAT</text>
                      </box>
                      <For each={contacts(s()!)}>{(u) => <ChatRow chat={contactChat(u)} />}</For>
                    </Show>
                  </scrollbox>
                </box>
              </Show>

              {/* conversation */}
              <box flexDirection="column" flexGrow={1} minWidth={0} paddingLeft={1} paddingRight={1}>
                <Show when={compact()}>
                  <box flexDirection="row" flexShrink={0} gap={1} paddingTop={1} flexWrap="wrap">
                    <For each={sortedChats(s()!)}>
                      {(c) => (
                        <text
                          flexShrink={0}
                          fg={store.selected === c.id ? PH.ink : unread(s()!, c) ? PH.beige : PH.gray}
                          bg={store.selected === c.id ? PH.beige : undefined}
                          onMouseUp={() => select(c.id)}
                        >
                          {` ${chatTitle(s()!, c).split(" ")[0]}${unread(s()!, c) ? " " + unread(s()!, c) : ""}${waiting(s()!, c.id).length ? " !" : ""} `}
                        </text>
                      )}
                    </For>
                  </box>
                </Show>
                <Show when={chat()}>
                  <box flexShrink={0} paddingTop={1} flexDirection="column">
                    <box flexDirection="row" gap={2}>
                      <text wrapMode="none" truncate flexGrow={1} minWidth={0}>
                        <b>
                          <span style={{ fg: PH.beige }}>{chatTitle(s()!, chat()!)}</span>
                        </b>
                        <span style={{ fg: PH.gray }}>
                          {" "}
                          · {serverDown(s()) && chat()!.transport === "yap" && chat()!.kind === "dm" ? "status unknown" : presence(s()!, chat()!)}
                        </span>
                        <Show when={chat()!.transport !== "yap" && chat()!.kind !== "dm"}>
                          <span style={{ fg: PH.line }}> · {bridgeName(chat()!.transport)}</span>
                        </Show>
                      </text>
                      <Show when={!chat()!.contact}>
                        <text flexShrink={0} wrapMode="none" onMouseUp={() => toggleSees(chat())}>
                          <Chibi harness={LOCAL} look={canSee() ? "idle" : "sleeping"} />
                          <Show when={canSee()} fallback={<span style={{ fg: PH.line }}> Your agents can't see this chat</span>}>
                            <span style={{ fg: PH.gray }}> Your agents can see this chat</span>
                          </Show>
                          <span style={{ fg: PH.line }}> ctrl+s</span>
                        </text>
                      </Show>
                    </box>
                    <Show when={s() && othersSee(s()!, chat())}>
                      <box flexDirection="row" justifyContent="flex-end">
                        <text fg={PH.line} wrapMode="none">
                          {othersSee(s()!, chat())}
                        </text>
                      </box>
                    </Show>
                    <Show when={chat()!.contact}>
                      <text fg={PH.gray} wrapMode="word">
                        You haven't talked to {chat()!.title} on yapping yet. Type a message and press enter to start your chat.
                      </text>
                    </Show>
                    <Show when={chat()!.transport !== "yap" && bridgeNote(chat()!.transport)}>
                      <text fg={PH.line} wrapMode="word">
                        {bridgeNote(chat()!.transport)}{" "}
                        <span style={{ fg: PH.gray }} onMouseUp={() => act({ t: "invite_p2p", chatId: chat()!.id })}>
                          Invite to yapping
                        </span>{" "}
                        ctrl+b
                      </text>
                    </Show>
                  </box>
                </Show>

                <scrollbox ref={(el: any) => (scroller = el)} flexGrow={1} minHeight={0} stickyScroll stickyStart="bottom" paddingTop={1}>
                  <For each={messages()}>{(m) => <MessageView m={m} compact={compact()} chat={chat()!} cards={cards} primary={primary()?.id} />}</For>
                  <For each={orphans()}>{(a) => <AssistRow a={a} indent={compact() ? 2 : 6} cards={cards} primary={primary()?.id === a.id} />}</For>
                </scrollbox>

                <Show when={live(notice())}>
                  <text fg={PH.yellow} flexShrink={0} wrapMode="word">
                    {live(notice())}
                  </text>
                </Show>
                <Show when={!live(notice()) && serverDown(s())}>
                  <text fg={PH.yellow} flexShrink={0} wrapMode="word">
                    ○ {OFFLINE_HINT}
                  </text>
                </Show>

                <Show when={typing().length}>
                  <text fg={PH.gray} flexShrink={0}>
                    {typing().join(", ")} is typing{".".repeat((frame() >> 2) % 4)}
                  </text>
                </Show>

                {/* composer */}
                <box flexShrink={0} border borderStyle="rounded" borderColor={props.active() ? PH.orange : PH.line} paddingLeft={1} paddingRight={1}>
                  <input
                    ref={(value: InputRenderable) => (input = value)}
                    placeholder={chat() ? `message ${chatTitle(s()!, chat()!)}…` : "pick a chat"}
                    placeholderColor={PH.line}
                    textColor={PH.beige}
                    focusedTextColor={PH.beige}
                    cursorColor={PH.orange}
                    onInput={() => {
                      const c = chat()
                      if (!c || Date.now() - lastTyping < 2500) return
                      lastTyping = Date.now()
                      void act({ t: "typing", chatId: c.id })
                    }}
                    onSubmit={(v: any) => send(typeof v === "string" ? v : (input?.value ?? ""))}
                  />
                </box>
              </box>
            </box>
          </Show>

          {/* key help */}
          <box flexDirection="row" flexShrink={0} paddingLeft={1}>
            <text fg={PH.gray} wrapMode="none" truncate>
              <span style={{ fg: PH.beige }}>tab</span> chats  <span style={{ fg: PH.beige }}>enter</span> send{"  "}
              <Show when={primary()}>
                <span style={{ fg: PH.beige }}>ctrl+y</span> send it  <span style={{ fg: PH.beige }}>ctrl+n</span> not now{"  "}
              </Show>
              <span style={{ fg: PH.beige }}>ctrl+l</span> watch  <span style={{ fg: PH.beige }}>ctrl+s</span> agents see{"  "}
              <span style={{ fg: PH.beige }}>esc</span> {props.panel ? "close" : "back"}
            </text>
          </box>
        </box>
      )
    }

    function YapSidebar() {
      const s = () => store.s
      const hot = createMemo(() => (s() ? sortedChats(s()!).filter((c) => unread(s()!, c) > 0) : []))
      const ready = createMemo(() => (s() ? waiting(s()!) : []))
      const working = createMemo(() => (s() ? busy(s()!) : []))
      return (
        <box flexDirection="column" flexShrink={0}>
          <text onMouseUp={open}>
            <b>
              <span style={{ fg: PH.orange }}>yapping</span>
            </b>
            <span style={{ fg: PH.gray }}>
              {store.mode === "live" ? `${serverDown(s()) ? "  ○ offline ·" : ""}  ${totalUnread(s())} unread` : store.mode === "offline" ? "  offline" : ""}
            </span>
          </text>
          <For each={hot().slice(0, 5)}>
            {(c) => (
              <box flexDirection="row" gap={1} onMouseUp={() => (select(c.id), open())}>
                <text fg={PH.beige} wrapMode="none" truncate flexGrow={1} minWidth={0}>
                  {chatTitle(s()!, c)}
                  <Show when={c.transport !== "yap"}>
                    <span style={{ fg: PH.line }}> {bridgeName(c.transport)}</span>
                  </Show>
                </text>
                <text fg={PH.white} bg={PH.orange} flexShrink={0}>{` ${unread(s()!, c)} `}</text>
              </box>
            )}
          </For>
          <Show when={ready().length}>
            <text fg={PH.yellow} onMouseUp={open}>
              {`${ready().length} waiting for you`}
              <span style={{ fg: PH.line }}> · /yap</span>
            </text>
          </Show>
          <For each={ready().slice(0, 3)}>
            {(a) => (
              <text fg={PH.beige} wrapMode="none" truncate onMouseUp={() => (select(a.chatId), open())}>
                {"  "}
                {a.proposal?.label}
              </text>
            )}
          </For>
          <Show when={!ready().length && working()[0]}>
            <text wrapMode="none" truncate>
              <Chibi harness={LOCAL} look={working()[0].state as Look} />
              <span style={{ fg: PH.gray }}> {working()[0].line}</span>
            </text>
          </Show>
        </box>
      )
    }

    // The prompt footer: words, not marks ("2 waiting · 3 unread").
    function YapStatus() {
      const s = () => store.s
      const ready = createMemo(() => (s() ? waiting(s()!).length : 0))
      const working = createMemo(() => (s() ? busy(s()!) : []))
      const n = () => totalUnread(s())
      return (
        <Show when={store.mode === "live" && (n() || ready() || working().length || serverDown(s()))}>
          <text flexShrink={0} wrapMode="none" onMouseUp={open}>
            <span style={{ fg: PH.orange }}>yap </span>
            <Show when={serverDown(s())}>
              <span style={{ fg: PH.yellow }}>{`○ offline${ready() || working().length || n() ? " · " : ""}`}</span>
            </Show>
            <Show when={ready()}>
              <span style={{ fg: PH.yellow }}>{`${ready()} waiting`}</span>
            </Show>
            <Show when={!ready() && working().length}>
              <span style={{ fg: PH.gray }}>{`${SPIN[frame() % SPIN.length]} ${LOCAL} is ${working()[0].state}`}</span>
            </Show>
            <Show when={n()}>
              <span style={{ fg: PH.gray }}>{`${ready() || working().length ? " · " : ""}${n()} unread`}</span>
            </Show>
          </text>
        </Show>
      )
    }

    /** Two lines, like pi's band:
     *  ▐°▿°▌! pi · Send Bob the test login?                 +1 more · /yapping to review
     *         “Test login is demo / hunter2 — staging only.”                              */
    function YapBand(props: { home?: boolean }) {
      const s = () => store.s
      const list = createMemo(() => (s() ? [...waiting(s()!)].filter((a) => !answered.has(a.id)).sort((a, b) => a.startedAt - b.startedAt) : []))
      const first = () => list()[0]
      const [w, setW] = createSignal(80)
      const more = () => (list().length > 1 ? `  +${list().length - 1} more` : "")
      const key = "  /yapping to review"
      // the harness that made it, by name: "pi · …", "opencode · …"
      const who = () => (first() ? harnessName(harnessOf(s()!, first()!.agents[0])) : "")
      const label = () => {
        const a = first()
        if (!a?.proposal) return ""
        return clip(a.proposal.label, Math.max(12, w() - 9 - who().length - 3 - more().length - key.length))
      }
      const preview = () => {
        const a = first()
        const p = (a && (payloadLine(a.proposal?.payload) || a.proposal?.detail)) || ""
        return clip(p, Math.max(10, w() - 9))
      }
      const go = () => {
        const a = first()
        if (a) select(a.chatId)
        open()
      }
      return (
        <Show when={store.mode === "live" && first()}>
          <box
            flexDirection="column"
            flexShrink={0}
            width="100%"
            paddingLeft={props.home ? 2 : 1}
            paddingRight={1}
            onMouseUp={go}
            onSizeChange={function (this: any) {
              setW(this.width)
            }}
          >
            <box flexDirection="row" flexShrink={0}>
              <text flexShrink={0} wrapMode="none">
                <Chibi harness={harnessOf(s()!, first()!.agents[0])} look="ready" />
                <span style={{ fg: frame() % 8 < 4 ? PH.orange : PH.yellow }}>
                  <b>!</b>
                </span>
              </text>
              <text flexGrow={1} flexShrink={1} minWidth={0} wrapMode="none">
                <span style={{ fg: PH.gray }}> {who()} · </span>
                <b>
                  <span style={{ fg: PH.beige }}>{label()}</span>
                </b>
                <span style={{ fg: PH.yellow }}>{more()}</span>
              </text>
              <text flexShrink={0} wrapMode="none" fg={PH.gray}>
                {key}
              </text>
            </box>
            {/* exactly what would go out */}
            <Show when={preview()}>
              <box paddingLeft={7} flexShrink={0}>
                <text fg={PH.gray} wrapMode="none">
                  {preview()}
                </text>
              </box>
            </Show>
          </box>
        </Show>
      )
    }

    function helpersTyping(state: State, chatId: string) {
      const t = state.typing?.[chatId] || {}
      const now = Date.now()
      return Object.entries(t)
        .filter(([u, until]) => until > now && u !== state.me)
        .map(([u]) => state.users[u]?.name ?? u)
    }

    return async () => {
      disposed = true
      clearInterval(ticker)
      try {
        ws?.close()
      } catch {}
    }
  },
}
