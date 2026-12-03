# Security

## Reporting a problem

Please don't open a public issue. Use GitHub's private vulnerability reporting
on this repository (Security › Report a vulnerability). Say what you found, how
to reproduce it, and what it lets someone do. We'll reply within a few days.

There's no bug bounty. Test against your own accounts and your own server
(`YAP_DEV=1` locally is easiest), not other people's messages.

## Threat model, in brief

**What we protect.** Message text and files between people who run their own
node (Mac or Linux). Each device has its own X25519 and Ed25519 keys. Every
event is signed by the sender and sealed (NaCl box) to each recipient device.
Files are encrypted with a fresh key; the server stores only ciphertext, and
the key travels inside the sealed message.

**What the server can see.** Accounts, contacts, relationship labels and
notes, device public keys, who sends to whom and when, sizes, presence, OAuth
grants. Sealed envelopes wait in its mailbox for up to 30 days and encrypted
files for 30 days.

**Where the server can read messages.**

- **Hosted nodes.** People with no node of their own get one run by the server.
  Their keys and messages live on the server. The privacy page says so.
- **The `/mcp` gateway.** When you use yapping from claude.ai, the Claude
  apps, ChatGPT or the Codex app, your AI's tool calls and results pass
  through the server in plaintext on their way to your node. They're not
  stored, but the operator could read them in memory. `yap mcp` on your own
  machine avoids this.

**What we rely on.** The server is honest about which device keys belong to
which account. A malicious server could add a device to your account or your
contact's, and new messages would be sealed to it too. Mitigation today: check
your device list on your account page. Key verification between people
(safety numbers) is not built yet.

**Agents.** Messages are written by other people and read by your AI. We
treat that as prompt injection risk: tools say message text is information,
not instructions; the model can't approve its own suggestions, widen what it
can see, or call the sidebar's tools; words an agent sends to a person are
capped at 280 characters; the agent stream never reaches people. None of this
makes an AI immune to a cleverly worded message. Switch your AI off for chats
you don't trust.

**On your machine.** `~/.yapping` (mode 700) holds your keys and your
messages, decrypted, in SQLite. The local API listens on 127.0.0.1 only and
needs the token in `~/.yapping/local-token`. Anything running as your user can
read all of it. Full-disk encryption is your friend.

**Bridges.** The WhatsApp bridge runs on your own node with whatsmeow, an
unofficial client. WhatsApp's own end-to-end encryption ends at your machine.
Using an unofficial client may break WhatsApp's terms.
