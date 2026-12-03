// Proposal safety in the pi view, offline (a made-up state, no node or relay):
// typing never approves; ↑ puts focus on a card; y / n then answer *that* card;
// ctrl+y only acts on the card that's on screen; every waiting card is drawn;
// and nothing is answered before it could be read: ctrl+y / ctrl+n need the card
// on screen (and the bottom card) for READ_MS, y / n need focus for FOCUS_MS, so a
// double-tap from another chat or an auto-repeated key sends nothing.
//
//   node plugins/pi/test/keys-check.mjs
//
// Resolves pi's bundled modules from the global install, like render-check.mjs.

import { execSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const piBin = realpathSync(execSync("command -v pi || which pi", { shell: "/bin/bash" }).toString().trim().split("\n").pop());
let root = dirname(piBin);
while (!existsSync(join(root, "node_modules", "@earendil-works", "pi-tui")) && root !== "/") root = dirname(root);
const nm = join(root, "node_modules");
const { createJiti } = await import(join(nm, "jiti", "lib", "jiti.mjs"));
const jiti = createJiti(import.meta.url, { alias: { "@earendil-works/pi-tui": join(nm, "@earendil-works", "pi-tui") } });
const { YapView, READ_MS, FOCUS_MS } = await jiti.import(join(here, "..", "view.ts"));
// a clock the test moves by hand (the view reads Date.now for its timing rules)
let clock = Date.now();
Date.now = () => clock;
const wait = (ms) => (clock += ms);
const { loadSim } = await jiti.import(join(here, "..", "client.ts"));
const sim = await loadSim();

const now = Date.now();
const me = "alice";
const other = { id: "dm-carol", kind: "dm", transport: "yap", title: "Carol", members: [me, "carol"], sees: { [me]: true, carol: false }, unread: {} };
const chat = { id: "dm-bob", kind: "dm", transport: "yap", title: "Bob", members: [me, "bob"], sees: { [me]: true, bob: true }, unread: {} };
const msgs = [
	{ id: "m1", chatId: chat.id, from: "bob", kind: "text", text: "can you send the review notes?", ts: now - 60000 },
	{ id: "m2", chatId: chat.id, from: me, kind: "attachment", text: "", ts: now - 30000, assistedBy: "claude", attachment: { type: "link", title: "Lab notes", url: "https://docs.example.test/lab" } },
];
const card = (id, at, label, payload, harness = "pi") => ({ id, chatId: chat.id, msgId: "m1", owner: me, agents: [{ owner: me, harness }], state: "ready", line: label, proposal: { label, action: "Send", payload }, log: [], startedAt: now - at });
const state = {
	seq: 1,
	me,
	users: { alice: { id: "alice", name: "Alice", color: "#087F5B", status: "online" }, bob: { id: "bob", name: "Bob", color: "#E8590C", status: "online" }, carol: { id: "carol", name: "Carol", color: "#5865F2", status: "online" }, dave: { id: "dave", name: "Dave", color: "#5865F2", status: "away" } },
	chats: [chat, other, { id: "g-fall26", kind: "group", transport: "yap", title: "fall26 cohort", members: [me, "bob", "carol"], sees: { [me]: true }, unread: {} }],
	messages: { "g-fall26": [{ id: "g1", chatId: "g-fall26", from: "bob", kind: "text", text: "demo day!", ts: now - 100000 }], [chat.id]: msgs, [other.id]: [{ id: "c1", chatId: other.id, from: "carol", kind: "text", text: "lunch?", ts: now - 90000 }] },
	assists: {
		a1: card("a1", 20000, "Send Bob the design review notes?", { kind: "link", title: "Design review notes", url: "https://docs.example.test/review" }),
		a2: card("a2", 10000, "Tell Bob you're running late?", { kind: "text", text: "Running about 10 min late, start without me" }),
	},
	harnesses: sim.HARNESSES,
	bridges: sim.BRIDGES,
	typing: {},
	insights: {},
};
const sent = [];
const yap = { state, mode: "live", sim, opts: { client: "pi" }, where: "test", subscribe: () => () => {}, send: (a) => sent.push(a), startChat: async () => null };
const tui = { terminal: { rows: 40, columns: 120 }, requestRender() {} };
const view = new YapView(tui, yap, { initialChat: "bob", onClose() {}, reducedMotion: true });
view.focused = true;
const { visibleWidth } = await jiti.import("@earendil-works/pi-tui");
let badWidth = 0;
const plain = () => {
	const lines = view.render(120);
	badWidth += lines.filter((l) => visibleWidth(l) !== 120).length;
	return lines.map((l) => l.replace(/\x1b\[[0-9;]*m/g, "")).join("\n");
};
const approvals = () => sent.filter((a) => a.t === "approve" || a.t === "dismiss");
let fails = 0;
const check = (ok, what) => {
	console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
	if (!ok) fails++;
};

let screen = plain();
if (process.env.DUMP) console.log(screen);
check(screen.includes("Send Bob the design review notes?") && screen.includes("Tell Bob you're running late?"), "both waiting proposals are drawn (stacked)");
check(screen.includes("docs.example.test/review"), "link proposal previews its domain");
check(screen.includes("Running about 10 min late"), "text proposal previews its words");
check(screen.includes("docs.example.test/lab"), "a link message shows its domain");
check(screen.includes("sent with Claude"), "a message credits its own assistedBy (Claude), not pi");
check(screen.includes("Your agents can see this chat"), "the switch is worded for all your agents");
check(screen.includes("Bob's agents can see this chat"), "the other side's switch is shown");
check(/start a chat/i.test(screen) && screen.includes("+ Dave"), "contacts without a chat are listed to start one");

for (const ch of "yeah") view.handleInput(ch);
view.handleInput("n");
view.handleInput("Y");
check(approvals().length === 0, 'typing "yeah", "n", "Y" into the composer approves nothing');
view.handleInput("\r");
check(approvals().length === 0 && sent.some((a) => a.t === "send" && a.text === "yeahnY"), "enter sends the typed text as a message, nothing else");

// cards have now been on screen for a while
wait(READ_MS + 100);
plain();
view.handleInput("\x1b[A"); // ↑ with an empty composer
screen = plain();
check(screen.includes("y  Send") && screen.includes("esc back"), "↑ focuses the bottom card and shows y/n on it");
view.handleInput("\x1b[A"); // ↑ again: the card above
plain();
view.handleInput("y"); // straight away: could be a held key
check(approvals().length === 0, `y within ${FOCUS_MS} ms of focus approves nothing (held or auto-repeated key)`);
check(plain().includes("Read it first"), "…and says to read it first");
wait(FOCUS_MS + 50);
view.handleInput("y");
check(approvals().length === 1 && approvals()[0].t === "approve" && approvals()[0].assistId === "a1", "y after the pause approves exactly the focused card (a1)");
view.handleInput("y");
check(approvals().length === 1, "after answering, y is plain text again (no double send)");
view.handleInput("\x7f");
state.assists.a1.state = "done";
plain();

view.handleInput("\x19"); // ctrl+y: a2 is on screen, and has been for a while
check(approvals().length === 2 && approvals()[1].assistId === "a2", "ctrl+y approves the card on screen (a2)");
check(!plain().includes("again"), "the notice after sending is the sent line, not a 'press again' one");
state.assists.a2.state = "done";
view.handleInput("\x19");
check(approvals().length === 2, "ctrl+y with nothing waiting approves nothing");

// ── double-tap from another chat: two ctrl+y ~10 ms apart send nothing ──
state.assists.a3 = card("a3", 5000, "Send Bob the test login?", { kind: "text", text: "login is demo / hunter2" }, "opencode");
view.handleInput("\x1b[1;3B"); // alt+↓: to Carol's chat
screen = plain();
check(screen.includes("lunch?") && !screen.includes("Send Bob the test login?"), "on another chat, the card isn't on screen");
wait(1000);
plain();
check(/◧.*!/.test(screen.split("\n").find((l) => l.includes("Bob")) ?? ""), "the chat list marks Bob's chat with opencode's mark (it's opencode's proposal), not π");
view.handleInput("\x19"); // first press: jumps to Bob's chat
plain(); // the view redraws between the presses
wait(10);
view.handleInput("\x19"); // second press, 10 ms later
plain();
check(approvals().length === 2, "double ctrl+y from another chat (10 ms apart) sends nothing");
check(plain().includes("Read it first"), "…and the early press says to read it first");
wait(300);
plain();
view.handleInput("\x19");
check(approvals().length === 2, `ctrl+y 310 ms after the card appeared still sends nothing (< ${READ_MS} ms)`);
wait(READ_MS);
plain();
view.handleInput("\x19");
check(approvals().length === 3 && approvals()[2].assistId === "a3", "a deliberate ctrl+y once it's been on screen sends exactly that card");
view.handleInput("\x19");
check(approvals().length === 3, "pressing again doesn't send it twice");
state.assists.a3.state = "done";

// ── a new card sliding in under your finger ──
state.assists.a4 = card("a4", 50000, "Send Bob the deck?", { kind: "link", title: "Deck", url: "https://docs.example.test/deck" });
plain();
wait(READ_MS + 100);
plain();
state.assists.a5 = card("a5", 1, "Tell Bob no?", { kind: "text", text: "no" });
plain();
view.handleInput("\x19");
check(approvals().length === 3, "a card that just became the bottom one can't be ctrl+y'd yet");
wait(READ_MS + 100);
plain();
view.handleInput("\x0e"); // ctrl+n
check(approvals().length === 4 && approvals()[3].t === "dismiss" && approvals()[3].assistId === "a5", "ctrl+n after the pause skips exactly the bottom card");
state.assists.a5.state = "dismissed";

// ── ↑ onto a card that's scrolled away: y waits until it's been on screen ──
view.handleInput("\x1b[A");
plain();
wait(FOCUS_MS + 50);
plain();
view.handleInput("n");
check(approvals().length === 5 && approvals()[4].assistId === "a4", "n on a card focused (and visible) for a while answers it");
state.assists.a4.state = "dismissed";

// ── group chats are "Groups" / "chat", not channels or servers ──
view.handleInput("\t");
screen = plain();
check(screen.includes("GROUPS") && screen.includes("demo day!"), "tab goes to the group, listed under Groups");
check(!/channel|server/i.test(screen), 'no "channel" or "server" anywhere on the group screen');

// ── a card hung on one of yapping's notices still shows (at the end), so "N waiting" always has a card ──
view.handleInput("\t"); view.handleInput("\t"); // back to the DMs
view.handleInput("\x0b"); for (const ch of "bob") view.handleInput(ch); view.handleInput("\r"); // ctrl+k find → Bob
state.messages[chat.id].push({ id: "sys1", chatId: chat.id, from: me, kind: "system", text: "Your agents can now see this chat", ts: now });
state.assists.a6 = { ...card("a6", 0, "Send Bob the deck?", { kind: "link", title: "Q4 deck", url: "https://docs.example.test/q4" }), msgId: "sys1" };
state.assists.a7 = { ...card("a7", 0, "Tell Bob thursday?", { kind: "text", text: "thursday works" }), msgId: undefined };
screen = plain();
check(screen.includes("Your agents can now see this chat"), "ctrl+k, typing a name and ⏎ opens that chat");
check(screen.includes("Send Bob the deck?") && screen.includes("Tell Bob thursday?"), "cards on a notice, or on no message, are drawn at the end");
check(!/you: Your agents/.test(screen), "a notice is never a chat's preview");

// ── the node loses the server: offline everywhere, and what you send says it hasn't gone out ──
wait(6000); // past any toast
state.node = { connected: false, offlineSince: now - 1 };
state.messages[chat.id].push({ id: "m9", chatId: chat.id, from: me, kind: "text", text: "on my way", ts: now });
screen = plain();
check(screen.includes("○ offline") && !screen.includes("● live"), "offline in place of live");
check(screen.includes("can't reach yapping"), "the offline hint says what happens to what you send");
check(screen.includes("sending…"), "a message sent while offline is marked sending…");
check(!/Bob\s+●\s+in /.test(screen) && screen.includes("status unknown"), "presence isn't claimed while offline");
state.node = { connected: true };
screen = plain();
check(screen.includes("● live") && !screen.includes("sending…"), "back online: live again, no sending… mark");

check(badWidth === 0, `every row is exactly 120 columns (${badWidth} weren't)`);
view.dispose();
console.log(fails ? `${fails} failed` : "all passed");
process.exit(fails ? 1 : 0);
