#!/usr/bin/env bash
# yaplab on kismet-cachyos, the on-box half. Run by e2e/lab/cachy-setup.sh after
# it rsyncs the tree to ~/yaplab/repo; safe to run again by hand:
#
#   bash ~/yaplab/repo/e2e/lab/cachy/setup-remote.sh [--sync-only] [--restart] [--no-harnesses]
#
#   (default)       build whatever is missing, start whatever is stopped
#   --sync-only     the cheap path after a code change: bun install + ui build,
#                   then restart server, nodes, harnesses and browsers (desktops stay up)
#   --restart       full build, then restart everything (desktops too)
#   --no-harnesses  skip installing pi
#
# Single user (luqmaan), no root, nothing outside ~/yaplab except the
# systemd --user units in ~/.config/systemd/user/yaplab-*. Everything listens
# on 127.0.0.1. The person's real Plasma session (seat0, :0, wayland-1) is
# never used: each lab desktop is a nested headless KWin with its own HOME,
# XDG_RUNTIME_DIR, session bus and Xwayland display (:21 alice, :22 bob).

set -euo pipefail
LAB=$HOME/yaplab
REPO=$LAB/repo
BUN=/usr/bin/bun
SERVER_PORT=18787
SERVER=http://127.0.0.1:$SERVER_PORT
SYNC_ONLY=0 RESTART=0 HARNESSES=1
for a in "$@"; do
  case "$a" in
    --sync-only) SYNC_ONLY=1 ;;
    --restart) RESTART=1 ;;
    --no-harnesses) HARNESSES=0 ;;
    -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
    *) echo "unknown flag $a" >&2; exit 2 ;;
  esac
done
say() { printf '\033[1m==> %s\033[0m\n' "$*"; }
[ "$(id -u)" != 0 ] || { echo "run as your user, not root" >&2; exit 1; }

#      who   user name       email               disp init port
PEOPLE=("alice yapa Alice_Lab alice@example.test 21 31 17790"
        "bob   yapb Bob_Lab   bob@example.test   22 32 17791")

build() {
  say "bun install + ui build"
  for d in server node ui; do (cd $REPO/$d && { $BUN install --frozen-lockfile >/dev/null 2>&1 || $BUN install >/dev/null; }); done
  (cd $REPO/ui && $BUN run build >/dev/null)
  test -s $REPO/ui/dist/sidebar.html
  # Same for opencode, which runs in plugins/opencode/demo (.git isn't synced,
  # and rsync --delete leaves excluded paths alone).
  [ -d $REPO/.git ] || git -C $REPO init -q
  install -m 755 $REPO/e2e/lab/cachy/lab $LAB/bin/lab
  install -m 755 $REPO/e2e/lab/cachy/desk.py $REPO/e2e/lab/cachy/session.sh $REPO/e2e/lab/cachy/lab-env $LAB/bin/
}

if [ "$SYNC_ONLY" = 1 ]; then
  build
  say "restart server, nodes, harnesses, browsers"
  systemctl --user restart yaplab-server
  for row in "${PEOPLE[@]}"; do read -r W _ <<<"$row"; systemctl --user restart yaplab-node@$W; done
  sleep 1
  for row in "${PEOPLE[@]}"; do read -r W _ <<<"$row"; systemctl --user restart yaplab-tmux@$W yaplab-term@$W yaplab-browser@$W; done
  $LAB/bin/lab status
  exit 0
fi

say "dirs"
mkdir -p $LAB/{bin,etc,shots,server-data,tools,homes,run} ~/.config/systemd/user
chmod 700 $LAB/server-data $LAB/run

