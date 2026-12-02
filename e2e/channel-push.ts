import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startServer } from '../server/src/app'
import { befriend, login } from '../server/test/helpers'
import { startNode } from '../node/src/node'
import { saveConfig } from '../node/src/paths'
import { Client } from '../node/node_modules/@modelcontextprotocol/client/dist/index.mjs'
import { StdioClientTransport } from '../node/node_modules/@modelcontextprotocol/client/dist/stdio.mjs'

const data = mkdtempSync(join(tmpdir(), 'chan-'))
const ui = join(data, 'ui.html'); writeFileSync(ui, '<html></html>')
const s = startServer({ YAP_DEV: '1', PORT: '0', YAP_DATA: data, YAP_UI_DIST: ui }, { port: 0 })
const base = s.url
const rx = await login(base, 'rx@example.com', { name: 'Builder' })
const tx = await login(base, 'tx@example.com', { name: 'Tester' })
await befriend(base, rx, tx)
// The receiver: a real home linked through the device flow, then handed to `yap mcp`.
const home = mkdtempSync(join(tmpdir(), 'chan-home-'))
saveConfig(home, { server: base })
const n = await startNode({ home, bridges: { whatsapp: false }, openUrl: () => {}, loginPollMs: 50 })
const link: any = await n.call('sign_in', { open: false })
await fetch(`${base}/link`, { method: 'POST', headers: { cookie: rx.cookie, origin: base, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ code: new URL(link.url).searchParams.get('code')!, decision: 'approve' }) })
for (let i = 0; i < 100 && !n.config.user; i++) await Bun.sleep(50)
await n.stop()
const env = { ...process.env, YAP_HOME: home, YAP_SERVER: base, YAP_PORT: '17999', YAP_NO_BROWSER: '1' } as Record<string, string>
const client = new Client({ name: 'claude-code', version: '2.1.300' })
const got: any[] = []
client.fallbackNotificationHandler = async (n: any) => { got.push(n) }
const tr = new StdioClientTransport({ command: process.execPath, args: ['../node/src/cli.ts', 'mcp'], env, stderr: 'pipe' })
tr.stderr?.on('data', (d: any) => process.stdout.write('[mcp] ' + d))
await client.connect(tr)
console.log('server capabilities:', JSON.stringify(client.getServerCapabilities()?.experimental))
await client.callTool({ name: 'yap_inbox', arguments: {} }) // node up
await Bun.sleep(1500)
// The sender: a hosted node (a phone-only person).
await s.ctx.hosted.ensure(tx.user.id)
const sender = s.ctx.hosted.node(tx.user.id)!
await sender.call('send', { chat: 'rx@example.com', text: 'this button looks off on my phone' })
await sender.call('send', { chat: 'rx@example.com', text: 'context from the tester\'s agent', to: 'agent', agent: true })
await sender.call('send_file', { chat: 'rx@example.com', data: Buffer.from('fake png').toString('base64'), name: 'shot.png', mime: 'image/png' })
for (let i = 0; i < 100 && got.filter((g) => g.method === 'notifications/claude/channel').length < 3; i++) await Bun.sleep(100)
const ib: any = await client.callTool({ name: 'yap_inbox', arguments: {} }); console.log('receiver inbox:', JSON.stringify(ib.structuredContent?.chats?.map((c: any) => [c.title, c.unread])))
console.log('all notifications:', got.map((g) => g.method))
for (const g of got.filter((g) => g.method === 'notifications/claude/channel')) console.log('CHANNEL', JSON.stringify(g.params))
await client.close(); await s.stop()
process.exit(0)
