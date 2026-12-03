# yapping server

The hosted half of yapping, at `https://yap.luqmaan.dev`. It holds identity
(users, sessions, linked Macs and their public keys), the contact book, and
orchestration: presence, relaying end-to-end-encrypted envelopes between
nodes, a mailbox for Macs that are asleep, and the gateway that turns a chat
host's `/mcp` call into an RPC to the person's own node. It never sees
message text. The contract is [`docs/protocol.md`](../docs/protocol.md).

Bun + TypeScript, one SQLite file (`$YAP_DATA/server.db`), no build step.

## Run it

```sh
cd server
bun install
YAP_DEV=1 bun run src/index.ts       # http://localhost:8787
bun test                              # starts real servers on random ports
```

With `YAP_DEV=1`, `/dev/login?email=you@example.com` signs you in with no
checks, and sign-in links are printed to stdout when `RESEND_API_KEY` is
unset.

## Environment

Only these are read (`src/config.ts`, plus the two WhatsApp ones in
`src/hosted-whatsapp.ts`). Some come from branches merged at launch, noted in
the last column.

| Variable | Default | |
|---|---|---|
| `YAP_ORIGIN` | `http://localhost:$PORT` | The public URL, no trailing slash. Every absolute URL (OAuth issuer, MCP resource, links, sign-in redirects) comes from this, never from the request. `https://yap.luqmaan.dev` in production. |
| `PORT` | `8787` | |
| `HOST` | `127.0.0.1` | Loopback only: cloudflared fronts it. |
| `YAP_DATA` | `/var/lib/yapping` (`server/.data` in dev) | `server.db`, `blobs/` (encrypted files), `hosted/` (hosted nodes: their keys and messages) and `dl/` (served at `/dl/*`). |
| `YAP_DEV` | unset | `1` opens `/dev/login?email=...` with no checks, allows plain-http CIMD documents on loopback, logs MCP errors. Never in production. |
| `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | unset | Sign-in (Google, passkeys, whatever the Clerk app has on). Both are needed; without them nobody can sign in except via `YAP_DEV`. |
| `YAP_UI_DIST` | `../ui/dist/sidebar.html` | The sidebar bundle served as `ui://yapping/sidebar`. Read on every request, so a rebuild needs no restart. A placeholder is served if it's missing. |
| `YAP_RPC_TIMEOUT_MS` | `20000` | How long the gateway waits for a node. |
| `YAP_HOSTED_WHATSAPP`, `YAP_WA_BIN` | unset | `YAP_HOSTED_WHATSAPP=1` plus a Linux build of the WhatsApp sidecar at `YAP_WA_BIN` lets hosted nodes link WhatsApp (by phone-number code). Their WhatsApp session keys and recent messages then live under `$YAP_DATA/hosted/`. Say so on /privacy before switching it on. (launch-whatsapp) |
| `YAP_CLAUDE_LISTING_URL`, `YAP_CHATGPT_LISTING_URL` | unset | Directory listing pages, once they exist: `/add` sends people there instead of the manual steps. (launch-install) |
| `OPENAI_APPS_CHALLENGE` | unset | The token OpenAI's directory shows, served at `/.well-known/openai-apps-challenge`. (launch-install) |
| `YAP_REVIEW_PASSWORD` | unset | Turns on `/review`, a password sign-in for directory reviewers into one fixed demo account. 16 characters or more, or it counts as unset and every `/review` route 404s. (launch-install) |
| `YAP_LISTED_BUILD` | unset | `1` for the build the directories review: hides tools they reject (the WhatsApp bridge) from `tools/list`. (launch-install) |

Not read any more: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `RESEND_API_KEY`,
`YAP_MAIL_FROM` (sign-in moved to Clerk).

## Deploy (hetzner-arm)

Cloudflare tunnel → `http://127.0.0.1:8787`.

```sh
sudo useradd --system --home /var/lib/yapping --shell /usr/sbin/nologin yapping
sudo mkdir -p /opt/yapping /var/lib/yapping/dl /etc/yapping
sudo chown yapping:yapping /var/lib/yapping
# put the repo's server/ (and ui/dist/) under /opt/yapping, then:
cd /opt/yapping/server && sudo -u yapping /usr/local/bin/bun install --production
sudo cp deploy/env.example /etc/yapping/env && sudo chmod 600 /etc/yapping/env   # fill it in
sudo cp deploy/yapping.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now yapping
curl -s localhost:8787/healthz
```

Node binaries go in `/var/lib/yapping/dl/` and are served at `/dl/<name>`.
`public/install.sh` is served at `/install.sh`. It is a byte-for-byte copy of
the real installer, `node/install.sh`, so deploying `server/` alone ships it;
`bun test` fails if the two drift. After changing `node/install.sh`:

```sh
cp ../node/install.sh public/install.sh
```

`public/static/` holds the front page's pictures, served at `/static/<name>`
(`claude-desktop.jpg` is `mockups/shots/claude-desktop.jpg`; the `-960` one is
the same, resized for phones with `sips -Z 960`).

## What's where

| | |
|---|---|
| `src/index.ts` | entry point |
| `src/app.ts` | every route, one `Bun.serve` |
| `src/config.ts` | environment |
| `src/db.ts` | schema |
| `src/users.ts` | users, sessions, device tokens, contacts |
| `src/auth.ts` | sign-in page, Google, email links, passkeys, `/dev/login`, account page |
| `src/device.ts` | `yap login`'s device-code flow and the `/link` page |
| `src/directory.ts` | `/api/me`, contacts, suggestions, relationships, devices, invites |
| `src/hub.ts` | `/ws/node`: presence, relay + mailbox, gateway RPC |
| `src/oauth.ts` | OAuth 2.1 authorization server for chat hosts |
| `src/mcp.ts` | `/mcp`: tools, the sidebar resource |
| `src/home.ts` | the front page |
| `src/pages.ts` | the HTML look, and the Mac / not-a-Mac "Add to Claude" block |

## Wire details beyond `docs/protocol.md`

- **`/api/device/poll`:**
  - `428 {error:'authorization_pending'}` while waiting;
  - `200 {deviceToken, deviceId, user}` exactly once;
  - `403 access_denied` and `410 expired_token` are final.
- **`/ws/node` frames:**
  - Server → node envelopes carry the mailbox id, `{t:'env', id, from, env}`, and the node acks that `id`. Every envelope is stored first and pushed if the device is online, so anything unacked comes back on the next connect. Nodes should dedupe by event id.
  - The server overwrites `env.from` with the sending socket's device.
  - Envelopes go only to your own devices or your contacts' devices. Anything else gets `{t:'error', code:'not_allowed', to}`.
  - On connect, the node gets `{t:'presence'}` for every contact, then its mailbox.
  - Extra frames: `{t:'contact_added', user}` and `{t:'ping'}` → `{t:'pong'}`.
- **Gateway RPC:**
  - `{t:'rpc', id, method, params, via:{client, harness}}`.
  - `send`, `propose` and `approve` also get `params.harness` (`claude`, `chatgpt` or `codex`) when the OAuth client is recognisable.
- **MCP results:**
  - `structuredContent` is the node's result. Arrays come back as `{items}` and scalars as `{value}`, because MCP requires an object.
  - `yap_sync {since:0}` calls the node's `state` and returns `{seq, state}`.
- **Extra directory routes:**
  - `GET /api/suggestions` lists same-Workspace-domain users who aren't contacts yet.
  - `POST /api/contacts/:userId` adds one of them as a mutual contact, same domain only.
