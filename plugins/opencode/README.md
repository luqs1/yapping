# yapping for opencode

Message people without leaving opencode. Ask *"tell Finn I'm running late"* and opencode sends exactly that.
In the chats you let it see, opencode quietly helps under the messages (sending a demo link, booking a call),
and nothing goes out until you say yes.

## Install (one line)

```sh
opencode plugin add opencode-yapping
```

Then open opencode and type `/yap` (or press `ctrl+x` then `p`).

> Needs opencode 2.x and yapping on this Mac (`curl -fsSL https://yap.luqmaan.dev/install.sh | sh`); the
> plugin finds the node's port and token by itself. For the demo world instead, run `bun relay/server.ts` in
> this repo and set `YAP_RELAY=http://localhost:7788` (and `YAP_USER=yourname`).

## What you get

**Tools for the agent** (`server.ts`). They only read chats you've let opencode see.

| tool | what it does |
| --- | --- |
| `yap_inbox` | unread first, the latest messages per chat, and how many things are waiting for your OK |
| `yap_read` | recent messages in one chat (`"Finn"`, `"cohort"`, `"Theo"` or an id), including attachments and system lines. Marks it read |
| `yap_send` | sends **exactly** the words you asked for, as you. No embellishment |
| `yap_pending` | what's waiting for your approval (e.g. *Send Theo "Acme API docs v3.pdf"?*) so opencode can tell you |

**The TUI** (`tui.tsx`)

- `/yap` (or `/yap theo`, or `<leader>p`) opens yapping full screen: chats with unread counts and a muted
  source tag (WhatsApp / iMessage / Slack), human messages, attachments and a composer. It opens on the chat
  holding something that's waiting for you, if there is one. Because `/yap` takes an argument, opencode's
  autocomplete turns the first Enter into `/yap ` and the second runs it; `/yapping` opens in one Enter.
- opencode shows up only as a tiny chibi of its logo, under the message it's dealing with:
  - `▐·▂•▌ Reading`: its eyes scan.
  - `▐°▂°▌ I'll send Finn the link… once they say yes…`: waiting.
  - `▐°o°▌⠆▐°o°▌ Talking to Finn's opencode`: two chibis jiggle side by side.
  - `▐°▿°▌! Send Finn the demo link and a test login?`: ready, with a dim line of exactly what would be sent
    (`🔗 Demo · demo.example.test/finn`, or the quoted words). Every waiting proposal is drawn, stacked under
    its message, with the chibi of the agent that made it (Claude's, pi's or opencode's own). `ctrl+y` sends the
    bottom one and `ctrl+n` is not now, but only once that card has been on screen, as the bottom card, for
    0.7 s: otherwise the first press scrolls it into view (or, from another chat, jumps to the chat holding it),
    and a press within 0.7 s says *Read it first — ctrl+y in a moment* and sends nothing. A double-tap, a held
    key, or a new card sliding in under your finger sends nothing.
  - `▐^▂^▌ Sent…`: done. It then settles to a tiny mark with its word: `◧ Sent`, `◧ Not now`, or `✳ Read`
    (in the agent's own mark). A finished read marks only the newest message read in the chat, like a read
    receipt, so there's no mark under every line.
- `ctrl+l` (or clicking a chibi) opens the observation view: what your opencode and theirs said to each other.
- The chat header has the per-chat switch *Your agents can / can't see this chat* (`ctrl+s`): one setting for all
  your agents (opencode, Claude, pi), and a notice above the composer says what it grants. When a chat is off nothing agent-ish
  appears in it. If the other person's switch is on, a quiet line says so. People you haven't messaged yet are
  listed under *Start a chat*; your first message creates the DM.
- Bridged chats show one muted line from the bridge (e.g. *Their agent can't join you on WhatsApp.*) and
  *Invite to yapping* (`ctrl+b`).
- `/yap-panel` opens the same view as a side panel next to your session. `/yap-waiting` reviews pending approvals
  in a dialog. `/yap-send finn on my way` sends straight from the prompt.
- A band above the session's prompt (and under the prompt on the home screen) keeps the oldest waiting proposal
  in view: `▐°▿°▌! Send Bob the staging link? · 🔗 Staging · staging.example.test/app  +1 more · /yapping to review`.
  Click it, or type `/yapping`, to review it.
- The session sidebar lists unread chats and pending approvals. The prompt footer shows `yap 2 waiting · 3 unread`.
  A short toast pops up when a message arrives or when something becomes ready, but not while yapping is open:
  there, new messages show in the chat list and yapping's own notices sit on a line above the composer, so
  nothing covers its header.

## Develop locally

The plugin is a folder with `server.ts` and `tui.tsx` and nothing to install. opencode's runtime supplies
`@opentui/solid`, `@opentui/core` and `solid-js`. `lib/sim.js` is a copy of `shared/sim.js` (the event reducer
and helpers), so the folder is self-contained and publishable as is.

```sh
cd plugins/opencode/demo          # its opencode.json says  { "plugins": ["../"] }
opencode --standalone             # TUI; type /yap
opencode run --standalone "use yap_inbox and summarise"
opencode run --standalone "tell Finn I'm running late"
```

- `--standalone` uses a private server, so your background opencode service isn't involved.
- Your global `~/.config/opencode` is never touched. The demo folder's `opencode.json` is the only config that
  loads the plugin.
- Edits hot-reload. opencode watches local plugin sources, so you can save `tui.tsx` and the panel redraws.
- To use the plugin in any project, add `"plugins": ["/abs/path/to/yapping/plugins/opencode"]` to that project's
  `opencode.json`. You can also symlink the folder into `.opencode/plugins/yapping`.
- Plugin options: `{ "package": "opencode-yapping", "options": { "relay": "http://…", "user": "finn" } }`.
  The env vars `YAP_RELAY` and `YAP_USER` work too.
