// Directory review: the reviewer's password sign-in (review.ts) and the
// listed build (YAP_LISTED_BUILD=1, no WhatsApp bridge tool).

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { pkce, rpcBody, testServer, type TestServer } from './helpers'
import { DEMO_EMAIL, REVIEWER_EMAIL } from '../src/review'

const PASSWORD = 'correct horse battery staple'
let s: TestServer
let base: string
beforeAll(() => { s = testServer({ YAP_REVIEW_PASSWORD: PASSWORD, YAP_LISTED_BUILD: '1' }); base = s.url })
afterAll(() => s.close())

let ip = 0
const signIn = (password: string, opts: { ip?: string; origin?: string; next?: string } = {}) => fetch(`${base}/review`, {
  method: 'POST', redirect: 'manual',
  headers: { 'content-type': 'application/x-www-form-urlencoded', origin: opts.origin ?? base, 'cf-connecting-ip': opts.ip ?? `10.0.0.${++ip}` },
  body: new URLSearchParams({ password, next: opts.next ?? '/account' }),
})

async function until<T>(fn: () => T | Promise<T>, ms = 8000): Promise<T> {
  const end = Date.now() + ms
  for (;;) {
    try { const v = await fn(); if (v) return v } catch {}
    if (Date.now() > end) throw new Error('timed out')
    await Bun.sleep(50)
  }
}

// A chat host connecting as the signed-in person; returns a tool caller.
async function connectApp(cookie: string) {
  const redirectUri = 'https://chatgpt.com/connector_platform_oauth_redirect'
  const reg = await (await fetch(`${base}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'ChatGPT', redirect_uris: [redirectUri], token_endpoint_auth_method: 'none' }) })).json() as any
  const { verifier, challenge } = pkce()
  const q = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: redirectUri, state: 's', code_challenge: challenge, code_challenge_method: 'S256', scope: 'yap offline_access', resource: `${base}/mcp` })
  const html = await (await fetch(`${base}/oauth/authorize?${q}`, { headers: { cookie } })).text()
  const reqId = html.match(/name="request" value="([^"]+)"/)![1]
  const res = await fetch(`${base}/oauth/authorize`, { method: 'POST', redirect: 'manual', headers: { cookie, origin: base, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ request: reqId, decision: 'allow' }) })
  const code = new URL(res.headers.get('location')!).searchParams.get('code')!
  const tok = await (await fetch(`${base}/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: reg.client_id, code_verifier: verifier, resource: `${base}/mcp` }) })).json() as any
  return async (method: string, params: unknown = {}) => rpcBody(await fetch(`${base}/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${tok.access_token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-11-25' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  }))
}

describe('off by default', () => {
  test('/review 404s and sign-in has no reviewer link', async () => {
    const t = testServer({ YAP_REVIEW_PASSWORD: 'short' }) // under 16 characters counts as unset
    try {
      expect((await fetch(`${t.url}/review`)).status).toBe(404)
      expect((await fetch(`${t.url}/review`, { method: 'POST', body: new URLSearchParams({ password: 'short' }) })).status).toBe(404)
      expect(await (await fetch(`${t.url}/signin`)).text()).not.toContain('/review')
    } finally { await t.close() }
  })
})

describe('reviewer sign-in', () => {
  test('the sign-in page links to it, keeping where the reviewer was going', async () => {
    const html = await (await fetch(`${base}/signin?next=${encodeURIComponent('/oauth/authorize?x=1')}`)).text()
    expect(html).toContain(`/review?next=${encodeURIComponent('/oauth/authorize?x=1')}`)
    expect(await (await fetch(`${base}/review?next=/chats`)).text()).toContain('name="next" value="/chats"')
  })

  test('a wrong password, another site, or too many tries get nowhere', async () => {
    const bad = await signIn('nope')
    expect(bad.status).toBe(401)
    expect(bad.headers.get('set-cookie')).toBeNull()
    expect((await signIn(PASSWORD, { origin: 'https://evil.example' })).status).toBe(403)
    for (let i = 0; i < 5; i++) await signIn('nope', { ip: '10.9.9.9' })
    const blocked = await signIn(PASSWORD, { ip: '10.9.9.9' })
    expect(blocked.status).toBe(429)
    expect(blocked.headers.get('set-cookie')).toBeNull()
  })

  test('the password signs in the one reviewer account, with only the demo contact, and a chat waiting', async () => {
    const res = await signIn(PASSWORD, { next: '/chats' })
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('/chats')
    const cookie = res.headers.get('set-cookie')!.split(';')[0]
    const me = await (await fetch(`${base}/api/me`, { headers: { cookie } })).json() as any
    expect(me.user.email).toBe(REVIEWER_EMAIL)
    const contacts = await (await fetch(`${base}/api/contacts`, { headers: { cookie } })).json() as any
    expect(contacts.map((c: any) => c.user.email)).toEqual([DEMO_EMAIL])

    // Again: the same account, nothing seeded twice.
    const again = await signIn(PASSWORD)
    const cookie2 = again.headers.get('set-cookie')!.split(';')[0]
    expect(((await (await fetch(`${base}/api/me`, { headers: { cookie: cookie2 } })).json()) as any).user.id).toBe(me.user.id)
    expect((await (await fetch(`${base}/api/contacts`, { headers: { cookie: cookie2 } })).json() as any[]).length).toBe(1)

    // What a reviewer does next: connect ChatGPT and open the inbox.
    const call = await connectApp(cookie)
    const tools = (await call('tools/list')).result.tools.map((t: any) => t.name)
    expect(tools).toContain('yap_send')
    expect(tools).not.toContain('yap_bridge') // the listed build
    const inbox = await until(async () => {
      const r = (await call('tools/call', { name: 'yap_inbox', arguments: {} })).result
      const sam = (r.structuredContent?.chats ?? []).find((c: any) => /Sam/.test(c.title))
      return sam && r.structuredContent.chats.length === 1 && sam
    })
    expect(inbox.sees).toBe(true)
    expect(inbox.last.text).toContain("I'm Sam, a demo contact")
    expect(inbox.fromTheirAgents.count).toBe(1) // the agent stream has something too
    expect(inbox.title).toContain('Sam')
  })
})
