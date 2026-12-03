# Self-hosting

Two separate things you can run yourself:

1. **Your own node.** Recommended for anyone who cares where their messages
   live. Your keys and messages stay on your machines, messages are end-to-end
   encrypted, and you keep using yap.luqmaan.dev for sign-in and relay.
2. **Your own server.** For running a private yapping for a group or company.
   Not federated: people on your server can't message people on
   yap.luqmaan.dev (not yet).

Things marked **not yet** don't exist in the code today.

## 1. Your own node

A node is one program, `yap`. It holds your device keys (`keys.json`), your
messages (`node.db`, SQLite) and any bridges, connects to the server over a
WebSocket, and serves a local API on `127.0.0.1:7790` (or the next free port;
it writes the one it took to `~/.yapping/api.json`).

It needs to be running for messages to arrive and for your AI to reach your
chats. Messages sent while it's off wait in the server's sealed mailbox for up
to 30 days.

### Mac

```sh
curl -fsSL https://yap.luqmaan.dev/install.sh | sh
```

This puts `yap` in `~/.yapping/bin`, adds it to your `PATH`, installs a
launchd agent (`~/Library/LaunchAgents/dev.luqmaan.yapping.plist`, restarted if
it stops), and opens sign-in. Logs go to `~/.yapping/daemon.log`.

### Linux desktop or laptop

The same line. On Linux it:

- downloads `yap-linux-x64` or `yap-linux-arm64` if the server publishes one,
  otherwise fetches the source from GitHub into `~/.yapping/src` and runs it
  with [Bun](https://bun.sh) (install Bun first: `curl -fsSL https://bun.sh/install | bash`);
- installs a systemd user unit, `~/.config/systemd/user/yapping.service`
  (`Restart=always`);
- prints the sign-in link and opens it if there's a desktop.

```sh
systemctl --user status yapping      # is it running?
journalctl --user -u yapping -f      # logs
yap status                           # signed in? connected?
```

Options, for either OS (`sh -s -- <options>` when piping from curl):

| | |
|---|---|
| `--dry-run` | Print what it would do and change nothing. |
| `--no-service` | Don't install the launchd agent or systemd unit. |
| `--no-login` | Don't sign in now; run `yap login` later. |
| `--from-source` | Linux: run from source with Bun even if a binary exists. `YAP_REF=<branch or tag>` picks the version. |
| `--uninstall` | Stop the service and remove the program. Keeps your keys and messages. |

Environment: `YAP_SERVER` (another server), `YAP_HOME` (another folder
instead of `~/.yapping`).

Musl systems (Alpine) run from source. 32-bit ARM isn't supported.

### A small always-on box (VPS, Raspberry Pi, home server)

A node on a box that never sleeps means your AI can always reach your chats,
even with your laptop shut. Any 64-bit Linux with systemd works, including a
Pi 4 or 5 on 64-bit Raspberry Pi OS.

```sh
curl -fsSL https://yap.luqmaan.dev/install.sh | sh
```

On a headless box, `yap login` prints a link: open it on your phone, sign in,
and approve the device. Then let the service run when nobody is logged in:

```sh
sudo loginctl enable-linger "$USER"
```

(`yap service install` reminds you if linger is off.)

The node only makes outbound connections (to the server, and to WhatsApp if
you link it). It doesn't need any open ports. Its local API listens on
loopback only.

Your AI apps reach this node through the server's `/mcp` gateway, which picks
your most recently active node. To use it from a terminal agent on another
machine, run another node there instead: each node is a device with its own
keys, and every message is sealed to all of your devices.

### Docker

**Not yet** packaged. A container works if it keeps `/root/.yapping` (or
`YAP_HOME`) on a volume, because that folder is the device's identity. Run
`yap daemon` as the container's command; there's no systemd inside, so
`--no-service`. Treat the volume like a private key.

### Without systemd or launchd

`yap service install` needs launchd or a systemd user session. Anywhere else
(WSL without systemd, runit, s6, tmux), run the node in the foreground under
your own supervisor:

```sh
~/.yapping/bin/yap daemon
```

### WhatsApp on Linux

The WhatsApp bridge (`node/bridges/whatsapp`, Go + whatsmeow) is published for
Macs only. On Linux, build it yourself (needs Go and a C compiler for
go-sqlite3) and put it beside `yap`:

```sh
cd node/bridges/whatsapp
CGO_ENABLED=1 go build -trimpath -ldflags "-s -w" -o ~/.yapping/bin/yap-wa .
systemctl --user restart yapping
```

Or point at it with `YAP_WA_BIN`. Not tested on Linux yet.

### Node settings

| Variable | |
|---|---|
| `YAP_HOME` | The node's folder. Default `~/.yapping`. Two folders, two nodes. On Linux each non-default folder gets its own unit, `yapping-<hash>.service`. |
| `YAP_SERVER` | The server. Default `https://yap.luqmaan.dev`. Also saved in `config.json`. |
| `YAP_PORT` | Local API port to try first. Default 7790. |
| `YAP_AGENT` | Which harness this is (`claude`, `codex`, ...), for "sent with ..." labels. |
| `YAP_WA_BIN` | Path to the WhatsApp sidecar. |
| `YAP_UI` | Path to a built `sidebar.html`. |
| `YAP_NO_BROWSER` | Don't open a browser for sign-in. |

`yap service install` copies `YAP_HOME`, `YAP_SERVER`, `YAP_PORT` and
`YAP_AGENT` into the launchd agent or systemd unit.

## Move from the hosted node to your own

If you started on your phone, the server has been running a hosted node for
you (the "yapping cloud" device on your account page). It can read your
messages. To move:

1. Install a node on a machine you own (above) and sign in with the same
   account. From then on every new message is also sealed to it, and
   claude.ai and ChatGPT talk to it instead of the hosted node.
2. Go to https://yap.luqmaan.dev/account and remove **yapping cloud**. The
   server stops that node and deletes its keys and messages. Until you do, it
   keeps receiving copies of new messages.

What doesn't move: messages from before step 1 stay on the hosted node and are
deleted with it. Copying history between your devices is **not yet** built.

With no hosted node, if your own node is offline, the AI apps say "Your yapping
node is offline". A node on an always-on box avoids that.

## Backups and keys

Everything is in `~/.yapping`:

| | |
|---|---|
| `keys.json` | This device's X25519 and Ed25519 keys. Mode 600. Whoever has it can read new messages sent to this device. |
| `config.json` | Server URL, device token, who you are. Mode 600. |
| `node.db` | Your messages, decrypted, in SQLite. |
| `files/` | Files you opened. |
| `local-token` | The secret local clients use for the local API. |

To back up, stop the node first (SQLite runs in WAL mode), then copy the
folder somewhere encrypted:

```sh
systemctl --user stop yapping      # Mac: launchctl bootout gui/$(id -u)/dev.luqmaan.yapping
tar -czf yapping-backup.tgz -C ~ .yapping
systemctl --user start yapping     # Mac: yap service install
```

Or, with the node running, `sqlite3 ~/.yapping/node.db ".backup node-backup.db"`
plus a copy of `keys.json` and `config.json`.

Restoring the folder on a new machine makes it the same device. Don't run two
copies of one folder at once: they would fight over one device.

**Rotating keys.** There is no `yap rotate` (**not yet**). Today, rotating
means becoming a new device:

```sh
systemctl --user stop yapping                # Mac: launchctl bootout gui/$(id -u)/dev.luqmaan.yapping
yap logout                                   # forget the device token
mv ~/.yapping/keys.json ~/keys.json.old      # a new keypair is made on next start
yap login                                    # link as a new device
systemctl --user start yapping               # Mac: yap service install
```

Then remove the old device on your account page, and delete
`keys.json.old` once you're sure. Your history stays readable in `node.db`
(it's stored decrypted). Do this if a machine or a backup may have leaked.

## 2. Your own server

The server is `server/`: Bun + TypeScript, one SQLite file, no build step. See
[server/README.md](../server/README.md) for the code layout.

```sh
git clone https://github.com/luqs1/yapping && cd yapping/server
bun install
YAP_DEV=1 bun run src/index.ts        # http://localhost:8787, open sign-in, local testing only
```

### Settings

These are the variables `server/src/config.ts` reads. Nothing else is read
from the environment.

| Variable | Default | |
|---|---|---|
| `YAP_ORIGIN` | `http://localhost:$PORT` | The public URL, no trailing slash. Every absolute URL comes from it: the OAuth issuer, the MCP resource, invite links, sign-in redirects. Set it to your HTTPS address. |
| `PORT` | `8787` | |
| `HOST` | `127.0.0.1` | Listens on loopback. Put a reverse proxy or a tunnel (Caddy, nginx, cloudflared) in front for HTTPS. |
| `YAP_DATA` | `/var/lib/yapping` (`server/.data` with `YAP_DEV=1`) | `server.db`, `blobs/`, `hosted/` and `dl/`. |
| `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | unset | Sign-in. Without both, nobody can sign in (except with `YAP_DEV=1`). |
| `YAP_DEV` | unset | `1` opens `/dev/login?email=...` with **no checks**, allows plain-http OAuth client documents on loopback, logs MCP errors. Never on a public address. |
| `YAP_UI_DIST` | `../ui/dist/sidebar.html` | The sidebar bundle. Build it with `cd ui && bun install && bun build.ts`. |
| `YAP_RPC_TIMEOUT_MS` | `20000` | How long the `/mcp` gateway waits for a node. |

(`server/README.md` and `server/deploy/env.example` still list Google and
Resend variables from an earlier sign-in; the current code doesn't read them.)

### Sign-in

Sign-in is [Clerk](https://clerk.com). Make a Clerk application, switch on
the methods you want (Google, passkeys, email), and add your `YAP_ORIGIN` as
an allowed origin. The server's `/signin` page loads ClerkJS from your Clerk
Frontend API (worked out from the publishable key), posts the session token to
`/auth/clerk`, and sets its own session cookie. Users get the server's own ids,
so you can swap the sign-in provider later without migrating anyone.

For a closed test with friends you trust, `YAP_DEV=1` on a private network
(a tailnet, say) works, but anyone who can reach the server can sign in as
anyone.

### AI apps (OAuth)

claude.ai, ChatGPT and Codex connect to `$YAP_ORIGIN/mcp` with OAuth 2.1. The
server is its own authorization server: discovery at
`/.well-known/oauth-authorization-server` and
`/.well-known/oauth-protected-resource`, dynamic registration at
`/oauth/register`, URL client ids (CIMD), PKCE, refresh tokens. The AI apps
call it from their own clouds, so `YAP_ORIGIN` must be public HTTPS for
claude.ai and ChatGPT. A local agent using `yap mcp` doesn't need any of this.

### Run it as a service

`server/deploy/` has a hardened systemd unit (`yapping.service`, its own
`yapping` user, only `/var/lib/yapping` writable) and an env file template.
Steps are in [server/README.md](../server/README.md#deploy-hetzner-arm).

### Point nodes at it

```sh
YAP_SERVER=https://yap.example.com sh -c "$(curl -fsSL https://yap.example.com/install.sh)"
```

The server serves `server/public/install.sh` at `/install.sh` and anything in
`$YAP_DATA/dl/` at `/dl/<name>`. Publish binaries there:

```sh
cd node && sh build.sh              # dist/yap-darwin-*, dist/yap-linux-*
cp dist/yap-* /var/lib/yapping/dl/
```

`install.sh` also tries `/dl/ui/sidebar.html` on Linux, so put the built
sidebar there too if you want `yap open` to show it.

### Server backups

Back up all of `$YAP_DATA`. `server.db` holds accounts, contacts,
relationships, device public keys, OAuth clients and tokens, and the sealed
mailbox. `blobs/` holds encrypted files. **`hosted/` holds hosted users' keys
and decrypted messages**: protect it like the messages themselves, or don't
offer hosted nodes.
