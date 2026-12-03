// yapping — chat with your friends inside pi; your pi agent helps underneath, quietly.
//
//   pi -e ./plugins/pi               # load for one run
//   /yap [who]   or  ctrl+q          # Discord-styled chat view (esc closes)
//   "tell Finn I'm running late"     # the agent uses yap_send (your exact words)
//
// Talks to the yapping node on this Mac by default (its port from
// ~/.yapping/api.json, its token from ~/.yapping/local-token).
// Env: YAP_HOME (the node's folder), YAP_NODE (its URL), YAP_RELAY (use the demo
//      relay instead, e.g. http://localhost:7788) with YAP_USER (default luqmaan),
//      YAP_KEY (default ctrl+q), YAP_REDUCED_MOTION=1, YAP_NOTIFY=0.

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, type TUI, visibleWidth } from "@earendil-works/pi-tui";
import { canSee, chatTitle, contacts, loadSim, messageText, payloadLine, resolveChat, serverDown, totalUnread, waitingAssists, where, YapClient } from "./client.ts";
import { registerTools } from "./tools.ts";
import { C, bg, chibi, fill, GLYPH, harnessOfAssist, markColor, paint, YapView } from "./view.ts";

export default async function yapping(pi: ExtensionAPI) {
	const sim = await loadSim();
	const env = process.env;
	const yap = new YapClient({ ...where(env), user: env.YAP_USER || "luqmaan", client: "pi" }, sim);
	const KEY = (env.YAP_KEY || "ctrl+q") as any;
	const reducedMotion = env.YAP_REDUCED_MOTION === "1";

	registerTools(pi, yap);

	let ui: ExtensionContext | null = null;
	let viewOpen = false;
	let widgetTui: TUI | null = null;
	let widgetTimer: ReturnType<typeof setInterval> | null = null;
	let tick = 0;

	async function openView(ctx: ExtensionContext, initialChat?: string) {
		if (ctx.mode !== "tui") {
			ctx.ui.notify("yapping's chat view needs interactive mode; the yap_* tools work everywhere.", "warning");
			return;
		}
		if (viewOpen) return;
		viewOpen = true;
		yap.start();
		try {
			await ctx.ui.custom<void>(
				(tui, _theme, _kb, done) => new YapView(tui, yap, { initialChat, reducedMotion, onClose: () => done() }),
				{
					overlay: true,
					overlayOptions: { anchor: "top-left", row: 0, col: 0, width: "100%", maxHeight: "100%", margin: 0 },
				},
			);
		} finally {
			viewOpen = false;
			widgetTui?.requestRender();
		}
	}

	pi.registerCommand("yap", {
		description: "Open yapping (Discord-style chat with your friends). /yap finn opens that chat.",
		getArgumentCompletions(prefix: string) {
			const st = yap.state;
			if (!st) return null;
			const items = [
				...st.chats.map((c: any) => ({ value: chatTitle(st, c).split(/\s+/)[0].toLowerCase(), label: chatTitle(st, c), description: c.kind === "dm" ? "chat" : "group chat" })),
				...contacts(st).map((u: any) => ({ value: String(u.name ?? u.id).split(/\s+/)[0].toLowerCase(), label: u.name ?? u.id, description: "start a chat" })),
			];
			const f = items.filter((i: any) => i.value.startsWith(prefix.toLowerCase()));
			return f.length ? f : null;
		},
		handler: async (args, ctx) => openView(ctx, args?.trim() || undefined),
	});

	pi.registerShortcut(KEY, {
		description: "Open yapping chat",
		handler: async (ctx) => openView(ctx),
	});

	// ── always-on widget above the editor ────────────────────────────────────
	/** The band: one line, or two when a proposal waits (its label, then exactly what would go out). */
	function widgetLines(width: number): string[] {
		const s = yap.state;
		const ready = s ? waitingAssists(s).sort((a: any, b: any) => a.startedAt - b.startedAt) : [];
		if (!s || !ready.length) return [widgetLine(width)];
		// the oldest waiting proposal, drawn by the agent that made it (Claude's, opencode's, pi's own…)
		const a = ready[0];
		const h = harnessOfAssist(a, "pi");
		const name = s.harnesses?.[h]?.name ?? h;
		const [top, bot] = chibi(h, "ready", tick, 0, reducedMotion);
		const c = s.chats.find((x: any) => x.id === a.chatId);
		const slug = c ? chatTitle(s, c).split(/\s+/)[0].toLowerCase() : "";
		const n = totalUnread(s);
		const more = (ready.length > 1 ? paint(C.idle, `  +${ready.length - 1} more`) : "") + (n ? paint(C.muted, ` · ${n} unread`) : "");
		const head = `${paint(C.blurple, "▌")}${paint(C.white, "\x1b[1m yap \x1b[22m")} `;
		const pad = `${paint(C.blurple, "▌")}${" ".repeat(5)} `;
		const key = `${paint(C.muted, `/yap ${slug}`)} ${paint(C.dim, `to review · ${KEY} `)}`;
		const l1 = `${head}${top} ${paint(C.idle, "\x1b[1m!\x1b[22m")} ${paint(C.text, "\x1b[1m" + (a.proposal?.label ?? a.line) + "\x1b[22m")}${paint(C.dim, ` · ${name}`)}${more}`;
		const preview = payloadLine(a.proposal?.payload) || a.proposal?.detail || "";
		const l2 = `${pad}${bot}   ${paint(C.muted, preview)}`;
		const room = width - visibleWidth(key) - 1;
		return [fill(`${truncateToWidth(l1, room, "…", true)} ${key}`, width, C.side), fill(truncateToWidth(l2, width, "…", true), width, C.side)];
	}

	function widgetLine(width: number): string {
		const s = yap.state;
		const head = `${paint(C.blurple, "▌")}${paint(C.white, "\x1b[1m yap \x1b[22m")}`;
		if (!s) {
			const key = paint(C.dim, `/yap · ${KEY} `);
			const t = `${head} ${paint(C.muted, yap.mode === "offline" ? `offline: can't reach ${yap.where}` : "connecting…")}`;
			return fill(t + " ".repeat(Math.max(1, width - visibleWidth(t) - visibleWidth(key))) + key, width, C.side);
		}
		const n = totalUnread(s);
		const ready = waitingAssists(s).sort((a: any, b: any) => b.startedAt - a.startedAt);
		const busy = Object.values(s.assists || {}).filter((a: any) => ["reading", "talking", "working"].includes(a.state) && canSee(s, s.chats.find((c: any) => c.id === a.chatId))) as any[];
		// the busy agent's own glyph: π… while pi works, ✳… while Claude does
		const PI = (tail: string, color: string, h = "pi") => `${paint(markColor(h), `\x1b[1m${GLYPH[h] ?? "•"}\x1b[22m`)}${paint(color, `\x1b[1m${tail}\x1b[22m`)}`;
		const unreadBadge = n ? `${bg(C.red)}${paint(C.white, `\x1b[1m ${n} unread \x1b[22m`)}\x1b[49m` : "";
		let tail = "";
		let key = paint(C.dim, `/yap · ${KEY} `);
		if (busy.length) {
			const a = busy[0];
			const dots = ["·  ", "·· ", "···", " ··", "  ·", "   "][tick % 6];
			tail = `${PI(reducedMotion ? "…" : dots, C.muted, harnessOfAssist(a, "pi"))} ${paint(C.muted, a.line ?? a.state)}`;
		} else {
			let latest: any = null;
			for (const c of s.chats) for (const m of s.messages[c.id] || []) if (m.kind !== "system" && m.from !== s.me && (!latest || m.ts > latest.ts)) latest = m;
			if (latest && n) {
				const c = s.chats.find((x: any) => x.id === latest.chatId);
				const u = s.users[latest.from];
				tail = `${paint(C.muted, c?.kind === "dm" ? "@" : "#")}${paint(C.muted, chatTitle(s, c))}  ${paint(u?.color ?? C.text, `\x1b[1m${u?.name ?? latest.from}\x1b[22m`)} ${paint(C.text, messageText(s, sim, latest).replace(/\s+/g, " "))}`;
			}
		}
		// "all caught up" only when it's true: nothing unread and nothing waiting on you
		const status = (serverDown(s) ? `${paint(C.idle, "○ offline")} ` : "") + (unreadBadge || (ready.length ? "" : paint(C.muted, "all caught up")));
		const left = [head, status, tail].filter(Boolean).join("  ");
		const room = width - visibleWidth(key) - 1;
		return fill(`${truncateToWidth(left, room, "…", true)} ${key}`, width, C.side);
	}

	function setWidget(ctx: ExtensionContext) {
		ctx.ui.setWidget("yapping", (tui) => {
			widgetTui = tui;
			return {
				render: (width: number) => widgetLines(width),
				invalidate() {},
				dispose() {
					if (widgetTui === tui) widgetTui = null;
				},
			};
		});
	}

	// ── pi's footer: "yap 2 unread · 1 for you", as in the mockup ────────────
	let footer = "";
	function setFooter() {
		const s = yap.state;
		if (!ui) return;
		let text: string | undefined;
		if (s) {
			const n = totalUnread(s);
			const pend = waitingAssists(s).length;
			text = [serverDown(s) ? "○ offline" : "", `${n} unread`, pend ? `${pend} for you` : ""].filter(Boolean).join(" · ");
			text = `yap ${text}`;
		} else if (yap.mode === "offline") text = "yap ○ offline";
		if (text === footer) return;
		footer = text ?? "";
		ui.ui.setStatus("yapping", text);
	}

	// ── notifications for new messages while the view is closed ─────────────
	const notifyOn = env.YAP_NOTIFY !== "0";
	yap.subscribe((s, ev) => {
		widgetTui?.requestRender();
		setFooter();
		if (!ui || viewOpen || !notifyOn) return;
		const c = s.chats.find((x: any) => x.id === ev?.chatId);
		if (!c) return;
		const slug = chatTitle(s, c).split(/\s+/)[0].toLowerCase();
		if (ev.type === "message") {
			const m = ev.message;
			if (m.from === s.me || m.kind === "system") return;
			const where = c.kind === "dm" ? "" : ` in #${chatTitle(s, c)}`;
			ui.ui.notify(`💬 ${s.users[m.from]?.name ?? m.from}${where}: ${messageText(s, sim, m).slice(0, 120)}  (/yap ${slug})`, "info");
		}
		// Proposals aren't notified: a notification stays in pi's history after the proposal is
		// sent or skipped. The band above the editor shows what's waiting, and goes when it's answered.
	});

	pi.on("session_start", async (_e, ctx) => {
		if (ctx.mode !== "tui") return; // tools still work over plain HTTP in print/json/rpc mode
		ui = ctx;
		yap.start();
		setWidget(ctx);
		setFooter();
		if (!widgetTimer) {
			widgetTimer = setInterval(() => {
				tick++;
				const s = yap.state;
				if (s && !viewOpen && Object.values(s.assists || {}).some((a: any) => ["reading", "talking", "working", "ready"].includes(a.state))) widgetTui?.requestRender();
			}, 200);
			(widgetTimer as any).unref?.();
		}
	});

	pi.on("session_shutdown", async () => {
		if (widgetTimer) clearInterval(widgetTimer);
		widgetTimer = null;
		yap.stop();
		ui = null;
	});

	// expose for tests
	(yapping as any).client = yap;
	(yapping as any).resolveChat = resolveChat;
}
