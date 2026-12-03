// The yapping sidebar: people text people; your agent shows up only as a
// chibi mark under a message it's handling. One render path for every host;
// the layout (compact card, panel, fullscreen) follows the space we're given.
import { helpers } from '../../shared/sim.js'
import { chibi } from '../../shared/chibi.js'
import { NETWORKS, netGlyph, I } from './icons.js'
import { qrSVG } from './qr.js'
import { reduce } from './store.js'

const params = new URLSearchParams(location.search)
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const NAMES = { claude: 'Claude', chatgpt: 'ChatGPT', codex: 'Codex', opencode: 'opencode', pi: 'pi', mobile: 'yapping' }
const ACTIVE = ['reading', 'talking', 'working', 'waiting']
const CHIBI_STATE = { reading: 'reading', waiting: 'idle', talking: 'talking', working: 'idle', ready: 'ready', done: 'done', dismissed: 'done' }

export function mount(root, yap) {
  let S = yap.state
  const ui = {
    cur: params.get('chat') || null, // open chat
    view: params.get('chat') || params.get('view') === 'chat' ? 'chat' : 'list', // panel navigation
    expanded: params.get('expand') === '1', // compact card opened a chat in place
    query: '',
    searching: false,
    replyTo: null,
    observe: null, // assist id shown in "what it did"
    observeFollow: params.get('observe') === '1',
    menu: params.get('menu') === '1',
    link: null, // { network, phase: 'loading'|'qr'|'linked'|'error', qr, error, expiresAt }
    notice: null,
    firstPaint: true,
  }
  const seen = new Set()
  const settledAt = {}

  // ───────────── who's who ─────────────
  const ME = () => S.me
  const HOST = () => yap.host.agent || 'claude'
  const HOST_NAME = () => NAMES[HOST()] || 'Claude'
  const markOf = (h) => (h === 'chatgpt' ? 'codex' : h || markOf(HOST()))
  // A harness's own name (opencode, pi, Claude…), never the host's: what
  // actually did the work is what the person reads.
  const harnessName = (h) => NAMES[h] || S.harnesses?.[h]?.name || String(h || '')
  const agentLabel = (h) => (h ? harnessName(h) : HOST_NAME())
  const mark = (h, o) => chibi(markOf(h), o)
  const chat = (id = ui.cur) => S.chats.find((c) => c.id === id)
  const title = (c) => helpers.chatTitle(S, c)
  const other = (c) => helpers.otherPerson(S, c)
  const sees = (c) => !!c?.sees?.[ME()]
  const net = (c) => (c && c.transport && c.transport !== 'yap' ? c.transport : null)
  const netName = (n) => NETWORKS[n]?.name || S.bridges?.[n]?.name || n
  const chatOpen = (id) => ui.cur === id && (layout() === 'full' || ui.view === 'chat' || ui.expanded)
  const unread = (c) => (chatOpen(c.id) ? 0 : c.unread?.[ME()] || 0)
  const pending = (c) => (sees(c) ? helpers.pending(S, c.id).filter((a) => a.proposal) : [])
  const isWaiting = (a) => a.state === 'ready' && !!a.proposal
  const isSettled = (a) => (a.state === 'done' || a.state === 'dismissed') && settledAt[a.id] && Date.now() - settledAt[a.id] > 6000
  const assistsFor = (msgId) => Object.values(S.assists).filter((a) => a.msgId === msgId).sort((a, b) => (a.startedAt || 0) - (b.startedAt || 0))
  // yapping's own notices ("Bob's agents can now see this chat") sit in the
  // chat but are never the newest thing anyone said.
  const isSys = (m) => m?.kind === 'system' || m?.from === 'system'
  const lastReal = (c) => (S.messages[c.id] || []).findLast((m) => !isSys(m))
  const lastTs = (c) => lastReal(c)?.ts || 0
  // The node can't reach the yapping server: nothing goes out until it can.
  const offline = () => S.node?.connected === false
  const unsent = (m) => offline() && m.from === ME() && m.ts >= (S.node?.offlineSince || 0)
  const ordered = () => [...S.chats].sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || lastTs(b) - lastTs(a))
  // People you can message on yapping: not you, not someone who only exists
  // on a bridge (WhatsApp, Slack…), and (for the menu) no DM with them yet.
  const isBridged = (u) => !!(u?.bridge || u?.status === 'bridged')
  const dmWith = (id) => S.chats.find((c) => c.kind === 'dm' && (c.transport || 'yap') === 'yap' && !c.draft && c.members.includes(id))
  const people = ({ all = false } = {}) => Object.values(S.users || {})
    .filter((u) => u?.id && u.id !== ME() && !isBridged(u) && (all || !dmWith(u.id)))
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')))
  const agentOf = (u) => NAMES[u?.harness || u?.agent] || S.harnesses?.[u?.harness || u?.agent]?.name || 'agent'
  // What a mark under a message means, for its tooltip and screen readers.
  const markTip = (a) => {
    const who = agentLabel(a.agents?.[0]?.harness)
    if (a.state === 'ready') return `${who} has something ready for you. Tap to see what it did`
    if (a.state === 'dismissed') return `You chose Not now on ${who}’s suggestion. Tap to see what it did`
    if (a.state === 'done') return `${who} helped with this message. Tap to see what it did`
    return `${who} is handling this message. Tap to see what it’s doing`
  }
  // Every mark carries a short word for where its agent is with the message.
  const wordOf = (a) => {
    if (a.state === 'ready') return 'Ready'
    if (a.state === 'dismissed') return 'Not now'
    if (a.state === 'done') return a.sentMsgId || /\bsent\b/i.test(a.line || '') ? 'Sent' : 'Read'
    if (a.state === 'reading') return 'Reading'
    if (/^sending/i.test(a.line || '')) return 'Sending'
    return 'Drafting'
  }
  // The agent's own line, when it says more than the word does.
  const detailOf = (a) => {
    const l = String(a.line || '').trim()
    if (!l || a.state === 'dismissed' || a.state === 'reading') return ''
    if (/^(read it|reading|sending|sent|done|drafting|ready|left it|you chose not now)\.?$/i.test(l)) return ''
    return l.replace(/^(read it|sent)\.\s*/i, '')
  }
  const peerAgent = (a) => {
    const p = a.agents?.[1]
    return p ? `${S.users[p.owner]?.name || 'Their'}’s ${NAMES[p.harness] || 'agent'}` : ''
  }

  // ───────────── layout ─────────────
  function layout() {
    const forced = params.get('layout')
    if (forced) return forced === 'inline' ? (ui.expanded ? 'panel' : 'compact') : forced
    const mode = yap.host.displayMode
    const w = window.innerWidth
    const h = window.innerHeight
    if (mode === 'inline') return ui.expanded ? 'panel' : 'compact'
    if (mode) return w >= 760 ? 'full' : 'panel'
    // A short host frame gets the inline card; the node's own page (a real
    // window, maybe zoomed in) always keeps the sidebar.
    if (h < 500 && !ui.expanded && yap.kind !== 'local') return 'compact'
    return w >= 760 ? 'full' : 'panel'
  }

  function applyTheme() {
    const de = document.documentElement
    const t = params.get('theme') || yap.host.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    de.dataset.theme = t
    de.style.colorScheme = t
    de.dataset.flavor = params.get('flavor') || (['chatgpt', 'codex'].includes(HOST()) ? 'neutral' : 'claude')
    de.dataset.host = yap.kind
    // The host's colours only when they fit the scheme we're showing: either
    // they adapt by themselves (light-dark()), or the host sent them for this
    // same theme. Otherwise our own tokens for that scheme win.
    const vars = yap.host.styles?.variables || {}
    const adaptive = Object.values(vars).some((v) => /light-dark\(/.test(String(v || '')))
    const fits = adaptive || (yap.host.theme ? yap.host.theme === t : !params.get('theme'))
    if (yap.host.hostVars && fits) de.dataset.hostvars = '1'
    else delete de.dataset.hostvars
  }

  // ───────────── bits ─────────────
  function av(u, size = 36, { one = false } = {}) {
    if (!u) return `<span class="av" style="--s:${size}px;--c:#888">?</span>`
    const name = String(u.name || '?')
    // Two faces overlap in a group's avatar: one letter each, so neither is cut.
    const initials = one ? [...name.trim()][0] || '?' : name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2)
    return `<span class="av" style="--s:${size}px;--c:${esc(u.color || '#8A8880')}" title="${esc(name)}">${esc(initials)}</span>`
  }
  function chatAv(c, size = 36) {
    if (c.kind === 'group') {
      // Two faces: the first two others, or the one other person and you.
      const others = c.members.filter((id) => id !== ME()).map((id) => S.users[id]).filter(Boolean)
      const [a, b] = others.length >= 2 ? others : [others[0], S.users[ME()]]
      if (!a) return av(b, size)
      return `<span class="av-pair" style="--s:${size}px" role="img" aria-label="${esc([a, b].filter(Boolean).map((u) => u.name).join(' and '))}">${av(a, Math.round(size * 0.66), { one: true })}${av(b, Math.round(size * 0.66), { one: true })}</span>`
    }
    return av(other(c), size)
  }
  const chip = (n, label = netName(n)) => (n ? `<span class="net net-${esc(n)}" title="On ${esc(netName(n))}">${netGlyph(n, 11)}<span>${esc(label)}</span></span>` : '')
  function preview(c) {
    const m = lastReal(c)
    if (!m) return ''
    const who = m.from === ME() ? 'You: ' : c.kind === 'group' ? `${S.users[m.from]?.name || ''}: ` : ''
    return `${esc(who)}${esc(m.text || m.attachment?.title || '')}`
  }
  function timeLabel(ts) {
    if (!ts) return ''
    const d = new Date(ts)
    const days = Math.round((new Date(new Date().toDateString()) - new Date(d.toDateString())) / 86400000)
    if (days === 0) return helpers.time(ts)
    if (days === 1) return 'Yesterday'
    if (days < 7) return d.toLocaleDateString(undefined, { weekday: 'short' })
    return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
  }

  // ───────────── chat list ─────────────
  function rowHTML(c, { compact = false } = {}) {
    const n = unread(c)
    const waiting = pending(c)
    const p = waiting[0]
    const wTip = waiting.length > 1 ? `${waiting.length} things are waiting for you` : `${agentLabel(p?.agents?.[0]?.harness)} has something ready for you`
    const busy = sees(c) && helpers.busy(S, c.id)[0]
    const on = c.id === ui.cur && layout() === 'full'
    const nm = c.kind === 'group' ? c.title : title(c)
    return `<button class="li ${on ? 'on' : ''} ${n ? 'has-un' : ''}" data-chat="${esc(c.id)}">
      ${chatAv(c, compact ? 34 : 40)}
      <span class="li-main">
        <span class="li-top"><b class="li-n">${esc(nm)}</b>${chip(net(c))}${c.pinned && !compact ? `<span class="pin" title="Pinned">${I.pin}</span>` : ''}<time>${timeLabel(lastTs(c))}</time></span>
        <span class="li-sub"><span class="li-pv">${preview(c)}</span>${p ? `<span class="li-cb" title="${esc(wTip)}" aria-label="${esc(wTip)}" role="img">${mark(p.agents?.[0]?.harness, { state: 'ready', size: 16 })}<b class="li-wn">${waiting.length > 1 ? `${waiting.length} ready` : 'Ready'}</b></span>` : busy ? `<span class="li-cb" title="${esc(agentLabel(busy.agents?.[0]?.harness))} is handling a message here" aria-label="${esc(agentLabel(busy.agents?.[0]?.harness))} is handling a message here" role="img">${mark(busy.agents?.[0]?.harness, { state: CHIBI_STATE[busy.state], size: 16 })}<b class="li-wn">${esc(wordOf(busy))}</b></span>` : ''}${n ? `<em class="un">${n}</em>` : ''}</span>
      </span>
    </button>`
  }
  function personRow(u, sub = 'Start a chat') {
    return `<button class="li person" data-dm="${esc(u.id)}">${av(u, 40)}<span class="li-main"><span class="li-top"><b class="li-n">${esc(u.name || u.email || 'Someone')}</b></span><span class="li-sub"><span class="li-pv">${esc(sub)}</span></span></span><span class="li-go">${I.chev}</span></button>`
  }
  function inviteHTML() {
    const v = ui.invite
    if (!v) return `<button class="btn-ghost invite-btn" data-invite="1">${I.link}<span>Invite someone to yapping</span></button>`
    if (v.phase === 'loading') return `<p class="invite-box dim">Making a link<span class="ell"><i></i><i></i><i></i></span></p>`
    if (v.phase === 'ready') return `<div class="invite-box"><span class="dim">Send them this link. Once they open it, you can message each other.</span><span class="invite-url"><code>${esc(v.url)}</code><button class="btn-dark" data-copy="${esc(v.url)}">Copy</button></span></div>`
    return `<p class="invite-box dim">Run <code>yap invite</code> in Terminal to get a link to send someone.</p>`
  }
  function renderList() {
    const q = ui.query.toLowerCase().trim()
    const rows = ordered().filter((c) => !q || `${title(c)} ${c.title || ''} ${net(c) ? netName(net(c)) : ''}`.toLowerCase().includes(q))
    let html = rows.map((c) => rowHTML(c)).join('')
    if (q) {
      // Search covers people too: anyone you could message who has no chat yet.
      const ppl = people().filter((u) => `${u.name || ''} ${u.email || ''} ${u.handle || ''}`.toLowerCase().includes(q))
      if (ppl.length) html += `<div class="rows-k">Start a chat</div>${ppl.map((u) => personRow(u, `Start a chat with ${String(u.name || 'them').split(/\s+/)[0]}`)).join('')}`
      if (!html) html = `<p class="empty">No chats or people match “${esc(ui.query.trim())}”.</p>`
    } else if (!rows.length) {
      const ppl = people()
      html = ppl.length
        ? `<div class="welcome"><p class="wl-t">No chats yet</p><p class="wl-s">Say hi to someone you know on yapping.</p></div>${ppl.map((u) => personRow(u)).join('')}<div class="wl-inv">${inviteHTML()}</div>`
        : `<div class="welcome"><p class="wl-t">No chats yet</p><p class="wl-s">Nobody you know is on yapping yet. Invite someone, or bring in your WhatsApp chats with +.</p></div><div class="wl-inv">${inviteHTML()}</div>`
    }
    $('.rows').innerHTML = html
    const total = S.chats.reduce((a, c) => a + unread(c), 0)
    $('.l-title').innerHTML = `Chats${total ? `<span class="l-count">${total}</span>` : ''}`
    $('.list').classList.toggle('searching', ui.searching)
    // The pitch stays under the header until you close it (remembered here).
    $('.l-pitch').hidden = pitchGone()
  }

  const PITCH_KEY = 'yap.pitch.dismissed'
  function pitchGone() {
    if (ui.pitchGone) return true
    try { return localStorage.getItem(PITCH_KEY) === '1' } catch { return false }
  }

  // ───────────── header ─────────────
  function presence(c) {
    const n = net(c)
    if (n) {
      const o = other(c)
      return `<span class="on-net net-ink-${esc(n)}">on ${esc(netName(n))}</span>${o?.handle && c.kind === 'dm' ? `<span class="dim"> · ${esc(o.handle)}</span>` : ''}`
    }
    if (c.kind === 'group') return `${c.members.length} people`
    const o = other(c)
    if (!o) return ''
    // Cut off from the server we can't know who's around: say so, never "online".
    if (offline()) return `<i class="st"></i>can’t tell while you’re offline`
    const on = o.status === 'online'
    const hk = o.harness || o.agent || (o.clients || []).map((x) => (typeof x === 'string' ? x : x?.harness || x?.agent)).find(Boolean)
    const h = hk ? harnessName(hk) : ''
    return `<i class="st ${on ? 'on' : ''}"></i>${on ? (h ? `in ${esc(h)}` : 'online') : h ? `away · works in ${esc(h)}` : 'away'}`
  }
  // One setting per chat, for every agent this person uses with yapping
  // (Claude, opencode, pi…), not just the one hosting this sidebar.
  function seesSwitch(c) {
    const on = sees(c)
    const them = c.kind === 'group' ? 'the others here' : String(title(c) || 'they').split(/\s+/)[0]
    const grants = `${on ? 'On' : 'Off'}: one switch for all your agents (Claude, opencode, pi and any others you use with yapping). When on, they can:\n• read the messages in this chat\n• suggest replies, links and invites for you to check\n• show you what they did\nNothing is sent until you press Send. ${net(c) ? '' : `${them} can see that it’s on.\n`}${on ? 'Click to turn it off.' : 'Click to turn it on.'}`
    return `<button class="sees ${on ? 'on' : ''}" data-sees="${on ? 0 : 1}" role="switch" aria-checked="${on}" aria-label="Your agents ${on ? 'can' : 'can’t'} see this chat" title="${esc(grants)}">
      <span class="sees-c">${mark(HOST(), { state: on ? 'idle' : 'sleeping', size: 15 })}</span>
      <span class="sees-t">Your agents ${on ? 'can' : 'can’t'} see this chat</span>
      <span class="sw"><i></i></span></button>`
  }
  // The other side's agents that can read this chat. Only shown when the data
  // says so (a member's flag in chat.sees); never guessed.
  function peerSees(c) {
    if (net(c)) return ''
    const on = c.members.filter((id) => id !== ME() && c.sees?.[id] && S.users[id])
    if (!on.length) return ''
    // "agents", like the notices in the chat: one switch covers all of theirs.
    const names = on.map((id) => `${String(S.users[id].name || 'Someone').split(/\s+/)[0]}’s`)
    const list = `${names.length === 1 ? names[0] : names.length === 2 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`} agents`
    const tip = `${list} can read messages here to help ${on.length === 1 ? 'them' : 'them out'}. Agents never post in the chat; only what a person approves gets sent.`
    return `<div class="ch-peers" title="${esc(tip)}"><span class="ch-peers-c">${mark(S.users[on[0]].harness || S.users[on[0]].agent, { state: 'idle', size: 12 })}</span><span>${esc(list)} can see this chat</span></div>`
  }
  function renderHead() {
    const c = chat()
    if (!c) return
    const L = layout()
    const back = L === 'panel' ? `<button class="ib back" data-back="1" title="All chats">${I.back}</button>` : ''
    const full = L === 'panel' && ui.expanded && yap.supports('fullscreen') ? `<button class="ib" data-fullscreen="1" title="Open full screen">${I.expand}</button>` : ''
    const nWait = sees(c) ? pending(c).length : 0
    // Keyboard: the waiting cards sit at the end of a long chat, past every
    // message's buttons. One Tab from the top jumps straight to them.
    const skip = nWait ? `<button class="skip" data-jump-waiting="1">Jump to ${nWait} waiting for you</button>` : ''
    $('.ch').innerHTML = `${skip}${back}
      <div class="ch-who">${chatAv(c, 34)}<span class="ch-t"><span class="ch-n"><b>${esc(c.kind === 'group' ? c.title : title(c))}</b>${chip(net(c))}</span><small>${presence(c)}</small></span></div>
      ${full}${c.draft ? '' : seesSwitch(c)}${peerSees(c)}`
  }

  // ───────────── messages ─────────────
  const RBAR = ['👍', '❤️', '😂', '🙌']
  // Beside the bubble, never over its text: a react button (its emoji row
  // opens above it) and reply.
  const hoverBar = (m) => `<div class="hover"><span class="hv-pick"><button class="hv-rx" title="React" aria-label="React">${I.smile}</button><span class="rxpick">${RBAR.map((e) => `<button data-rx="${e}" data-id="${esc(m.id)}" title="React ${e}" aria-label="React ${e}">${e}</button>`).join('')}</span></span><button class="hv-reply" data-reply="${esc(m.id)}" title="Reply" aria-label="Reply">${I.reply}</button></div>`
  function reactions(m) {
    const r = Object.entries(m.reactions || {}).filter(([, who]) => who?.length)
    if (!r.length) return ''
    return `<div class="rxs">${r.map(([e, who]) => `<button class="rx ${who.includes(ME()) ? 'mine' : ''}" data-rx="${esc(e)}" data-id="${esc(m.id)}" title="${esc(who.map((id) => (id === ME() ? 'You' : S.users[id]?.name)).join(', '))}">${esc(e)}${who.length > 1 ? `<span>${who.length}</span>` : ''}</button>`).join('')}</div>`
  }
  function quote(m) {
    if (!m.replyTo) return ''
    const q = (S.messages[m.chatId] || []).find((x) => x.id === m.replyTo)
    if (!q) return ''
    return `<div class="quote"><b>${esc(q.from === ME() ? 'You' : S.users[q.from]?.name)}</b>${esc(q.text || q.attachment?.title || '')}</div>`
  }
  function attachmentHTML(m) {
    const a = m.attachment || {}
    let icon
    if (a.type === 'event') {
      const [d] = String(a.subtitle || '').split(' ')
      icon = `<span class="at-date"><small>${esc(d)}</small><b>${esc((String(a.subtitle).match(/\d{1,2}:\d{2}/) || [''])[0])}</b></span>`
    } else if (a.type === 'file') icon = `<span class="at-ic file">${esc((String(a.title).split('.').pop() || 'FILE').slice(0, 4).toUpperCase())}</span>`
    else icon = `<span class="at-ic link">${I.link}</span>`
    const cta = a.type === 'event' ? 'Add to calendar' : a.type === 'file' ? 'Open' : 'Open link'
    // Where a link goes, always in view; only an https URL opens.
    const url = String(a.url || '')
    const safe = /^https:\/\//i.test(url)
    let where = ''
    if (url) { try { where = new URL(url).host.replace(/^www\./, '') } catch { where = url } }
    const sub = [a.subtitle, a.type === 'link' || !a.subtitle ? where : ''].filter(Boolean)
    const ctaHTML = safe
      ? `<button class="at-cta" data-url="${esc(url)}" title="${esc(`${cta}: ${url}`)}" aria-label="${esc(`${cta}: ${url}`)}"><span class="at-cta-ic">${a.type === 'link' ? I.out : I.chev}</span><span class="at-cta-t">${cta}</span></button>`
      : ''
    return `<div class="attach ${esc(a.type)}">${icon}<span class="at-b"><b title="${esc(a.title)}">${esc(a.title)}</b>${sub.map((x) => `<small${x === where ? ` class="at-dom" title="${esc(url)}"` : ''}>${esc(x)}</small>`).join('')}</span>${ctaHTML}</div>`
  }
  // Exactly what will be sent if you say yes. Everything here came from an
  // agent: escaped, and a URL is a link only when it's https.
  function payloadHTML(pl) {
    if (!pl || typeof pl !== 'object') return ''
    const sub = pl.subtitle ? `<small>${esc(pl.subtitle)}</small>` : ''
    if (pl.kind === 'text') return pl.text ? `<blockquote class="prop-pl pl-text" aria-label="Message that will be sent">${esc(pl.text)}</blockquote>` : ''
    if (pl.kind === 'link') {
      const url = String(pl.url || '')
      const link = !url ? '' : /^https:\/\//i.test(url) ? `<a class="pl-url" href="${esc(url)}" data-url="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(url)}</a>` : `<small class="pl-url">${esc(url)}</small>`
      return `<div class="prop-pl pl-card"><span class="at-ic link">${I.link}</span><span class="at-b"><b>${esc(pl.title)}</b>${sub}${link}</span></div>`
    }
    if (pl.kind === 'file') return `<div class="prop-pl pl-card"><span class="at-ic file">${esc((String(pl.title || '').split('.').pop() || 'FILE').slice(0, 4).toUpperCase())}</span><span class="at-b"><b>${esc(pl.title)}</b>${sub}</span></div>`
    if (pl.kind === 'event') return `<div class="prop-pl pl-card"><span class="at-ic ev">${I.cal}</span><span class="at-b"><b>${esc(pl.title)}</b>${sub}</span></div>`
    return ''
  }
  function proposalHTML(a, extra = '', eyebrow = '') {
    return `<div class="prop">${eyebrow}
      <div class="prop-t"><b>${esc(a.proposal.label)}</b>${a.proposal.detail ? `<small>${esc(a.proposal.detail)}</small>` : ''}</div>
      ${payloadHTML(a.proposal.payload)}
      <div class="prop-a"><button class="btn-dark" data-approve="${esc(a.id)}">${esc(a.proposal.action || 'Send')}</button><button class="btn-text" data-dismiss="${esc(a.id)}">Not now</button>${extra}</div>
    </div>`
  }
  function assistHTML(a) {
    const st = a.state
    const h = a.agents?.[0]?.harness
    const who = agentLabel(h)
    const word = wordOf(a)
    if (isSettled(a)) return `<div class="as settled"><button class="cb with-w" data-observe="${esc(a.id)}" title="${esc(markTip(a))}" aria-label="${esc(markTip(a))}">${mark(h, { state: 'idle', size: 14 })}<span class="as-w">${esc(word)}</span></button></div>`
    const mine = mark(h, { state: CHIBI_STATE[st] || 'idle', size: 26 })
    if (st === 'ready' && a.proposal) {
      // The card says who has it ready, so the mark beside it is never bare.
      const eyebrow = `<span class="prop-k"><b>${esc(word)}</b> · from ${esc(who)}</span>`
      return `<div class="as s-ready"><button class="cb" data-observe="${esc(a.id)}" title="${esc(markTip(a))}" aria-label="${esc(markTip(a))}">${mine}</button>${proposalHTML(a, `<button class="btn-text quiet" data-observe="${esc(a.id)}" title="What ${esc(who)} did"><span class="wide">What ${esc(who)} did</span><span class="narrow">Details</span></button>`, eyebrow)}</div>`
    }
    const theirs = st === 'talking' && a.agents?.[1] ? chibi(markOf(a.agents[1].harness), { state: 'talking', size: 26, turn: 1 }) : ''
    const detail = detailOf(a)
    return `<div class="as s-${esc(st)}">
      <button class="cb ${theirs ? 'pair' : ''}" data-observe="${esc(a.id)}" title="${esc(markTip(a))}" aria-label="${esc(markTip(a))}">${mine}${theirs}</button>
      <span class="as-line"><b class="as-w">${esc(word)}</b>${detail ? ` · ${esc(detail)}` : ''}${ACTIVE.includes(st) && st !== 'waiting' ? '<span class="ell"><i></i><i></i><i></i></span>' : ''}</span></div>`
  }
  function dayLabel(ts) {
    const d = new Date(ts)
    const days = Math.round((new Date(new Date().toDateString()) - new Date(d.toDateString())) / 86400000)
    return days === 0 ? 'Today' : days === 1 ? 'Yesterday' : d.toLocaleDateString(undefined, { weekday: 'long', day: days > 6 ? 'numeric' : undefined, month: days > 6 ? 'short' : undefined })
  }
  function renderMsgs(force) {
    const box = $('.msgs')
    const c = chat()
    if (!c || !box) return
    const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 90
    const list = S.messages[c.id] || []
    const group = c.kind === 'group'
    const canSee = sees(c)
    let html = ''
    let prev = null
    let lastDay = ''
    // System lines ("Bob's agents can now see this chat") sit between
    // messages but never count as one: not for grouping, not as the newest.
    const lastRealAt = list.findLastIndex((m) => !isSys(m))
    // Cards hang under a real message. One whose message is a notice, missing,
    // or not loaded goes at the bottom, so every "Ready" has a card you can see.
    const anchors = new Set(list.filter((m) => !isSys(m)).map((m) => m.id))
    const loose = canSee ? Object.values(S.assists).filter((a) => a.chatId === c.id && !anchors.has(a.msgId) && (isWaiting(a) || ACTIVE.includes(a.state))).sort((a, b) => (a.startedAt || 0) - (b.startedAt || 0)) : []
    list.forEach((m, i) => {
      const day = dayLabel(m.ts)
      if (day !== lastDay) { html += `<div class="day"><span>${esc(day)}</span></div>`; lastDay = day; prev = null }
      const fresh = !seen.has(m.id) && !ui.firstPaint
      seen.add(m.id)
      if (isSys(m)) { html += `<div class="sysline ${fresh ? 'enter' : ''}">${esc(m.text)}</div>`; prev = null; return }
      const mine = m.from === ME()
      const u = S.users[m.from]
      const cont = prev && prev.from === m.from && m.ts - prev.ts < 5 * 60000
      const body = m.kind === 'attachment' ? `<div class="bubble att">${quote(m)}${attachmentHTML(m)}</div>` : `<div class="bubble">${quote(m)}${esc(m.text)}</div>`
      html += `<div class="row ${mine ? 'mine' : 'them'} ${cont ? 'cont' : ''} ${fresh ? 'enter' : ''}" data-mid="${esc(m.id)}">
        ${!mine && group ? `<span class="row-av">${cont ? '' : av(u, 26)}</span>` : ''}
        <div class="bw">${!mine && group && !cont ? `<span class="who" style="--c:${esc(u?.color || '#888')}">${esc(u?.name)}</span>` : ''}${body}${reactions(m)}${hoverBar(m)}</div></div>`
      // Every assist on this message: each proposal waiting for you gets its
      // own card (two on one message are two cards, never one hiding the
      // other); besides those, the newest status line or mark.
      const all = canSee ? assistsFor(m.id) : []
      const ready = all.filter(isWaiting)
      // One mark per message: a proposal waiting for you is the mark; only
      // without one does the newest status (reading, drafting, read, sent) show.
      const latest = ready.length ? null : all.filter((x) => !isWaiting(x)).at(-1)
      // A finished assist leaves its quiet mark only under the newest message.
      const showLatest = latest && (!isSettled(latest) || i === lastRealAt || ui.observe === latest.id)
      const next = list[i + 1]
      const wait = unsent(m)
      if (!next || isSys(next) || next.from !== m.from || next.ts - m.ts > 5 * 60000 || m.assistedBy || ready.length || showLatest || wait) {
        const via = m.via && m.via !== 'yap' && !mine && c.transport === 'yap' ? ` · ${esc(netName(m.via))}` : ''
        // Sent while cut off: it waits on this computer until yapping is back.
        const out = wait ? ` · <span class="unsent" title="Not sent yet. It goes out when you’re back online.">sending…</span>` : ''
        html += `<div class="metarow ${mine ? 'mine' : ''} ${group && !mine ? 'ind' : ''}">${m.assistedBy ? `<button class="with" data-observe-msg="${esc(m.id)}" title="${esc(`Sent with ${agentLabel(m.assistedBy)}’s help. Tap to see what it did`)}">${mark(m.assistedBy, { state: 'idle', size: 11 })}sent with ${esc(agentLabel(m.assistedBy))}</button> · ` : ''}${helpers.time(m.ts)}${via}${out}</div>`
      }
      const parts = []
      if (showLatest) parts.push(assistHTML(latest))
      if (ready.length > 1) parts.push(`<p class="stack-k">${ready.length} waiting for you</p>`)
      for (const r of ready) parts.push(assistHTML(r))
      if (parts.length) html += `<div class="under ${mine ? 'mine' : ''} ${group && !mine ? 'ind' : ''}"><div class="unders">${parts.join('')}</div></div>`
      // "What it did" opens in the flow, right under its card, so it pushes
      // the newer messages down instead of covering them.
      const obs = all.find((x) => x.id === ui.observe)
      if (obs) html += `<div class="under-sh ${mine ? 'mine' : ''} ${group && !mine ? 'ind' : ''}">${sheetHTML(obs, { inline: true })}</div>`
      prev = m
    })
    if (loose.length) {
      const ready = loose.filter(isWaiting)
      const parts = loose.filter((x) => !isWaiting(x)).slice(-1).map(assistHTML)
      if (ready.length > 1) parts.push(`<p class="stack-k">${ready.length} waiting for you</p>`)
      for (const r of ready) parts.push(assistHTML(r))
      html += `<div class="under loose"><div class="unders">${parts.join('')}</div></div>`
      const obs = loose.find((x) => x.id === ui.observe)
      if (obs) html += `<div class="under-sh">${sheetHTML(obs, { inline: true })}</div>`
    }
    for (const id of helpers.isTyping(S, c.id)) {
      html += `<div class="row them typing">${group ? `<span class="row-av">${av(S.users[id], 26)}</span>` : ''}<div class="bw"><div class="bubble dots"><i></i><i></i><i></i></div></div></div>`
    }
    if (!list.length) html += `<p class="empty">Say hello to ${esc(title(c))}${net(c) ? ` on ${esc(netName(net(c)))}` : ''}.</p>`
    box.innerHTML = `<div class="msgs-in">${html}</div>`
    if (force || atBottom || ui.firstPaint) box.scrollTop = box.scrollHeight
  }

  // ───────────── composer ─────────────
  function renderFoot() {
    const c = chat()
    if (!c) return
    const n = net(c)
    const note = String((n && S.bridges?.[n]?.note) || '').replace(/^Their agent can't join you on [^.]+\./, "Their agent can't join you there.")
    $('.bridge-line').innerHTML = n ? `<span class="net-ink-${esc(n)}">${netGlyph(n, 11)}</span><span>Sent through ${esc(netName(n))}. ${esc(note)}</span>` : ''
    $('.bridge-line').hidden = !n
    const r = ui.replyTo && (S.messages[c.id] || []).find((m) => m.id === ui.replyTo)
    $('.replying').innerHTML = r ? `<div class="rp"><span>Replying to <b>${esc(r.from === ME() ? 'yourself' : S.users[r.from]?.name)}</b> ${esc(r.text || r.attachment?.title || '')}</span><button type="button" data-cancel-reply="1" title="Cancel">${I.close}</button></div>` : ''
    const input = $('.composer textarea')
    input.placeholder = `Message ${c.kind === 'group' ? c.title : title(c)}${n ? ` on ${netName(n)}` : ''}`
    $('.composer').className = `composer ${n ? `bridged net-c-${n}` : ''}`
  }

  // ───────────── what it did ─────────────
  // What an agent did, as a short list of steps. The agent's own log when it
  // kept one; otherwise what the assist itself says happened.
  function stepsOf(a, who) {
    const theirs = peerAgent(a) || 'Their agent'
    if (a.log?.length) return a.log.map((l) => ({ text: l.text, at: l.at, who: l.who === 'them' ? theirs : '' }))
    const msg = (S.messages[a.chatId] || []).find((m) => m.id === a.msgId)
    const whose = !msg ? 'the chat' : msg.from === ME() ? 'your message' : `${String(S.users[msg.from]?.name || 'their').split(/\s+/)[0]}’s message`
    const steps = [{ text: a.state === 'reading' ? `Reading ${whose}` : `Read ${whose}`, at: a.startedAt }]
    const label = a.proposal?.label
    if (a.state === 'ready' && label) steps.push({ text: `Suggested: ${label}` }, { text: 'Waiting for you to say Send or Not now' })
    else if (a.state === 'dismissed') steps.push({ text: 'Suggested something to send' }, { text: 'You chose Not now, so nothing was sent' })
    else if (a.state === 'done' && a.sentMsgId) steps.push({ text: 'Suggested something to send' }, { text: 'You said Send, so it went out as your message', at: (S.messages[a.chatId] || []).find((m) => m.id === a.sentMsgId)?.ts })
    else if (a.state === 'done') steps.push({ text: a.line && a.line !== 'Sent' ? a.line : 'Done' })
    else if (a.line && a.state !== 'reading') steps.push({ text: a.line })
    return steps
  }
  function sheetHTML(a, { inline = false } = {}) {
    const h = a.agents?.[0]?.harness
    const who = agentLabel(h)
    const live = ACTIVE.includes(a.state)
    const two = (a.agents?.length || 0) > 1
    const chibis = (a.agents?.length ? a.agents : [{ harness: h }]).map((g, i) => chibi(markOf(g.harness), { state: a.state === 'talking' ? 'talking' : i ? 'idle' : CHIBI_STATE[a.state], size: 22, turn: i })).join('')
    const msg = (S.messages[a.chatId] || []).find((m) => m.id === a.msgId)
    const c = chat(a.chatId)
    const k = `What ${who}${two ? ` and ${peerAgent(a)}` : ''} ${live ? (two ? 'are doing' : 'is doing') : 'did'}`
    const rows = stepsOf(a, who).map((l) => `<li><span class="tl-dot ${l.who ? 'them' : ''}"></span><p>${l.who ? `<b>${esc(l.who)}:</b> ` : ''}${esc(l.text)}</p><time>${l.at ? helpers.time(l.at) : ''}</time></li>`).join('')
    return `<div class="sh ${inline ? 'inline' : ''}" role="${inline ? 'region' : 'dialog'}" aria-label="${esc(k)}">
      <div class="sh-head"><span class="sh-cbs">${chibis}</span><b class="sh-k">${esc(k)}${c && layout() === 'compact' ? ` · ${esc(title(c))}` : ''}</b><button class="ib sh-x" data-close-sheet="1" title="Close" aria-label="Close">${I.close}</button></div>
      ${msg ? `<p class="sh-re">${msg.from === ME() ? 'Your' : `${esc(String(S.users[msg.from]?.name || 'Their').split(/\s+/)[0])}’s`} message: “${esc(msg.text || msg.attachment?.title)}”</p>` : ''}
      <ol class="tl">${rows}${live ? '<li class="live"><span class="tl-dot"></span><p><span class="ell"><i></i><i></i><i></i></span></p><time></time></li>' : ''}</ol>
      ${a.state === 'ready' && a.proposal && !inline ? `<div class="sh-prop">${proposalHTML(a)}</div>` : ''}
      <p class="sh-foot">Only you see this. Agents work here, never in the chat.</p>
    </div>`
  }
  // Inline under its message when that message is on screen; otherwise (no
  // message, or its chat isn't open) the bottom sheet as before.
  function renderSheet({ msgs = true } = {}) {
    const el = $('.sheet')
    const a = ui.observe && S.assists[ui.observe]
    const was = !!$('.msgs .sh.inline')
    if (msgs && layout() !== 'compact') renderMsgs()
    const inline = !!(a && $('.msgs .sh.inline'))
    const overlay = !!a && !inline
    el.classList.toggle('open', overlay)
    el.setAttribute('aria-hidden', String(!overlay))
    $('.scrim').classList.toggle('open', overlay || !!ui.link)
    el.innerHTML = overlay ? sheetHTML(a) : ''
    if (inline && !was) $('.msgs .sh.inline').scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }

  // ───────────── + menu and bridge linking ─────────────
  function bridgeStatus(n) {
    const b = S.bridges?.[n] || {}
    const st = b.status || (b.linked ? 'linked' : 'unlinked')
    return { st, account: b.account }
  }
  function renderMenu() {
    const el = $('.menu')
    el.hidden = !ui.menu
    if (!ui.menu) { ui.menuPick = false; return }
    const ppl = people({ all: true })
    // New message…: everyone you can text. One you already talk to opens
    // that chat; anyone else starts one.
    if (ui.menuPick) {
      el.innerHTML = `<div class="mn-head"><button class="ib" data-pick="0" title="Back" aria-label="Back">${I.back}</button><b>New message</b></div>
        ${ppl.length ? `<div class="mn-people pick">${ppl.map((u) => `<button class="mn-row" data-dm="${esc(u.id)}">${av(u, 30)}<span class="mn-b"><b>${esc(u.name || u.email || 'Someone')}</b><small>${dmWith(u.id) ? 'Open your chat' : 'Start a chat'}</small></span>${I.chev}</button>`).join('')}</div>`
          : `<p class="mn-empty">Nobody you know is on yapping yet. Invite someone and they’ll show up here.</p>`}
        <button class="mn-row" data-invite="1"><span class="mn-ic mn-inv">${I.link}</span><span class="mn-b"><b>Invite someone</b><small>Get a link for a friend to join you</small></span>${I.chev}</button>
        ${ui.invite ? `<div class="mn-invite">${inviteHTML()}</div>` : ''}`
      return
    }
    const wa = bridgeStatus('whatsapp')
    const sl = bridgeStatus('slack')
    el.innerHTML = `<button class="mn-row" data-pick="1"><span class="mn-ic mn-new">${I.people}</span><span class="mn-b"><b>New message…</b><small>${ppl.length ? 'Choose someone you know' : 'No one here yet: invite someone'}</small></span>${I.chev}</button>
      <button class="mn-row" data-invite="1"><span class="mn-ic mn-inv">${I.link}</span><span class="mn-b"><b>Invite someone</b><small>Get a link for a friend to join you</small></span>${I.chev}</button>
      ${ui.invite ? `<div class="mn-invite">${inviteHTML()}</div>` : ''}
      <div class="mn-k mn-sep">Bring in your other chats</div>
      <button class="mn-row" data-link="whatsapp"><span class="mn-ic net-bg-whatsapp">${netGlyph('whatsapp', 15)}</span><span class="mn-b"><b>${wa.st === 'linked' ? 'WhatsApp' : 'Connect WhatsApp'}</b><small>${wa.st === 'linked' ? `Connected${wa.account ? ` · ${esc(wa.account)}` : ''}` : wa.st === 'linking' ? 'Waiting for your phone' : 'Scan a code with your phone'}</small></span>${wa.st === 'linked' ? `<span class="mn-ok">${I.check}</span>` : I.chev}</button>
      <button class="mn-row" ${sl.st === 'linked' ? '' : 'data-link="slack"'}><span class="mn-ic net-bg-slack">${netGlyph('slack', 14)}</span><span class="mn-b"><b>${sl.st === 'linked' ? 'Slack' : 'Connect Slack'}</b><small>${sl.st === 'linked' ? 'Connected' : 'Your workspace DMs'}</small></span>${sl.st === 'linked' ? `<span class="mn-ok">${I.check}</span>` : I.chev}</button>
      <div class="mn-foot">${mark(HOST(), { state: 'sleeping', size: 13 })}<span>Your agents only see chats you switch on.</span></div>`
  }
  function renderLink() {
    const el = $('.linkv')
    const L = ui.link
    el.hidden = !L
    $('.scrim').classList.toggle('open', !!L || $('.sheet').classList.contains('open'))
    if (!L) { el.innerHTML = ''; return }
    const n = L.network
    const nm = netName(n)
    let body = ''
    if (L.phase === 'loading') body = `<div class="lk-wait"><span class="ell"><i></i><i></i><i></i></span><p>Getting a code…</p></div>`
    else if (L.phase === 'qr') {
      const expired = L.expiresAt && Date.now() > L.expiresAt
      body = `<div class="lk-grid">
        <div class="lk-qr ${expired ? 'expired' : ''}">${qrSVG(L.qr, { size: 184 })}${expired ? `<button class="btn-dark lk-re" data-link="${esc(n)}">Get a new code</button>` : ''}</div>
        <ol class="lk-steps"><li>Open ${esc(nm)} on your phone</li><li>Tap <b>Settings</b>, then <b>Linked devices</b></li><li>Tap <b>Link a device</b> and point your phone at this code</li></ol>
      </div>
      <p class="lk-status"><span class="ell"><i></i><i></i><i></i></span>Waiting for your phone</p>`
    } else if (L.phase === 'linked') {
      body = `<div class="lk-done"><span class="lk-ok net-bg-${esc(n)}">${I.check}</span><p><b>${esc(nm)} is connected</b>${L.account ? `<small>${esc(L.account)}</small>` : ''}</p><p class="dim">Your ${esc(nm)} chats will appear in the list, labelled ${esc(nm)}.</p><button class="btn-dark" data-close-link="1">Done</button></div>`
    } else if (L.phase === 'error') {
      const notYet = /not_set_up|not_implemented|unknown|not set up/i.test(`${L.code} ${L.error}`)
      body = `<div class="lk-done"><p><b>${notYet ? `${esc(nm)} linking isn’t set up yet` : `Couldn’t get a code`}</b></p><p class="dim">${notYet ? `Your yapping app on this computer doesn’t do ${esc(nm)} yet. It’s coming in the next update; nothing to do for now.` : esc(L.error || 'Something went wrong.')}</p><div class="lk-a">${notYet ? '' : `<button class="btn-dark" data-link="${esc(n)}">Try again</button>`}<button class="btn-text" data-close-link="1">Close</button></div></div>`
    }
    el.innerHTML = `<div class="lk" role="dialog" aria-label="Connect ${esc(nm)}">
      <div class="lk-head"><span class="mn-ic net-bg-${esc(n)}">${netGlyph(n, 15)}</span><b>Connect ${esc(nm)}</b><button class="ib" data-close-link="1" title="Close">${I.close}</button></div>
      ${body}
      ${n === 'whatsapp' && (L.phase === 'qr' || L.phase === 'loading') ? `<p class="lk-warn">${I.warn}<span>yapping links as an unofficial WhatsApp client. WhatsApp’s terms don’t allow that, and accounts can be banned.</span></p>` : ''}
    </div>`
  }
  let linkPoll
  async function startLink(network) {
    ui.menu = false
    ui.link = { network, phase: 'loading' }
    renderMenu(); renderLink()
    clearInterval(linkPoll)
    try {
      const r = await yap.call('bridge', { op: 'link', network })
      if (!ui.link) return
      if (r?.status === 'linked') ui.link = { network, phase: 'linked', account: r.account }
      else if (!r?.qr) throw Object.assign(new Error(r?.message || 'not set up'), { code: r?.code || 'not_set_up' })
      else ui.link = { network, phase: 'qr', qr: r.qr, expiresAt: r.expiresAt }
    } catch (e) {
      if (ui.link) ui.link = { network, phase: 'error', error: e.message, code: e.code }
    }
    renderLink()
    if (ui.link?.phase === 'qr') {
      linkPoll = setInterval(async () => {
        if (ui.link?.phase !== 'qr') return clearInterval(linkPoll)
        try {
          const s = await yap.call('bridge', { op: 'status', network })
          if (s?.status === 'linked') linkDone(network, s.account)
        } catch {}
        if (ui.link?.phase === 'qr' && ui.link.expiresAt && Date.now() > ui.link.expiresAt) renderLink()
      }, 2000)
    }
  }
  function linkDone(network, account) {
    if (ui.link?.network !== network || ui.link.phase === 'linked') return
    clearInterval(linkPoll)
    ui.link = { network, phase: 'linked', account }
    renderLink()
  }

  // ───────────── compact card (inline) ─────────────
  function renderCompact() {
    const el = $('.compact')
    const props = S.chats.flatMap((c) => pending(c).map((a) => ({ a, c })))
    const unreadChats = ordered().filter((c) => unread(c) > 0)
    const total = unreadChats.reduce((n, c) => n + unread(c), 0)
    const bits = [offline() ? 'Offline' : '', total ? `${total} unread` : 'No unread', props.length ? `${props.length} waiting for you` : ''].filter(Boolean)
    const shown = unreadChats.slice(0, 4)
    const rest = unreadChats.length - shown.length
    const recent = !unreadChats.length ? ordered().slice(0, 3) : []
    const a = ui.observe && S.assists[ui.observe]
    if (a) { el.innerHTML = sheetHTML(a); return }
    el.innerHTML = `<header class="cp-h"><span class="cp-t"><b>Chats</b><small>${esc(bits.join(' · '))}</small></span><button class="ib" data-open-all="1" title="${yap.supports('fullscreen') ? 'Open full screen' : 'Open'}">${I.expand}</button></header>
      ${props.map(({ a, c }) => `<div class="cp-prop">
        <button class="cb" data-observe="${esc(a.id)}" title="What ${esc(agentLabel(a.agents?.[0]?.harness))} did">${mark(a.agents?.[0]?.harness, { state: 'ready', size: 24 })}</button>
        <div class="cp-pb"><button class="cp-who" data-chat="${esc(c.id)}">${esc(c.kind === 'group' ? c.title : title(c))}${chip(net(c))}</button>${proposalHTML(a, '', `<span class="prop-k"><b>Ready</b> · from ${esc(agentLabel(a.agents?.[0]?.harness))}</span>`)}</div></div>`).join('')}
      ${shown.length ? `<div class="cp-rows">${shown.map((c) => rowHTML(c, { compact: true })).join('')}${rest > 0 ? `<button class="cp-more" data-open-all="1">${rest} more</button>` : ''}</div>` : ''}
      ${recent.length ? `<p class="cp-k">Recent</p><div class="cp-rows">${recent.map((c) => rowHTML(c, { compact: true })).join('')}</div>` : ''}`
  }

  // ───────────── render ─────────────
  function $(s) { return root.querySelector(s) }
  function renderAll(force) {
    applyTheme()
    const L = layout()
    root.dataset.layout = L
    root.dataset.view = L === 'full' ? 'both' : L === 'compact' ? 'compact' : ui.view
    // A chat opened in place inside an inline card: give it a fixed height
    // (within the host's limit) so the card grows instead of the page.
    const inplace = ui.expanded && yap.host.displayMode === 'inline'
    const cap = yap.host.containerDimensions?.maxHeight || yap.host.containerDimensions?.height
    root.classList.toggle('inplace', inplace)
    root.style.height = inplace ? `${Math.min(560, cap || 560)}px` : ''
    if (L === 'compact') { renderCompact(); renderOffline(); return }
    if (!ui.cur || !chat()) {
      // A draft DM became a real one (first message sent): stay on it.
      const real = ui.draftWith && dmWith(ui.draftWith)
      if (real) { ui.cur = real.id; ui.draftWith = null } else ui.cur = (ordered()[0] || {}).id
    }
    renderList()
    const has = !!chat()
    root.classList.toggle('nochat', !has)
    if (has) { renderHead(); renderMsgs(force); renderFoot() } else {
      $('.ch').innerHTML = ''
      $('.msgs').innerHTML = `<div class="msgs-in"><p class="empty">${S.chats.length ? 'Pick a chat.' : people().length ? 'Pick someone on the left to start a chat.' : 'No chats yet.'}</p></div>`
      if (ui.view === 'chat') ui.view = 'list'
    }
    renderSheet({ msgs: false }); renderMenu(); renderLink(); renderOffline()
  }

  async function open(id, { expand = true } = {}) {
    if (!chat(id)) return
    const changed = id !== ui.cur
    ui.cur = id
    ui.view = 'chat'
    if (changed) { ui.replyTo = null; ui.observe = null }
    if (layout() === 'compact' && expand) {
      const got = await yap.requestDisplayMode('fullscreen')
      if (got !== 'fullscreen') ui.expanded = true
    }
    const c = chat(id)
    if (!c.draft && c.unread?.[ME()]) { c.unread = { ...c.unread, [ME()]: 0 }; yap.call('mark_read', { chat: id }).catch(() => {}) }
    renderAll(true)
    if (layout() !== 'compact' && matchMedia('(hover: hover)').matches) $('.composer textarea')?.focus({ preventScroll: true })
  }

  // ───────────── events from the backend ─────────────
  let readTimer
  yap.subscribe((state, ev) => {
    S = state
    if (!ev) return
    if (ev.type === 'snapshot') return renderAll()
    if (ev.type === 'message' && ev.message.chatId === ui.cur && ev.message.from !== ME() && chatOpen(ui.cur)) {
      clearTimeout(readTimer)
      readTimer = setTimeout(() => yap.call('mark_read', { chat: ui.cur }).catch(() => {}), 400)
    }
    if (ev.type === 'assist') {
      const a = ev.assist
      if ((a.state === 'done' || a.state === 'dismissed') && !settledAt[a.id]) settledAt[a.id] = Date.now()
      if (ui.observeFollow && a.chatId === ui.cur) ui.observe = a.id
      if (a.state === 'ready' && params.get('approve') === '1') setTimeout(() => yap.call('approve', { id: a.id }), 1200)
    }
    if (ev.type === 'bridge' && ev.status === 'linked') linkDone(ev.network, ev.account)
    if (ev.type === 'offline' || ev.type === 'online') { ui.notice = ev.type === 'offline' ? ev.message : null; renderNotice() }
    renderAll(ev.type === 'message' && ev.message.from === ME())
  })
  yap.onHost(() => renderAll())
  addEventListener('resize', () => renderAll())
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => renderAll())

  const OFFLINE = 'Offline — can’t reach yapping. What you send now goes out when you’re back.'
  function renderOffline() {
    for (const el of root.querySelectorAll('.offline')) {
      el.hidden = !offline()
      el.textContent = offline() ? OFFLINE : ''
    }
  }
  function renderNotice() {
    const el = $('.notice')
    el.hidden = !ui.notice
    el.textContent = ui.notice || ''
  }
  function flash(msg) {
    ui.notice = msg
    renderNotice()
    setTimeout(() => { if (ui.notice === msg) { ui.notice = null; renderNotice() } }, 5000)
  }
  const act = (p) => p.catch((e) => flash(e.message))

  // ───────────── starting a chat ─────────────
  // Contacts the node knows about land in state.users; ask for a fresh list
  // when it matters (hosts without yap_contacts just keep what state has).
  let contactsAt = 0
  function refreshContacts() {
    if (Date.now() - contactsAt < 15000) return
    contactsAt = Date.now()
    yap.call('contacts').then((list) => {
      const arr = Array.isArray(list) ? list : Array.isArray(list?.items) ? list.items : []
      let changed = false
      for (const u of arr) {
        const v = u?.user?.id ? u.user : u
        if (!v?.id) continue
        if (!S.users[v.id]) changed = true
        S.users[v.id] = { ...(S.users[v.id] || {}), ...v }
      }
      if (changed) { renderList(); renderMenu() }
    }).catch(() => {})
  }
  async function startDM(id) {
    ui.menu = false
    ui.searching = false; ui.query = ''; $('.l-search').value = ''
    renderMenu()
    const have = dmWith(id)
    if (have) return open(have.id)
    try {
      const r = await yap.call('create_chat', { members: [id] })
      const c = r?.chat || r
      if (!c?.id) throw new Error('No chat came back')
      if (!chat(c.id)) reduce(S, { type: 'chat_update', chatId: c.id, chat: c })
      return open(c.id)
    } catch (e) {
      // Chat hosts without yap_create_chat: open a draft; the first message
      // (send to the person's id) makes the real DM.
      if (yap.kind !== 'mcp-app') return flash(e.message)
      const u = S.users[id]
      const draft = { id: `draft:${id}`, kind: 'dm', title: u?.name || 'Chat', transport: 'yap', members: [ME(), id], draft: true, draftWith: id, sees: {}, unread: {} }
      if (!chat(draft.id)) reduce(S, { type: 'chat_update', chatId: draft.id, chat: draft })
      return open(draft.id)
    }
  }
  async function makeInvite() {
    ui.invite = { phase: 'loading' }
    renderList(); renderMenu()
    try {
      const r = await yap.call('invite')
      if (!r?.url) throw new Error('No link came back')
      ui.invite = { phase: 'ready', url: r.url }
    } catch (e) {
      ui.invite = { phase: 'error', error: e.message }
    }
    renderList(); renderMenu()
  }

  // Assists already settled when we arrived show as quiet marks.
  for (const a of Object.values(S.assists)) if (a.state === 'done' || a.state === 'dismissed') settledAt[a.id] = 1
  if (ui.observeFollow) {
    const latest = Object.values(S.assists).filter((a) => !ui.cur || a.chatId === ui.cur).sort((a, b) => b.startedAt - a.startedAt)[0]
    if (latest) ui.observe = latest.id
  }
  renderAll(true)
  ui.firstPaint = false
  if (!S.chats.length) refreshContacts()
  if (params.get('link')) startLink(params.get('link'))
  setInterval(() => {
    const settling = Object.values(S.assists).some((a) => settledAt[a.id] > 1 && Date.now() - settledAt[a.id] < 7500)
    if ((Object.keys(S.typing || {}).length || settling) && layout() !== 'compact') renderMsgs()
  }, 1000)

  // ───────────── interactions ─────────────
  const form = $('.composer')
  const input = $('.composer textarea')
  const autosize = () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 120) + 'px' }
  form.addEventListener('submit', (e) => {
    e.preventDefault()
    const text = input.value
    if (!text.trim() || !ui.cur) return
    input.value = ''
    autosize()
    const replyTo = ui.replyTo || undefined
    ui.replyTo = null
    renderFoot()
    const c = chat()
    if (c?.draft) {
      // Sending to the person starts the DM; the chat_update swaps the draft out.
      ui.draftWith = c.draftWith
      return act(yap.call('send', { chat: c.draftWith, text }))
    }
    act(yap.call('send', { chat: ui.cur, text, replyTo }))
  })
  let lastTyping = 0
  input.addEventListener('input', () => {
    autosize()
    if (yap.supports('typing') && !chat()?.draft && Date.now() - lastTyping > 2500) { lastTyping = Date.now(); yap.call('typing', { chat: ui.cur }).catch(() => {}) }
  })
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit() }
  })
  $('.l-search').addEventListener('input', (e) => { ui.query = e.target.value; renderList() })
  $('.l-search').addEventListener('keydown', (e) => { if (e.key === 'Escape') { ui.searching = false; ui.query = ''; e.target.value = ''; renderList() } })

  root.addEventListener('click', (e) => {
    const t = e.target.closest('button, a[data-url], [data-chat]')
    if (!t) {
      if (ui.menu && !e.target.closest('.menu')) { ui.menu = false; renderMenu() }
      return
    }
    const d = t.dataset
    if (ui.menu && !t.closest('.menu') && !d.menu) { ui.menu = false; renderMenu() }
    if (d.chat) return open(d.chat)
    if (d.dm) return startDM(d.dm)
    if (d.invite) return makeInvite()
    if (d.copy) {
      navigator.clipboard?.writeText(d.copy).then(() => { t.textContent = 'Copied' }, () => {
        const code = t.parentElement?.querySelector('code')
        if (code) getSelection()?.selectAllChildren(code)
      })
      return
    }
    if (d.back) { ui.view = 'list'; ui.observe = null; if (ui.expanded && yap.host.displayMode === 'inline') ui.expanded = false; return renderAll() }
    if (d.openAll) {
      return yap.requestDisplayMode('fullscreen').then((m) => {
        if (m !== 'fullscreen') { ui.expanded = true; ui.view = 'list' }
        renderAll()
      })
    }
    if (d.fullscreen) return yap.requestDisplayMode('fullscreen').then(() => renderAll())
    if (d.rx) return act(yap.call('react', { chat: ui.cur, msgId: d.id, emoji: d.rx }))
    if (d.reply) { ui.replyTo = d.reply; renderFoot(); input.focus(); return }
    if (d.cancelReply) { ui.replyTo = null; return renderFoot() }
    if (d.sees) return act(yap.call('set_sees', { chat: ui.cur, on: d.sees === '1' }))
    if (d.jumpWaiting) {
      const b = $('.msgs .as.s-ready [data-approve]')
      if (b) { b.closest('.as').scrollIntoView({ block: 'nearest' }); b.focus() }
      return
    }
    if (d.approve) return act(yap.call('approve', { id: d.approve }))
    if (d.dismiss) return act(yap.call('dismiss', { id: d.dismiss }))
    if (d.observe) { ui.observeFollow = false; ui.observe = ui.observe === d.observe ? null : d.observe; return layout() === 'compact' ? renderCompact() : renderSheet() }
    if (d.observeMsg) {
      const a = Object.values(S.assists).find((x) => x.sentMsgId === d.observeMsg) || Object.values(S.assists).find((x) => x.msgId === d.observeMsg && x.state === 'done')
      const near = a || Object.values(S.assists).filter((x) => x.chatId === ui.cur && x.state === 'done').sort((x, y) => y.startedAt - x.startedAt)[0]
      if (near) { ui.observe = near.id; renderSheet() }
      return
    }
    if (d.closeSheet) { ui.observeFollow = false; ui.observe = null; return layout() === 'compact' ? renderCompact() : renderSheet() }
    if (d.menu) { ui.menu = !ui.menu; ui.menuPick = false; if (ui.menu) refreshContacts(); return renderMenu() }
    if (d.pick) { ui.menuPick = d.pick === '1'; renderMenu(); ($('.menu .mn-people .mn-row') || $('.menu .mn-row'))?.focus(); return }
    if (d.search) { ui.searching = !ui.searching; if (ui.searching) refreshContacts(); renderList(); if (ui.searching) $('.l-search').focus(); else { ui.query = ''; $('.l-search').value = ''; renderList() } return }
    if (d.link) return startLink(d.link)
    if (d.pitchX) {
      ui.pitchGone = true
      try { localStorage.setItem(PITCH_KEY, '1') } catch {}
      $('.l-pitch').hidden = true
      return $('.l-head [data-menu]')?.focus()
    }
    if (d.closeLink) { clearInterval(linkPoll); ui.link = null; return renderLink() }
    if (d.url) { e.preventDefault(); return yap.openLink ? yap.openLink(d.url) : window.open(d.url, '_blank', 'noopener') }
  })
  root.querySelector('.scrim').addEventListener('click', () => {
    ui.observe = null; ui.observeFollow = false
    if (ui.link && ui.link.phase !== 'qr') { clearInterval(linkPoll); ui.link = null }
    renderSheet(); renderLink()
  })
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return
    if (ui.link) { clearInterval(linkPoll); ui.link = null; renderLink() } else if (ui.observe) { ui.observe = null; ui.observeFollow = false; layout() === 'compact' ? renderCompact() : renderSheet() } else if (ui.menu) { ui.menu = false; renderMenu() }
  })

  return { ui, renderAll, open }
}

