// /add (the install page), /terms, and the OpenAI domain check.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { testServer, type TestServer } from './helpers'
import { claudeInstallLink, guessApp } from '../src/add'

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
const CLAUDE_DESKTOP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Claude/1.2.3 Chrome/140.0.0.0 Electron/38.0.0 Safari/537.36'

let s: TestServer
let base: string
beforeAll(() => { s = testServer({ OPENAI_APPS_CHALLENGE: 'tok_123' }); base = s.url })
afterAll(() => s.close())

const get = async (path: string, headers: Record<string, string> = {}) => {
  const res = await fetch(`${base}${path}`, { headers })
  return { res, html: await res.text() }
}
// The panel the page opens on (the one not hidden).
const shown = (html: string) => html.match(/<section class="panel" data-app="(\w+)" aria-label/)?.[1]

describe('/add', () => {
  test('defaults to Claude, with the install link that fills in the connector', async () => {
    const { res, html } = await get('/add')
    expect(res.status).toBe(200)
    expect(shown(html)).toBe('claude')
    const link = claudeInstallLink(`${base}/mcp`)
    expect(link).toBe(`https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=yapping&connectorUrl=${encodeURIComponent(`${base}/mcp`)}`)
    expect(html).toContain(link.replaceAll('&', '&amp;'))
    expect(html).toContain(`data-copy="${base}/mcp"`) // the by-hand fallback
    expect(html).toContain('admin-settings/connectors') // Team/Enterprise owners
  })

  test('every app has a tab that works without JavaScript', async () => {
    const { html } = await get('/add')
    for (const app of ['claude', 'chatgpt', 'phone', 'code', 'codex']) expect(html).toContain(`href="?app=${app}"`)
    expect((await get('/add?app=chatgpt')).html).toMatch(/aria-current="page">ChatGPT/)
  })

  test('ChatGPT: no install link exists, so a paste, and honest plan limits', async () => {
    const { html } = await get('/add?app=chatgpt')
    expect(shown(html)).toBe('chatgpt')
    expect(html).toContain('https://chatgpt.com/plugins')
    expect(html).toContain('Add custom MCP server')
    expect(html).toContain('Free and Go:')
  })

  test('terminal apps get one command each', async () => {
    expect((await get('/add?app=code')).html).toContain(`claude mcp add --transport http yapping ${base}/mcp`)
    expect((await get('/add?app=codex')).html).toContain(`codex mcp add yapping --url ${base}/mcp`)
  })

  test('guesses the app from the device and where they came from', () => {
    const req = (ua: string, extra: Record<string, string> = {}, q = '') => new Request(`http://x/add${q}`, { headers: { 'user-agent': ua, ...extra } })
    expect(guessApp(req(IPHONE))).toBe('phone')
    expect(guessApp(req(CLAUDE_DESKTOP))).toBe('claude')
    expect(guessApp(req('Mozilla/5.0 (Windows NT 10.0)', { referer: 'https://chatgpt.com/' }))).toBe('chatgpt')
    expect(guessApp(req(IPHONE, {}, '?app=codex'))).toBe('codex') // asking beats guessing
    expect(guessApp(req('', {}, '?app=nope'))).toBe('claude')
  })

  test('a phone opens on the browser app, with both AI apps below', async () => {
    const { html } = await get('/add', { 'user-agent': IPHONE })
    expect(shown(html)).toBe('phone')
    expect(html).toContain('href="/chats"')
  })
})

describe('after a directory listing', () => {
  test('the buttons go to the listings', async () => {
    const t = testServer({ YAP_CLAUDE_LISTING_URL: 'https://claude.ai/directory/connectors/yapping', YAP_CHATGPT_LISTING_URL: 'https://chatgpt.com/plugins/plugin_x' })
    try {
      const claude = await (await fetch(`${t.url}/add`)).text()
      expect(claude).toContain('href="https://claude.ai/directory/connectors/yapping"')
      expect(claude).toContain('Click <b>Connect</b>')
      const chatgpt = await (await fetch(`${t.url}/add?app=chatgpt`)).text()
      expect(chatgpt).toContain('href="https://chatgpt.com/plugins/plugin_x"')
      expect(chatgpt).not.toContain('Add custom MCP server')
    } finally { await t.close() }
  })
})

describe('directory pages', () => {
  test('/terms has a support contact and links privacy', async () => {
    const { res, html } = await get('/terms')
    expect(res.status).toBe(200)
    expect(html).toContain('github.com/luqs1/yapping/issues')
    expect(html).toContain('href="/privacy"')
  })

  test('the OpenAI domain check serves its token, and 404s without one', async () => {
    const r = await fetch(`${base}/.well-known/openai-apps-challenge`)
    expect(await r.text()).toBe('tok_123')
    const t = testServer()
    try { expect((await fetch(`${t.url}/.well-known/openai-apps-challenge`)).status).toBe(404) } finally { await t.close() }
  })
})

describe('passkeys on /account', () => {
  test('an Add a passkey button, hidden until Clerk and the browser say yes', async () => {
    const { login } = await import('./helpers')
    const t = testServer({ CLERK_PUBLISHABLE_KEY: `pk_test_${btoa('example.clerk.accounts.dev$')}`, CLERK_SECRET_KEY: 'sk_test_fake' })
    try {
      const { cookie } = await login(t.url, 'pk@example.com')
      const html = await (await fetch(`${t.url}/account`, { headers: { cookie } })).text()
      expect(html).toContain('<div id="passkey" hidden')
      expect(html).toContain('Clerk.user.createPasskey()')
      expect(html).toContain('Manage how you sign in') // Clerk's own profile stays
    } finally { await t.close() }
  })
})
