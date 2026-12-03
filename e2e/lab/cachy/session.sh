#!/bin/bash
# Started by kwin inside a yaplab desk (see desk.py): publish this session's
# env for the other yaplab units and the lab CLI, then idle.
f="$XDG_RUNTIME_DIR/session.env"
{
  echo "WAYLAND_DISPLAY=$WAYLAND_DISPLAY"
  echo "DISPLAY=$DISPLAY"
  echo "XAUTHORITY=$XAUTHORITY"
  echo "DBUS_SESSION_BUS_ADDRESS=$DBUS_SESSION_BUS_ADDRESS"
} >"$f.tmp" && mv "$f.tmp" "$f"
trap 'rm -f "$f"' EXIT
sleep infinity &
wait