say "per-person env, desktop config"
for row in "${PEOPLE[@]}"; do
  read -r W U NAME EMAIL DISP INIT PORT <<<"$row"
  NAME=${NAME//_/ }
  H=$LAB/homes/$W R=$LAB/run/$W
  mkdir -p $LAB/$W "$H"/{.config,.local/share/konsole,.cache,.local/state,work}
  mkdir -m 700 -p "$R"
  # One file per person: systemd EnvironmentFile, the lab CLI and
  # e2e/two-users.test.ts all read it (the test as yapa.env / yapb.env).
  cat >$LAB/etc/$W.env <<EOF
LAB_WHO=$W
LAB_USER=$U
LAB_NAME="$NAME"
LAB_EMAIL=$EMAIL
LAB_DISPLAY=:$DISP
LAB_DISPLAY_NUM=$DISP
LAB_INIT_NUM=$INIT
HOME=$H
XDG_CONFIG_HOME=$H/.config
XDG_DATA_HOME=$H/.local/share
XDG_CACHE_HOME=$H/.cache
XDG_STATE_HOME=$H/.local/state
XDG_RUNTIME_DIR=$R
TMUX_TMPDIR=$R
YAP_PORT=$PORT
YAP_HOME=$LAB/$W
YAP_SERVER=$SERVER
YAP_NO_BROWSER=1
YAP_WA_BIN=/nonexistent/yap-wa
BUN_INSTALL=$LAB/tools/bun
DISABLE_AUTOUPDATER=1
PATH=$LAB/bin:$LAB/tools/bun/bin:/home/$USER/.local/bin:/usr/local/bin:/usr/bin:/bin
EOF
  ln -sfn $W.env $LAB/etc/$U.env
  # KWin: let xdotool (XTest via Xwayland → EIS) drive this nested session
  # without the "Remote Control" prompt; no lock screen; windows tiled.
  cat >"$H/.config/kwinrc" <<'EOF'
[Xwayland]
XwaylandEisNoPrompt=true
XwaylandEisNoPromptApps=xdotool

[Compositing]
LockScreenAutoLockEnabled=false

[Windows]
Placement=Smart
FocusPolicy=ClickToFocus
EOF
  cat >"$H/.config/kscreenlockerrc" <<'EOF'
[Daemon]
Autolock=false
LockOnResume=false
EOF
  cat >"$H/.config/kwinrulesrc" <<'EOF'
[General]
count=2
rules=yaplab-term,yaplab-browser

[yaplab-term]
Description=yaplab terminal (left)
wmclass=org.kde.konsole
wmclassmatch=1
types=1
position=0,0
positionrule=2
size=930,900
sizerule=2
noborder=true
noborderrule=2

[yaplab-browser]
Description=yaplab browser (right)
wmclass=chrom
wmclassmatch=2
types=1
position=930,0
positionrule=2
size=510,900
sizerule=2
EOF
  cat >"$H/.config/kdeglobals" <<'EOF'
[General]
fixed=JetBrainsMono Nerd Font Mono,11,-1,5,400,0,0,0,0,0,0,0,0,0,0,1
[KDE]
AnimationDurationFactor=0
EOF
  cat >"$H/.config/konsolerc" <<'EOF'
[Desktop Entry]
DefaultProfile=yaplab.profile

[General]
ConfigVersion=1

[KonsoleWindow]
ShowMenuBarByDefault=false
RememberWindowSize=false
UseSingleInstance=false

[MainWindow]
MenuBar=Disabled
StatusBar=Disabled
ToolBarsMovable=Disabled

[MainWindow][Toolbar mainToolBar]
Hidden=true

[MainWindow][Toolbar sessionToolbar]
Hidden=true

[TabBar]
TabBarVisibility=AlwaysHideTabBar
EOF
  cat >"$H/.local/share/konsole/yaplab.profile" <<'EOF'
[Appearance]
ColorScheme=Breeze
Font=JetBrainsMono Nerd Font Mono,11,-1,5,400,0,0,0,0,0,0,0,0,0,0,1

[General]
Name=yaplab
Parent=FALLBACK/
Command=/bin/bash -l

[Scrolling]
ScrollBarPosition=2

[Terminal Features]
BlinkingCursorEnabled=false
EOF
  # Konsole window state with its two toolbars hidden (a QMainWindow::saveState
  # blob from this Konsole with the toolbars' "shown" bytes cleared).
  cat >"$H/.local/state/konsolestaterc" <<'EOF'
[MainWindow]
RestorePositionForNextInstance=false
State=AAAA/wAAAAD9AAAAAQAAAAAAAAAAAAAAAPwCAAAAAvsAAAAiAFEAdQBpAGMAawBDAG8AbQBtAGEAbgBkAHMARABvAGMAawAAAAAA/////wAAAXIA////+wAAABwAUwBTAEgATQBhAG4AYQBnAGUAcgBEAG8AYwBrAAAAAAD/////AAABEQD///8AAAOiAAADVgAAAAQAAAAEAAAACAAAAAj8AAAAAQAAAAIAAAACAAAAFgBtAGEAaQBuAFQAbwBvAGwAQgBhAHIAAAAAAP////8AAAAAAAAAAAAAABwAcwBlAHMAcwBpAG8AbgBUAG8AbwBsAGIAYQByAAAAAOj/////AAAAAAAAAAA=
EOF
  cat >"$H/.tmux.conf" <<'EOF'
set -g default-terminal "tmux-256color"
set -ga terminal-overrides ",xterm-256color:Tc"
set -g mouse on
set -g history-limit 20000
set -g base-index 1
set -g status on
set -g status-style "bg=#2b2d31,fg=#c9ccd1"
set -g status-left "#[bold] #(echo $LAB_WHO) #[default]"
set -g status-left-length 20
set -g status-right ""
set -g window-status-current-style "bg=#5865f2,fg=#ffffff,bold"
set -g extended-keys on
set -g extended-keys-format csi-u
set -s escape-time 10
EOF
  # The harnesses look for AGENTS.md / .agents/skills / .claude/skills in parent
  # folders up to the repository root. Make the work folder a repo root so they
  # stop there and never pick up your own (~/AGENTS.md, ~/.claude/skills, …).
  [ -d "$H/work/.git" ] || git -C "$H/work" init -q
  echo '[ -f ~/.bashrc ] && . ~/.bashrc' >"$H/.bash_profile"
  echo "PS1='\[\e[1;35m\]$W\[\e[0m\]@yaplab:\w\$ '" >"$H/.bashrc"
done

build

say "systemd --user units"
UNSET="DISPLAY WAYLAND_DISPLAY XAUTHORITY DBUS_SESSION_BUS_ADDRESS SESSION_MANAGER ICEAUTHORITY SSH_AUTH_SOCK SSH_ASKPASS SSH_ASKPASS_REQUIRE PAM_KWALLET5_LOGIN XDG_SEAT XDG_SEAT_PATH XDG_SESSION_ID XDG_SESSION_PATH XDG_SESSION_TYPE XDG_SESSION_CLASS XDG_SESSION_DESKTOP XDG_VTNR KDE_APPLICATIONS_AS_SCOPE KDE_FULL_SESSION KDE_SESSION_UID XKB_DEFAULT_LAYOUT XKB_DEFAULT_MODEL QT_WAYLAND_RECONNECT"
U=~/.config/systemd/user
cat >$U/yaplab-server.service <<EOF
[Unit]
Description=yaplab dev server (lab only) on 127.0.0.1:$SERVER_PORT

[Service]
WorkingDirectory=$REPO/server
UnsetEnvironment=$UNSET
Environment=YAP_DEV=1 PORT=$SERVER_PORT HOST=127.0.0.1 YAP_DATA=$LAB/server-data YAP_ORIGIN=$SERVER
ExecStart=$BUN run src/index.ts
Restart=on-failure
RestartSec=2

[Install]
WantedBy=default.target
EOF
cat >$U/yaplab-node@.service <<EOF
[Unit]
Description=yaplab yapping node for %i
After=yaplab-server.service

[Service]
UnsetEnvironment=$UNSET
EnvironmentFile=$LAB/etc/%i.env
WorkingDirectory=$LAB/homes/%i
ExecStart=$BUN $REPO/node/src/cli.ts daemon
Restart=on-failure
RestartSec=2

[Install]
WantedBy=default.target
EOF
cat >$U/yaplab-desk@.service <<EOF
[Unit]
Description=yaplab headless desktop for %i (nested KWin + Xwayland, not the real session)

[Service]
UnsetEnvironment=$UNSET
EnvironmentFile=$LAB/etc/%i.env
ExecStartPre=/usr/bin/mkdir -m 700 -p \${XDG_RUNTIME_DIR}
ExecStart=/usr/bin/python3 $LAB/bin/desk.py %i \${LAB_DISPLAY_NUM} \${LAB_INIT_NUM}
ExecStopPost=/usr/bin/rm -f \${XDG_RUNTIME_DIR}/session.env
Restart=on-failure
RestartSec=2

[Install]
WantedBy=default.target
EOF
cat >$U/yaplab-tmux@.service <<EOF
[Unit]
Description=yaplab harnesses for %i (tmux: opencode, pi, claude, sh)
After=yaplab-node@%i.service

[Service]
Type=forking
UnsetEnvironment=$UNSET
EnvironmentFile=$LAB/etc/%i.env
WorkingDirectory=$LAB/homes/%i
ExecStart=$LAB/bin/lab harness-start %i
ExecStop=/usr/bin/tmux -L yaplab kill-server
Restart=on-failure
RestartSec=2

[Install]
WantedBy=default.target
EOF
gui_unit() { # name description command [after]
  cat >$U/yaplab-$1@.service <<EOF
[Unit]
Description=yaplab $2 for %i
BindsTo=yaplab-desk@%i.service
After=yaplab-desk@%i.service ${4:-}

[Service]
UnsetEnvironment=$UNSET
EnvironmentFile=$LAB/etc/%i.env
WorkingDirectory=$LAB/homes/%i
ExecStartPre=$LAB/bin/lab wait-desk %i
ExecStart=$LAB/bin/lab-env %i $3
Restart=on-failure
RestartSec=2

[Install]
WantedBy=yaplab-desk@%i.service
EOF
}
gui_unit term "Konsole on the tmux harness session" "/usr/bin/konsole --separate --hide-menubar --hide-tabbar --notransparency -p TerminalColumns=110 -e /usr/bin/tmux -L yaplab attach -t lab" "yaplab-tmux@%i.service"
gui_unit browser "Chrome on the node's sidebar" "$LAB/bin/lab chrome --app=http://127.0.0.1:\${YAP_PORT}/" "yaplab-node@%i.service"
systemctl --user daemon-reload

say "lab server"
systemctl --user enable -q yaplab-server
if [ "$RESTART" = 1 ]; then systemctl --user restart yaplab-server; else systemctl --user start yaplab-server; fi
for _ in $(seq 1 60); do curl -fsS -o /dev/null $SERVER/ 2>/dev/null && break; sleep 0.5; done
curl -fsS -o /dev/null $SERVER/ || { journalctl --user -u yaplab-server -n 30 --no-pager; exit 1; }

say "link nodes (device flow) and make them contacts (invite)"
for row in "${PEOPLE[@]}"; do
  read -r W U NAME EMAIL _ <<<"$row"
  NAME=${NAME//_/ }
  grep -qs '"deviceToken"' "$LAB/$W/config.json" || systemctl --user stop yaplab-node@$W 2>/dev/null || true
  env HOME=$LAB/homes/$W YAP_HOME=$LAB/$W YAP_SERVER=$SERVER $BUN $REPO/e2e/lab/accounts.ts link "$EMAIL" "$NAME" "$W-lab"
done
YAP_SERVER=$SERVER $BUN $REPO/e2e/lab/accounts.ts befriend $LAB/alice $LAB/bob

say "nodes"
for row in "${PEOPLE[@]}"; do
  read -r W _ <<<"$row"
  systemctl --user enable -q yaplab-node@$W
  if [ "$RESTART" = 1 ]; then systemctl --user restart yaplab-node@$W; else systemctl --user start yaplab-node@$W; fi
done
for row in "${PEOPLE[@]}"; do
  read -r W _ _ _ _ _ PORT <<<"$row"
  for _ in $(seq 1 60); do curl -fsS http://127.0.0.1:$PORT/health 2>/dev/null | grep -q '"signedIn":true' && break; sleep 0.5; done
done

if [ "$HARNESSES" = 1 ]; then
  say "harnesses (none logged in)"
  # pi, into ~/yaplab/tools/bun (not your ~/.bun)
  [ -x $LAB/tools/bun/bin/pi ] || BUN_INSTALL=$LAB/tools/bun $BUN install -g @earendil-works/pi-coding-agent >/dev/null
  # Claude Code: the official native install, only if it's missing.
  command -v claude >/dev/null || [ -x ~/.local/bin/claude ] || curl -fsSL https://claude.ai/install.sh | bash
  for row in "${PEOPLE[@]}"; do
    read -r W _ _ _ _ _ PORT <<<"$row"
    # The yapping MCP server for each person's Claude Code, in that person's lab HOME.
    # opencode 2.x runs a background service on a fixed port (49374 by default,
    # which your own opencode already holds): give each person their own.
    $LAB/bin/lab-env $W --no-display opencode service set port $((PORT + 100)) >/dev/null
    $LAB/bin/lab-env $W --no-display bash -c "claude mcp get yapping >/dev/null 2>&1 || claude mcp add -s user yapping -e YAP_HOME=$LAB/$W -e YAP_PORT=$PORT -e YAP_SERVER=$SERVER -- $BUN $REPO/node/src/cli.ts mcp >/dev/null"
  done
fi

say "desktops, harnesses, terminals, browsers"
for row in "${PEOPLE[@]}"; do
  read -r W _ <<<"$row"
  systemctl --user enable -q yaplab-desk@$W yaplab-tmux@$W yaplab-term@$W yaplab-browser@$W
  if [ "$RESTART" = 1 ]; then
    systemctl --user restart yaplab-desk@$W yaplab-tmux@$W
    systemctl --user restart yaplab-term@$W yaplab-browser@$W
  else
    systemctl --user start yaplab-desk@$W yaplab-tmux@$W yaplab-term@$W yaplab-browser@$W
  fi
done
sleep 2
$LAB/bin/lab status
