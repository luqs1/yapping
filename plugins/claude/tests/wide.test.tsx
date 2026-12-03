import { expect, mock, test } from 'claude-code/testing'

import { SNAP } from './fixture'

// Theo's docs proposal, carrying what Send will send.
const WITH_PAYLOAD = JSON.parse(JSON.stringify(SNAP))
WITH_PAYLOAD.assists.seedTheo.proposal.payload = { kind: 'file', title: 'Acme API docs v3.pdf', subtitle: '2.4 MB' }

// A desktop pane wide enough for the people rail beside the open chat.
const WIDE = {
  plugin: 'yapping',
  component: 'Pane',
  requestId: 'yapping',
  props: { title: 'yapping', isFocused: false, bodyColumns: 70, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
} as const

function setup(on: any, snap: any, sent: any[]) {
  mock.clock(on)
  on('http.fetch', (_: unknown, e: any) => {
    const req = JSON.parse(e.init.body)
    sent.push(req)
    const result = req.method === 'state' ? snap : req.method === 'sync' ? { seq: snap.seq, events: [] } : { ok: true }
    return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ result }) } }
  })
  on('fs.read', () => ({ value: 'tok' }))
  on('env.get', () => ({ value: '/Users/test' }))
  on('command.register', () => ({ value: { command: 'yap' } }))
  on('tool.register', (_: unknown, e: any) => ({ value: { tool: `mcp__yapping__${e.name}` } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.status', () => ({ value: undefined }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
}

test('wide on desktop: the people rail beside the open chat, as in the mockup', async ($, on) => {
  const sent: any[] = []
  setup(on, WITH_PAYLOAD, sent)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })

  // Every chat sits in the rail, and the pinned one (Finn) is already open:
  // no back button, a header with presence and the "Claude can see" switch.
  for (const id of ['dm-finn', 'grp-cohort', 'br-theo', 'br-mum']) expect(await ui.find({ type: 'Button', key: `chat-${id}` })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'back' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /alt-tab to whatsapp/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'Your agents can see this chat' })).toBeDefined()
  // A day divider above the messages (the fixture's day, whatever the clock says).
  expect(await ui.find({ type: 'Text', text: /^(Today|Yesterday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|\d{1,2} [A-Z][a-z]+)$/ })).toBeDefined()

  // Theo's chat: the proposal is a card with what Send will send, and Send works.
  await ui.press({ key: 'chat-br-theo' })
  expect(await ui.find({ type: 'Text', text: /Will send this file/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'Acme API docs v3.pdf' })).toBeDefined()
  await ui.press({ key: 'ok-seedTheo' })
  expect(sent.some(r => r.method === 'approve' && r.params.id === 'seedTheo')).toBe(true)
  await ui.unmount()
})

test('narrow, or in a terminal: the list first, then the chat with a way back', async ($, on) => {
  setup(on, SNAP, [])
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...WIDE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /sends nothing without you/ })).toBeDefined()
  await ui.press({ key: 'chat-dm-finn' })
  expect(await ui.find({ type: 'Button', key: 'back' })).toBeDefined()
  await ui.unmount()
})

test('two proposals on the same message each get their own card; none hides', async ($, on) => {
  const two = JSON.parse(JSON.stringify(WITH_PAYLOAD))
  two.assists.second = { ...two.assists.seedTheo, id: 'second', startedAt: two.assists.seedTheo.startedAt + 1000, proposal: { label: 'Send Theo the changelog?', action: 'Send', payload: { kind: 'link', title: 'Changelog', url: 'https://example.com/changelog' } } }
  setup(on, two, [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...WIDE, surface: 'desktop' })
  await ui.press({ key: 'chat-br-theo' })
  expect(await ui.find({ type: 'Button', key: 'ok-seedTheo' })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'ok-second' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'https://example.com/changelog' })).toBeDefined()
  await ui.unmount()
})

test("a slash command typed into a chat's box is never sent to the person", async ($, on) => {
  const sent: any[] = []
  setup(on, SNAP, sent)
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...WIDE, surface: 'terminal' })
  await ui.press({ key: 'chat-dm-finn' })
  await ui.input({ key: 'compose-dm-finn', text: '/yap bob' })
  expect(sent.some(r => r.method === 'send')).toBe(false)
  await ui.input({ key: 'compose-dm-finn', text: 'on my way' })
  expect(sent.some(r => r.method === 'send' && r.params.text === 'on my way')).toBe(true)
  await ui.unmount()
})

test("offline is said, not hidden: the node can't reach the server", async ($, on) => {
  const cut = { ...JSON.parse(JSON.stringify(SNAP)), node: { connected: false } }
  setup(on, cut, [])
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...WIDE, surface })
    expect(await ui.find({ type: 'Text', text: /Offline: can't reach yapping's server/ })).toBeDefined()
    await ui.unmount()
  }
})
