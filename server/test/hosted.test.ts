// Hosted nodes: yapping with no Mac, from the Claude or ChatGPT app (/mcp)
// or the browser (/chats). Real servers, real OAuth, real hosted nodes, and
// a real Mac node (node/src) on the other end of a chat.

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startServer, type Running } from '../src/app'
import { FakeNode, befriend, linkDevice, login, pkce, rpcBody } from './helpers'
import { startNode, type YapNode } from '../../node/src/node'
import { saveConfig } from '../../node/src/paths'

setDefaultTimeout(30_000) // real nodes, real delivery

const dataDir = mkdtempSync(join(tmpdir(), 'yap-hosted-'))
const uiDist = join(dataDir, 'sidebar.html')
writeFileSync(uiDist, '<!doctype html><html><head><title>yapping</title></head><body>sidebar</body></html>')
const ENV = { YAP_DEV: '1', PORT: '0', YAP_DATA: dataDir, YAP_UI_DIST: uiDist, YAP_RPC_TIMEOUT_MS: '3000' }

let s: Running
let base: string
const boot = () => { s = startServer(ENV, { port: 0 }); base = s.url }

beforeAll(boot)
afterAll(async () => { await s.stop(); rmSync(dataDir, { recursive: true, force: true }) })

// Wait for something to become true (or fail with what it last was).
async function until<T>(fn: () => T | Promise<T>, ms = 5000): Promise<T> {
  const end = Date.now() + ms
  let last: T | undefined
  for (;;) {
    try { last = await fn(); if (last) return last } catch {}
    if (Date.now() > end) throw new Error(`timed out (last: ${JSON.stringify(last)?.slice(0, 200)})`)
    await Bun.sleep(40)
  }
}

// A chat host (the Claude app, say) connecting as this person: DCR → consent → token.
async function connectApp(cookie: string, name = 'Claude') {
  const redirectUri = 'https://claude.ai/api/mcp/auth_callback'
  const reg = await (await fetch(`${base}/oauth/register`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: name, redirect_uris: [redirectUri], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'] }),
  })).json() as any
  const { verifier, challenge } = pkce()
  const q = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: redirectUri, state: 's', code_challenge: challenge, code_challenge_method: 'S256', scope: 'yap offline_access', resource: `${base}/mcp` })
  const html = await (await fetch(`${base}/oauth/authorize?${q}`, { headers: { cookie } })).text()
  const reqId = html.match(/name="request" value="([^"]+)"/)![1]
  const res = await fetch(`${base}/oauth/authorize`, { method: 'POST', redirect: 'manual', headers: { cookie, origin: base, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ request: reqId, decision: 'allow' }) })
  const code = new URL(res.headers.get('location')!).searchParams.get('code')!
  const tok = await (await fetch(`${base}/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: reg.client_id, code_verifier: verifier, resource: `${base}/mcp` }) })).json() as any
  let n = 0
  // tools/call, returning the structured result or throwing the tool's error text.
  return async function tool(name: string, args: Record<string, unknown> = {}): Promise<any> {
    const r = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { authorization: `Bearer ${tok.access_token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-11-25' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method: 'tools/call', params: { name, arguments: args } }),
    })
    const body = await rpcBody(r)
    if (body.error) throw new Error(body.error.message)
    if (body.result.isError) throw new Error(body.result.content[0].text)
    return body.result.structuredContent
  }
}

const devicesOf = (userId: string) => s.ctx.db.query<any, [string]>('SELECT * FROM devices WHERE user_id = ?').all(userId)
const messagesIn = async (tool: (n: string, a?: any) => Promise<any>) => {
  const st = await tool('yap_sync', { since: 0 })
  return Object.values(st.state?.messages || {}).flat() as any[]
}

