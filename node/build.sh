#!/bin/sh
# Compile the node into one binary per platform, in node/dist/.
#   sh build.sh            → dist/yap-darwin-{arm64,x64}, dist/yap-linux-{x64,arm64}
#                            (+ dist/yap-wa-darwin-* when Go is here)
#   sh build.sh darwin     → only the Mac binaries
#   sh build.sh linux      → only the Linux binaries
# Bun cross-compiles every target from any machine. Publish them by copying
# to the server's $YAP_DATA/dl/ (served at /dl/<name>, which install.sh fetches).
set -eu
cd "$(dirname "$0")"
ONLY="${1:-all}"
bun install --frozen-lockfile >/dev/null 2>&1 || bun install >/dev/null
mkdir -p dist
for target in darwin-arm64 darwin-x64 linux-x64 linux-arm64; do
  case "$ONLY" in all | "${target%-*}") ;; *) continue ;; esac
  echo "building dist/yap-$target"
  bun build src/cli.ts --compile --minify --target="bun-$target" --outfile="dist/yap-$target"
done
# The WhatsApp sidecar (Go, cgo) for the Mac, if Go is here: dist/yap-wa-darwin-{arm64,x64}.
# Linux builds of it aren't published yet (cgo needs a Linux C toolchain).
if [ "$ONLY" = linux ]; then
  :
elif command -v go >/dev/null 2>&1 && [ "$(uname -s)" = Darwin ]; then
  sh bridges/whatsapp/build.sh
else
  echo "skipping yap-wa (WhatsApp sidecar): needs Go on a Mac"
fi
# Copy the built sidebar beside the binaries, if the UI has been built.
if [ -f ../ui/dist/sidebar.html ]; then
  mkdir -p dist/ui && cp ../ui/dist/sidebar.html dist/ui/sidebar.html
fi
ls -lh dist/yap-darwin-* dist/yap-linux-* dist/yap-wa-darwin-* 2>/dev/null || true
