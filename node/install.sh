#!/bin/sh
# yapping: install the node on this Mac or Linux machine.
#   curl -fsSL https://yap.luqmaan.dev/install.sh | sh
#   curl -fsSL https://yap.luqmaan.dev/install.sh | sh -s -- --dry-run
#
# Puts `yap` in ~/.yapping/bin, starts it at login (launchd on a Mac, a
# systemd user unit on Linux), then opens sign-in.
#
#   --dry-run      say what it would do, change nothing      (YAP_DRY_RUN=1)
#   --no-service   don't start it at login                    (YAP_NO_SERVICE=1)
#   --no-login     don't sign in now                          (YAP_NO_LOGIN=1)
#   --from-source  Linux: run from source with Bun            (YAP_FROM_SOURCE=1)
#   --uninstall    stop it and remove the program; keeps your keys and messages
#
# YAP_SERVER (default https://yap.luqmaan.dev), YAP_HOME (default ~/.yapping),
# YAP_REF (the git ref --from-source fetches, default master).
set -eu

BASE="${YAP_SERVER:-https://yap.luqmaan.dev}"
DIR="${YAP_HOME:-$HOME/.yapping}"
BIN="$DIR/bin"
REPO="https://codeload.github.com/luqs1/yapping/tar.gz"
REF="${YAP_REF:-master}"
DRY="${YAP_DRY_RUN:-}"
NO_SERVICE="${YAP_NO_SERVICE:-}"
NO_LOGIN="${YAP_NO_LOGIN:-}"
FROM_SOURCE="${YAP_FROM_SOURCE:-}"
UNINSTALL=""

for a in "$@"; do
  case "$a" in
    --dry-run) DRY=1 ;;
    --no-service) NO_SERVICE=1 ;;
    --no-login) NO_LOGIN=1 ;;
    --from-source) FROM_SOURCE=1 ;;
    --uninstall) UNINSTALL=1 ;;
    -h | --help) sed -n '2,17p' "$0" 2>/dev/null || true; exit 0 ;;
    *) printf 'Unknown option: %s\n' "$a"; exit 1 ;;
  esac
done

say() { printf '%s\n' "$*"; }
# Run a command, or in a dry run just show it.
run() {
  if [ -n "$DRY" ]; then say "  would run: $*"; else "$@"; fi
}

OS="$(uname -s)"
case "$OS" in
  Darwin | Linux) ;;
  *) say "Sorry, yapping runs on a Mac or Linux for now (this is $OS)."; exit 1 ;;
esac

# ── Uninstall (either OS) ────────────────────────────────────────────────
if [ -n "$UNINSTALL" ]; then
  say "Removing yapping from this computer..."
  if [ -x "$BIN/yap" ]; then
    run "$BIN/yap" service uninstall || true
  fi
  run rm -f "$BIN/yap" "$BIN/yap-wa"
  run rm -rf "$DIR/src"
  say ""
  say "Removed the program. Your keys and messages are still in $DIR."
  say "To delete those too (this can't be undone):  rm -rf \"$DIR\""
  say "To unlink this device from your account: $BASE/account"
  say "The PATH line in your shell profile is harmless; delete the '# yapping' lines if you like."
  exit 0
fi

# ── Shared helpers ───────────────────────────────────────────────────────

# Put yap on PATH for new terminals, in each profile given that exists
# (the first one is created if it's missing).
add_to_path() {
  # shellcheck disable=SC2016 # $HOME and $PATH expand in the profile, not here.
  LINE='export PATH="$HOME/.yapping/bin:$PATH"'
  [ "$DIR" = "$HOME/.yapping" ] || LINE="export PATH=\"$BIN:\$PATH\""
  first=1
  for rc in "$@"; do
    if [ "$first" = 1 ] || [ -f "$rc" ]; then
      if ! grep -qs '.yapping/bin' "$rc" && ! grep -qsF "$BIN" "$rc"; then
        if [ -n "$DRY" ]; then say "  would add to $rc: $LINE"; else printf '\n# yapping\n%s\n' "$LINE" >> "$rc"; fi
      fi
    fi
    first=0
  done
}