// Before the sidebar can load: signed out, or yapping isn't answering.
// main.js shows this while the adapter keeps retrying.
export function gateHTML(err = {}, { fatal = false } = {}) {
  const msg = String(err.message || err || '')
  const data = err.data || {}
  const signedOut = err.code === 'not_signed_in' || /not signed in/i.test(msg)
  const url = data.url || (msg.match(/https?:\/\/[^\s"'<>]+/) || [''])[0].replace(/[.,;:)]+$/, '')
  let code = data.userCode || ''
  if (!code && url) { try { code = new URL(url).searchParams.get('code') || '' } catch {} }
  const waiting = (t) => `<p class="gate-wait"><span class="ell"><i></i><i></i><i></i></span>${t}</p>`
  const lede = '<p class="gate-lede">Text people beside your agent. It only reads chats you switch on, and sends nothing without you.</p>'
  const ag = /codex|chatgpt|openai/i.test(params.get('agent') || window.__YAP__?.agent || '') ? 'codex' : 'claude'
  let body
  if (signedOut && url) {
    body = `${lede}
      <button class="btn-dark gate-btn" data-gate-open="${esc(url)}">Link this computer</button>
      ${code ? `<div class="gate-code"><small>Check the page shows this code</small><b>${esc(code)}</b></div>` : ''}
      <p class="gate-hint">Opens yapping in your browser. Sign in, check the code matches, and approve the link. This screen moves on by itself.</p>
      ${waiting('Waiting for you to link this computer')}`
  } else if (signedOut) {
    body = `${lede}<h2 class="gate-h">Can’t reach the yapping server</h2><p class="gate-hint">This computer isn’t signed in yet, and signing in needs the internet. Check your connection.</p>${waiting('Trying again')}`
  } else if (!fatal) {
    body = `<h2 class="gate-h">yapping isn’t running on this computer</h2>
      <p class="gate-hint">Start it in Terminal, and it will keep running whenever you log in:</p>
      <div class="gate-cmd"><code>yap service install</code><button class="btn-text" data-gate-copy="yap service install">Copy</button></div>
      <p class="gate-hint dim">${/asleep/i.test(msg) ? 'If it is running, this computer may be asleep or offline.' : 'Already running? It may be starting up.'}</p>
      ${waiting('Trying again')}`
  } else {
    body = `<h2 class="gate-h">Something went wrong</h2><p class="gate-hint">${esc(msg || 'yapping couldn’t start.')}</p><p class="gate-hint dim">Close and reopen this panel to try again.</p>`
  }
  return `<div class="gate"><div class="gate-in">
    <div class="gate-mark">${chibi(ag, { state: signedOut ? 'idle' : 'sleeping', size: 40 })}</div>
    <h1 class="gate-t">yapping</h1>
    ${body}
  </div></div>`
}

// The static skeleton; render functions fill its parts.
export const SKELETON = `
<nav class="list" aria-label="Chats">
  <header class="l-head"><b class="l-title">Chats</b><span class="l-brand">yapping</span>
    <button class="ib" data-search="1" title="Search chats and people" aria-label="Search chats and people">${I.search}</button>
    <button class="ib" data-menu="1" title="New chat" aria-label="New chat">${I.plus}</button>
  </header>
  <p class="offline" role="status" hidden></p>
  <p class="l-pitch" hidden><span>Text people beside your agent. Your agents only read chats you switch on, and nothing is sent without you.</span><button class="ib l-pitch-x" data-pitch-x="1" title="Got it, hide this" aria-label="Hide this note">${I.close}</button></p>
  <input class="l-search" placeholder="Search chats and people" autocomplete="off" aria-label="Search chats and people">
  <div class="rows"></div>
  <div class="menu" hidden></div>
</nav>
<section class="chat" aria-label="Conversation">
  <header class="ch"></header>
  <p class="offline" role="status" hidden></p>
  <div class="msgs"></div>
  <div class="foot">
    <div class="bridge-line" hidden></div>
    <div class="replying"></div>
    <form class="composer" autocomplete="off">
      <textarea rows="1" placeholder="Message" aria-label="Message"></textarea>
      <button type="submit" class="send" title="Send">${I.send}</button>
    </form>
  </div>
</section>
<div class="compact"></div>
<div class="scrim"></div>
<aside class="sheet" aria-hidden="true"></aside>
<div class="linkv" hidden></div>
<div class="notice" role="status" hidden></div>
`
