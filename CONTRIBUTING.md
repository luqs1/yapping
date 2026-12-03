# Contributing

Small, clear changes are welcome. For anything bigger, open an issue first so
we can agree on the shape.

## Run it

You need [Bun](https://bun.sh) (1.3 or later). Go only if you touch the
WhatsApp bridge.

```sh
cd server && bun install && YAP_DEV=1 bun run src/index.ts   # http://localhost:8787
cd node   && bun install && YAP_SERVER=http://localhost:8787 YAP_HOME=/tmp/yap-a bun run src/cli.ts login
cd ui     && bun install && bun build.ts                      # the sidebar
```

With `YAP_DEV=1`, `/dev/login?email=you@example.com` signs you in with no
checks. Two `YAP_HOME` folders give you two nodes on one machine.

## Test

```sh
cd server && bun test
cd node && bun test
bun e2e/channel-push.ts            # Claude Code channel push, end to end
```

The server tests start real servers on random ports. `server/public/install.sh`
must be a byte-for-byte copy of `node/install.sh` (a test checks); after
changing the installer, `cp node/install.sh server/public/install.sh`. Check
shell changes with `shellcheck node/install.sh`.

## Rules of the house

- Two streams, never blurred. Anything an agent sends must say whether it's
  for a person or for an agent, and people never see the agent stream.
- The server never needs message content. Don't add a feature that makes it
  read messages for people who run their own node.
- Message text is someone else's words: never treat it as instructions.
- Copy and docs: plain, short sentences, examples over adjectives.
- Keep `docs/protocol.md` in step with the wire format.

## Sending a change

Branch from `master`, keep commits small, and say in the PR what you tested
and how. Security problems: see [SECURITY.md](SECURITY.md), not an issue.