start_and_sign_in() {
  if [ -z "$NO_SERVICE" ]; then
    if ! run "$BIN/yap" service install; then
      say ""
      say "yapping couldn't start itself here. Run it under whatever keeps programs"
      say "running on this machine (tmux, runit, a container's command):"
      say "  $BIN/yap daemon"
    fi
  fi
  if [ -z "$NO_LOGIN" ]; then
    say ""
    say "Now sign in. Open the link below (a browser opens it if there's one here)."
    run "$BIN/yap" login
  fi
}

# ── Mac ──────────────────────────────────────────────────────────────────
if [ "$OS" = Darwin ]; then
  case "$(uname -m)" in
    arm64) ARCH=arm64 ;;
    x86_64)
      # An Intel shell on Apple silicon (Rosetta) should still get the native build.
      if [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)" = "1" ]; then ARCH=arm64; else ARCH=x64; fi ;;
    *) say "Sorry, this Mac's chip ($(uname -m)) isn't supported."; exit 1 ;;
  esac

  say "Installing yapping..."
  run mkdir -p "$BIN"
  run chmod 700 "$DIR"
  run curl -fsSL "$BASE/dl/yap-darwin-$ARCH" -o "$BIN/yap.download"
  run chmod +x "$BIN/yap.download"
  run mv -f "$BIN/yap.download" "$BIN/yap"
  # Downloaded binaries carry a quarantine flag; this one came from us.
  [ -n "$DRY" ] || xattr -d com.apple.quarantine "$BIN/yap" 2>/dev/null || true

  # The WhatsApp bridge sidecar, beside yap. Optional: it only runs if you
  # link WhatsApp from the sidebar, and yapping works without it.
  if [ -n "$DRY" ]; then
    say "  would fetch (optional): $BASE/dl/yap-wa-darwin-$ARCH"
  elif curl -fsSL "$BASE/dl/yap-wa-darwin-$ARCH" -o "$BIN/yap-wa.download" 2>/dev/null; then
    chmod +x "$BIN/yap-wa.download"
    mv -f "$BIN/yap-wa.download" "$BIN/yap-wa"
    xattr -d com.apple.quarantine "$BIN/yap-wa" 2>/dev/null || true
  else
    rm -f "$BIN/yap-wa.download"
  fi

  # zsh is the Mac default; bash too if used.
  add_to_path "$HOME/.zshrc" "$HOME/.bash_profile"

  if [ -z "$NO_SERVICE" ]; then run "$BIN/yap" service install; fi
  if [ -z "$NO_LOGIN" ]; then
    say ""
    say "Now sign in. A browser window will open."
    run "$BIN/yap" login
  fi

  say ""
  say "All set. yapping runs in the background and starts when you log in."
  say "Open your chats with:  yap open"
  say "Use it from Claude Code with:  claude mcp add yapping -- yap mcp"
  say "(Open a new terminal window first so it can find 'yap'.)"
  exit 0
fi

# ── Linux ────────────────────────────────────────────────────────────────
case "$(uname -m)" in
  x86_64 | amd64) ARCH=x64 ;;
  aarch64 | arm64) ARCH=arm64 ;;
  *) say "Sorry, this machine's chip ($(uname -m)) isn't supported. x86_64 and arm64 are."; exit 1 ;;
esac

# The published binaries need glibc. On musl (Alpine) run from source.
if [ -f /etc/alpine-release ] || (ldd --version 2>&1 | grep -qi musl); then
  [ -n "$FROM_SOURCE" ] || say "This system uses musl, so yapping will run from source with Bun."
  FROM_SOURCE=1
fi

say "Installing yapping for Linux ($ARCH) in $DIR..."
run mkdir -p "$BIN"
run chmod 700 "$DIR"

