#!/usr/bin/env bash
# yaplab on kismet-cachyos: build or update the two-person GUI lab from this
# working tree. No root; everything lives in ~/yaplab and systemd --user units
# (yaplab-*) on the box; the real Plasma session there is never touched.
#
#   e2e/lab/cachy-setup.sh                 rsync this tree to ~/yaplab/repo, build/start whatever's missing
#   e2e/lab/cachy-setup.sh --sync-only     after a code change: rsync, bun install, ui build, restart
#                                          server + nodes + harnesses + browsers (desktops stay up)
#   e2e/lab/cachy-setup.sh --restart       full setup, then restart everything
#   e2e/lab/cachy-setup.sh --no-sync       don't rsync (rebuild from what's on the box)
#   e2e/lab/cachy-setup.sh --no-harnesses  skip the pi install
#   e2e/lab/cachy-setup.sh --host other    another ssh alias (default kismet-cachyos)
#
# Then drive it with e2e/lab/cachy.sh (see its --help).

set -euo pipefail
HOST=${YAPLAB_HOST:-kismet-cachyos}
SYNC=1 PASS=()
while [ $# -gt 0 ]; do
  case "$1" in
    --host) HOST="$2"; shift ;;
    --no-sync) SYNC=0 ;;
    --sync-only|--restart|--no-harnesses) PASS+=("$1") ;;
    -h|--help) sed -n '2,15p' "$0"; exit 0 ;;
    *) echo "unknown flag $1" >&2; exit 2 ;;
  esac
  shift
done
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
if [ "$SYNC" = 1 ]; then
  printf '\033[1m==> rsync %s → %s:~/yaplab/repo\033[0m\n' "$REPO" "$HOST"
  ssh "$HOST" 'mkdir -p ~/yaplab/repo'
  rsync -rlptz --delete \
    --exclude=.git/ --exclude=node_modules/ --exclude=.DS_Store \
    --exclude=/node/dist/ --exclude=/ui/dist/ --exclude='*.db' --exclude='*.db-wal' --exclude='*.db-shm' \
    --exclude=.env --exclude='.env.*' --exclude=.clerk/ --exclude=/.claude/ --exclude=/server/.data/ \
    --exclude=/plugins/claude/.claude-plugin/types/ --exclude=/plugins/claude/tsconfig.json --exclude=/plugins/pi/vendor/ \
    "$REPO/" "$HOST:yaplab/repo/"
fi
ssh "$HOST" "bash ~/yaplab/repo/e2e/lab/cachy/setup-remote.sh ${PASS[*]:-}"
