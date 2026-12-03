#!/usr/bin/env bash
# The yaplab CLI on kismet-cachyos, from your Mac (runs ~/yaplab/bin/lab there over ssh).
#
#   e2e/lab/cachy.sh shot alice [dir]        screenshot Alice's desktop, copy the png into dir (default .), print the local path
#   e2e/lab/cachy.sh click bob 700 450       anything else goes straight to `lab` on the box:
#   e2e/lab/cachy.sh type alice "hello Bob"    type, key, scroll, dclick, rclick, move, windows, focus, open,
#   e2e/lab/cachy.sh tmux bob select pi        tmux capture|send|select|windows, rpc, env, status, restart
#   e2e/lab/cachy.sh attach alice claude     attach your terminal to Alice's harness tmux (ssh -t; detach ctrl+b d)
#   e2e/lab/cachy.sh test                    e2e/two-users.test.ts on the box against the two lab nodes
#   e2e/lab/cachy.sh help                    the full `lab` command list
#
# --host <alias> (first argument) or YAPLAB_HOST picks the ssh alias (default kismet-cachyos).

set -euo pipefail
HOST=${YAPLAB_HOST:-kismet-cachyos}
if [ "${1:-}" = --host ]; then HOST=$2; shift 2; fi
[ $# -gt 0 ] || { sed -n '2,13p' "$0"; exit 1; }
q() { [ $# -gt 0 ] && printf "%q " "$@" || true; }

case "$1" in
  -h|--help) sed -n '2,13p' "$0" ;;
  shot)
    who=${2:?who? alice or bob}; dir=${3:-.}
    mkdir -p "$dir"
    remote=$(ssh "$HOST" "~/yaplab/bin/lab shot $(q "$who")")
    scp -q "$HOST:$remote" "$dir/"
    echo "$dir/$(basename "$remote")" ;;
  attach)
    shift; ssh -t "$HOST" "~/yaplab/bin/lab attach $(q "$@")" ;;
  test)
    shift
    ssh "$HOST" "cd ~/yaplab/repo && YAPLAB_ETC=\$HOME/yaplab/etc YAPLAB_DB=\$HOME/yaplab/server-data/server.db /usr/bin/bun test ./e2e/two-users.test.ts $(q "$@")" ;;
  *)
    ssh "$HOST" "~/yaplab/bin/lab $(q "$@")" ;;
esac