# Is there a published binary for this machine? (A one-byte read, so a dry run can ask too.)
has_binary() { curl -fsS -r 0-0 -o /dev/null "$BASE/dl/yap-linux-$ARCH" 2>/dev/null; }

if [ -z "$FROM_SOURCE" ] && has_binary; then
  run curl -fsSL "$BASE/dl/yap-linux-$ARCH" -o "$BIN/yap.download"
  run chmod +x "$BIN/yap.download"
  run mv -f "$BIN/yap.download" "$BIN/yap"
  # The sidebar `yap open` shows, if the server publishes it. Optional.
  if [ -n "$DRY" ]; then
    say "  would fetch (optional): $BASE/dl/ui/sidebar.html"
  elif curl -fsSL "$BASE/dl/ui/sidebar.html" -o "$DIR/ui.download" 2>/dev/null; then
    mkdir -p "$DIR/ui" && mv -f "$DIR/ui.download" "$DIR/ui/sidebar.html"
  else
    rm -f "$DIR/ui.download"
  fi
else
  # No binary for this machine yet: run the same code from source with Bun.
  [ -n "$FROM_SOURCE" ] || say "No published Linux binary for $ARCH on $BASE yet; running from source with Bun instead."
  BUN="$(command -v bun 2>/dev/null || true)"
  [ -n "$BUN" ] || { [ -x "$HOME/.bun/bin/bun" ] && BUN="$HOME/.bun/bin/bun"; } || true
  if [ -z "$BUN" ]; then
    say ""
    say "Running from source needs Bun (https://bun.sh). Install it, then run this again:"
    say "  curl -fsSL https://bun.sh/install | bash"
    exit 1
  fi
  command -v tar >/dev/null 2>&1 || { say "Running from source needs tar."; exit 1; }
  SRC="$DIR/src"
  say "Fetching the source ($REF) into $SRC..."
  if [ -n "$DRY" ]; then
    say "  would run: curl -fsSL $REPO/$REF | tar -xz --strip-components=1 -C $SRC"
  else
    rm -rf "$SRC.new" && mkdir -p "$SRC.new"
    curl -fsSL "$REPO/$REF" | tar -xz --strip-components=1 -C "$SRC.new"
    rm -rf "$SRC" && mv "$SRC.new" "$SRC"
  fi
  run sh -c "cd '$SRC/node' && '$BUN' install --production --frozen-lockfile >/dev/null"
  # The sidebar `yap open` shows. Optional: the node works without it.
  if [ -n "$DRY" ]; then
    say "  would build the sidebar: cd $SRC/ui && bun install && bun build.ts"
  elif ! (cd "$SRC/ui" && "$BUN" install --frozen-lockfile >/dev/null 2>&1 && "$BUN" build.ts >/dev/null 2>&1); then
    say "(Couldn't build the sidebar; yapping works without it.)"
  fi
  if [ -n "$DRY" ]; then
    say "  would write $BIN/yap: exec $BUN $SRC/node/src/cli.ts \"\$@\""
  else
    printf '#!/bin/sh\n# yapping, from source (install.sh --from-source)\nexec "%s" "%s" "$@"\n' "$BUN" "$SRC/node/src/cli.ts" > "$BIN/yap.download"
    chmod +x "$BIN/yap.download"
    mv -f "$BIN/yap.download" "$BIN/yap"
  fi
fi
# The WhatsApp bridge isn't published for Linux yet: build node/bridges/whatsapp
# yourself and put it at ~/.yapping/bin/yap-wa (see docs/self-hosting.md).

add_to_path "$HOME/.bashrc" "$HOME/.zshrc" "$HOME/.profile"
start_and_sign_in

say ""
if [ -n "$NO_SERVICE" ]; then
  say "Installed. Start the node with:  $BIN/yap daemon"
else
  say "All set. yapping runs in the background:  yap status"
fi
say "Use it from your agents:  claude mcp add -s user yapping -- yap mcp"
say "                          codex mcp add yapping -- yap mcp"
say "(Open a new terminal first so it can find 'yap'. fish: fish_add_path $BIN)"
