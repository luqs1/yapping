// Relationship tiers on contacts, and groups: one link that onboards a whole
// group (server/src/groups.ts).

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { FakeNode, befriend, linkDevice, login, testServer, type TestServer } from './helpers'

let s: TestServer
let base: string
beforeAll(() => { s = testServer(); base = s.url })
afterAll(() => s.close())

const api = (path: string, who: { cookie: string }, init: RequestInit = {}) =>
  fetch(`${base}${path}`, { ...init, headers: { cookie: who.cookie, origin: base, 'content-type': 'application/json', ...(init.headers || {}) } })
const tierFor = async (owner: { cookie: string }, other: { user: { id: string } }) =>
  ((await (await api('/api/contacts', owner)).json()) as any[]).find((c) => c.user.id === other.user.id)?.relationship.tier

describe('relationship tiers', () => {
  test('a direct invite makes you team; you can change it; only real tiers', async () => {
    const a = await login(base, 'tia@example.com', { name: 'Tia' })
    const b = await login(base, 'ugo@example.com', { name: 'Ugo' })
    await befriend(base, a, b)
    expect(await tierFor(a, b)).toBe('team')
    expect(await tierFor(b, a)).toBe('team')

    const dev = await linkDevice(base, a.cookie)
    const node = await FakeNode.connect(base, dev.deviceToken)
    const put = await api(`/api/relationships/${b.user.id}`, a, { method: 'PUT', body: JSON.stringify({ tier: 'close', relation: 'cofounder' }) })
    expect(await put.json()).toMatchObject({ tier: 'close', relation: 'cofounder' })
    expect(await tierFor(a, b)).toBe('close')
    expect(await tierFor(b, a)).toBe('team') // your view only
    // Your node hears about it, so the limits change straight away.
    expect(await node.next((f) => f.t === 'relationship')).toMatchObject({ userId: b.user.id, tier: 'close' })
    await node.close()

    expect((await api(`/api/relationships/${b.user.id}`, a, { method: 'PUT', body: JSON.stringify({ tier: 'bestie' }) })).status).toBe(400)
  })
})

