// The yapping sidebar: people text people; your agent shows up only as a
// chibi mark under a message it's handling. One render path for every host;
// the layout (compact card, panel, fullscreen) follows the space we're given.
import { helpers } from '../../shared/sim.js'
import { chibi } from '../../shared/chibi.js'
import { NETWORKS, netGlyph, I } from './icons.js'
import { qrSVG } from './qr.js'
import { bridgeUnavailable, probeBridge } from './bridge-gate.js'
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
    canBridge: false, // can this host link WhatsApp/Slack? (bridge-gate.js; hidden until known)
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
  const agentLabel = (h) => (!h || markOf(h) === markOf(HOST()) ? HOST_NAME() : NAMES[h] || S.harnesses?.[h]?.name || h)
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
  const lastTs = (c) => helpers.lastMessage(S, c.id)?.ts || 0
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
  const lineOf = (a) => (a.state === 'dismissed' ? 'You chose Not now' : a.state === 'reading' ? `${agentLabel(a.agents?.[0]?.harness)} is reading` : a.line || '')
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
    if (h < 500 && !ui.expanded) return 'compact'
    return w >= 760 ? 'full' : 'panel'
  }

  // Room for what the host draws over us. Phone apps (Claude on Android,
  // iOS) float a close button and title at the top and their own composer at
  // the bottom over a fullscreen app; they should report it as safeAreaInsets.
  // If a phone host reports nothing, leave room for those controls anyway.
  const PHONE_CHROME = { top: 120, bottom: 145 }
  function applyInsets() {
    const de = document.documentElement
    const sa = yap.host.safeAreaInsets || {}
    const phone = yap.host.platform === 'mobile' || matchMedia('(pointer: coarse)').matches
    const overlaid = yap.kind === 'mcp-app' && yap.host.displayMode === 'fullscreen' && phone
    const told = (sa.top || 0) + (sa.bottom || 0) > 0
    const top = told ? sa.top || 0 : overlaid ? PHONE_CHROME.top : 0
    const bottom = told ? sa.bottom || 0 : overlaid ? PHONE_CHROME.bottom : 0
    de.style.setProperty('--sa-t', `${top}px`)
    de.style.setProperty('--sa-b', `${bottom}px`)
    de.style.setProperty('--sa-l', `${sa.left || 0}px`)
    de.style.setProperty('--sa-r', `${sa.right || 0}px`)
  }

  function applyTheme() {
    applyInsets()
    const de = document.documentElement
    const t = params.get('theme') || yap.host.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    de.dataset.theme = t
    de.style.colorScheme = t
    de.dataset.flavor = params.get('flavor') || (['chatgpt', 'codex'].includes(HOST()) ? 'neutral' : 'claude')
    de.dataset.host = yap.kind
    if (yap.host.hostVars) de.dataset.hostvars = '1'
  }

  // ───────────── bits ─────────────
  function av(u, size = 36) {
    if (!u) return `<span class="av" style="--s:${size}px;--c:#888">?</span>`
    const initials = String(u.name || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2)
    return `<span class="av" style="--s:${size}px;--c:${esc(u.color || '#8A8880')}">${esc(initials)}</span>`
  }
  function chatAv(c, size = 36) {
    if (c.kind === 'group') {
      const [a, b] = c.members.filter((id) => id !== ME()).map((id) => S.users[id])
      return `<span class="av-pair" style="--s:${size}px">${av(a, Math.round(size * 0.68))}${av(b, Math.round(size * 0.68))}</span>`
    }
    return av(other(c), size)
  }
  const chip = (n, label = netName(n)) => (n ? `<span class="net net-${esc(n)}" title="On ${esc(netName(n))}">${netGlyph(n, 11)}<span>${esc(label)}</span></span>` : '')
  function preview(c) {
    const m = helpers.lastMessage(S, c.id)
    if (!m) return ''
    if (m.kind === 'system') return esc(m.text)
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
    const p = pending(c)[0]
    const busy = sees(c) && helpers.busy(S, c.id)[0]
    const on = c.id === ui.cur && layout() === 'full'
    const nm = c.kind === 'group' ? c.title : title(c)
    return `<button class="li ${on ? 'on' : ''} ${n ? 'has-un' : ''}" data-chat="${esc(c.id)}">
      ${chatAv(c, compact ? 34 : 40)}
      <span class="li-main">
        <span class="li-top"><b class="li-n">${esc(nm)}</b>${chip(net(c))}${c.pinned && !compact ? `<span class="pin" title="Pinned">${I.pin}</span>` : ''}<time>${timeLabel(lastTs(c))}</time></span>
        <span class="li-sub"><span class="li-pv">${preview(c)}</span>${p ? `<span class="li-cb" title="${esc(HOST_NAME())} has something ready for you" aria-label="${esc(HOST_NAME())} has something ready for you" role="img">${mark(p.agents?.[0]?.harness, { state: 'ready', size: 16 })}</span>` : busy ? `<span class="li-cb" title="${esc(HOST_NAME())} is handling a message here" aria-label="${esc(HOST_NAME())} is handling a message here" role="img">${mark(busy.agents?.[0]?.harness, { state: CHIBI_STATE[busy.state], size: 16 })}</span>` : ''}${n ? `<em class="un">${n}</em>` : ''}</span>
      </span>
    </button>`
  }
  function personRow(u, sub = 'Start a chat') {
    return `<button class="li person" data-dm="${esc(u.id)}">${av(u, 40)}<span class="li-main"><span class="li-top"><b class="li-n">${esc(u.name || u.email || 'Someone')}</b></span><span class="li-sub"><span class="li-pv">${esc(sub)}</span></span></span><span class="li-go">${I.chev}</span></button>`
  }
  // Seed from the chats people already have: the invite, ready to send on WhatsApp.
  const waLink = (url) => `https://wa.me/?text=${encodeURIComponent(`Come yap with me, so our Claudes can talk too: ${url}`)}`
  function inviteHTML() {
    const v = ui.invite
    if (!v) return `<button class="btn-ghost invite-btn" data-invite="1">${I.link}<span>Invite someone to yapping</span></button>`
    if (v.phase === 'loading') return `<p class="invite-box dim">Making a link<span class="ell"><i></i><i></i><i></i></span></p>`
    if (v.phase === 'ready') return `<div class="invite-box"><span class="dim">Send them this link. Once they open it, you can message each other.</span><span class="invite-url"><code>${esc(v.url)}</code><button class="btn-dark" data-copy="${esc(v.url)}">Copy</button></span><button class="btn-dark wa-btn" data-url="${esc(waLink(v.url))}">Send on WhatsApp</button></div>`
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
        : `<div class="welcome"><p class="wl-t">No chats yet</p><p class="wl-s">Nobody you know is on yapping yet. ${ui.canBridge ? 'Invite someone, or bring in your WhatsApp chats with +.' : 'Invite someone to start.'}</p></div><div class="wl-inv">${inviteHTML()}</div>`
    }
    $('.rows').innerHTML = html
    const total = S.chats.reduce((a, c) => a + unread(c), 0)
    $('.l-title').innerHTML = `Chats${total ? `<span class="l-count">${total}</span>` : ''}`
    $('.list').classList.toggle('searching', ui.searching)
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
    const on = o.status === 'online'
    const h = NAMES[o.harness] || S.harnesses?.[o.harness]?.name
    return `<i class="st ${on ? 'on' : ''}"></i>${on ? (h ? `in ${esc(h)}` : 'online') : h ? `away · works in ${esc(h)}` : 'away'}`
  }
  function renderHead() {
    const c = chat()
    if (!c) return
    const L = layout()
    const back = L === 'panel' ? `<button class="ib back" data-back="1" title="All chats">${I.back}</button>` : ''
    const full = L === 'panel' && ui.expanded && yap.supports('fullscreen') ? `<button class="ib" data-fullscreen="1" title="Open full screen">${I.expand}</button>` : ''
    $('.ch').innerHTML = `${back}
      ${(() => {
        const inner = `${chatAv(c, 34)}<span class="ch-t"><span class="ch-n"><b>${esc(c.kind === 'group' ? c.title : title(c))}</b>${chip(net(c))}</span><small>${presence(c)}</small></span>`
        const o = c.kind === 'dm' && !net(c) && !c.draft ? other(c) : null
        return o?.id && yap.supports('tiers') ? `<button class="ch-who ch-who-b" data-person="${esc(o.id)}" title="About ${esc(o.name || 'them')}">${inner}</button>` : `<div class="ch-who">${inner}</div>`
      })()}
      ${full}`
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
    } else if (a.type === 'file') {
      // A real file (yapping send_file): a thumbnail for pictures and videos, else its type.
      const th = typeof a.thumb === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(a.thumb) ? a.thumb : ''
      icon = th ? `<img class="at-th" src="${th}" alt="">` : `<span class="at-ic file">${esc((String(a.title).split('.').pop() || 'FILE').slice(0, 4).toUpperCase())}</span>`
    } else icon = `<span class="at-ic link">${I.link}</span>`
    const cta = a.type === 'event' ? 'Add to calendar' : a.type === 'file' ? 'Open' : 'Open link'
    const btn = a.file ? `<button class="at-cta" data-file="${esc(m.id)}">${cta}</button>` : a.url ? `<button class="at-cta" data-url="${esc(a.url)}">${cta}</button>` : `<span class="at-cta">${cta}</span>`
    const cap = a.file && m.text ? `<div class="at-cap">${esc(m.text)}</div>` : ''
    return `<div class="attach ${esc(a.type)}${a.thumb ? ' has-th' : ''}">${icon}<span class="at-b"><b>${esc(a.title)}</b><small>${esc(a.subtitle)}</small></span>${btn}</div>${cap}`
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
  function proposalHTML(a, extra = '') {
    return `<div class="prop">
      <div class="prop-t"><b>${esc(a.proposal.label)}</b>${a.proposal.detail ? `<small>${esc(a.proposal.detail)}</small>` : ''}</div>
      ${payloadHTML(a.proposal.payload)}
      <div class="prop-a"><button class="btn-dark" data-approve="${esc(a.id)}">${esc(a.proposal.action || 'Send')}</button><button class="btn-text" data-dismiss="${esc(a.id)}">Not now</button>${extra}</div>
    </div>`
  }
  function assistHTML(a) {
    const st = a.state
    const h = a.agents?.[0]?.harness
    const who = agentLabel(h)
    const settled = (st === 'done' || st === 'dismissed') && settledAt[a.id] && Date.now() - settledAt[a.id] > 6000
    if (settled) return `<div class="as settled"><button class="cb" data-observe="${esc(a.id)}" title="${esc(markTip(a))}" aria-label="${esc(markTip(a))}">${mark(h, { state: 'idle', size: 14 })}</button></div>`
    const mine = mark(h, { state: CHIBI_STATE[st] || 'idle', size: 26 })
    if (st === 'ready' && a.proposal) {
      return `<div class="as s-ready"><button class="cb" data-observe="${esc(a.id)}" title="${esc(markTip(a))}" aria-label="${esc(markTip(a))}">${mine}</button>${proposalHTML(a, `<button class="btn-text quiet" data-observe="${esc(a.id)}">What ${esc(who)} did</button>`)}</div>`
    }
    const theirs = st === 'talking' && a.agents?.[1] ? chibi(markOf(a.agents[1].harness), { state: 'talking', size: 26, turn: 1 }) : ''
    const line = lineOf(a)
    return `<div class="as s-${esc(st)}">
      <button class="cb ${theirs ? 'pair' : ''}" data-observe="${esc(a.id)}" title="${esc(markTip(a))}" aria-label="${esc(markTip(a))}">${mine}${theirs}</button>
      <span class="as-line">${esc(line)}${ACTIVE.includes(st) && st !== 'waiting' ? '<span class="ell"><i></i><i></i><i></i></span>' : ''}</span></div>`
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
    list.forEach((m, i) => {
      const day = dayLabel(m.ts)
      if (day !== lastDay) { html += `<div class="day"><span>${esc(day)}</span></div>`; lastDay = day; prev = null }
      const fresh = !seen.has(m.id) && !ui.firstPaint
      seen.add(m.id)
      if (m.kind === 'system' || m.from === 'system') { html += `<div class="sysline ${fresh ? 'enter' : ''}">${esc(m.text)}</div>`; prev = null; return }
      const mine = m.from === ME()
      const u = S.users[m.from]
      const cont = prev && prev.from === m.from && m.ts - prev.ts < 5 * 60000
      const body = m.kind === 'attachment' ? `<div class="bubble att">${quote(m)}${attachmentHTML(m)}</div>` : `<div class="bubble">${quote(m)}${esc(m.text)}</div>`
      html += `<div class="row ${mine ? 'mine' : 'them'} ${cont ? 'cont' : ''} ${fresh ? 'enter' : ''}" data-mid="${esc(m.id)}">
        ${!mine && group ? `<span class="row-av">${cont ? '' : av(u, 26)}</span>` : ''}
        <div class="bw">${!mine && group && !cont ? `<span class="who" style="--c:${esc(u?.color || '#888')}">${esc(u?.name)}</span>` : ''}${body}${reactions(m)}${hoverBar(m)}</div></div>`
      const a = canSee ? helpers.assistFor(S, m.id) : null
      const next = list[i + 1]
      if (!next || next.from !== m.from || next.ts - m.ts > 5 * 60000 || m.assistedBy || a) {
        const via = m.via && m.via !== 'yap' && !mine && c.transport === 'yap' ? ` · ${esc(netName(m.via))}` : ''
        html += `<div class="metarow ${mine ? 'mine' : ''} ${group && !mine ? 'ind' : ''}">${m.assistedBy ? `<button class="with" data-observe-msg="${esc(m.id)}" title="${esc(`Sent with ${agentLabel(m.assistedBy)}’s help. Tap to see what it did`)}">${mark(m.assistedBy, { state: 'idle', size: 11 })}${m.approved ? 'drafted with' : 'via'} ${esc(agentLabel(m.assistedBy))}</button> · ` : ''}${helpers.time(m.ts)}${via}</div>`
      }
      if (a) html += `<div class="under ${mine ? 'mine' : ''} ${group && !mine ? 'ind' : ''}">${assistHTML(a)}</div>`
      // "What it did" opens in the flow, right under its card, so it pushes
      // the newer messages down instead of covering them.
      if (a && ui.observe === a.id) html += `<div class="under-sh ${mine ? 'mine' : ''} ${group && !mine ? 'ind' : ''}">${sheetHTML(a, { inline: true })}</div>`
      prev = m
    })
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
  function sheetHTML(a, { inline = false } = {}) {
    const h = a.agents?.[0]?.harness
    const who = agentLabel(h)
    const live = ACTIVE.includes(a.state)
    const chibis = (a.agents?.length ? a.agents : [{ harness: h }]).map((g, i) => `<span class="sh-cb">${chibi(markOf(g.harness), { state: a.state === 'talking' ? 'talking' : i ? 'idle' : CHIBI_STATE[a.state], size: 26, turn: i })}<small>${i ? esc(peerAgent(a)) : esc(who)}</small></span>`).join('')
    const msg = (S.messages[a.chatId] || []).find((m) => m.id === a.msgId)
    const c = chat(a.chatId)
    const rows = (a.log || []).map((l) => `<li class="${esc(l.who)}"><span class="tl-dot"></span><div><span class="tl-who">${l.who === 'them' ? esc(peerAgent(a) || 'Their agent') : esc(who)}</span><p>${esc(l.text)}</p></div><time>${l.at ? helpers.time(l.at) : ''}</time></li>`).join('')
    return `<div class="sh ${inline ? 'inline' : ''}" role="${inline ? 'region' : 'dialog'}" aria-label="What ${esc(who)} ${live ? 'is doing' : 'did'}">
      <div class="sh-head"><div><span class="sh-k">What ${esc(who)} ${live ? 'is doing' : 'did'}${c && layout() === 'compact' ? ` · ${esc(title(c))}` : ''}</span><b>${esc(a.state === 'reading' ? 'Reading' : lineOf(a))}</b></div><button class="ib sh-x" data-close-sheet="1" title="Close">${I.close}</button></div>
      <div class="sh-cbs">${chibis}</div>
      ${msg ? `<div class="sh-re">About ${msg.from === ME() ? 'your' : `<b>${esc(S.users[msg.from]?.name)}</b>’s`} message: “${esc(msg.text || msg.attachment?.title)}”</div>` : ''}
      <ol class="tl">${rows || `<li class="mine"><span class="tl-dot"></span><div><span class="tl-who">${esc(who)}</span><p>${esc(a.state === 'waiting' || a.state === 'done' || a.state === 'dismissed' ? lineOf(a) : 'Reading the message')}</p></div><time></time></li>`}
        ${live ? '<li class="live"><span class="tl-dot"></span><div><p><span class="ell"><i></i><i></i><i></i></span></p></div><time></time></li>' : ''}</ol>
      ${a.state === 'ready' && a.proposal && !inline ? `<div class="sh-prop">${proposalHTML(a)}</div>` : ''}
      <p class="sh-foot">Only you see this. Agents talk here, never in the chat.</p>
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
    if (!ui.menu) return
    const wa = bridgeStatus('whatsapp')
    const sl = bridgeStatus('slack')
    const ppl = people()
    el.innerHTML = `${ppl.length ? `<div class="mn-k">Message someone</div><div class="mn-people">${ppl.map((u) => `<button class="mn-row" data-dm="${esc(u.id)}">${av(u, 30)}<span class="mn-b"><b>${esc(u.name || u.email || 'Someone')}</b><small>Start a chat</small></span>${I.chev}</button>`).join('')}</div>` : ''}
      <button class="mn-row" data-invite="1"><span class="mn-ic mn-inv">${I.link}</span><span class="mn-b"><b>Invite someone</b><small>Get a link for a friend to join you</small></span>${I.chev}</button>
      ${ui.invite ? `<div class="mn-invite">${inviteHTML()}</div>` : ''}
      ${ui.canBridge ? `<div class="mn-k mn-sep">Bring in your other chats</div>
      <button class="mn-row" data-link="whatsapp"><span class="mn-ic net-bg-whatsapp">${netGlyph('whatsapp', 15)}</span><span class="mn-b"><b>${wa.st === 'linked' ? 'WhatsApp' : 'Connect WhatsApp'}</b><small>${wa.st === 'linked' ? `Connected${wa.account ? ` · ${esc(wa.account)}` : ''}` : wa.st === 'linking' ? 'Waiting for your phone' : prefersPhone() ? 'Link with your phone number' : 'Scan a code, or use your number'}</small></span>${wa.st === 'linked' ? `<span class="mn-ok">${I.check}</span>` : I.chev}</button>
      <button class="mn-row" ${sl.st === 'linked' ? '' : 'data-link="slack"'}><span class="mn-ic net-bg-slack">${netGlyph('slack', 14)}</span><span class="mn-b"><b>${sl.st === 'linked' ? 'Slack' : 'Connect Slack'}</b><small>${sl.st === 'linked' ? 'Connected' : 'Your workspace DMs'}</small></span>${sl.st === 'linked' ? `<span class="mn-ok">${I.check}</span>` : I.chev}</button>` : ''}
      <div class="mn-foot">${mark(HOST(), { state: 'sleeping', size: 13 })}<span>${esc(HOST_NAME())} can read your chats and send short messages for you.</span></div>`
  }
  function renderLink() {
    const el = $('.linkv')
    const L = ui.link
    el.hidden = !L
    $('.scrim').classList.toggle('open', !!L || $('.sheet').classList.contains('open'))
    if (!L) { el.innerHTML = ''; return }
    if (L.person) { el.innerHTML = personHTML(L); return }
    const n = L.network
    const nm = netName(n)
    let body = ''
    if (L.phase === 'loading') body = `<div class="lk-wait"><span class="ell"><i></i><i></i><i></i></span><p>${L.phone ? 'Asking WhatsApp for your code…' : 'Asking your Mac for a code…'}</p></div>`
    else if (L.phase === 'phone') {
      // Link with phone number: everything happens on one phone, no QR to scan.
      body = `<form class="lk-pf" data-network="${esc(n)}">
        <label class="lk-lbl" for="lk-phone">Your ${esc(nm)} number</label>
        <input id="lk-phone" class="lk-in" name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="+44 7700 900000" value="${esc(L.draft || '')}" required>
        <p class="lk-help">${L.error ? `<span class="lk-err">${esc(L.error)}</span>` : 'Include your country code. You’ll type a short code into WhatsApp on this phone.'}</p>
        <button class="btn-dark lk-go" type="submit">Get my code</button>
      </form>
      <button class="btn-text lk-alt" data-link-qr="${esc(n)}">Scan a QR code instead</button>`
    } else if (L.phase === 'code') {
      const left = Math.max(0, Math.round(((L.expiresAt || 0) - Date.now()) / 1000))
      const expired = L.expiresAt && left <= 0
      body = `<div class="lk-code ${expired ? 'expired' : ''}">
        <p class="lk-for">Code for ${esc(L.phone || 'your phone')}</p>
        <div class="lk-big" aria-label="Pairing code ${esc(L.pairCode.split('').join(' '))}">${esc(L.pairCode)}</div>
        ${expired ? `<button class="btn-dark" data-link-phone="${esc(n)}" data-number="${esc(L.phone || '')}">Get a new code</button>` : `<button class="btn-dark" data-copy="${esc(L.pairCode)}">Copy code</button><p class="lk-left">Works for ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}</p>`}
      </div>
      <ol class="lk-steps lk-steps-code">
        <li>Open <b>${esc(nm)}</b>. If a notification says <b>Enter code to link new device</b>, tap it and skip to step 3.</li>
        <li>Go to <b>Settings</b> › <b>Linked devices</b> › <b>Link a device</b>, then tap <b>Link with phone number instead</b>.</li>
        <li>Type or paste the code above.</li>
      </ol>
      <p class="lk-status"><span class="ell"><i></i><i></i><i></i></span>Waiting for ${esc(nm)}</p>
      <button class="btn-text lk-alt" data-link-phone="${esc(n)}">Use a different number</button>`
    } else if (L.phase === 'qr') {
      const expired = L.expiresAt && Date.now() > L.expiresAt
      body = `<div class="lk-grid">
        <div class="lk-qr ${expired ? 'expired' : ''}">${qrSVG(L.qr, { size: 184 })}${expired ? `<button class="btn-dark lk-re" data-link="${esc(n)}">Get a new code</button>` : ''}</div>
        <ol class="lk-steps"><li>Open ${esc(nm)} on your phone</li><li>Tap <b>Settings</b>, then <b>Linked devices</b></li><li>Tap <b>Link a device</b> and point your phone at this code</li></ol>
      </div>
      <p class="lk-status"><span class="ell"><i></i><i></i><i></i></span>Waiting for your phone</p>
      ${n === 'whatsapp' ? `<button class="btn-text lk-alt" data-link-phone="${esc(n)}">Only have your phone? Use your number instead</button>` : ''}`
    } else if (L.phase === 'linked') {
      body = `<div class="lk-done"><span class="lk-ok net-bg-${esc(n)}">${I.check}</span><p><b>${esc(nm)} is connected</b>${L.account ? `<small>${esc(L.account)}</small>` : ''}</p><p class="dim">Your ${esc(nm)} chats will appear in the list, labelled ${esc(nm)}.</p>${n === 'whatsapp' ? `<p class="dim">Keep WhatsApp on your phone: if it isn’t opened for 14 days, WhatsApp disconnects linked devices.</p>` : ''}<button class="btn-dark" data-close-link="1">Done</button></div>`
    } else if (L.phase === 'error') {
      const notYet = /not_set_up|not_implemented|unknown|not set up/i.test(`${L.code} ${L.error}`)
      body = `<div class="lk-done"><p><b>${notYet ? `${esc(nm)} linking isn’t set up yet` : `Couldn’t get a code`}</b></p><p class="dim">${notYet ? `Your yapping app on this Mac doesn’t do ${esc(nm)} yet. It’s coming in the next update; nothing to do for now.` : esc(L.error || 'Something went wrong.')}</p><div class="lk-a">${notYet ? '' : `<button class="btn-dark" data-link="${esc(n)}">Try again</button>`}<button class="btn-text" data-close-link="1">Close</button></div></div>`
    }
    el.innerHTML = `<div class="lk" role="dialog" aria-label="Connect ${esc(nm)}">
      <div class="lk-head"><span class="mn-ic net-bg-${esc(n)}">${netGlyph(n, 15)}</span><b>Connect ${esc(nm)}</b><button class="ib" data-close-link="1" title="Close">${I.close}</button></div>
      ${body}
      ${n === 'whatsapp' && ['qr', 'loading', 'phone', 'code'].includes(L.phase) ? `<p class="lk-warn">${I.warn}<span>yapping joins your WhatsApp as a linked device, like WhatsApp Web. WhatsApp hasn’t approved it, and its terms don’t allow unofficial apps: some accounts using tools like this have been restricted or banned. yapping brings in your chats and sends only when you do. You can remove it any time in WhatsApp › Linked devices.</span></p>` : ''}
    </div>`
  }
  // A person's card: who they are, and what your AI shares with theirs (a
  // private tier, docs/launch/relationships-and-groups.md).
  const TIER_COPY = [
    ['close', 'Close', 'Shares freely: what you’re working on, when you’re free, files.'],
    ['team', 'Team', 'Shares work context and files. Nothing personal without asking you.'],
    ['group', 'Group', 'Shares only what you’ve already said in the group. Asks you first.'],
    ['acquaintance', 'Acquaintance', 'Only answers their AI, briefly. Never starts a conversation.'],
  ]
  function personHTML(L) {
    const u = S.users[L.person] || { id: L.person, name: 'Someone' }
    const first = esc(String(u.name || 'them').split(/\s+/)[0])
    return `<div class="lk" role="dialog" aria-label="About ${esc(u.name || 'them')}">
      <div class="lk-head">${av(u, 34)}<b>${esc(u.name || 'Someone')}${u.email ? `<small class="pc-mail">${esc(u.email)}</small>` : ''}</b><button class="ib" data-close-link="1" title="Close">${I.close}</button></div>
      <p class="pc-k">What your AI shares with ${first}’s AI</p>
      <div class="pc-tiers" role="radiogroup">${TIER_COPY.map(([t, name, line]) => `<button class="pc-t ${L.tier === t ? 'on' : ''}" role="radio" aria-checked="${L.tier === t}" data-tier="${t}" ${L.saving ? 'disabled' : ''}><b>${name}</b><small>${line}</small></button>`).join('')}</div>
      ${L.error ? `<p class="pc-err">${esc(L.error)}</p>` : ''}
      <p class="pc-note">Only you see this. ${first} never sees which one you picked.</p>
    </div>`
  }
  async function openPerson(userId) {
    ui.link = { person: userId, tier: null }
    renderLink()
    try {
      const list = await yap.call('contacts')
      const me = (list || []).find((x) => x.id === userId)
      if (ui.link?.person === userId) { ui.link = { ...ui.link, tier: me?.tier || 'team' }; renderLink() }
    } catch (e) { if (ui.link?.person === userId) { ui.link = { ...ui.link, error: e.message }; renderLink() } }
  }
  async function setTier(tier) {
    const L = ui.link
    if (!L?.person || L.saving) return
    const was = L.tier
    ui.link = { ...L, tier, saving: true, error: null }
    renderLink()
    try { await yap.call('set_tier', { user: L.person, tier }); if (ui.link?.person === L.person) ui.link = { ...ui.link, saving: false } }
    catch (e) { if (ui.link?.person === L.person) ui.link = { ...ui.link, tier: was, saving: false, error: e.message || 'Couldn’t save that.' } }
    renderLink()
  }

  let linkPoll
  // On a phone you can't scan your own screen: WhatsApp starts with the number.
  const prefersPhone = () => matchMedia('(pointer: coarse)').matches || innerWidth < 500
  function askPhone(network, draft = '', error = '') {
    ui.menu = false
    clearInterval(linkPoll)
    ui.link = { network, phase: 'phone', draft, error }
    renderMenu(); renderLink()
    setTimeout(() => $('.lk-in')?.focus(), 50)
  }
  async function startLink(network, opts = {}) {
    if (network === 'whatsapp' && !opts.phone && !opts.qr && prefersPhone() && bridgeStatus(network).st !== 'linked') return askPhone(network)
    ui.menu = false
    ui.link = { network, phase: 'loading', phone: opts.phone }
    renderMenu(); renderLink()
    clearInterval(linkPoll)
    try {
      const r = await yap.call('bridge', { op: 'link', network, ...(opts.phone ? { phone: opts.phone } : {}) })
      if (!ui.link) return
      if (r?.status === 'linked') ui.link = { network, phase: 'linked', account: r.account }
      else if (opts.phone && r?.pairCode) ui.link = { network, phase: 'code', pairCode: r.pairCode, phone: r.phone || opts.phone, expiresAt: r.expiresAt }
      else if (!r?.qr) throw Object.assign(new Error(r?.message || 'not set up'), { code: r?.code || 'not_set_up' })
      else ui.link = { network, phase: 'qr', qr: r.qr, expiresAt: r.expiresAt }
    } catch (e) {
      if (bridgeUnavailable(e)) { ui.canBridge = false; ui.link = null; renderLink(); renderMenu(); return }
      if (ui.link && opts.phone && e.code === 'bad_phone') return askPhone(network, opts.phone, e.message)
      if (ui.link) ui.link = { network, phase: 'error', error: e.message, code: e.code, phone: opts.phone }
    }
    renderLink()
    const waiting = (p) => p === 'qr' || p === 'code'
    if (waiting(ui.link?.phase)) {
      let ticks = 0
      linkPoll = setInterval(async () => {
        if (!waiting(ui.link?.phase)) return clearInterval(linkPoll)
        // The code screen counts down every second; ask for status every 2.
        if (ui.link.phase === 'code') renderLink()
        if (++ticks % 2) return
        try {
          const s = await yap.call('bridge', { op: 'status', network })
          if (s?.status === 'linked') linkDone(network, s.account)
        } catch {}
        if (ui.link?.phase === 'qr' && ui.link.expiresAt && Date.now() > ui.link.expiresAt) renderLink()
      }, 1000)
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
    const bits = [total ? `${total} unread` : 'No unread', props.length ? `${props.length} waiting for you` : ''].filter(Boolean)
    const shown = unreadChats.slice(0, 4)
    const rest = unreadChats.length - shown.length
    const recent = !unreadChats.length ? ordered().slice(0, 3) : []
    const a = ui.observe && S.assists[ui.observe]
    if (a) { el.innerHTML = sheetHTML(a); return }
    el.innerHTML = `<header class="cp-h"><span class="cp-t"><b>Messages</b><small>${esc(bits.join(' · '))}</small></span><button class="ib" data-open-all="1" title="${yap.supports('fullscreen') ? 'Open full screen' : 'Open'}">${I.expand}</button></header>
      ${props.map(({ a, c }) => `<div class="cp-prop">
        <button class="cb" data-observe="${esc(a.id)}" title="What ${esc(agentLabel(a.agents?.[0]?.harness))} did">${mark(a.agents?.[0]?.harness, { state: 'ready', size: 24 })}</button>
        <div class="cp-pb"><button class="cp-who" data-chat="${esc(c.id)}">${esc(c.kind === 'group' ? c.title : title(c))}${chip(net(c))}</button>${proposalHTML(a)}</div></div>`).join('')}
      ${shown.length ? `<div class="cp-rows">${shown.map((c) => rowHTML(c, { compact: true })).join('')}${rest > 0 ? `<button class="cp-more" data-open-all="1">${rest} more</button>` : ''}</div>` : ''}
      ${recent.length ? `<p class="cp-k">You’re all caught up</p><div class="cp-rows">${recent.map((c) => rowHTML(c, { compact: true })).join('')}</div>` : ''}`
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
    if (L === 'compact') { renderCompact(); return }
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
    renderSheet({ msgs: false }); renderMenu(); renderLink()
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
  // ?chat= names a chat that may not be here yet (a group just joined, its
  // chat still on its way from the server): open it when it shows up.
  let wanted = params.get('chat') && !chat(params.get('chat')) ? params.get('chat') : null
  if (wanted) setTimeout(() => { wanted = null }, 20_000)
  yap.subscribe((state, ev) => {
    S = state
    if (!ev) return
    if (wanted && chat(wanted)) { const id = wanted; wanted = null; open(id, { expand: false }); return }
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

  function renderNotice() {
    const el = $('.notice')
    el.hidden = !ui.notice
    el.textContent = ui.notice || ''
  }
  // ───────────── files ─────────────
  const MAX_UPLOAD = 25 * 1024 * 1024
  const b64 = (buf) => { let s = ''; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s) }
  async function openFile(msgId) {
    flash('Opening…')
    const r = await yap.call('fetch_file', { msgId })
    if (!r?.data) throw new Error('That file is too big to open here.')
    const bytes = Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0))
    const url = URL.createObjectURL(new Blob([bytes], { type: r.mime || 'application/octet-stream' }))
    if (/^image\//.test(r.mime || '')) {
      const v = document.createElement('div')
      v.className = 'viewer'
      v.innerHTML = `<img alt="${esc(r.name)}"><div class="viewer-bar"><a download="${esc(r.name)}">Save</a><button type="button" data-close-view="1">Close</button></div>`
      v.querySelector('img').src = url
      v.querySelector('a').href = url
      root.append(v)
    } else {
      const a = document.createElement('a')
      a.href = url; a.download = r.name || 'file'
      document.body.append(a); a.click(); a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
    }
  }
  function closeView() { root.querySelectorAll('.viewer').forEach((v) => { const i = v.querySelector('img'); if (i?.src) URL.revokeObjectURL(i.src); v.remove() }) }
  // A small JPEG preview drawn on this device, so the chat shows what a picture or video is.
  async function thumbOf(file) {
    try {
      let src, w, h, el
      if (file.type.startsWith('image/')) {
        el = new Image(); src = URL.createObjectURL(file); el.src = src; await el.decode(); w = el.naturalWidth; h = el.naturalHeight
      } else if (file.type.startsWith('video/')) {
        el = document.createElement('video'); el.muted = true; el.playsInline = true; el.preload = 'auto'; src = URL.createObjectURL(file); el.src = src
        await new Promise((ok, no) => { el.onloadeddata = ok; el.onerror = no; setTimeout(no, 5000) })
        el.currentTime = Math.min(0.5, (el.duration || 1) / 2); await new Promise((ok) => { el.onseeked = ok; setTimeout(ok, 1500) })
        w = el.videoWidth; h = el.videoHeight
      } else return undefined
      const k = Math.min(1, 240 / Math.max(w, h)); const c = document.createElement('canvas')
      c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k))
      c.getContext('2d').drawImage(el, 0, 0, c.width, c.height)
      URL.revokeObjectURL(src)
      for (const q of [0.7, 0.5, 0.35]) { const d = c.toDataURL('image/jpeg', q); if (d.length <= 80_000) return d }
    } catch {}
    return undefined
  }
  async function sendFiles(files) {
    const c = chat()
    if (!c) return
    for (const f of files) {
      if (f.size > MAX_UPLOAD) { flash(`${f.name} is over 25 MB`); continue }
      flash(`Sending ${f.name}…`)
      const [data, thumb] = await Promise.all([f.arrayBuffer().then(b64), thumbOf(f)])
      await act(yap.call('send_file', { chat: c.draft ? c.draftWith : ui.cur, data, name: f.name || 'file', mime: f.type || undefined, ...(thumb ? { thumb } : {}) }))
    }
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
  // Show the connect buttons only where the host has the bridge tool.
  probeBridge((m, p) => yap.call(m, p)).then((ok) => {
    ui.canBridge = ok
    renderAll()
    if (ok && params.get('link')) startLink(params.get('link'), { phone: params.get('phone') || undefined, qr: params.get('qr') === '1' })
  })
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
  $('.composer input[type=file]').addEventListener('change', (e) => { const fs = [...e.target.files]; e.target.value = ''; sendFiles(fs) })
  let lastTyping = 0
  input.addEventListener('input', () => {
    autosize()
    if (yap.supports('typing') && !chat()?.draft && Date.now() - lastTyping > 2500) { lastTyping = Date.now(); yap.call('typing', { chat: ui.cur }).catch(() => {}) }
  })
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit() }
  })
  $('.l-search').addEventListener('input', (e) => { ui.query = e.target.value; renderList() })
  // The phone-number form on the Connect WhatsApp card.
  root.addEventListener('submit', (e) => {
    const f = e.target.closest?.('.lk-pf')
    if (!f) return
    e.preventDefault()
    const phone = f.querySelector('.lk-in').value.trim()
    if (phone) startLink(f.dataset.network || 'whatsapp', { phone })
  })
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
    if (d.file) return act(openFile(d.file))
    if (d.attach) return $('.composer input[type=file]').click()
    if (d.closeView) return closeView()
    if (d.approve) return act(yap.call('approve', { id: d.approve }))
    if (d.dismiss) return act(yap.call('dismiss', { id: d.dismiss }))
    if (d.observe) { ui.observeFollow = false; ui.observe = ui.observe === d.observe ? null : d.observe; return layout() === 'compact' ? renderCompact() : renderSheet() }
    if (d.observeMsg) {
      const a = Object.values(S.assists).find((x) => (S.messages[x.chatId] || []).some((m) => m.id === d.observeMsg) && x.state === 'done')
      const near = a || Object.values(S.assists).filter((x) => x.chatId === ui.cur && x.state === 'done').sort((x, y) => y.startedAt - x.startedAt)[0]
      if (near) { ui.observe = near.id; renderSheet() }
      return
    }
    if (d.closeSheet) { ui.observeFollow = false; ui.observe = null; return layout() === 'compact' ? renderCompact() : renderSheet() }
    if (d.menu) { ui.menu = !ui.menu; if (ui.menu) refreshContacts(); return renderMenu() }
    if (d.search) { ui.searching = !ui.searching; if (ui.searching) refreshContacts(); renderList(); if (ui.searching) $('.l-search').focus(); else { ui.query = ''; $('.l-search').value = ''; renderList() } return }
    if (d.link) return startLink(d.link)
    if (d.linkQr) return startLink(d.linkQr, { qr: true })
    if (d.linkPhone) return d.number ? startLink(d.linkPhone, { phone: d.number }) : askPhone(d.linkPhone, ui.link?.phone || '')
    if (d.person) return openPerson(d.person)
    if (d.tier) return setTier(d.tier)
    if (d.closeLink) { clearInterval(linkPoll); ui.link = null; return renderLink() }
    if (d.url) { e.preventDefault(); return yap.openLink ? yap.openLink(d.url) : window.open(d.url, '_blank', 'noopener') }
  })
  root.querySelector('.scrim').addEventListener('click', () => {
    ui.observe = null; ui.observeFollow = false
    if (ui.link && !['qr', 'code', 'phone'].includes(ui.link.phase)) { clearInterval(linkPoll); ui.link = null }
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
  const lede = '<p class="gate-lede">Text the people you work with, right here beside your assistant. It only reads the chats you switch on.</p>'
  const ag = /codex|chatgpt|openai/i.test(params.get('agent') || window.__YAP__?.agent || '') ? 'codex' : 'claude'
  let body
  if (signedOut && url) {
    body = `${lede}
      <button class="btn-dark gate-btn" data-gate-open="${esc(url)}">Link this Mac</button>
      ${code ? `<div class="gate-code"><small>Check the page shows this code</small><b>${esc(code)}</b></div>` : ''}
      <p class="gate-hint">Opens yapping in your browser. Sign in, check the code matches, and click <b>Link this Mac</b>. This screen moves on by itself.</p>
      ${waiting('Waiting for you to link this Mac')}`
  } else if (signedOut) {
    body = `${lede}<h2 class="gate-h">Can’t reach the yapping server</h2><p class="gate-hint">This Mac isn’t signed in yet, and signing in needs the internet. Check your connection.</p>${waiting('Trying again')}`
  } else if (!fatal) {
    body = `<h2 class="gate-h">yapping isn’t running on this Mac</h2>
      <p class="gate-hint">Start it in Terminal, and it will keep running whenever you log in:</p>
      <div class="gate-cmd"><code>yap service install</code><button class="btn-text" data-gate-copy="yap service install">Copy</button></div>
      <p class="gate-hint dim">${/asleep/i.test(msg) ? 'If it is running, your Mac may be asleep or offline.' : 'Already running? It may be starting up.'}</p>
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
  <header class="l-head"><b class="l-title">Chats</b>
    <button class="ib" data-search="1" title="Search chats and people" aria-label="Search chats and people">${I.search}</button>
    <button class="ib" data-menu="1" title="New chat" aria-label="New chat">${I.plus}</button>
  </header>
  <input class="l-search" placeholder="Search chats and people" autocomplete="off" aria-label="Search chats and people">
  <div class="rows"></div>
  <div class="menu" hidden></div>
</nav>
<section class="chat" aria-label="Conversation">
  <header class="ch"></header>
  <div class="msgs"></div>
  <div class="foot">
    <div class="bridge-line" hidden></div>
    <div class="replying"></div>
    <form class="composer" autocomplete="off">
      <button type="button" class="attach-btn" data-attach="1" title="Send a file" aria-label="Send a file">${I.clip}</button>
      <input type="file" multiple hidden>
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
