// /add: the shortest way to put yapping into the app someone already uses.
// One big button per app, then three short steps with the connector URL in a
// copy field and a small drawing of what they'll see. A switcher picks the
// app; the server guesses it from ?app=, the user agent and the referrer.
// Works without JavaScript: the switcher is plain links.
//
// Facts behind each path (deep links, plan limits) and their sources:
// docs/launch/install-paths.md. Once a directory listing exists, set
// YAP_CLAUDE_LISTING_URL / YAP_CHATGPT_LISTING_URL and the buttons go there.

import { copyLine, page } from './pages'
import { esc } from './util'

export const APPS = ['claude', 'chatgpt', 'phone', 'code', 'codex'] as const
export type App = (typeof APPS)[number]

const LABELS: Record<App, string> = { claude: 'Claude', chatgpt: 'ChatGPT', phone: 'Phone', code: 'Claude Code', codex: 'Codex' }

export type Listings = { claude?: string; chatgpt?: string }

// Which app this visitor most likely uses. An explicit ?app= wins.
export function guessApp(req: Request): App {
  const q = new URL(req.url).searchParams.get('app') as App | null
  if (q && APPS.includes(q)) return q
  const ua = req.headers.get('user-agent') || ''
  if (/iPhone|iPod|Android.*Mobile/i.test(ua)) return 'phone'
  if (/\bChatGPT\b|OpenAI/i.test(ua)) return 'chatgpt'
  if (/\bClaude\//.test(ua)) return 'claude' // the Claude desktop app (Electron)
  const ref = req.headers.get('referer') || ''
  if (/chatgpt\.com|openai\.com/.test(ref)) return 'chatgpt'
  return 'claude'
}

// claude.ai's documented install link: opens Add custom connector with the
// name and URL filled in; the person still confirms with Add.
export const claudeInstallLink = (mcpUrl: string, admin = false) =>
  `https://claude.ai/${admin ? 'admin-settings' : 'customize'}/connectors?modal=add-custom-connector&connectorName=yapping&connectorUrl=${encodeURIComponent(mcpUrl)}`

const ARROW = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17 17 7M9 7h8v8"/></svg>`

// A tiny drawing of the screen they'll see, with the thing to press marked.
// `alt` says the same in words for screen readers.
const mock = (alt: string, inner: string) => `<div class="ui" role="img" aria-label="${esc(alt)}">${inner}</div>`
const field = (label: string, value: string) => `<div class="f"><span>${esc(label)}</span><b>${esc(value)}</b></div>`
const press = (label: string, hot = true) => `<span class="k${hot ? ' hot' : ''}">${esc(label)}</span>`
const crumbs = (...xs: string[]) => `<div class="crumbs">${xs.map((x, i) => i === xs.length - 1 ? press(x) : `<span class="k">${esc(x)}</span>`).join('<i>›</i>')}</div>`

function steps(items: { text: string; ui?: string }[]) {
  return `<ol class="steps">${items.map((s) => `<li><div class="t">${s.text}</div>${s.ui ?? ''}</li>`).join('')}</ol>`
}

const signInStep = (where: string) => ({
  text: `Sign in to yapping with Google, then press <b>Allow</b>. ${where}`,
  ui: mock('A yapping page asking to allow the app, with an Allow button', `<div class="row2"><span class="k">Continue with Google</span><i>→</i>${press('Allow')}</div>`),
})

function claudePanel(mcp: string, listing?: string) {
  const host = new URL(mcp).host
  const button = listing
    ? `<a class="btn big" href="${esc(listing)}" target="_blank" rel="noopener">Add to Claude ${ARROW}</a>`
    : `<a class="btn big" href="${esc(claudeInstallLink(mcp))}" target="_blank" rel="noopener">Add to Claude ${ARROW}</a>`
  return `
    <p class="lead">For claude.ai and the Claude desktop app. It then shows up in the Claude app on your phone too.</p>
    ${button}
    ${steps([
      listing
        ? { text: 'Claude opens the yapping page. Click <b>Connect</b>.', ui: mock('Claude connector page with a Connect button', `<div class="row2"><b>yapping</b>${press('Connect')}</div>`) }
        : { text: 'Claude opens with yapping filled in. Click <b>Add</b>.', ui: mock('Claude add custom connector form, already filled in, with an Add button', `${field('Name', 'yapping')}${field('URL', `${host}/mcp`)}<div class="end">${press('Add')}</div>`) },
      signInStep(''),
      { text: 'In any Claude chat, say <b>“open my chats”</b>.', ui: mock('A Claude chat where you typed open my chats', `<div class="bubble">open my chats</div>`) },
    ])}
    <div class="note">
      <b>Nothing filled in?</b> If Claude asked you to sign in first, press the button again. Or add it by hand:
      ${crumbs('Customize', 'Connectors', '+', 'Add custom connector')}
      ${copyLine(mcp)}
    </div>
    <p class="muted small"><b>Free plan:</b> Claude allows one custom connector. <b>Team or Enterprise:</b> an owner adds it once for everyone with <a href="${esc(claudeInstallLink(mcp, true))}" target="_blank" rel="noopener">this admin link</a>, then each person clicks Connect.</p>
    <p class="muted small"><b>On a Mac?</b> You can keep your messages on your Mac instead, end-to-end encrypted: <a href="/dl/yapping.mcpb" download>get the Mac version</a> (opens in Claude Desktop).</p>`
}

function chatgptPanel(mcp: string, listing?: string) {
  if (listing) return `
    <p class="lead">For chatgpt.com and the ChatGPT desktop app.</p>
    <a class="btn big" href="${esc(listing)}" target="_blank" rel="noopener">Add to ChatGPT ${ARROW}</a>
    ${steps([
      { text: 'ChatGPT opens the yapping page. Click <b>Install</b>, then <b>Connect</b>.', ui: mock('ChatGPT plugin page with Install and Connect buttons', `<div class="row2"><b>yapping</b><span>${press('Install')} ${press('Connect')}</span></div>`) },
      signInStep(''),
      { text: 'In a chat, type <b>@yapping open my chats</b>.', ui: mock('A ChatGPT chat where you typed @yapping open my chats', `<div class="bubble">@yapping open my chats</div>`) },
    ])}`
  return `
    <p class="lead">For chatgpt.com and the ChatGPT desktop app. ChatGPT has no install link for new apps yet, so this takes a paste.</p>
    <a class="btn big" href="https://chatgpt.com/plugins" target="_blank" rel="noopener">Open ChatGPT ${ARROW}</a>
    ${steps([
      { text: 'Click <b>+</b>, then <b>Add custom MCP server</b>.', ui: mock('ChatGPT plugins page: the plus button, then Add custom MCP server', crumbs('Plugins', '+', 'Add custom MCP server')) },
      { text: 'Name it <b>yapping</b> and paste this address. Tick <b>I understand</b>, then <b>Create</b>.', ui: `${copyLine(mcp)}${mock('The ChatGPT form with the name yapping and the address filled in, and a Create button', `${field('Name', 'yapping')}${field('URL', mcp.replace(/^https:\/\//, ''))}<div class="end">${press('Create')}</div>`)}` },
      signInStep('Then, in a chat, type <b>@yapping open my chats</b>.'),
    ])}
    <div class="note">
      <b>Which ChatGPT plans can do this?</b>
      <ul>
        <li><b>Business, Enterprise, Edu:</b> yes. An admin adds it once, for everyone.</li>
        <li><b>Plus and Pro:</b> you can add it, but ChatGPT may let it read your chats and not send, until yapping is in the ChatGPT app directory.</li>
        <li><b>Free and Go:</b> not yet. Use yapping in Claude, or at <a href="/chats">/chats</a> in any browser.</li>
      </ul>
      Add it on chatgpt.com; the desktop app picks it up.
    </div>`
}

function phonePanel(mcp: string, listings: Listings) {
  return `
    <p class="lead">Phones can't add new apps to Claude or ChatGPT reliably yet. The quickest way: open yapping in your browser now, and add it to your AI on a computer later.</p>
    <a class="btn big" href="/chats">Open my chats</a>
    <p class="muted small center">Works in any browser. Share › Add to Home Screen to keep it.</p>
    <h3>Claude app</h3>
    <p class="muted small">Try the button: it can open the Claude app with yapping filled in. If it doesn't, add it once on claude.ai on a computer and it appears in the app.</p>
    <a class="btn secondary" href="${esc(listings.claude || claudeInstallLink(mcp))}">Add to Claude</a>
    <h3>ChatGPT app</h3>
    <p class="muted small">${listings.chatgpt ? 'Open the yapping page in ChatGPT, then Install and Connect.' : 'ChatGPT only adds new apps on chatgpt.com. Do it there once (the ChatGPT tab on this page), and yapping shows up in the app.'}</p>
    ${listings.chatgpt ? `<a class="btn secondary" href="${esc(listings.chatgpt)}">Add to ChatGPT</a>` : copyLine(mcp)}`
}

function codePanel(mcp: string) {
  return `
    <p class="lead">Already added yapping on claude.ai? Claude Code signed in to the same account has it too. Otherwise, run this in a terminal:</p>
    ${copyLine(`claude mcp add --transport http yapping ${mcp}`)}
    ${steps([
      { text: 'Start <b>claude</b> and type <b>/mcp</b>. Pick yapping and sign in.' },
      { text: 'Ask “what’s new in yapping?”' },
    ])}
    <p class="muted small">Want your chats docked beside the session and messages kept on your Mac? Install the Mac app and the plugin: <a href="https://github.com/luqs1/yapping#readme">instructions on GitHub</a>.</p>`
}

function codexPanel(mcp: string) {
  return `
    <p class="lead">For the Codex CLI and the Codex view in the ChatGPT desktop app (they share one setup). Run:</p>
    ${copyLine(`codex mcp add yapping --url ${mcp}`)}
    ${steps([
      { text: 'Your browser opens. Sign in to yapping and press <b>Allow</b>. (Later: <b>codex mcp login yapping</b>.)' },
      { text: 'In Codex, ask “what’s new in yapping?”' },
    ])}`
}

const CSS = `<style>
  main{max-width:520px}
  h1{font-size:40px;margin-bottom:6px}
  .sub{color:var(--mute);margin:0 0 22px}
  .tabs{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 26px;padding:4px;border-radius:14px;background:var(--line2);border:1px solid var(--line2)}
  .tabs a{flex:1 1 auto;text-align:center;padding:9px 12px;border-radius:10px;color:var(--ink2);text-decoration:none;font-size:14px;font-weight:600;white-space:nowrap}
  .tabs a[aria-current=page]{background:var(--paper);color:var(--ink);box-shadow:0 1px 2px rgba(13,37,49,.1),0 0 0 1px var(--line2)}
  .tabs a:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
  .panel[hidden]{display:none}
  .lead{color:var(--ink2);margin:0 0 16px}
  .btn.big{height:58px;font-size:17px}
  .steps{list-style:none;padding:0;margin:22px 0 8px;counter-reset:s}
  .steps li{counter-increment:s;position:relative;padding:14px 0 14px 40px;border-top:1px solid var(--line2)}
  .steps li:first-child{border-top:0}
  .steps li:before{content:counter(s);position:absolute;left:0;top:13px;width:26px;height:26px;border-radius:50%;background:var(--btn);color:var(--btn-ink);font:italic 17px/1 var(--serif);display:grid;place-items:center}
  .steps .t{color:var(--ink)}
  .ui{margin:10px 0 0;padding:12px;border:1px solid var(--line2);border-radius:14px;background:var(--paper);font-size:13px;color:var(--ink2);display:grid;gap:8px}
  .ui .f{display:flex;gap:10px;align-items:center;background:var(--field);border:1px solid var(--line);border-radius:9px;padding:6px 10px;min-width:0}
  .ui .f span{color:var(--mute);width:40px;flex:none}
  .ui .f b{font-weight:500;color:var(--ink);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .ui .end{display:flex;justify-content:flex-end}
  .ui .row2{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
  .ui i,.crumbs i{font-style:normal;color:var(--mute)}
  .k{display:inline-block;padding:4px 10px;border-radius:8px;background:var(--field);border:1px solid var(--line);color:var(--ink);font-weight:600;font-size:13px}
  .k.hot{background:var(--btn);border-color:var(--btn);color:var(--btn-ink);box-shadow:0 0 0 4px var(--line2)}
  .crumbs{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:10px 0 4px}
  .bubble{justify-self:end;background:var(--field);border:1px solid var(--line);border-radius:14px 14px 4px 14px;padding:7px 12px;color:var(--ink)}
  .note{background:var(--paper);border:1px solid var(--line2);border-radius:14px;padding:14px 16px;margin:20px 0 16px;font-size:14px;color:var(--ink2)}
  .note ul{margin:8px 0;padding-left:18px}
  .note li{margin:4px 0}
  .small{font-size:13px;margin:10px 0 0}
  .center{text-align:center}
  h3{font-size:15px;margin:26px 0 4px}
  .foot{margin-top:36px;padding-top:16px;border-top:1px solid var(--line);font-size:13px;color:var(--mute);text-align:center}
  .foot a{color:var(--ink2)}
  @media (max-width:520px){main{padding-top:40px}.mark{margin-bottom:28px}h1{font-size:32px}.tabs a{flex:1 1 30%;padding:9px 6px}}
</style>`

// Switch apps in place (no reload), keep ?app= in the address so it can be shared.
const SWITCH_JS = `document.querySelectorAll('.tabs a').forEach(a=>a.addEventListener('click',e=>{e.preventDefault();const app=a.dataset.app;document.querySelectorAll('.tabs a').forEach(x=>x===a?x.setAttribute('aria-current','page'):x.removeAttribute('aria-current'));document.querySelectorAll('.panel').forEach(p=>p.hidden=p.dataset.app!==app);history.replaceState(null,'','?app='+app)}))`

export function addPage(origin: string, req: Request, listings: Listings = {}) {
  const mcp = `${origin}/mcp`
  const app = guessApp(req)
  const panels: Record<App, string> = {
    claude: claudePanel(mcp, listings.claude),
    chatgpt: chatgptPanel(mcp, listings.chatgpt),
    phone: phonePanel(mcp, listings),
    code: codePanel(mcp),
    codex: codexPanel(mcp),
  }
  return page('Add yapping', `${CSS}
    <h1>Add yapping to your AI</h1>
    <p class="sub">Which app do you use?</p>
    <nav class="tabs" aria-label="Which app do you use?">
      ${APPS.map((a) => `<a href="?app=${a}" data-app="${a}"${a === app ? ' aria-current="page"' : ''}>${LABELS[a]}</a>`).join('')}
    </nav>
    ${APPS.map((a) => `<section class="panel" data-app="${a}"${a === app ? '' : ' hidden'} aria-label="${LABELS[a]}">${panels[a]}</section>`).join('')}
    <p class="foot">Sign in with Google. Nothing is sent without you. <a href="/privacy">Privacy</a> · <a href="/terms">Terms</a></p>`,
    { script: SWITCH_JS })
}
