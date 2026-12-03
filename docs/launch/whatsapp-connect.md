# Connecting WhatsApp (launch)

Written 2026-12-03. Facts carry the date of the source they came from; anything marked
*inference* is our reading, not a source. WhatsApp changes monthly: recheck before launch.

The job: group chats live on WhatsApp. People will mostly talk in yapping, but bringing
WhatsApp in has to feel like part of the app, on a phone with nothing else and on a laptop.
The founder onboards whole groups at once.

## The short answer

- **Phone:** link by **phone number** (8-character code typed into WhatsApp on the same
  phone) on the **hosted node**. No second screen. Prototype on this branch.
- **Laptop / Mac:** **QR code** on the person's own Mac, as today. Messages never leave it.
- **Groups:** **no bridge needed to move a group.** One person posts the yapping group link in
  the WhatsApp group; the group re-forms in yapping as people tap it. Optionally drop in the
  WhatsApp **chat export** so everyone's agents start with the history.

## Options, ranked

Ranked for launch: how native it feels × how many of our people it reaches ÷ risk and effort.
"Taps" counts from the yapping Connect button to linked, for someone who knows nothing.

| # | Option | Phone steps | Laptop steps | Taps | Read / send / groups / media | Who holds the session | Ban / ToS risk | Effort |
|---|---|---|---|---|---|---|---|---|
| 1 | **(b) Pairing code on the hosted node** | Type number → see code → WhatsApp › Linked devices › Link a device › Link with phone number instead → type code | Same, or use (a)/(c) | ~8 | Yes / yes / yes / text now, media later | **yapping's server** | Medium: unofficial client, server IP | **Prototyped** (sidecar + UI). Hosted needs a Linux build + switch |
| 2 | **(a) QR on own Mac** (exists) | n/a: needs a laptop | + → Connect WhatsApp → scan QR from phone | ~5 | Yes / yes / yes / text | **The person's Mac** (E2E stays local) | Medium: unofficial client, home IP | Shipped |
| 3 | **(g) Group link, no bridge** | Someone posts the yapping link in the WhatsApp group; each member taps it, signs in with Google | Same | 2–3 per member | Group re-forms in yapping. Nothing read from WhatsApp | Nobody: no WhatsApp session | **None** | Needs group invite links (relationships+groups lane) |
| 4 | **(h) Chat export (.txt) to bootstrap** | WhatsApp › group › Export chat › Without media → share to yapping (/chats upload) | Same file, drag into sidebar | ~5 | History + member names, once. No live sync | Whoever uploads; then yapping | None from WhatsApp. **Consent** issue: it's everyone's messages | Small: parser + upload as an agent file |
| 5 | **(c) QR on a laptop for a hosted node** | n/a | Open /chats on laptop, scan with phone | ~5 | As (b) | yapping's server | As (b) | Small once (b) is hosted (same sidecar, QR path) |
| 6 | (d) Browser extension on WhatsApp Web | n/a | Install extension, open web.whatsapp.com | ~6 + store review | Read DOM / type into box / groups yes / fragile | The person's browser | Lower than (a) for linking (official client), but automating Web is still against ToS (*inference*) | Large; breaks with each Web release; Chrome only, no phone |
| 7 | (e) Android companion app | Install APK/Play app, grant notification access | n/a | ~8 + permission screens | Read new messages from notifications, reply via the notification's reply action; no history, no media | The phone | Low (no protocol use), but Play policy review for notification access (*inference*) | Large; **iOS impossible**: no API to read other apps' notifications |
| 8 | (f) WhatsApp Business / Cloud API | n/a | n/a | n/a | **Cannot see personal chats or existing groups** | Meta + us | Official, but **§4.7 bans general-purpose AI assistants** | Large; wrong tool |

### Notes per option