describe('groups', () => {
  test('create → join by link: everyone becomes contacts at the group tier, nodes hear about it', async () => {
    const owner = await login(base, 'gia@example.com', { name: 'Gia' })
    const m1 = await login(base, 'hal@example.com', { name: 'Hal' })
    const m2 = await login(base, 'ivy@example.com', { name: 'Ivy' })
    const ownerDev = await linkDevice(base, owner.cookie)
    const ownerNode = await FakeNode.connect(base, ownerDev.deviceToken)

    const g = (await (await api('/api/groups', owner, { method: 'POST', body: JSON.stringify({ title: 'EF Fall 26' }) })).json()) as any
    expect(g).toMatchObject({ title: 'EF Fall 26', members: [owner.user.id], chat: `grp:${g.id}` })
    const code = g.url.split('/g/')[1]

    for (const m of [m1, m2]) expect((await api(`/api/groups/${code}/join`, m, { method: 'POST' })).status).toBe(200)
    expect(await tierFor(m1, m2)).toBe('group')
    expect(await tierFor(m2, owner)).toBe('group')
    expect(await tierFor(owner, m1)).toBe('group')

    // The owner's node is told who's in the group, ending with all three.
    let last: any
    for (;;) { last = await ownerNode.next((f) => f.t === 'group'); if (last.group.members.length === 3) break }
    expect(last.group).toEqual({ id: g.chat, title: 'EF Fall 26', members: [owner.user.id, m1.user.id, m2.user.id] })
    const mine = (await (await api('/api/groups', m2)).json()) as any[]
    expect(mine.map((x) => x.chat)).toEqual([g.chat])

    // Joining twice changes nothing; a dead code is a 404.
    expect((await api(`/api/groups/${code}/join`, m1, { method: 'POST' })).status).toBe(200)
    expect((await api('/api/groups/nope/join', m1, { method: 'POST' })).status).toBe(404)

    // Meeting someone more directly raises the tier, unless you chose it yourself.
    await api(`/api/relationships/${m2.user.id}`, m1, { method: 'PUT', body: JSON.stringify({ tier: 'acquaintance' }) })
    await befriend(base, m1, m2)
    expect(await tierFor(m2, m1)).toBe('team')
    expect(await tierFor(m1, m2)).toBe('acquaintance')

    // Leaving: the leaver's node is told too; contacts stay.
    const m1Dev = await linkDevice(base, m1.cookie)
    const m1Node = await FakeNode.connect(base, m1Dev.deviceToken)
    expect((await api(`/api/groups/${g.id}/leave`, m1, { method: 'POST' })).status).toBe(200)
    const out = await m1Node.next((f) => f.t === 'group')
    expect(out.group.members).toEqual([owner.user.id, m2.user.id])
    expect(await tierFor(m1, owner)).toBe('group')
    await ownerNode.close(); await m1Node.close()
  })

  test('the link page: a stranger sees the group and "Continue with Google"; back from sign-in they are in', async () => {
    const owner = await login(base, 'jo@example.com', { name: 'Jo Bloggs' })
    const g = (await (await api('/api/groups', owner, { method: 'POST', body: JSON.stringify({ title: 'Reading <group>' }) })).json()) as any
    const path = new URL(g.url).pathname

    const anon = await (await fetch(`${base}${path}`)).text()
    expect(anon).toContain('Join Reading &lt;group&gt; on yapping')
    expect(anon).toContain('Continue with Google')
    expect(anon).toContain(`/signin?next=${encodeURIComponent(`${path}?join=1`)}`)
    expect(anon).toContain('Jo')

    const kim = await login(base, 'kim@example.com', { name: 'Kim' })
    // From another site, ?join=1 only shows the button.
    const cross = await fetch(`${base}${path}?join=1`, { headers: { cookie: kim.cookie, 'sec-fetch-site': 'cross-site' }, redirect: 'manual' })
    expect(cross.status).toBe(200)
    expect(await cross.text()).toContain(`<form method="post" action="${path}"`)
    expect(await tierFor(kim, owner)).toBeUndefined()
    // Back from our own sign-in page: straight into the group chat.
    const back = await fetch(`${base}${path}?join=1`, { headers: { cookie: kim.cookie, 'sec-fetch-site': 'same-origin' }, redirect: 'manual' })
    expect(back.status).toBe(302)
    expect(back.headers.get('location')).toBe(`/chats?chat=${encodeURIComponent(g.chat)}`)
    expect(await tierFor(kim, owner)).toBe('group')

    // The Join button (a form post) works too, and refuses other sites.
    const lee = await login(base, 'lee@example.com', { name: 'Lee' })
    expect((await fetch(`${base}${path}`, { method: 'POST', headers: { cookie: lee.cookie, origin: 'https://evil.example' }, redirect: 'manual' })).status).toBe(403)
    const post = await fetch(`${base}${path}`, { method: 'POST', headers: { cookie: lee.cookie, origin: base }, redirect: 'manual' })
    expect(post.status).toBe(302)
    expect(await tierFor(lee, kim)).toBe('group')
  })

  test('the owner can reset the link: the old one stops working, members stay', async () => {
    const owner = await login(base, 'nia@example.com', { name: 'Nia' })
    const other = await login(base, 'oli@example.com', { name: 'Oli' })
    const g = (await (await api('/api/groups', owner, { method: 'POST', body: JSON.stringify({ title: 'Leaky' }) })).json()) as any
    const oldCode = g.url.split('/g/')[1]
    await api(`/api/groups/${oldCode}/join`, other, { method: 'POST' })
    expect((await api(`/api/groups/${g.id}/reset`, other, { method: 'POST' })).status).toBe(403)
    const r = (await (await api(`/api/groups/${g.id}/reset`, owner, { method: 'POST' })).json()) as any
    expect(r.url).not.toBe(g.url)
    expect(r.members).toEqual([owner.user.id, other.user.id])
    const late = await login(base, 'pat@example.com', { name: 'Pat' })
    expect((await api(`/api/groups/${oldCode}/join`, late, { method: 'POST' })).status).toBe(404)
    expect((await api(`/api/groups/${r.url.split('/g/')[1]}/join`, late, { method: 'POST' })).status).toBe(200)

    // The share page: the owner gets a Reset link button that makes a new link.
    const newCode = r.url.split('/g/')[1]
    const share = await (await fetch(`${base}/g/${newCode}`, { headers: { cookie: owner.cookie } })).text()
    expect(share).toContain(`action="/g/${newCode}/reset"`)
    expect(await (await fetch(`${base}/g/${newCode}?share=1`, { headers: { cookie: other.cookie } })).text()).not.toContain('Reset link')
    const post = await fetch(`${base}/g/${newCode}/reset`, { method: 'POST', headers: { cookie: owner.cookie, origin: base }, redirect: 'manual' })
    expect(post.status).toBe(302)
    expect(post.headers.get('location')).toMatch(/^\/g\/[^/?]+\?share=1$/)
    expect(post.headers.get('location')).not.toContain(newCode)
  })

  test('/groups/new makes a group and shows the WhatsApp share page', async () => {
    const me = await login(base, 'mo@example.com', { name: 'Mo' })
    expect(await (await fetch(`${base}/groups/new`, { headers: { cookie: me.cookie } })).text()).toContain('Make the link')
    const res = await fetch(`${base}/groups/new`, {
      method: 'POST', redirect: 'manual',
      headers: { cookie: me.cookie, origin: base, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ title: 'Founders who test' }),
    })
    expect(res.status).toBe(302)
    const share = await (await fetch(`${base}${res.headers.get('location')}`, { headers: { cookie: me.cookie } })).text()
    expect(share).toContain('Send on WhatsApp')
    expect(share).toContain('https://wa.me/?text=')
    expect(share).toContain('Founders who test')
  })
})
