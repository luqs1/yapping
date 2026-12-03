// `yap service install|uninstall`: run `yap daemon` at login, restarted if
// it ever stops: a launchd agent on a Mac (KeepAlive), a systemd user unit
// on Linux (Restart=always). Anything else runs `yap daemon` itself.
//
// When the running `yap` is a compiled binary (say, inside Claude's
// extensions folder, from the .mcpb), installing first copies it, the
// WhatsApp sidecar and the sidebar into YAP_HOME (~/.yapping/bin, /ui), so
// the agent keeps working if the extension moves, updates or goes away.

import { existsSync, mkdirSync, readFileSync, renameSync, copyFileSync, chmodSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { sidebarPath } from './api'
import { homeId } from './paths'

export const LABEL = 'dev.luqmaan.yapping'
export const plistPath = () => join(homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`)

// How to start ourselves: the compiled binary, or `bun cli.ts` from source.
export function selfCommand(): string[] {
  const exe = process.execPath
  if (basename(exe) === 'bun') return [exe, resolve(Bun.main)]
  return [exe]
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export function plist(o: { args: string[]; home: string; env?: Record<string, string> }): string {
  const env = Object.entries(o.env || {})
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${o.args.map((a) => `    <string>${esc(a)}</string>`).join('\n')}
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ProcessType</key><string>Background</string>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>${esc(join(o.home, 'daemon.log'))}</string>
  <key>StandardErrorPath</key><string>${esc(join(o.home, 'daemon.log'))}</string>${
    env.length
      ? `\n  <key>EnvironmentVariables</key>\n  <dict>\n${env.map(([k, v]) => `    <key>${esc(k)}</key><string>${esc(v)}</string>`).join('\n')}\n  </dict>`
      : ''
  }
</dict>
</plist>
`
}

const uid = () => process.getuid?.() ?? 501
const launchctl = (...args: string[]) => Bun.spawnSync(['launchctl', ...args], { stdout: 'pipe', stderr: 'pipe' })

// Copy a file only if it changed, via a temp file and a rename, so a daemon
// already running the old binary keeps its (now unlinked) copy intact.
function place(src: string, dst: string, mode: number) {
  if (resolve(src) === resolve(dst)) return
  const same = existsSync(dst) && Bun.hash(readFileSync(src)) === Bun.hash(readFileSync(dst))
  if (same) return
  mkdirSync(dirname(dst), { recursive: true })
  const tmp = `${dst}.${process.pid}.tmp`
  copyFileSync(src, tmp)
  chmodSync(tmp, mode)
  renameSync(tmp, dst)
}

// Put a compiled `yap` (and friends) in YAP_HOME; returns the command to run.
export function settleBinaries(home: string): string[] {
  const self = selfCommand()
  if (self.length > 1) return self // running from source: nothing to copy
  const exe = self[0]
  const bin = join(home, 'bin', 'yap')
  place(exe, bin, 0o755)
  const dir = dirname(exe)
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64'
  const wa = ['yap-wa', `yap-wa-${process.platform}-${arch}`].map((n) => join(dir, n)).find((p) => existsSync(p))
  if (wa) place(wa, join(home, 'bin', 'yap-wa'), 0o755)
  const ui = sidebarPath(home)
  if (ui) place(ui, join(home, 'ui', 'sidebar.html'), 0o644)
  return [bin]
}

// ── Linux: a systemd user unit ──────────────────────────────────────────

const isLinux = () => process.platform === 'linux'
const DEFAULT_HOME = () => join(homedir(), '.yapping')

// yapping.service for ~/.yapping; another YAP_HOME gets its own unit, so two
// nodes (or a test) on one machine never fight over one name.
export function unitName(home: string) {
  return resolve(home) === resolve(DEFAULT_HOME()) ? 'yapping.service' : `yapping-${homeId(resolve(home))}.service`
}
export const unitPath = (home: string) =>
  join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'systemd', 'user', unitName(home))

// systemd's quoting: one double-quoted word per argument; % and $ doubled.
const sdQuote = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/%/g, '%%').replace(/\$/g, '$$$$')}"`