describe('a person with no Mac, in the Claude app', () => {
  let alice: any, bob: any, aliceApp: any, bobApp: any

  beforeAll(async () => {
    alice = await login(base, 'alice@example.com', { name: 'Alice' })
    bob = await login(base, 'bob@example.com', { name: 'Bob' })
    aliceApp = await connectApp(alice.cookie)
    bobApp = await connectApp(bob.cookie, 'ChatGPT')
  })

  test('the first tool call starts a hosted node for them', async () => {
    expect(devicesOf(alice.user.id)).toHaveLength(0)
    const inbox = await aliceApp('yap_inbox')
    expect(inbox.me.id).toBe(alice.user.id)
    const devs = devicesOf(alice.user.id)
    expect(devs).toHaveLength(1)
    expect(devs[0].hosted).toBe(1)
    expect(devs[0].name).toBe('yapping cloud')
    expect(s.ctx.hub.isConnected(devs[0].id)).toBe(true)
    // Its keys are private to the server's data dir.
    const keys = join(dataDir, 'hosted', alice.user.id, 'keys.json')
    expect(existsSync(keys)).toBe(true)
    expect((Bun.file(keys) as any).size).toBeGreaterThan(0)
  })

  test('calls at once start one node, not several', async () => {
    const carol = await login(base, 'carol@example.com', { name: 'Carol' })
    const app = await connectApp(carol.cookie)
    await Promise.all([app('yap_inbox'), app('yap_inbox'), app('yap_contacts'), app('yap_inbox')])
    expect(devicesOf(carol.user.id)).toHaveLength(1)
  })

  test('two people with no Mac message each other', async () => {
    await befriend(base, alice, bob)
    await bobApp('yap_inbox') // Bob's node exists too
    const contacts = await until(async () => (await aliceApp('yap_contacts')).items?.find((u: any) => u.id === bob.user.id))
    expect(contacts.name).toBe('Bob')

    const sent = await aliceApp('yap_send_own', { chat: 'bob@example.com', text: 'hi bob, from my phone' })
    expect(sent.ok).toBe(true)
    const got = await until(async () => (await messagesIn(bobApp)).find((m) => m.text === 'hi bob, from my phone'))
    expect(got.from).toBe(alice.user.id)

    await bobApp('yap_send_own', { chat: 'alice@example.com', text: 'hey alice' })
    await until(async () => (await messagesIn(aliceApp)).find((m) => m.text === 'hey alice'))
  })

  test('Claude sees chats by default, can be switched off, and its sends stay tweet-length', async () => {
    const chat = (await aliceApp('yap_inbox')).chats.find((c: any) => c.title === 'Bob')
    expect(chat.sees).toBe(true)
    expect((await aliceApp('yap_read', { chat: chat.chat })).messages.map((m: any) => m.text)).toContain('hey alice')
    // Claude may send short messages itself…
    expect((await aliceApp('yap_send', { chat: chat.chat, text: 'Claude here: Alice is running 5 min late' })).ok).toBe(true)
    await until(async () => (await messagesIn(bobApp)).find((m) => m.text === 'Claude here: Alice is running 5 min late'))
    // …but nothing longer than a tweet (the person's own messages aren't capped).
    await expect(aliceApp('yap_send', { chat: chat.chat, text: 'x'.repeat(281) })).rejects.toThrow(/280/)
    expect((await aliceApp('yap_send_own', { chat: chat.chat, text: 'y'.repeat(600) })).ok).toBe(true)
    // Switched off: no reading, no sending.
    await aliceApp('yap_set_sees', { chat: chat.chat, on: false })
    await expect(aliceApp('yap_read', { chat: chat.chat })).rejects.toThrow(/can't see/)
    await expect(aliceApp('yap_send', { chat: chat.chat, text: 'hi' })).rejects.toThrow(/can't see/)
    await aliceApp('yap_set_sees', { chat: chat.chat, on: true })
  })

  test('from a phone with no sidebar, Claude can make invites and is told where the switch is', async () => {
    const inv = await aliceApp('yap_invite')
    expect(inv.url).toStartWith(`${base}/i/`)
    const contacts = await aliceApp('yap_contacts')
    expect(contacts.items.map((u: any) => u.name)).toContain('Bob')
    const chat = (await aliceApp('yap_inbox')).chats.find((c: any) => c.title === 'Bob')
    await aliceApp('yap_set_sees', { chat: chat.chat, on: false })
    await expect(aliceApp('yap_read', { chat: chat.chat })).rejects.toThrow(`${base}/chats`)
    await aliceApp('yap_set_sees', { chat: chat.chat, on: true })
  })

  test('proposals still wait for the person', async () => {
    const chat = (await aliceApp('yap_inbox')).chats.find((c: any) => c.title === 'Bob')
    const p = await aliceApp('yap_propose', { chat: chat.chat, label: 'Send Bob the demo link?', action: 'Send', payload: { kind: 'link', title: 'Demo link', url: 'https://example.com/demo' } })
    expect(p.assist?.state ?? p.state).toBe('ready')
    expect((await messagesIn(bobApp)).some((m) => m.attachment?.title === 'Demo link')).toBe(false)
    await aliceApp('yap_approve', { id: p.assist?.id ?? p.id })
    await until(async () => (await messagesIn(bobApp)).find((m) => m.attachment?.title === 'Demo link'))
  })

  test('the server database never holds message text', () => {
    const db = readFileSync(join(dataDir, 'server.db'))
    const wal = existsSync(join(dataDir, 'server.db-wal')) ? readFileSync(join(dataDir, 'server.db-wal')) : Buffer.alloc(0)
    for (const text of ['hi bob, from my phone', 'hey alice']) {
      expect(db.includes(text)).toBe(false)
      expect(wal.includes(text)).toBe(false)
    }
  })

  test('the account page shows yapping cloud and opens chats in the browser', async () => {
    const html = await (await fetch(`${base}/account`, { headers: { cookie: alice.cookie } })).text()
    expect(html).toContain('yapping cloud')
    expect(html).toContain('href="/chats"')
  })
})

describe('messaging someone who has never opened yapping', () => {
  test('the message waits with the sender and arrives once they do', async () => {
    const oli = await login(base, 'oli@example.com', { name: 'Oli' })
    const pat = await login(base, 'pat@example.com', { name: 'Pat' })
    const oliApp = await connectApp(oli.cookie)
    await oliApp('yap_inbox')
    await befriend(base, oli, pat) // Pat signed up from an invite, nothing more
    expect(devicesOf(pat.user.id)).toHaveLength(0)
    await until(async () => (await oliApp('yap_contacts')).items?.some((u: any) => u.id === pat.user.id))
    await oliApp('yap_send_own', { chat: 'pat@example.com', text: 'for when you get here' })
    await oliApp('yap_send_own', { chat: 'pat@example.com', text: 'and a second one' })
    // Later Pat opens the Claude app for the first time.
    const patApp = await connectApp(pat.cookie)
    await patApp('yap_inbox')
    const got = await until(async () => {
      const texts = (await messagesIn(patApp)).map((m) => m.text)
      return texts.includes('for when you get here') && texts.includes('and a second one') && texts
    })
    expect(got).toEqual(['for when you get here', 'and a second one'])
    // Owed once, delivered once.
    expect(s.ctx.hosted.node(oli.user.id)!.store.owedTo(pat.user.id)).toHaveLength(0)
  })
})

describe('a person with no Mac and a person with one', () => {
  let erin: any, finn: any, erinApp: any, finnNode: YapNode, finnHome: string

  beforeAll(async () => {
    erin = await login(base, 'erin@example.com', { name: 'Erin' })
    finn = await login(base, 'finn@example.com', { name: 'Finn' })
    erinApp = await connectApp(erin.cookie)
    await erinApp('yap_inbox')
    // Finn's Mac: the real node, signed in through the real device-code flow.
    finnHome = mkdtempSync(join(tmpdir(), 'yap-finn-'))
    saveConfig(finnHome, { server: base })
    finnNode = await startNode({ home: finnHome, bridges: { whatsapp: false }, openUrl: () => {}, loginPollMs: 50 })
    const link: any = await finnNode.call('sign_in', { open: false })
    const code = new URL(link.url).searchParams.get('code')!
    const ok = await fetch(`${base}/link`, { method: 'POST', headers: { cookie: finn.cookie, origin: base, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ code, decision: 'approve' }) })
    expect(ok.status).toBe(200)
    await until(() => finnNode.connected && finnNode.config.user?.id === finn.user.id)
    await befriend(base, erin, finn)
  })
  afterAll(async () => { await finnNode.stop(); rmSync(finnHome, { recursive: true, force: true }) })

  test('messages go both ways', async () => {
    await until(async () => (await erinApp('yap_contacts')).items?.some((u: any) => u.id === finn.user.id))
    await erinApp('yap_send_own', { chat: 'finn@example.com', text: 'erin on her phone' })
    await until(() => (Object.values((finnNode.call('state') as any)) && true) && (finnNode.store.chats().some((c: any) => finnNode.store.messages(c.id, 50).some((m: any) => m.text === 'erin on her phone'))))
    await finnNode.call('send', { chat: 'erin@example.com', text: 'finn at his mac' })
    await until(async () => (await messagesIn(erinApp)).find((m) => m.text === 'finn at his mac'))
  })

  test("Finn's Mac does not get a hosted node", async () => {
    expect(devicesOf(finn.user.id).every((d) => d.hosted === 0)).toBe(true)
  })
})

describe('someone whose Mac is asleep', () => {
  test('is told so, and no hosted node is made for them', async () => {
    const gus = await login(base, 'gus@example.com', { name: 'Gus' })
    await linkDevice(base, gus.cookie, 'Gus’s Mac') // linked, never connected
    const app = await connectApp(gus.cookie)
    await expect(app('yap_inbox')).rejects.toThrow(/Mac asleep/)
    expect(devicesOf(gus.user.id).every((d) => d.hosted === 0)).toBe(true)
  })

  test('with a Mac online, its node answers, not the hosted one', async () => {
    const hal = await login(base, 'hal@example.com', { name: 'Hal' })
    const app = await connectApp(hal.cookie)
    await app('yap_inbox') // hosted node made (no Mac yet)
    const dev = await linkDevice(base, hal.cookie, 'Hal’s Mac')
    const mac = await FakeNode.connect(base, dev.deviceToken, (f) => f.method === 'inbox' ? { from: 'the mac', chats: [] } : {})
    try {
      expect((await app('yap_inbox')).from).toBe('the mac')
    } finally { await mac.close() }
  })
})

describe('/chats in the browser', () => {
  let ivy: any
  beforeAll(async () => { ivy = await login(base, 'ivy@example.com', { name: 'Ivy' }) })

  const rpc = (cookie: string, method: string, params: unknown = {}, origin = base) =>
    fetch(`${base}/chats/rpc`, { method: 'POST', headers: { cookie, origin, 'content-type': 'application/json' }, body: JSON.stringify({ method, params }) })

  test('signed out: sent to sign in', async () => {
    const r = await fetch(`${base}/chats`, { redirect: 'manual' })
    expect(r.status).toBe(302)
    expect(r.headers.get('location')).toBe('/signin?next=%2Fchats')
  })

  test('the page boots the sidebar against /chats, installable to the home screen', async () => {
    const r = await fetch(`${base}/chats`, { headers: { cookie: ivy.cookie } })
    expect(r.status).toBe(200)
    const html = await r.text()
    expect(html).toContain('"base":"/chats"')
    expect(html).toContain('rel="manifest"')
    expect(html).toContain('name="viewport"')
    expect(r.headers.get('cache-control')).toBe('no-store')
    const m = await (await fetch(`${base}/chats/manifest.json`)).json() as any
    expect(m.start_url).toBe('/chats')
    expect((await fetch(`${base}${m.icons[0].src}`)).status).toBe(200)
  })

  test('rpc reaches the hosted node; state comes back', async () => {
    const body = await (await rpc(ivy.cookie, 'state')).json() as any
    expect(body.result.me).toBe(ivy.user.id)
  })

  test('rpc refuses other sites, sign-in changes, and strangers', async () => {
    expect((await rpc(ivy.cookie, 'state', {}, 'https://evil.example')).status).toBe(403)
    expect((await rpc(ivy.cookie, 'sign_in')).status).toBe(403)
    expect((await rpc(ivy.cookie, 'bridge', { network: 'whatsapp' })).status).toBe(403)
    expect((await rpc('yap_session=nope', 'state')).status).toBe(401)
  })

  test('events stream live: a message from a contact shows up', async () => {
    const jo = await login(base, 'jo@example.com', { name: 'Jo' })
    const joApp = await connectApp(jo.cookie)
    await joApp('yap_inbox')
    await befriend(base, ivy, jo)
    const ctrl = new AbortController()
    const res = await fetch(`${base}/chats/events`, { headers: { cookie: ivy.cookie }, signal: ctrl.signal })
    expect(res.headers.get('content-type')).toBe('text/event-stream')
    const reader = res.body!.getReader()
    let seen = ''
    const reading = (async () => {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) return
        seen += new TextDecoder().decode(value)
        if (seen.includes('ping from jo')) return
      }
    })()
    await until(async () => (await joApp('yap_contacts')).items?.some((u: any) => u.id === ivy.user.id))
    await joApp('yap_send_own', { chat: 'ivy@example.com', text: 'ping from jo' })
    await Promise.race([reading, Bun.sleep(5000)])
    ctrl.abort()
    expect(seen).toContain('ping from jo')
  })

  test('someone with a Mac is sent to it', async () => {
    const kim = await login(base, 'kim@example.com', { name: 'Kim' })
    await linkDevice(base, kim.cookie)
    expect(await (await fetch(`${base}/chats`, { headers: { cookie: kim.cookie } })).text()).toContain('Your chats are on your Mac')
    expect((await rpc(kim.cookie, 'state')).status).toBe(409)
  })
})

