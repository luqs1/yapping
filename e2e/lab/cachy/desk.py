#!/usr/bin/python3
# yaplab desk: one person's private headless desktop on kismet-cachyos.
#
#   desk.py <who> <display> <init-display>      (run by yaplab-desk@<who>.service)
#
# A nested KWin (--virtual: renders to memory, no real screen, no real input
# devices) with its own rootless Xwayland pinned to :<display>, its own
# session bus, HOME and XDG_RUNTIME_DIR. It does what kwin_wayland_wrapper does
# (make the X11 listening sockets and hand their fds to kwin) so the display
# number is fixed instead of "the next free one": the lab CLI only ever talks to
# :21 / :22, never to the person's real Plasma session on :0.
#
# When kwin is up, session.sh writes the session's env (WAYLAND_DISPLAY,
# DISPLAY, XAUTHORITY, DBUS_SESSION_BUS_ADDRESS) to $XDG_RUNTIME_DIR/session.env
# for the other units and the lab CLI.

import os, pwd, socket, subprocess, sys

who, disp, init = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
lab = os.environ.get("YAPLAB") or os.path.join(pwd.getpwuid(os.getuid()).pw_dir, "yaplab")
run = os.environ["XDG_RUNTIME_DIR"]
assert run.startswith(lab + "/"), "XDG_RUNTIME_DIR must be the lab's, not the real session's"
for v in ("DISPLAY", "WAYLAND_DISPLAY", "XAUTHORITY"):
    os.environ.pop(v, None)

def x_sockets(n):
    """Listening path + abstract sockets for display :n, plus its lock file."""
    lock = f"/tmp/.X{n}-lock"
    path = f"/tmp/.X11-unix/X{n}"
    if os.path.exists(lock):
        try:
            pid = int(open(lock).read().strip())
            os.kill(pid, 0)
            sys.exit(f"display :{n} is taken by pid {pid}")
        except (ValueError, ProcessLookupError, PermissionError):
            os.unlink(lock)
    with open(lock, "w") as f:
        f.write(f"{os.getpid():>10}\n")
    if os.path.exists(path):
        os.unlink(path)
    fds = []
    for addr in (path, "\0" + path):
        s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        s.bind(addr)
        s.listen(16)
        s.set_inheritable(True)
        fds.append(s.detach())
    return fds

main_fds = x_sockets(disp)
init_fds = x_sockets(init)

# Only this person's processes get the cookie.
xauth = os.path.join(run, "xauth")
cookie = subprocess.check_output(["mcookie"], text=True).strip()
if os.path.exists(xauth):
    os.unlink(xauth)
subprocess.check_call(["xauth", "-q", "-f", xauth, "add", f":{disp}", ".", cookie])

args = ["kwin_wayland", "--virtual", "--width", "1440", "--height", "900",
        "--no-lockscreen", "--no-global-shortcuts", "--no-kactivities",
        "--socket", "wayland-yaplab", "--xwayland",
        "--xwayland-display", f":{disp}", "--xwayland-xauthority", xauth,
        "--xwayland-init-display", f":{init}", "--xwayland-initfd", str(init_fds[0])]
for fd in main_fds:
    args += ["--xwayland-fd", str(fd)]
os.close(init_fds[1])
args.append(os.path.join(lab, "bin", "session.sh"))
os.execvp("dbus-run-session", ["dbus-run-session", "--"] + args)