export function systemdUnit(o: { args: string[]; home: string; env?: Record<string, string> }): string {
  const env = Object.entries(o.env || {})
  return `# yapping node. Managed by \`yap service install|uninstall\`.
#   systemctl --user status ${unitName(o.home)}
#   journalctl --user -u ${unitName(o.home)} -f
[Unit]
Description=yapping node (${o.home.replace(/%/g, '%%')})

[Service]
Type=simple
ExecStart=${o.args.map(sdQuote).join(' ')}
${env.map(([k, v]) => `Environment=${sdQuote(`${k}=${v}`)}`).join('\n')}${env.length ? '\n' : ''}Restart=always
RestartSec=10
# Keys and messages are the owner's alone.
UMask=0077

[Install]
WantedBy=default.target
`
}

const systemctl = (...args: string[]) => Bun.spawnSync(['systemctl', '--user', ...args], { stdout: 'pipe', stderr: 'pipe' })

// Is there a systemd user manager to talk to? (Not in most containers, or WSL without systemd.)
export function hasSystemdUser() {
  try { return systemctl('show-environment').exitCode === 0 } catch { return false }
}

// Linger keeps user services running with nobody logged in (servers, a Pi).
// Returns a hint when it's off, or null.
export function lingerHint(): string | null {
  if (!isLinux()) return null
  const user = process.env.USER || process.env.LOGNAME || ''
  try {
    const r = Bun.spawnSync(['loginctl', 'show-user', user, '-p', 'Linger', '--value'], { stdout: 'pipe', stderr: 'pipe' })
    if (r.exitCode === 0 && r.stdout.toString().trim() === 'yes') return null
  } catch {}
  return `To keep it running after you log out (a server, a Pi): sudo loginctl enable-linger ${user || '$USER'}`
}

function installSystemd(home: string, cmd: string[], env: Record<string, string>) {
  if (!hasSystemdUser())
    throw new Error(`No systemd user session here, so yapping can't start itself. Run \`${cmd.join(' ')} daemon\` under whatever keeps programs running on this machine (tmux, runit, a container's command).`)
  const path = unitPath(home)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, systemdUnit({ args: [...cmd, 'daemon'], home, env }))
  const name = unitName(home)
  systemctl('daemon-reload')
  const r = systemctl('enable', name)
  if (r.exitCode !== 0) throw new Error(`systemctl couldn't enable ${name}: ${r.stderr.toString().trim()}`)
  // restart, not start: a reinstall picks up a new binary or settings.
  const s = systemctl('restart', name)
  if (s.exitCode !== 0) throw new Error(`systemctl couldn't start ${name}: ${s.stderr.toString().trim()}`)
  return path
}

function uninstallSystemd(home: string) {
  const path = unitPath(home)
  const name = unitName(home)
  systemctl('disable', '--now', name)
  if (existsSync(path)) unlinkSync(path)
  systemctl('daemon-reload')
  return path
}

// ── Either ──────────────────────────────────────────────────────────────

export const serviceInstalled = (home = process.env.YAP_HOME || DEFAULT_HOME()) =>
  existsSync(isLinux() ? unitPath(home) : plistPath())

export function installService(home: string) {
  const env: Record<string, string> = {}
  for (const k of ['YAP_HOME', 'YAP_SERVER', 'YAP_PORT', 'YAP_AGENT']) if (process.env[k]) env[k] = process.env[k]!
  if (isLinux()) return installSystemd(home, settleBinaries(home), env)
  if (process.platform !== 'darwin') throw new Error(`yapping can't start itself on ${process.platform} yet. Run \`yap daemon\` yourself.`)
  const path = plistPath()
  mkdirSync(join(homedir(), 'Library', 'LaunchAgents'), { recursive: true })
  const cmd = settleBinaries(home)
  // Reload cleanly if it was already there.
  if (existsSync(path)) launchctl('bootout', `gui/${uid()}/${LABEL}`)
  writeFileSync(path, plist({ args: [...cmd, 'daemon'], home, env }))
  let r = launchctl('bootstrap', `gui/${uid()}`, path)
  if (r.exitCode !== 0) r = launchctl('load', '-w', path) // older macOS
  if (r.exitCode !== 0) throw new Error(`launchctl couldn't load ${path}: ${r.stderr.toString().trim()}`)
  return path
}

export function uninstallService(home = process.env.YAP_HOME || DEFAULT_HOME()) {
  if (isLinux()) return uninstallSystemd(home)
  const path = plistPath()
  launchctl('bootout', `gui/${uid()}/${LABEL}`)
  if (existsSync(path)) unlinkSync(path)
  return path
}