describe('restarts and removal', () => {
  test('a restart brings hosted nodes back, history intact', async () => {
    const lee = await login(base, 'lee@example.com', { name: 'Lee' })
    const mo = await login(base, 'mo@example.com', { name: 'Mo' })
    const leeApp = await connectApp(lee.cookie)
    const moApp = await connectApp(mo.cookie)
    await leeApp('yap_inbox'); await moApp('yap_inbox')
    await befriend(base, lee, mo)
    await until(async () => (await leeApp('yap_contacts')).items?.some((u: any) => u.id === mo.user.id))
    await leeApp('yap_send_own', { chat: 'mo@example.com', text: 'before the restart' })
    await until(async () => (await messagesIn(moApp)).some((m) => m.text === 'before the restart'))
    const leeDevice = devicesOf(lee.user.id)[0].id

    await s.stop()
    boot()
    // Back on its own (startAll), same device, same messages. Tokens survive the restart.
    await until(() => s.ctx.hub.isConnected(leeDevice))
    expect(devicesOf(lee.user.id)).toHaveLength(1)
    const leeApp2 = await connectApp((await login(base, 'lee@example.com')).cookie)
    expect((await messagesIn(leeApp2)).some((m) => m.text === 'before the restart')).toBe(true)

    // And while Mo's node was down at the restart, Lee's new message waits and lands.
    const moApp2 = await connectApp((await login(base, 'mo@example.com')).cookie)
    await leeApp2('yap_send_own', { chat: 'mo@example.com', text: 'after the restart' })
    await until(async () => (await messagesIn(moApp2)).some((m) => m.text === 'after the restart'))
  })

  test('removing yapping cloud stops it and deletes its keys and messages', async () => {
    const nia = await login(base, 'nia@example.com', { name: 'Nia' })
    const app = await connectApp(nia.cookie)
    await app('yap_inbox')
    const dev = devicesOf(nia.user.id)[0]
    const home = join(dataDir, 'hosted', nia.user.id)
    expect(existsSync(home)).toBe(true)
    const r = await fetch(`${base}/account/devices/${dev.id}/remove`, { method: 'POST', redirect: 'manual', headers: { cookie: nia.cookie, origin: base } })
    expect(r.status).toBe(302)
    expect(devicesOf(nia.user.id)).toHaveLength(0)
    expect(existsSync(home)).toBe(false)
    expect(s.ctx.hub.isConnected(dev.id)).toBe(false)
    expect(s.ctx.hosted.running(nia.user.id)).toBe(false)
  })
})