**(b) Pairing code, hosted node.** WhatsApp's own help centre documents "Link with phone number
instead" on the phone (Android and iPhone): you enter an 8-character code shown by the
companion [1]. whatsmeow supports this as `PairPhone`: it returns the code as `ABCD-EFGH`;
the login socket closes ~160 s after connecting, so the code dies with it; the display name
must look like `Browser (OS)` from a short list or WhatsApp returns 400 [2]. Reported problems:
first attempt on iOS fails and the second works (whatsmeow #1039, 2025-12-16) [3]; pairing
can fail after the new passkey step (#1188, 2026-07-02, Business accounts; #1233, 2026-08-25,
intermittent, closed "not planned") [4]; overriding device fingerprints gets "Can't link new
devices right now" (#1191, 2026-07-05) [5]. So: keep whatsmeow's defaults, offer "Get a new
code" prominently, and fall back to (c). Hosting means **the server can read that person's
WhatsApp**, same as the rest of a hosted node; say it before they link.

**(a) QR on own Mac.** Already in `node/bridges/whatsapp` (yap-wa). Best privacy. Only for
people with a Mac running `yap`. Keep as the laptop default.

**(g) Group link.** The cheapest way to move a *group*, which is the wedge. Mirrored: the group's
name and photo (the poster sets them), and each member as they tap in. Not mirrored: past
messages (use (h)), members who never tap, and anything said in WhatsApp afterwards (unless
someone has (a)/(b) linked; then that person sees the WhatsApp group as a bridged chat beside the
yapping one). Two rules so it isn't spammy: one post, written by the person, not a bot; and
no automatic "3 of 12 joined" messages back into WhatsApp.

**(h) Chat export.** WhatsApp exports one chat at a time as a .txt (zip with media); can't be
re-imported into WhatsApp; view-once and disappearing messages are left out [6]. A secondary
source reports caps of ~40,000 messages without media, ~10,000 with (2026-05-25) [7]. Line
formats differ by platform (`[03/12/2026, 18:42:11] Sam: …` on iPhone, `03/12/2026, 18:42 - Sam: …`
on Android), so the parser takes both. Use: member names to pre-fill the yapping group, and the
history as an **agent-stream file**, so agents have context and people's chat stays clean.
Ask the uploader to confirm the group knows.

**(c) QR for a hosted node.** Same sidecar, QR path, shown on /chats on a laptop. The fallback when a
pairing code fails twice.

**(d) Extension.** Uses the person's real WhatsApp Web session, so no unofficial device is
linked (*inference*: lower ban risk for linking, but scraping and auto-typing are still against
WhatsApp's terms). Laptop only, Chrome Web Store review, and it breaks whenever Web changes. Not
worth it while (a) works.

**(e) Android companion.** A NotificationListener can read message text and reply through the
notification's reply action. No history, no media, misses messages when notifications are
grouped or muted, and nothing equivalent exists on iOS (platform fact, unchanged as far as we
know at 2026-12). Half our first users are on iPhone (*inference*). Skip.

**(f) Business / Cloud API.** The Groups API exists but only for Official Business Accounts,
only for groups the business creates, **max 8 participants**, invite-link joins only, and it
cannot reach groups started on a phone [8][9]. Meta's Business Platform terms §4.7 prohibit
providers whose primary product is a general-purpose AI assistant [10]. It cannot read anyone's
personal chats. Not an option for this.

### Platform facts that shape all of this

- Up to **4 linked devices** per account. The main phone must be **used every 14 days** or every
  linked device is logged out; a linked device idle for **30 days** is disconnected [11][12].
- WhatsApp's help centre says linking "unofficial apps or websites … may result in a temporary
  or permanent account ban" [11].
- Ban reports: whatsmeow #810 (2025-05-09) "Your account may be at risk" warnings even for
  low-volume, reply-only use, some accounts later banned [13]; a wave of Baileys bans in Oct 2025,
  with group actions most often blamed [14]; an r/beeper post (2026-09-23, anecdote) says WhatsApp
  has been logging out linked devices broadly and issuing "integrity bans" that disable linked
  devices only [15]. Recurring triggers in developer reports: cold outbound to strangers, sends at
  machine speed, sessions that keep reconnecting [16]. *Inference:* yapping's pattern (a person
  reading their own chats and sending a few human-paced messages to people they know) is the
  low-risk end, but not zero. Never send bulk, never auto-send.
- whatsmeow must stay current: the founder's own whatsmeow MCP was rejected as "client
  outdated (405)" until bumped. yap-wa already emits `client_outdated`; alert on it.

## Recommended launch combo

1. **Groups move by link (g)**, with the optional **export (h)** for history. Zero WhatsApp risk,
   works on every phone, and it is the founder's onboarding motion.
2. **Phone-only people: pairing code on the hosted node (b)**, opt-in, after /privacy says the
   server holds their WhatsApp session. Fallback (c) on a laptop.
3. **Mac people: QR on their own Mac (a)**, with "use your number instead" for anyone whose
   phone is the only screen near them (works on the Mac node today, prototype below).

## UX: screens and copy

### In the + menu (sidebar and /chats)

`Bring in your other chats`
**Connect WhatsApp** · phone: *Link with your phone number* · laptop: *Scan a code, or use your number*

### Phone (coarse pointer or narrow): number first

> **Connect WhatsApp**
> Your WhatsApp number
> `[ +44 7700 900000 ]`
> Include your country code. You'll type a short code into WhatsApp on this phone.
> **[ Get my code ]**
> Scan a QR code instead

Bad number: inline, red, "Start with your country code, like +44."

### The code

> Code for +44 7700 900456
> **K7QM-2PXD**
> [ Copy code ] · Works for 2:36
> 1. Open **WhatsApp**. If a notification says **Enter code to link new device**, tap it and skip to step 3.
> 2. Go to **Settings › Linked devices › Link a device**, then tap **Link with phone number instead**.
> 3. Type or paste the code above.
> ··· Waiting for WhatsApp
> Use a different number

Expired: code struck through, **[ Get a new code ]**. Second failure: "Codes sometimes fail the
first time. Get a new one, or open yapping on a computer and scan a QR code."

### Laptop: QR first

QR + the existing three steps, plus a text link: *Only have your phone? Use your number instead.*

### Risk note (every WhatsApp linking screen)

> yapping joins your WhatsApp as a linked device, like WhatsApp Web. WhatsApp hasn't approved it,
> and its terms don't allow unofficial apps: some accounts using tools like this have been
> restricted or banned. yapping brings in your chats and sends only when you do. You can remove
> it any time in WhatsApp › Linked devices.

Hosted node only, one more line above the button:

> Without a Mac, your WhatsApp connection is kept on yapping's server, so yapping's server can
> read your WhatsApp messages. With a Mac, they stay on the Mac.

### Done

> **WhatsApp is connected** · +44 7700 900456
> Your WhatsApp chats will appear in the list, labelled WhatsApp.
> Keep WhatsApp on your phone: if it isn't opened for 14 days, WhatsApp disconnects linked devices.

### Moving a group (g + h), in the group's yapping chat

> **Bring the rest of the group**
> Post this in your WhatsApp group. People tap it, sign in with Google, and they're in.
> `yap.luqmaan.dev/g/ef-fall26` **[ Copy ]** **[ Post in WhatsApp ]** (opens `wa.me/?text=…`)
> Suggested text: "Trying yapping for this group, so our AIs can share context and we keep
> the chat short. Join here: …"
>
> **Give everyone's AI the history** (optional)
> In WhatsApp: open the group › Export chat › Without media, then share it to yapping.
> Only do this if the group is OK with it. People won't see it in the chat; their agents will.

## Prototype on this branch (`launch-whatsapp`)

- `node/bridges/whatsapp/main.go`: `{"cmd":"link","phone":"+44…"}` connects, waits for the
  socket, calls `PairPhone`, emits `pair_code {code, phone, expiresAt}` and never shows QR codes.
  Switching QR ↔ number restarts on a fresh client. Display name `Chrome (Mac OS)` on a Mac,
  `Chrome (Linux)` elsewhere, retrying with `Chrome (Linux)` on a 400; `YAP_WA_PAIR_NAME`
  overrides. Go tests for number handling.
- `node/src/bridges/phone.ts`, `whatsapp.ts`, `node.ts`: `bridge {op:'link', phone}` returns
  `{pairCode, phone, expiresAt}`; bad numbers fail as `bad_phone` before anything starts.
  `yap_bridge` (MCP) takes `phone`. Tests with the fake sidecar.
- `ui/src/ui.js`: number form, code screen, countdown, fallbacks; preview with
  `ui/dist/dev.html?link=whatsapp&phone=%2B447700900456&bridge=wait`.
- `server/src/hosted-whatsapp.ts`: hosted nodes run the bridge only with
  `YAP_HOSTED_WHATSAPP=1` and `YAP_WA_BIN`; then /chats may call `bridge`. Off by default.

Not done: no real account was linked (by design), so `PairPhone` against WhatsApp is untested here.

### What hosting whatsmeow server-side still needs

1. **A Linux build of yap-wa.** It uses cgo SQLite; build natively on the Linux box (and arm64 if
   prod is ARM), or swap to the pure-Go `modernc.org/sqlite` to cross-compile from the Mac.
2. **Passkey step.** yap-wa skips `QRChannelEventPasskeyResponse`. Since mid-2026 WhatsApp may ask
   for a passkey/biometric step during linking [4]; test on a real (spare) account and call
   `SendPasskeyConfirmation` if pairing stalls there.
3. **Process model.** One sidecar per linked person is fine for tens (*inference*: tens of MB
   each). For hundreds, one Go process holding many whatsmeow clients over one store.
4. **At rest.** Session keys and the message cache sit under `$YAP_DATA/hosted/<id>/bridges/whatsapp`
   (700/600). Encrypt the volume; delete on unlink (already) and on account deletion (`Hosted.remove`).
5. **/privacy** and the hosted risk line above, before the switch goes on.
6. **Ops.** Alert on `client_outdated`, `temporary_ban`, `stream_replaced`; bump whatsmeow monthly.
7. **IP.** Linked devices on a datacenter IP are an unknown extra signal (*inference*). Don't try to
   disguise it; keep behaviour human (no bulk, no auto-send) and watch ban reports.

## Decisions for the founder

1. **Turn on WhatsApp for hosted nodes?** Recommend yes, opt-in, after /privacy is updated and one
   spare-number test passes.
2. **Group link (g) as the default way to move a group?** Recommend yes; it carries no risk and is
   the onboarding motion. Needs group invite links from the groups work.
3. **Export import (h)?** Recommend yes as agent-only context, with the "is the group OK with it" line.
4. **Skip (d), (e), (f)** for launch. Recommend yes.

## Sources

1. WhatsApp Help Center, "How to link a device with phone number", faq.whatsapp.com/1324084875126592 (read 2026-12-03).
2. whatsmeow `pair-code.go` at v0.0.0-20261102152715 (the version yap-wa pins) and pkg.go.dev docs for `PairPhone` (read 2026-12-03).
3. github.com/tulir/whatsmeow/issues/1039 (2025-12-16; comment 2026-01-21 on code pairing).
4. github.com/tulir/whatsmeow/issues/1188 (2026-07-02) and /issues/1233 (2026-08-25).
5. github.com/tulir/whatsmeow/issues/1191 (2026-07-05).
6. WhatsApp Help Center, "How to export your chat history", faq.whatsapp.com/1180414079177245 (read 2026-12-03).
7. nexspy.com, "Exporting WhatsApp Chats" (2026-05-25). Secondary; the caps are not on WhatsApp's own page.
8. Meta for Developers, "Groups API" (updated 2026-06-16) and "Group management" (updated 2026-11-04).
9. conecxt.com, "WhatsApp Groups API for business" (2026-10-13); wavesflo.com, "WhatsApp Groups API explained" (2026-11-07).
10. Meta Terms for WhatsApp Business Platform, §4.7 AI Providers (read 2026-12-03).
11. WhatsApp Help Center, "About linked devices", faq.whatsapp.com/378279804439436 (read 2026-12-03).
12. wavesflo.com, "WhatsApp linked devices: limits" (2026-10-05).
13. github.com/tulir/whatsmeow/issues/810 (2025-05-09).
14. github.com/WhiskeySockets/Baileys/issues/1869 (2025-10-05) and /issues/1392 (2025-05-07).
15. reddit.com/r/beeper, "WhatsApp Bans and Disconnections Info" (2026-09-23). Anecdote.
16. wasender.dev, "Will an unofficial WhatsApp API get your number banned?" (2026-10-29).
