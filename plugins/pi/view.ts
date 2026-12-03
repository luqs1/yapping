// yapping for pi — a Discord-styled full-screen chat view.
//
//  ┌rail┬──── channels ────┬──────────── messages ──────────────┬─ profile ─┐
//  │ 💬 │ Find a convo     │ @ Finn · in opencode  ◉ pi sees it │ banner    │
//  │ ── │ DIRECT MESSAGES  │  F  Finn  Today at 18:02           │ Finn      │
//  │ f26│ ● Finn        2  │ ▀▀▀ can we grab 30 min thursday?   │ @finn     │
//  │ ⇄  │ ◐ Nikita         │      ▄▄▄▄▄ ▄▄▄▄▄  Talking to Finn… │ in opencode│
//  │    │                  │      • • ▀ • • ▀  …20 min after 4  │           │
//  │    │ Luqmaan · pi     │ ⊕ Message @Finn                    │           │
//  └────┴──────────────────┴────────────────────────────────────┴───────────┘
//
// The only agent in here is *your harness's agent*, drawn as a tiny chibi of
// its mark (see shared/chibi.js) hanging under the message it's dealing with.

import { type Component, type Focusable, Input, matchesKey, type TUI, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { agentLabel, canSee, chatTitle, contacts, OFFLINE_HINT, otherHuman, payloadLine, presence, resolveChat, resolvePerson, sentWith, serverDown, shortUrl, timeOf, unread, unsent, waitingAssists, type YapClient } from "./client.ts";

// ── Discord palette (truecolour) ─────────────────────────────────────────────
export const C = {
	rail: "#1E1F22",
	side: "#2B2D31",
	main: "#313338",
	panel: "#232428",
	input: "#383A40",
	selected: "#404249",
	embed: "#2B2D31",
	chip: "#2B2D31",
	chipMine: "#373B5C",
	text: "#DBDEE1",
	header: "#F2F3F5",
	white: "#FFFFFF",
	muted: "#949BA4",
	dim: "#6D6F78",
	rule: "#3F4147",
	blurple: "#5865F2",
	online: "#23A55A",
	idle: "#F0B232",
	offline: "#80848E",
	red: "#F23F43",
	link: "#00A8FC",
	green: "#57F287",
};

// Harness marks, as in shared/chibi.js (MARKS). Dark marks get inverted on Discord's dark grey.
const MARKS: Record<string, { color: string; ink: string }> = {
	claude: { color: "#D97757", ink: "#3D1F12" },
	opencode: { color: "#1A1A1A", ink: "#FFFFFF" },
	pi: { color: "#5B6CF0", ink: "#FFFFFF" },
	codex: { color: "#10A37F", ink: "#FFFFFF" },
};

const rgb = (h: string) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
export const fg = (h: string) => `\x1b[38;2;${rgb(h).join(";")}m`;
export const bg = (h: string) => `\x1b[48;2;${rgb(h).join(";")}m`;
const B = "\x1b[1m";
const NB = "\x1b[22m";
const I = "\x1b[3m";
const NI = "\x1b[23m";
const BG0 = "\x1b[49m"; // "back to the surrounding background" — rewritten by fill()
export const paint = (h: string, s: string) => `${fg(h)}${s}\x1b[39m`;
const bold = (s: string) => `${B}${s}${NB}`;

/** Exactly `width` columns on background `h`. Nested `\x1b[49m`/resets fall back to `h`. */
export function fill(content: string, width: number, h: string): string {
	if (width <= 0) return "";
	const b = bg(h);
	const body = truncateToWidth(content, width, "…", true);
	return b + body.split("\x1b[0m").join(`\x1b[0m${b}`).split(BG0).join(b);
}
/** An inline chip/tag with its own background, returning to the surrounding one. */
const chip = (s: string, h: string) => `${bg(h)}${s}${BG0}`;
const center = (s: string, w: number) => {
	const v = visibleWidth(s);
	if (v >= w) return s;
	const l = Math.floor((w - v) / 2);
	return " ".repeat(l) + s + " ".repeat(w - v - l);
};
const statusColor = (u: any) => (u?.bridge ? C.offline : u?.status === "online" ? C.online : u?.status === "away" ? C.idle : C.offline);
const dot = (u: any) => paint(statusColor(u), u?.status === "online" ? "●" : u?.bridge ? "◌" : "◐");
const lum = (h: string) => {
	const [r, g, b] = rgb(h);
	return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
};

const ATTACH_BAR: Record<string, string> = { link: C.link, file: C.blurple, event: C.green };
const SETTLE_MS = 6000;
/** A card answers ctrl+y / ctrl+n only once it has been on screen (and the bottom card) this long. */
export const READ_MS = 700;
/** y / n on a card ↑ just focused wait this long, so a held or auto-repeated key can't answer it. */
export const FOCUS_MS = 300;

/** Each harness's one-cell mark, for the places a chibi doesn't fit. */
export const GLYPH: Record<string, string> = { pi: "π", claude: "✳", opencode: "◧", codex: "◎" };
export const markColor = (h: string) => {
	const c = MARKS[h]?.color ?? "#5B6CF0";
	return lum(c) < 0.18 ? "#E3E5E8" : c;
};
/** The harness that made an assist (the node records it), else the one you're in. */
export const harnessOfAssist = (a: any, fallback: string) => a?.agents?.[0]?.harness || fallback;

// ── the chibi: a 5×2-cell block mark with eyes ───────────────────────────────
type Pose = "up" | "down";
const EYES = { center: " • • ", left: "• •  ", right: "  • •", blink: " - - ", happy: " ^ ^ ", sleepy: " ‑ ‑ " };

export function chibi(harness: string, state: string, tick: number, phase = 0, reduced = false): [string, string] {
	let { color, ink } = MARKS[harness] ?? { color: "#5B6CF0", ink: "#FFFFFF" };
	if (lum(color) < 0.18) [color, ink] = ["#E3E5E8", color]; // opencode's black mark on dark grey
	const t = tick + phase;
	let pose: Pose = "up";
	let eyes = EYES.center;
	if (!reduced) {
		switch (state) {
			case "reading":
				eyes = [EYES.left, EYES.left, EYES.center, EYES.right, EYES.right, EYES.center][t % 6];
				break;
			case "talking":
				pose = Math.floor(t / 2) % 2 ? "down" : "up"; // jiggle
				break;
			case "working":
				pose = Math.floor(t / 4) % 2 ? "down" : "up";
				eyes = Math.floor(t / 4) % 2 ? EYES.right : EYES.center;
				break;
			case "ready":
				pose = [0, 1, 1, 0, 0, 0][t % 6] ? "up" : "down"; // hop
				break;
			case "waiting":
				eyes = t % 18 === 0 ? EYES.blink : EYES.center;
				break;
		}
	}
	if (state === "done" || state === "dismissed") {
		pose = "down";
		eyes = EYES.happy;
	}
	if (state === "sleeping") {
		pose = "down";
		eyes = EYES.sleepy;
	}
	const face = `${bg(color)}${fg(ink)}${bold(eyes)}\x1b[39m${BG0}`;
	return pose === "up" ? [face, paint(color, "▀▀▀▀▀")] : [paint(color, "▄▄▄▄▄"), face];
}

type Server = { id: string; name: string; icon: string; chats: any[] };

function initials(title: string) {
	const w = String(title).split(/[\s-]+/)[0] ?? "";
	return (w[0] ?? "#") + (w.match(/\d+/)?.[0] ?? w.slice(1, 3));
}

export function serversOf(state: any): Server[] {
	const lastTs = (c: any) => state.messages[c.id]?.at(-1)?.ts ?? 0;
	const byRecent = (a: any, b: any) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || lastTs(b) - lastTs(a);
	const dms = state.chats.filter((c: any) => c.kind === "dm" && c.transport === "yap").sort(byRecent);
	const groups = state.chats.filter((c: any) => c.kind === "group");
	const bridged = state.chats.filter((c: any) => c.kind !== "group" && c.transport !== "yap").sort(byRecent);
	// People you can message but haven't yet: "start a chat" entries under the DMs.
	const people = contacts(state).map((u: any) => contactChat(state, u));
	const out: Server[] = [{ id: "dms", name: "Direct Messages", icon: "💬", chats: [...dms, ...people] }];
	for (const g of groups) out.push({ id: g.id, name: String(g.title).split(/\s+/)[0], icon: initials(g.title), chats: [g] });
	if (bridged.length) out.push({ id: "bridges", name: "Bridges", icon: "⇄", chats: bridged });
	return out;
}

/** A not-yet-started DM with a contact: shown in the list, created on the first message. */
export function contactChat(state: any, u: any) {
	return { id: `new:${u.id}`, kind: "dm", transport: "yap", title: u.name ?? u.id, members: [state.me, u.id], contact: u.id, sees: {}, unread: {} };
}

/** "Alice's agents can see this chat": the other people's switches, which you can't change. */
export function othersSee(state: any, c: any): string {
	if (!c || c.contact) return "";
	const who = (c.members || []).filter((id: string) => id !== state.me && c.sees?.[id]).map((id: string) => state.users?.[id]?.name ?? id);
	if (!who.length) return "";
	// "agents", as the notices in the chat say: one switch covers all of theirs
	if (who.length === 1) return `${who[0]}'s agents can see this chat`;
	return `${who.slice(0, -1).join(", ")} and ${who.at(-1)}'s agents can see this chat`;
}

export interface YapViewOptions {
	initialChat?: string;
	onClose: () => void;
	reducedMotion?: boolean;
	observe?: boolean;
}

export class YapView implements Component, Focusable {
	private input = new Input();
	private _focused = false;
	private chatId: string | null = null;
	private scroll = 0;
	private showProfile = true;
	private observing: string | null = null; // assist id shown in the observation popout
	private tick = 0;
	private timer: ReturnType<typeof setInterval> | null = null;
	private unsub: () => void;
	private lastTyping = 0;
	private flash: { text: string; until: number } | null = null;
	private doneSeen = new Map<string, number>(); // assist id → when we first saw it settle
	// Proposal cards. Typing never approves anything: y/n only act once ↑ has put
	// focus on a card (drawn highlighted); ctrl+y/ctrl+n act on the card shown on screen.
	private cardFocus: string | null = null; // assist id ↑ moved onto
	private cardOrder: string[] = []; // ready cards in this chat, top → bottom, as last drawn
	private cardRows = new Map<string, [number, number]>(); // id → [first, last+1] line in the message list
	private visibleCards: string[] = []; // the ones wholly on screen in the last frame
	// Safety: nothing is answered before you could read it.
	private visibleSince = new Map<string, number>(); // id → when it came wholly on screen
	private target: { id: string | null; since: number } = { id: null, since: 0 }; // the ctrl+y card, and since when
	private focusedAt = 0; // when cardFocus last moved
	private answered = new Set<string>(); // acted on here; the node's echo may lag
	// "Find a conversation": ctrl+k (or / in an empty composer) types into it; ⏎ opens the top match.
	private find: string | null = null;
	private sideW = 0; // the chat list's width in the last frame (0: hidden, so find shows above the composer)
	private findAt = 0; // which match ↑↓ is on

	/** Settled = done/dismissed for more than SETTLE_MS: fade to a tiny mark. */
	private settled(a: any): boolean {
		if (a.state !== "done" && a.state !== "dismissed") return false;
		if (!this.doneSeen.has(a.id)) this.doneSeen.set(a.id, Date.now());
		return Date.now() - this.doneSeen.get(a.id)! > SETTLE_MS;
	}

	get focused() {
		return this._focused;
	}
	set focused(v: boolean) {
		this._focused = v;
		this.input.focused = v;
	}

	constructor(
		private tui: TUI,
		private yap: YapClient,
		private opts: YapViewOptions,
	) {
		this.unsub = yap.subscribe((state, ev) => this.onEvent(state, ev));
		if (yap.state) {
			for (const a of Object.values(yap.state.assists || {}) as any[]) if (a.state === "done" || a.state === "dismissed") this.doneSeen.set(a.id, 0);
			this.pickInitial(yap.state);
		}
		this.timer = setInterval(() => {
			this.tick++;
			if (this.animating()) this.tui.requestRender();
		}, 160);
	}

	private get me() {
		return this.yap.opts.client; // the harness this view lives in: your agent is pi here
	}

	// ── state ────────────────────────────────────────────────────────────────
	private get state() {
		return this.yap.state;
	}

	private pickInitial(state: any) {
		let want = this.opts.initialChat ? resolveChat(state, this.opts.initialChat) : undefined;
		if (!want && this.opts.initialChat) {
			const u = resolvePerson(state, this.opts.initialChat);
			if (u) want = contactChat(state, u);
		}
		const lastTs = (c: any) => state.messages[c.id]?.filter((m: any) => m.kind !== "system").at(-1)?.ts ?? 0;
		const unreadChat = state.chats.filter((c: any) => unread(state, c) > 0).sort((a: any, b: any) => lastTs(b) - lastTs(a))[0];
		const pinned = state.chats.find((c: any) => c.pinned);
		// a proposal waiting for you comes first: that's what the band told you about
		const waiting = waitingAssists(state).sort((a: any, b: any) => b.startedAt - a.startedAt)[0];
		const waitingChat = waiting && state.chats.find((c: any) => c.id === waiting.chatId);
		const firstContact = contacts(state)[0];
		this.select((want ?? waitingChat ?? unreadChat ?? pinned ?? state.chats[0] ?? (firstContact && contactChat(state, firstContact)))?.id ?? null);
		if (this.opts.observe) {
			const a = this.latestAssist();
			if (a) this.observing = a.id;
		}
	}

	private select(chatId: string | null) {
		if (!chatId || chatId === this.chatId) return;
		this.chatId = chatId;
		this.scroll = 0;
		this.observing = null;
		this.focus(null);
		this.cardOrder = [];
		this.visibleCards = [];
		this.visibleSince.clear();
		this.target = { id: null, since: Date.now() };
		this.markRead();
	}

	private focus(id: string | null) {
		if (id !== this.cardFocus) this.focusedAt = Date.now();
		this.cardFocus = id;
	}

	/** How long a card has been wholly on screen (-1: it isn't). */
	private onScreenFor(id: string): number {
		const t = this.visibleSince.get(id);
		return t === undefined || !this.visibleCards.includes(id) ? -1 : Date.now() - t;
	}

	/** The card ctrl+y means (the bottom one, while it's on screen), and whether it's been there long enough. */
	private armed(a: any): boolean {
		if (this.target.id !== a.id) this.target = { id: a.id, since: Date.now() };
		return this.onScreenFor(a.id) >= READ_MS && Date.now() - this.target.since >= READ_MS;
	}

	private tooSoon(key: string) {
		this.toast(`Read it first — ${key} in a moment`);
	}

	private get chat(): any {
		const s = this.state;
		if (!s || !this.chatId) return undefined;
		const real = s.chats.find((c: any) => c.id === this.chatId);
		if (real) return real;
		if (this.chatId.startsWith("new:")) {
			const id = this.chatId.slice(4);
			// the DM may exist now (started here or by them): go to it
			const dm = s.chats.find((c: any) => c.kind === "dm" && c.members.includes(id) && c.members.includes(s.me));
			if (dm) {
				this.chatId = dm.id;
				return dm;
			}
			const u = s.users?.[id];
			if (u) return contactChat(s, { ...u, id });
		}
		return undefined;
	}

	private markRead() {
		const c = this.chat;
		if (c && !c.contact && unread(this.state, c) > 0) this.yap.send({ t: "read", chatId: c.id });
	}

	private onEvent(state: any, ev: any) {
		if (!this.chatId && state) this.pickInitial(state);
		if (ev?.type === "message" && ev.chatId === this.chatId && ev.message.from !== state.me) this.markRead();
		this.tui.requestRender();
	}

	private assistsIn(chatId: string): any[] {
		return Object.values(this.state?.assists || {}).filter((a: any) => a.chatId === chatId) as any[];
	}

	private latestAssist(): any {
		if (!this.chatId) return null;
		return this.assistsIn(this.chatId)
			.filter((a) => a.log?.length || a.state === "ready")
			.sort((a, b) => b.startedAt - a.startedAt)[0];
	}

	/** Ready proposals in the open chat (only when your agents can see it), as drawn: top → bottom. */
	private readyHere(): any[] {
		const c = this.chat;
		if (!c || c.contact || !canSee(this.state, c)) return [];
		const ready = this.assistsIn(c.id).filter((a) => a.state === "ready" && !this.answered.has(a.id));
		const at = (a: any) => {
			const i = this.cardOrder.indexOf(a.id);
			return i < 0 ? 1e9 + a.startedAt : i;
		};
		return ready.sort((a, b) => at(a) - at(b) || a.startedAt - b.startedAt);
	}

	private act(kind: "approve" | "dismiss", a: any) {
		if (this.answered.has(a.id)) return;
		this.answered.add(a.id);
		this.yap.send({ t: kind, chatId: a.chatId, assistId: a.id });
		// replaces any "press again" notice
		this.toast(kind === "approve" ? `Sent ✓  ${payloadLine(a.proposal?.payload) || a.proposal?.label || ""}` : `Not now  ${a.proposal?.label ?? ""}`);
		this.focus(null);
	}

	/** ctrl+y / ctrl+n with no card focused: act only on a card that's on screen right now. */
	private quickAct(kind: "approve" | "dismiss") {
		const s = this.state;
		const ready = this.readyHere();
		// the bottom card, which is the one that says ctrl+y, and only while it's on screen
		const target = ready.at(-1);
		if (target && this.visibleCards.includes(target.id)) {
			// on screen, but only just (revealed, scrolled in, a new card slid under it): not yet
			if (!this.armed(target)) return this.tooSoon(kind === "approve" ? "ctrl+y" : "ctrl+n");
			return this.act(kind, target);
		}
		if (ready.length) {
			// it's here but scrolled away: show it first, act on a later press
			this.focus(ready.at(-1).id);
			this.toast(`Here it is. ${kind === "approve" ? "y" : "n"} or ctrl+${kind === "approve" ? "y" : "n"} again to ${kind === "approve" ? (ready.at(-1).proposal?.action ?? "send").toLowerCase() : "skip it"}`);
			return;
		}
		const elsewhere = waitingAssists(s).sort((a: any, b: any) => b.startedAt - a.startedAt)[0];
		if (elsewhere) {
			this.select(elsewhere.chatId);
			this.toast(`Waiting for you in ${chatTitle(s, this.chat)}: ↑ to review it`);
		} else this.toast("Nothing waiting for you");
	}

	/** Chats and people matching the find box, best first. */
	private findMatches(): any[] {
		const s = this.state;
		if (!s || this.find === null) return [];
		const q = this.find.trim().toLowerCase().replace(/^[@#]/, "");
		const all = serversOf(s).flatMap((sv) => sv.chats);
		if (!q) return all;
		const keys = (c: any) => [chatTitle(s, c), c.title, ...(c.members || []).map((id: string) => s.users?.[id]?.name)].filter(Boolean).map((k: string) => String(k).toLowerCase());
		const starts = all.filter((c) => keys(c).some((k) => k.startsWith(q) || k.split(/[\s-]+/).some((w) => w.startsWith(q))));
		const has = all.filter((c) => !starts.includes(c) && keys(c).some((k) => k.includes(q)));
		return [...starts, ...has];
	}

	private findKey(data: string): void {
		const list = this.findMatches();
		if (matchesKey(data, "escape") || matchesKey(data, "ctrl+k")) this.find = null;
		else if (matchesKey(data, "enter")) {
			const c = list[Math.min(this.findAt, list.length - 1)];
			if (c) this.select(c.id);
			else this.toast(`No chat or person matches “${this.find}”`);
			this.find = null;
		} else if (matchesKey(data, "up")) this.findAt = Math.max(0, this.findAt - 1);
		else if (matchesKey(data, "down")) this.findAt = Math.min(Math.max(0, list.length - 1), this.findAt + 1);
		else if (matchesKey(data, "backspace")) {
			if (this.find) this.find = this.find.slice(0, -1);
			else this.find = null;
			this.findAt = 0;
		} else if (data.length === 1 && data >= " " && data !== "\x7f") {
			this.find += data;
			this.findAt = 0;
		}
		this.tui.requestRender();
	}

	private moveChat(dir: number) {
		const flat = serversOf(this.state).flatMap((sv) => sv.chats);
		const i = flat.findIndex((c) => c.id === this.chatId);
		const next = flat[(i + dir + flat.length) % flat.length];
		this.select(next?.id);
	}

	private animating() {
		const s = this.state;
		if (!s) return true;
		if (this.flash && this.flash.until > Date.now()) return true;
		if (this.chat && canSee(s, this.chat) && this.assistsIn(this.chatId!).some((a) => !this.settled(a) || Date.now() - (this.doneSeen.get(a.id) ?? 0) < SETTLE_MS + 1000)) return true;
		const t = s.typing?.[this.chatId ?? ""] || {};
		return Object.values(t).some((until: any) => until > Date.now());
	}

	private toast(text: string) {
		this.flash = { text, until: Date.now() + (text.length > 60 ? 5000 : 2500) };
		this.tui.requestRender();
	}

	// ── input ────────────────────────────────────────────────────────────────
	handleInput(data: string): void {
		const s = this.state;
		if (this.observing) {
			if (matchesKey(data, "escape") || data === "o" || matchesKey(data, "ctrl+o") || matchesKey(data, "enter")) this.observing = null;
			this.tui.requestRender();
			return;
		}
		if (s && this.find !== null) return this.findKey(data);
		// a focused proposal card: the only place plain y / n mean anything
		if (s && this.cardFocus) {
			const cards = this.readyHere();
			const i = cards.findIndex((a) => a.id === this.cardFocus);
			const yes = data === "y" || data === "Y" || matchesKey(data, "ctrl+y");
			const no = data === "n" || data === "N" || matchesKey(data, "ctrl+n");
			if (i < 0) this.focus(null);
			else if (yes || no) {
				// a card that just got focus, or just came on screen, can't be answered yet:
				// not by a held key, an auto-repeat, or a second press right after the first
				const key = data.length === 1 ? data.toLowerCase() : yes ? "ctrl+y" : "ctrl+n";
				if (Date.now() - this.focusedAt < FOCUS_MS || this.onScreenFor(cards[i].id) < READ_MS) return void (this.tooSoon(key), this.tui.requestRender());
				return void (this.act(yes ? "approve" : "dismiss", cards[i]), this.tui.requestRender());
			} else if (data === "o" || matchesKey(data, "ctrl+o")) return void ((this.observing = cards[i].id), this.tui.requestRender());
			else if (matchesKey(data, "up")) return void (this.focus(cards[Math.max(0, i - 1)].id), this.tui.requestRender());
			else if (matchesKey(data, "down")) return void (this.focus(cards[i + 1]?.id ?? null), this.tui.requestRender());
			else if (matchesKey(data, "escape") || matchesKey(data, "enter")) return void (this.focus(null), this.tui.requestRender());
			else this.focus(null); // anything else goes back to the composer, and is handled there
		}
		if (matchesKey(data, "escape") || (matchesKey(data, "ctrl+c") && !this.input.getValue())) {
			this.opts.onClose();
			return;
		}
		const empty = !this.input.getValue();
		if (matchesKey(data, "ctrl+c")) {
			this.input.setValue("");
		} else if (!s) {
			return;
		} else if (matchesKey(data, "ctrl+k") || (empty && data === "/")) {
			this.find = "";
			this.findAt = 0;
		} else if (matchesKey(data, "alt+up") || matchesKey(data, "alt+down")) {
			this.moveChat(matchesKey(data, "alt+up") ? -1 : 1);
		} else if (matchesKey(data, "up") && empty && this.readyHere().length) {
			// ↑ from an empty composer steps onto the nearest proposal card
			this.focus(this.readyHere().at(-1).id);
		} else if (matchesKey(data, "up") || matchesKey(data, "down")) {
			this.moveChat(matchesKey(data, "up") ? -1 : 1);
		} else if (matchesKey(data, "tab") || matchesKey(data, "shift+tab")) {
			const svs = serversOf(s);
			const i = svs.findIndex((sv) => sv.chats.some((c) => c.id === this.chatId));
			const next = svs[(i + (matchesKey(data, "tab") ? 1 : -1) + svs.length) % svs.length];
			this.select(next?.chats[0]?.id);
		} else if (matchesKey(data, "pageUp")) {
			this.scroll += 8;
		} else if (matchesKey(data, "pageDown")) {
			this.scroll = Math.max(0, this.scroll - 8);
		} else if (matchesKey(data, "ctrl+y")) {
			this.quickAct("approve");
		} else if (matchesKey(data, "ctrl+n")) {
			this.quickAct("dismiss");
		} else if ((empty && data === "o") || matchesKey(data, "ctrl+o")) {
			const a = this.latestAssist();
			if (a && canSee(s, this.chat)) this.observing = a.id;
			else this.toast(`nothing for ${s.harnesses?.[this.me]?.name ?? "your agent"} to show here`);
		} else if (matchesKey(data, "ctrl+s")) {
			const c = this.chat;
			if (c?.contact) this.toast("Send a first message to start this chat");
			else if (c) {
				const on = !canSee(s, c);
				this.yap.send({ t: "set_sees", chatId: c.id, on });
				const others = c.members.filter((id: string) => id !== s.me).map((id: string) => s.users[id]?.name ?? id);
				this.toast(
					on
						? `Your agents can see this chat now: they read it and may suggest things; nothing goes out without your yes.${c.transport === "yap" ? ` ${others.join(", ")} ${others.length > 1 ? "are" : "is"} told.` : ""}`
						: `Your agents can't see this chat any more.`,
				);
			}
		} else if (matchesKey(data, "ctrl+p")) {
			const c = this.chat;
			if (c && !c.contact && c.transport !== "yap") {
				this.yap.send({ t: "invite_p2p", chatId: c.id });
				this.toast(`Invite sent to ${chatTitle(s, c)}`);
			}
		} else if (matchesKey(data, "ctrl+r")) {
			const m = (s.messages[this.chatId!] || []).filter((x: any) => x.kind !== "system" && x.from !== s.me).at(-1);
			if (m) this.yap.send({ t: "react", chatId: this.chatId, msgId: m.id, emoji: "😂" });
		} else if (matchesKey(data, "ctrl+t")) {
			this.showProfile = !this.showProfile;
		} else if (matchesKey(data, "enter")) {
			const text = this.input.getValue();
			const c = this.chat;
			if (!text.trim()) {
				// nothing to send
			} else if (!c) {
				this.toast("Pick someone first: ↑↓ to choose a chat");
			} else if (c.contact) {
				this.input.setValue("");
				this.toast(`Starting a chat with ${c.title}…`);
				this.yap
					.startChat(c.contact)
					.then((chat) => {
						if (!chat) throw new Error("the node didn't return a chat");
						this.chatId = chat.id;
						this.yap.send({ t: "send", chatId: chat.id, text });
						this.tui.requestRender();
					})
					.catch((e) => {
						this.input.setValue(text);
						this.toast(`Couldn't start the chat: ${(e as Error).message}`);
					});
			} else {
				this.yap.send({ t: "send", chatId: c.id, text });
				this.input.setValue("");
				this.scroll = 0;
			}
		} else {
			const before = this.input.getValue();
			this.input.handleInput(data);
			const c = this.chat;
			if (c && !c.contact && this.input.getValue() !== before && Date.now() - this.lastTyping > 2500) {
				this.lastTyping = Date.now();
				this.yap.send({ t: "typing", chatId: c.id });
			}
		}
		this.tui.requestRender();
	}

	// ── render ───────────────────────────────────────────────────────────────
	render(width: number): string[] {
		const H = Math.max(12, this.tui.terminal.rows);
		const s = this.state;
		if (!s) return this.renderEmpty(width, H);
		if (!this.chat) this.pickInitial(s);

		const RW = width >= 50 ? 6 : 0;
		const SW = width >= 100 ? 26 : width >= 72 ? 22 : 0;
		this.sideW = SW;
		const PW = this.showProfile && width >= 130 ? 30 : 0;
		const MW = width - RW - SW - PW;

		const rail = RW ? this.renderRail(s, H) : [];
		const side = SW ? this.renderSidebar(s, SW, H) : [];
		let main = this.renderMain(s, MW, H);
		if (this.observing) main = this.overlayObservation(s, main, MW, H);
		const panel = PW ? this.renderPanel(s, PW, H) : [];

		const out: string[] = [];
		for (let r = 0; r < H; r++) {
			out.push(
				(RW ? fill(rail[r] ?? "", RW, C.rail) : "") +
					(SW ? fill(side[r] ?? "", SW, r >= H - 2 ? C.panel : C.side) : "") +
					fill(main[r] ?? "", MW, C.main) +
					(PW ? fill(panel[r] ?? "", PW, C.panel) : ""),
			);
		}
		return out;
	}

	private renderEmpty(width: number, H: number) {
		const msg =
			this.yap.mode === "offline"
				? this.yap.opts.relay
					? `relay offline at ${this.yap.opts.relay} — start it: bun relay/server.ts  (retrying…)`
					: `yapping isn't running on this Mac — start it: yap service install  (retrying…)`
				: `connecting to ${this.yap.where}…`;
		const lines: string[] = [];
		for (let r = 0; r < H; r++) {
			const t = r === Math.floor(H / 2) - 1 ? paint(C.header, bold(center("yapping", width))) : r === Math.floor(H / 2) ? paint(C.muted, center(msg, width)) : r === H - 1 ? paint(C.dim, " esc close") : "";
			lines.push(fill(t, width, C.main));
		}
		return lines;
	}

	private renderRail(s: any, H: number): string[] {
		const rows: string[] = [""];
		const svs = serversOf(s);
		const current = svs.find((sv) => sv.chats.some((c) => c.id === this.chatId));
		svs.forEach((sv, i) => {
			const sel = sv === current;
			const n = sv.chats.reduce((a, c) => a + unread(s, c), 0);
			const pill = sel ? paint(C.white, "▌") : n ? paint(C.white, "•") : " ";
			rows.push(`${pill}${chip(paint(C.white, bold(center(sv.icon, 4))), sel ? C.blurple : C.main)}`);
			rows.push(n ? `  ${chip(paint(C.white, bold(String(Math.min(n, 99)).padStart(2))), C.red)}` : "");
			if (i === 0) rows.push(paint(C.rule, "  ──"));
		});
		while (rows.length < H) rows.push("");
		return rows;
	}

	private renderSidebar(s: any, W: number, H: number): string[] {
		const rows: string[] = [];
		const svs = serversOf(s);
		const sv = svs.find((x) => x.chats.some((c) => c.id === this.chatId)) ?? svs[0];
		const users = s.users;
		const item = (c: any, label: string, left: string) => {
			const sel = c.id === this.chatId;
			const n = unread(s, c);
			const pending = canSee(s, c) ? this.assistsIn(c.id).find((a) => a.state === "ready" && !this.answered.has(a.id)) : undefined;
			const h = pending && harnessOfAssist(pending, this.me);
			const name = sel || n ? paint(C.white, n ? bold(label) : label) : paint(C.muted, label);
			const badge = (h ? `${paint(markColor(h), bold(GLYPH[h] ?? "•"))}${paint(C.idle, bold("!"))} ` : "") + (n ? chip(paint(C.white, bold(` ${n} `)), C.red) : "");
			const room = W - 2 - visibleWidth(badge);
			const line = truncateToWidth(` ${left} ${name}`, room, "…", true) + badge;
			return sel ? `${bg(C.selected)}${truncateToWidth(line, W - 1, "…", true)}${BG0}` : line;
		};
		const header = (t: string) => rows.push(paint(C.muted, bold(` ${t.toUpperCase()}`)));
		const preview = (c: any) => {
			const last = (s.messages[c.id] || []).filter((m: any) => m.kind !== "system").at(-1);
			if (!last) return;
			const t = last.kind === "attachment" ? `${last.attachment?.title ?? "attachment"}` : last.text;
			rows.push(paint(C.dim, truncateToWidth(`    ${last.from === s.me ? "you: " : ""}${t}`, W - 1, "…")));
		};

		if (this.find !== null) {
			// the find box, typing: every chat and person that matches, ⏎ opens the highlighted one
			const box = `${paint(C.header, ` ${this.find}`)}${"\x1b[7m \x1b[27m"}`;
			rows.push(` ${chip(truncateToWidth(box, W - 3, "…", true) + " ".repeat(Math.max(0, W - 3 - visibleWidth(box))), C.rail)}`);
			rows.push(paint(C.rail, "▔".repeat(W)));
			rows.push("");
			header(this.find ? "Matches" : "Find a conversation");
			const list = this.findMatches();
			if (!list.length) rows.push(paint(C.dim, truncateToWidth("  Nobody by that name", W - 1, "…")));
			list.forEach((c, i) => {
				const label = c.contact ? `${c.title}` : c.kind === "dm" ? chatTitle(s, c) : `#${String(c.title).replace(/\s+/g, "-")}`;
				const line = truncateToWidth(` ${c.contact ? paint(C.muted, "+") : c.kind === "dm" ? dot(otherHuman(s, c)) : paint(C.muted, "#")} ${paint(i === this.findAt ? C.white : C.muted, label)}`, W - 1, "…", true);
				rows.push(i === this.findAt ? `${bg(C.selected)}${line}${" ".repeat(Math.max(0, W - 1 - visibleWidth(line)))}${BG0}` : line);
			});
		} else if (sv.id === "dms") {
			const room = W - 3;
			const label = room >= 28 ? " Find a conversation" : " Find a chat";
			rows.push(` ${chip(`${paint(C.muted, label)}${" ".repeat(Math.max(1, room - label.length - 7))}${paint(C.dim, "ctrl+k ")}`, C.rail)}`);
			rows.push(paint(C.rail, "▔".repeat(W)));
			rows.push("");
			header("Direct Messages");
			const started = sv.chats.filter((c) => !c.contact);
			const people = sv.chats.filter((c) => c.contact);
			if (!started.length) rows.push(paint(C.dim, truncateToWidth("  No chats yet", W - 1, "…")));
			for (const c of started) {
				rows.push(item(c, `${chatTitle(s, c)}${c.pinned ? " 📌" : ""}`, serverDown(s) ? paint(C.offline, "○") : dot(otherHuman(s, c))));
				preview(c);
			}
			if (people.length) {
				rows.push("");
				header("Start a chat");
				for (const c of people) rows.push(item(c, c.title, paint(C.muted, "+")));
			}
		} else if (sv.id === "bridges") {
			rows.push(paint(C.header, bold(` ${sv.name}`)) + paint(C.muted, "  ⌄"));
			rows.push(paint(C.rail, "▔".repeat(W)));
			rows.push("");
			for (const c of sv.chats) {
				rows.push(item(c, chatTitle(s, c), dot(otherHuman(s, c))));
				rows.push(paint(C.dim, `    ${s.bridges?.[c.transport]?.name ?? c.transport}`));
			}
		} else {
			const chat = sv.chats[0];
			rows.push(paint(C.header, bold(` ${sv.name}`)) + paint(C.muted, "  ⌄"));
			rows.push(paint(C.rail, "▔".repeat(W)));
			rows.push("");
			header("Groups");
			rows.push(item(chat, String(chat.title).replace(/\s+/g, "-"), paint(C.muted, "#")));
			rows.push("");
			const members = chat.members.map((id: string) => users[id]).filter(Boolean);
			header(`Members — ${members.length}`);
			for (const u of members) {
				const h = u.status === "online" ? s.harnesses?.[u.harness]?.name : null;
				rows.push(truncateToWidth(` ${dot(u)} ${paint(u.status === "online" ? C.text : C.muted, u.name)}${h ? paint(C.dim, ` · ${h}`) : ""}`, W - 1, "…"));
			}
		}
		// user panel (Discord's bottom-left)
		const me = users[s.me];
		const h = s.harnesses?.[this.me];
		while (rows.length < H - 2) rows.push("");
		rows.length = H - 2;
		rows.push(` ${chip(paint("#1E1F22", bold(` ${me?.name?.[0] ?? "?"} `)), me?.color ?? C.blurple)} ${paint(C.header, bold(me?.name ?? s.me))}`);
		const live = this.yap.mode === "live" && !serverDown(s);
		rows.push(`     ${paint(live ? C.online : C.offline, live ? "●" : "○")} ${paint(C.muted, `${live ? "online" : this.yap.mode === "live" ? "offline" : this.yap.mode} in ${h?.name ?? this.me}`)}`);
		return rows;
	}

	/** One switch for all of your agents (pi, Claude, opencode…), per chat. */
	private seesToggle(s: any, c: any): string {
		if (c.contact) return "";
		const where = "chat";
		return canSee(s, c)
			? `${paint(MARKS[this.me]?.color ?? C.blurple, "◉")} ${paint(C.muted, `Your agents can see this ${where}`)}`
			: `${paint(C.dim, "○")} ${paint(C.dim, `Your agents can't see this ${where}`)}`;
	}

	private renderMain(s: any, W: number, H: number): string[] {
		const c = this.chat;
		const rows: string[] = [];
		// header
		let head = "";
		if (c?.kind === "dm") {
			const o = otherHuman(s, c);
			const src = c.transport !== "yap" ? `  ${paint(C.rule, "│")} ${paint(C.dim, s.bridges?.[c.transport]?.name ?? c.transport)}` : "";
			// cut off from the server, nobody's presence is known: never claim "online"
			const who = serverDown(s) && c.transport === "yap" ? `${paint(C.offline, "○")} ${paint(C.muted, "status unknown")}` : `${dot(o)} ${paint(C.muted, presence(s, this.yap.sim, o))}`;
			head = ` ${paint(C.muted, "@")} ${paint(C.header, bold(chatTitle(s, c)))}  ${who}${src}`;
		} else if (c) {
			head = ` ${paint(C.muted, "#")} ${paint(C.header, bold(String(c.title).replace(/\s+/g, "-")))}  ${paint(C.rule, "│")} ${paint(C.muted, `${c.members.length} people`)}`;
		}
		const conn = this.yap.mode !== "live" ? paint(C.idle, `○ ${this.yap.mode}`) : serverDown(s) ? paint(C.idle, "○ offline") : paint(C.online, "● live");
		const right = `${c ? this.seesToggle(s, c) : ""}  ${conn} `;
		rows.push(truncateToWidth(head, W - visibleWidth(right), "…", true) + right);
		const theirs = othersSee(s, c);
		rows.push(theirs ? `${paint(C.rail, "▀".repeat(Math.max(0, W - visibleWidth(theirs) - 4)))}  ${paint(C.dim, theirs)}  ` : paint(C.rail, "▀".repeat(W)));

		// messages
		const bridgeLine = c && c.transport !== "yap" ? 1 : 0;
		const status = this.statusLines(s, c, W);
		const mh = H - 4 - status.length - bridgeLine;
		const lines = c ? this.messageLines(s, c, W) : [];
		const maxScroll = Math.max(0, lines.length - mh);
		// keep a focused card wholly on screen
		const fr = this.cardFocus ? this.cardRows.get(this.cardFocus) : undefined;
		if (fr) {
			// low on screen, with the message it answers above it
			const endNow = lines.length - this.scroll;
			if (fr[1] > endNow || fr[0] < endNow - mh) this.scroll = Math.max(0, lines.length - Math.min(lines.length, fr[1] + 1));
		}
		if (this.scroll > maxScroll) this.scroll = maxScroll;
		const end = lines.length - this.scroll;
		const startRow = Math.max(0, end - mh);
		const view = lines.slice(startRow, end);
		this.visibleCards = this.cardOrder.filter((id) => {
			const r = this.cardRows.get(id);
			return !!r && r[0] >= startRow && r[1] <= end;
		});
		const now = Date.now();
		for (const id of this.visibleCards) if (!this.visibleSince.has(id)) this.visibleSince.set(id, now);
		for (const id of [...this.visibleSince.keys()]) if (!this.visibleCards.includes(id)) this.visibleSince.delete(id);
		const bottom = this.readyHere().at(-1)?.id ?? null;
		const tid = bottom && this.visibleCards.includes(bottom) ? bottom : null;
		if (tid !== this.target.id) this.target = { id: tid, since: now };
		for (let i = view.length; i < mh; i++) rows.push("");
		rows.push(...view);

		// one quiet line for bridged chats
		if (bridgeLine) {
			const note = s.bridges?.[c.transport]?.note ?? "";
			rows.push(`  ${paint(C.dim, `${note}  `)}${paint(C.muted, "ctrl+p")} ${paint(C.link, "Invite to yapping")}`);
		}
		rows.push(...status);
		rows.push(this.inputLine(s, c, W));
		const ready = this.readyHere();
		const focused = ready.find((a) => a.id === this.cardFocus);
		// most important first, and the whole hint is dropped item by item (never cut mid-word)
		const hints = this.find !== null
			? ["type a name", "⏎ open", "↑↓ choose", "esc cancel"]
			: focused
			? [`y ${focused.proposal?.action ?? "Send"}`, "n not now", "↑↓ other cards", "o what happened", "esc back to typing"]
			: [
					...(ready.length ? [`↑ review ${ready.length > 1 ? `${ready.length} proposals` : "proposal"}`, "ctrl+y send"] : []),
					"⏎ send",
					"esc close",
					ready.length ? "alt+↑↓ chat" : "↑↓ chat",
					"tab groups",
					"ctrl+k find",
					"ctrl+s agents see",
					...(c && c.transport !== "yap" ? ["ctrl+p invite"] : []),
					"o observe",
					"ctrl+t profile",
					"ctrl+r 😂",
				];
		const tail = this.scroll ? `   ↑ ${this.scroll} lines up` : "";
		let hintLine = "";
		for (const h of hints) {
			const next = hintLine ? `${hintLine} · ${h}` : h;
			if (visibleWidth(` ${next}${tail}`) > W) break;
			hintLine = next;
		}
		rows.push(`${paint(C.dim, ` ${hintLine}`)}${paint(C.dim, tail)}`);
		return rows;
	}

	private statusLines(s: any, c: any, W: number): string[] {
		// a notice can take two lines, so what a switch grants is readable in full
		if (this.flash && this.flash.until > Date.now()) return wrapTextWithAnsi(this.flash.text, Math.max(20, W - 4)).slice(0, 2).map((l) => `  ${paint(C.green, l)}`);
		if (this.find !== null && !this.sideW) {
			const top = this.findMatches()[this.findAt];
			return [truncateToWidth(`  ${paint(C.muted, "find")} ${paint(C.header, this.find)}\x1b[7m \x1b[27m${top ? paint(C.dim, `  → ${top.contact ? top.title : chatTitle(s, top)}`) : ""}`, W, "…")];
		}
		// the whole hint, on two lines if it needs them
		if (serverDown(s)) return wrapTextWithAnsi(OFFLINE_HINT, Math.max(20, W - 6)).slice(0, 2).map((l, i) => `  ${i ? " " : paint(C.idle, "○")} ${paint(C.text, l)}`);
		return [this.statusLine(s, c, W)];
	}

	private statusLine(s: any, c: any, W: number): string {
		if (!c) return "";
		const typing = Object.entries(s.typing?.[c.id] || {})
			.filter(([u, until]: any) => until > Date.now() && u !== s.me)
			.map(([u]) => s.users[u]?.name ?? u);
		if (!typing.length) return "";
		const dots = ["•  ", "•• ", "•••", " ••", "  •", "   "][this.tick % 6];
		return truncateToWidth(`  ${paint(C.header, dots)} ${paint(C.text, bold(typing.join(", ")))} ${paint(C.muted, typing.length > 1 ? "are typing…" : "is typing…")}`, W, "…");
	}

	private inputLine(s: any, c: any, W: number): string {
		const inner = W - 4;
		let content = "";
		if (c) {
			const v = this.input.getValue();
			if (!v) {
				const ph = c.kind === "dm" ? `Message @${chatTitle(s, c)}` : `Message #${String(c.title).replace(/\s+/g, "-")}`;
				content = `${paint(C.muted, " ⊕  ")}${this._focused && !this.cardFocus ? "\x1b[7m \x1b[27m" : ""}${paint(C.dim, this.cardFocus ? "y or n answers the highlighted card · esc to type" : ph)}`;
			} else {
				const rendered = this.input.render(inner - 4)[0] ?? "";
				content = `${paint(C.muted, " ⊕  ")}${paint(C.text, rendered.replace(/^> /, ""))}`;
			}
		}
		return `  ${chip(truncateToWidth(content, inner, "…", true), C.input)}`;
	}

	// ── message list ────────────────────────────────────────────────────────
	private messageLines(s: any, c: any, W: number): string[] {
		const out: string[] = [];
		const body = W - 6;
		const msgs: any[] = s.messages[c.id] || [];
		const sees = canSee(s, c);

		const title = c.kind === "dm" ? chatTitle(s, c) : String(c.title).replace(/\s+/g, "-");
		out.push("");
		out.push(` ${paint(C.header, bold(c.kind === "dm" ? title : `Welcome to #${title}!`))}`);
		const intro = c.contact
			? `You haven't talked to @${title} on yapping yet. Type a message and press ⏎ to start your chat.`
			: c.kind === "dm"
				? `This is the beginning of your direct message history with @${title}.${c.transport !== "yap" ? ` Bridged from ${s.bridges?.[c.transport]?.name}.` : ""}`
				: `This is the start of the ${c.title} group chat.`;
		for (const l of wrapTextWithAnsi(intro, W - 2)) out.push(` ${paint(C.muted, l)}`);
		out.push("");

		// Under each message: its latest assist that isn't a proposal (the chibi at work, or
		// settling), then every proposal still waiting, oldest first. Only when your agents
		// can see the chat. Proposals whose message we don't have go at the end.
		const byMsg = new Map<string, any>();
		const readyByMsg = new Map<string, any[]>();
		// a card hangs under something a person said; one on a notice (or a message we don't have) goes at the end
		const ids = new Set(msgs.filter((m) => m.kind !== "system").map((m) => m.id));
		const orphans: any[] = [];
		this.cardOrder = [];
		this.cardRows.clear();
		if (sees)
			for (const a of this.assistsIn(c.id)) {
				if (a.state === "ready") {
					if (!a.msgId || !ids.has(a.msgId)) orphans.push(a);
					else readyByMsg.set(a.msgId, [...(readyByMsg.get(a.msgId) ?? []), a]);
				} else if (!byMsg.has(a.msgId) || byMsg.get(a.msgId).startedAt < a.startedAt) byMsg.set(a.msgId, a);
			}
		const byAge = (list: any[]) => [...list].sort((x, y) => x.startedAt - y.startedAt);
		for (const m of msgs) for (const a of byAge(readyByMsg.get(m.id) ?? [])) this.cardOrder.push(a.id);
		for (const a of byAge(orphans)) this.cardOrder.push(a.id);
		const cards = (list: any[]) => {
			for (const a of byAge(list)) {
				const from = out.length;
				out.push(...this.assistLines(s, a, body));
				this.cardRows.set(a.id, [from, out.length]);
			}
		};

		let prev: any = null;
		let prevDay = "";
		for (const m of msgs) {
			const day = new Date(m.ts).toDateString();
			if (day !== prevDay) {
				const label = day === new Date().toDateString() ? "Today" : new Date(m.ts).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
				const side = Math.max(2, Math.floor((W - visibleWidth(label) - 4) / 2));
				out.push(paint(C.rule, ` ${"─".repeat(side - 1)} `) + paint(C.muted, bold(label)) + paint(C.rule, ` ${"─".repeat(side - 1)}`));
				prevDay = day;
				prev = null;
			}
			if (m.kind === "system") {
				out.push("");
				out.push(paint(C.muted, center(`— ${m.text} —`, W)));
				prev = null;
				continue;
			}
			const u = s.users[m.from];
			const a = byMsg.get(m.id);
			const settled = a && this.settled(a);
			const cont = prev && prev.from === m.from && m.kind === "text" && prev.kind === "text" && !prev.assistedBy && !m.assistedBy && m.ts - prev.ts < 7 * 60000 && !(settled && a) && !byMsg.has(prev.id) && !readyByMsg.has(prev.id);
			const bodyLines: string[] = [];
			if (m.kind === "attachment") bodyLines.push(...this.attachment(s, m, Math.min(body - 1, 64)));
			else {
				for (const l of wrapTextWithAnsi(m.text || "", body)) bodyLines.push(paint(C.text, l));
				if (m.assistedBy) bodyLines.push(this.sentWithLine(m));
			}
			if (!cont) {
				if (prev) out.push("");
				out.push(` ${this.avatarTop(u)} ${this.nameTag(s, u, m, settled ? a : null)}`);
				out.push(` ${this.avatarBottom(u)} ${bodyLines.shift() ?? ""}`);
			}
			for (const l of bodyLines) out.push(`      ${l}`);
			// sent while cut off from the server: it hasn't gone out yet
			if (unsent(s, m)) out.push(`      ${paint(C.idle, "◌")} ${I}${paint(C.muted, "sending… goes out when you're back online")}${NI}`);
			const reacts = Object.entries(m.reactions || {}).filter(([, ids]: any) => ids.length) as [string, string[]][];
			if (reacts.length) {
				out.push(
					`      ${reacts
						.map(([e, ids]) => {
							const mine = ids.includes(s.me);
							return chip(`${paint(C.muted, "[")}${e} ${paint(mine ? "#C9CDFB" : C.text, bold(String(ids.length)))}${paint(C.muted, "]")}`, mine ? C.chipMine : C.chip);
						})
						.join(" ")}`,
				);
			}
			if (a && !settled) out.push(...this.assistLines(s, a, body));
			if (readyByMsg.has(m.id)) cards(readyByMsg.get(m.id)!);
			prev = m;
		}
		if (orphans.length) {
			out.push("");
			cards(orphans);
		}
		out.push("");
		return out;
	}

	/** The chibi(s) hanging under a message, plus its one line (and a proposal when ready). */
	private assistLines(s: any, a: any, width: number): string[] {
		const reduced = !!this.opts.reducedMotion;
		const agents: any[] = a.agents?.length ? a.agents : [{ owner: s.me, harness: this.me }];
		// each agent as itself: a proposal Claude made looks like Claude, even in pi
		const harnessOf = (ag: any) => (ag.owner === s.me ? ag.harness || this.me : ag.harness);
		const two = a.state === "talking" && agents.length > 1;
		const marks = (two ? agents.slice(0, 2) : agents.slice(0, 1)).map((ag, i) => chibi(harnessOf(ag), a.state, this.tick, i * 2, reduced));
		const top = marks.map((m) => m[0]).join(" ");
		const bot = marks.map((m) => m[1]).join(" ");
		const w = visibleWidth(top);
		const room = Math.max(0, width - w - 3);
		const pi = markColor(harnessOf(agents[0]));
		const lastLog = a.log?.at(-1);
		let l1 = "";
		let l2 = "";
		if (a.state === "ready" && a.proposal) return this.cardLines(s, a, width, top, bot, w, room);
		if (a.state === "done" || a.state === "dismissed") {
			l1 = paint(C.muted, a.line ?? "");
		} else {
			const label = a.state === "talking" ? a.line : a.state === "waiting" ? a.line : a.line;
			l1 = `${paint(pi, "·")} ${paint(C.muted, label ?? a.state)}`;
			if (lastLog && (a.state === "talking" || a.state === "working")) {
				const who = lastLog.who === "mine" ? (s.harnesses?.[harnessOf(agents[0])]?.name ?? "pi") : agentLabel(s, this.yap.sim, agents[1] ?? agents[0], this.me);
				l2 = `${I}${paint(C.dim, `${who}: ${lastLog.text}`)}${NI}`;
			} else if (a.log?.length) l2 = paint(C.dim, "o  observe");
		}
		return [`      ${top}  ${truncateToWidth(l1, room, "…")}`, `      ${bot}  ${truncateToWidth(l2, room, "…")}`];
	}

	/** A proposal card: what it is, what exactly goes out, and how to answer it. */
	private cardLines(s: any, a: any, width: number, top: string, bot: string, w: number, room: number): string[] {
		const reduced = !!this.opts.reducedMotion;
		const focused = this.cardFocus === a.id;
		const ready = this.readyHere();
		// ctrl+y means the bottom card on screen; say so on that one only
		const isDefault = !this.cardFocus && ready.at(-1)?.id === a.id;
		const p = a.proposal;
		const bang = !reduced && this.tick % 6 < 3 ? paint(C.idle, bold("!")) : paint(C.idle, "!");
		const pad = " ".repeat(w + 2);
		const out: string[] = [];
		// who made it, in words: a colour alone doesn't say pi or opencode
		const by = s.harnesses?.[harnessOfAssist(a, this.me)]?.name ?? harnessOfAssist(a, this.me);
		out.push(`${top}  ${truncateToWidth(`${bang} ${paint(C.header, bold(p.label))}${paint(C.dim, ` · from ${by}`)}`, room, "…")}`);
		const preview = payloadLine(p.payload);
		const second = [p.detail ? paint(C.muted, p.detail) : "", preview ? paint(C.dim, preview) : ""].filter(Boolean);
		if (focused && p.payload?.kind === "text") {
			// expanded: the full words that will be sent
			if (p.detail) out.push(`${bot}  ${truncateToWidth(paint(C.muted, p.detail), room, "…")}`);
			const wrapped = wrapTextWithAnsi(`“${String(p.payload.text ?? "")}”`, Math.max(10, room));
			wrapped.forEach((l, i) => out.push(`${i === 0 && !p.detail ? bot : pad}  ${paint(C.text, l)}`));
		} else {
			out.push(`${bot}  ${truncateToWidth(second[0] ?? "", room, "…")}`);
			if (second[1]) out.push(`${pad}  ${truncateToWidth(second[1], room, "…")}`);
			if (focused && p.payload?.url) out.push(`${pad}  ${truncateToWidth(paint(C.link, String(p.payload.url)), room, "…")}`);
		}
		const act = p.action ?? "Send";
		let keys: string;
		if (focused) keys = `${chip(paint(C.white, bold(` y  ${act} `)), C.blurple)} ${chip(paint(C.text, " n  Not now "), C.rule)}  ${paint(C.muted, "o what happened · esc back")}`;
		else if (isDefault) keys = `${paint(C.muted, `ctrl+y ${act.toLowerCase()} · ctrl+n not now · ↑ to review`)}`;
		else keys = paint(C.dim, `↑ to review`);
		out.push(`${pad}  ${truncateToWidth(keys, room, "…")}`);
		const lines = out.map((l) => `      ${l}`);
		if (!focused) return lines;
		// focus: a highlighted block with a yellow edge, so you can see what y and n will answer
		return lines.map((l) => `    ${paint(C.idle, "▌")}${bg(C.selected)}${truncateToWidth(` ${l.slice(6)}`, width + 1, "…", true).split(BG0).join(bg(C.selected)).split("\x1b[0m").join(`\x1b[0m${bg(C.selected)}`)}${BG0}`);
	}

	private sentWithLine(m: any): string {
		const h = m.assistedBy;
		const color = MARKS[h]?.color && lum(MARKS[h].color) > 0.18 ? MARKS[h].color : C.muted;
		return `${paint(color, GLYPH[h] ?? "·")} ${paint(C.dim, sentWith(this.yap.sim, m))}`;
	}

	private overlayObservation(s: any, main: string[], W: number, H: number): string[] {
		const a = s.assists?.[this.observing!];
		if (!a) {
			this.observing = null;
			return main;
		}
		const bw = Math.min(W - 6, 72);
		const inner = bw - 4;
		const lines: string[] = [];
		const mine = harnessOfAssist(a, this.me);
		const name = s.harnesses?.[mine]?.name ?? mine;
		const [t1, t2] = chibi(mine, a.state, this.tick, 0, !!this.opts.reducedMotion);
		lines.push(`${t1}  ${paint(C.header, bold(`What ${name} is doing`))}`);
		lines.push(`${t2}  ${paint(C.muted, truncateToWidth(a.line ?? a.state, inner - 8, "…"))}`);
		lines.push(paint(C.rule, "─".repeat(inner)));
		const agents: any[] = a.agents || [];
		const entries = a.log?.length ? a.log : [{ who: "mine", text: "Nothing to show yet", at: a.startedAt }];
		for (const e of entries) {
			const who = e.who === "mine" ? name : agentLabel(s, this.yap.sim, agents.find((x) => x.owner !== s.me) ?? { owner: "?", harness: "agent" }, this.me);
			const color = e.who === "mine" ? markColor(mine) : C.idle;
			lines.push(`${paint(C.dim, timeOf(e.at))}  ${paint(color, bold(who))}`);
			for (const l of wrapTextWithAnsi(e.text, inner - 7)) lines.push(`       ${paint(C.text, l)}`);
		}
		if (a.proposal && a.state === "ready") {
			lines.push("");
			lines.push(`${paint(C.idle, "!")} ${paint(C.header, a.proposal.label)}`);
			const pl = a.proposal.payload;
			const full = pl?.kind === "text" ? `“${pl.text}”` : [payloadLine(pl), pl?.url].filter(Boolean).join("  ");
			for (const l of wrapTextWithAnsi(full, inner - 2)) lines.push(`  ${paint(C.text, l)}`);
		}
		lines.push("");
		lines.push(paint(C.dim, "esc close · this is the only place agent-to-agent talk shows up"));
		const box = [
			chip(paint(C.rule, `╭${"─".repeat(bw - 2)}╮`), C.panel),
			...lines.slice(0, H - 8).map((l) => `${chip(`${paint(C.rule, "│")} ${truncateToWidth(l, inner, "…", true).split("\x1b[0m").join(`\x1b[0m${bg(C.panel)}`)} ${paint(C.rule, "│")}`, C.panel)}`),
			chip(paint(C.rule, `╰${"─".repeat(bw - 2)}╯`), C.panel),
		];
		const top = Math.max(2, Math.floor((H - box.length) / 2) - 1);
		const left = Math.floor((W - bw) / 2);
		const out = [...main];
		box.forEach((l, i) => {
			if (top + i < H - 3) out[top + i] = `${paint(C.main, "")}${" ".repeat(left)}${l}`;
		});
		return out;
	}

	private avatarTop(u: any): string {
		if (!u) return "   ";
		return chip(paint("#1E1F22", bold(` ${u.name[0]} `)), u.color);
	}
	private avatarBottom(u: any): string {
		return u ? paint(u.color, "▀▀▀") : "   ";
	}

	private nameTag(s: any, u: any, m: any, settled: any): string {
		const t = new Date(m.ts);
		const yday = new Date(Date.now() - 86400000).toDateString();
		const day = t.toDateString() === new Date().toDateString() ? "Today at" : t.toDateString() === yday ? "Yesterday at" : t.toLocaleDateString("en-GB");
		const when = paint(C.dim, `${day} ${t.toTimeString().slice(0, 5)}`);
		let tag = paint(u?.color ?? C.text, bold(u?.name ?? m.from));
		if (m.via && m.via !== "yap" && s.bridges?.[m.via]) tag += ` ${paint(C.dim, s.bridges[m.via].name)}`;
		// a settled assist fades to a tiny idle mark next to the timestamp
		const sh = settled && harnessOfAssist(settled, this.me);
		const mark = settled ? `  ${paint(markColor(sh), GLYPH[sh] ?? "•")}${paint(C.dim, settled.state === "dismissed" ? "" : "✓")}` : "";
		return `${tag}  ${when}${mark}`;
	}

	private attachment(s: any, m: any, W: number): string[] {
		const a = m.attachment || {};
		const bar = paint(ATTACH_BAR[a.type] ?? C.blurple, "▌");
		const icon = a.type === "event" ? "📅" : a.type === "file" ? "📎" : "🔗";
		const lines = [paint(a.type === "link" ? C.link : C.header, bold(`${icon}  ${a.title ?? a.type}`))];
		if (a.subtitle) lines.push(paint(C.muted, a.subtitle));
		if (a.url) lines.push(paint(C.link, shortUrl(a.url)));
		const out = lines.map((l) => `${bar}${chip(truncateToWidth(` ${l}`, W - 1, "…", true).split("\x1b[0m").join(`\x1b[0m${bg(C.embed)}`), C.embed)}`);
		if (m.assistedBy) out.push(this.sentWithLine(m));
		return out;
	}

	// ── right panel: the person's profile ───────────────────────────────────
	private renderPanel(s: any, W: number, H: number): string[] {
		const c = this.chat;
		const rows: string[] = [];
		if (!c) return rows;
		const o = c.kind === "dm" ? otherHuman(s, c) : null;
		const bannerColor = o?.color ?? C.blurple;
		rows.push(chip(" ".repeat(W), bannerColor));
		rows.push(chip(" ".repeat(W), bannerColor));
		if (o) {
			rows.push(` ${chip(paint("#1E1F22", bold(` ${o.name[0]} `)), o.color)} ${dot(o)}`);
			rows.push(` ${paint(C.header, bold(o.name))}`);
			rows.push(` ${paint(C.muted, o.handle ?? "")}`);
			rows.push(` ${paint(C.text, presence(s, this.yap.sim, o))}`);
			if (c.transport !== "yap") rows.push(` ${paint(C.dim, `via ${s.bridges?.[c.transport]?.name}`)}`);
		} else {
			rows.push(` ${paint(C.header, bold(`# ${String(c.title).replace(/\s+/g, "-")}`))}`);
			rows.push(` ${paint(C.muted, `${c.members.length} people`)}`);
		}
		rows.push("");
		rows.push(paint(C.rule, ` ${"─".repeat(W - 2)}`));
		if (!c.contact) {
			rows.push(` ${this.seesToggle(s, c)}`);
			rows.push(` ${paint(C.dim, "ctrl+s to change (pi, Claude, opencode…)")}`);
			const theirs = othersSee(s, c);
			if (theirs) for (const l of wrapTextWithAnsi(theirs, W - 2)) rows.push(` ${paint(C.dim, l)}`);
		}
		while (rows.length < H) rows.push("");
		return rows.slice(0, H);
	}

	invalidate(): void {}

	dispose(): void {
		if (this.timer) clearInterval(this.timer);
		this.timer = null;
		this.unsub();
	}
}
