// The few pages people see in a browser: sign in, link a Mac, accept an
// invite, allow a chat app, and their account. One look for all of them,
// the front page's (server/public/home.html): Instrument Serif headings,
// Instrument Sans text, sea-green tokens, light and dark.
// The copy is for anyone, not just developers.

import { esc, html } from './util'

const CSS = `
:root{
  --bg:#eef3f0;--bg2:#dce9e5;--paper:#fbfaf6;--field:#fff;--ink:#0d2531;--ink2:#3e5560;--mute:#6f848b;
  --line:rgba(13,37,49,.12);--line2:rgba(13,37,49,.07);--accent:#3d7d78;--btn:#0d2531;--btn-ink:#fff;--btn-hover:#1b3a48;
  --warn-bg:#fbf3dc;--warn-line:#eedca6;--warn-ink:#5c4400;--err:#b42318;--glow:rgba(255,255,255,.9);
  --serif:"Instrument Serif",Georgia,serif;--sans:"Instrument Sans",-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;--mono:"JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,monospace;
  color-scheme:light;
}
@media (prefers-color-scheme:dark){:root{
  --bg:#0a2330;--bg2:#071922;--paper:#0f3644;--field:#0b2a37;--ink:#e7f4f0;--ink2:#a7c7c6;--mute:#86a9ae;
  --line:rgba(191,230,220,.16);--line2:rgba(191,230,220,.09);--accent:#7fd8c6;--btn:#bfe6dc;--btn-ink:#0a2330;--btn-hover:#d6f1ea;
  --warn-bg:rgba(243,201,105,.1);--warn-line:rgba(243,201,105,.3);--warn-ink:#f3d58f;--err:#ff8f7a;--glow:rgba(127,216,198,.08);
  color-scheme:dark;
}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;background:var(--bg2)}
body{margin:0;min-height:100vh;background:radial-gradient(900px 420px at 80% -10%,var(--glow),transparent 70%),linear-gradient(180deg,var(--bg) 0%,var(--bg2) 100vh) no-repeat var(--bg2);color:var(--ink);font:16px/1.55 var(--sans);-webkit-font-smoothing:antialiased}
main{max-width:420px;margin:0 auto;padding:44px 24px 64px}
.mark{margin:0 0 48px;padding-bottom:18px;background:url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='160' height='12' viewBox='0 0 160 12'><path d='M0 6 C20 1 40 1 60 6 S100 11 120 6 S150 2 160 6' fill='none' stroke='%237fb5aa' stroke-width='1.4'/></svg>") left bottom/160px 12px repeat-x}
.mark a{display:inline-flex;align-items:baseline;gap:9px;text-decoration:none;color:var(--ink);font:italic 30px/1 var(--serif);letter-spacing:-.01em}
.mark a:after{content:"";width:9px;height:9px;border-radius:50%;background:var(--ink);box-shadow:0 0 0 4px var(--line);transform:translateY(-3px)}
h1{font:400 34px/1.08 var(--serif);letter-spacing:-.015em;margin:0 0 12px;text-wrap:balance}
h2,h3{font-weight:600;letter-spacing:-.005em}
p{margin:0 0 16px;color:var(--ink2);text-wrap:pretty}
b,strong{color:var(--ink);font-weight:600}
.muted{color:var(--mute);font-size:14px}
form{margin:0}
.stack>*+*{margin-top:12px}
button,.btn{display:flex;align-items:center;justify-content:center;gap:10px;width:100%;height:50px;padding:0 20px;border-radius:999px;border:1px solid var(--btn);background:var(--btn);color:var(--btn-ink);font:600 16px/1 var(--sans);cursor:pointer;text-decoration:none;box-shadow:0 10px 26px -14px rgba(13,37,49,.6);transition:background .15s,transform .15s}
button:hover,.btn:hover{background:var(--btn-hover);transform:translateY(-1px)}
button.secondary,.btn.secondary{background:transparent;color:var(--ink);border-color:var(--line);box-shadow:none}
button.secondary:hover,.btn.secondary:hover{background:var(--line2)}
button.link{display:inline;width:auto;height:auto;padding:0;border:0;background:none;color:var(--ink);text-decoration:underline;text-underline-offset:3px;font:inherit;box-shadow:none;transform:none}
input[type=email],input[type=text],input:not([type]){width:100%;height:50px;padding:0 16px;border:1px solid var(--line);border-radius:14px;font:inherit;color:var(--ink);background:var(--field)}
input:focus{outline:2px solid var(--accent);outline-offset:1px;border-color:var(--accent)}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.or{display:flex;align-items:center;gap:12px;color:var(--mute);font:500 11px/1 var(--mono);letter-spacing:.08em;text-transform:uppercase;margin:22px 0}
.or:before,.or:after{content:"";flex:1;height:1px;background:var(--line)}
.code{font:500 28px/1 var(--mono);letter-spacing:.08em;text-align:center;padding:18px;border:1px solid var(--line);border-radius:16px;background:var(--paper);margin:8px 0 24px}
.card{border:1px solid var(--line2);border-radius:18px;padding:18px;margin:0 0 24px;background:var(--paper);box-shadow:0 18px 40px -30px rgba(13,37,49,.45)}
.row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 0;border-top:1px solid var(--line2)}
.row:first-child{border-top:0}
.who{display:flex;align-items:center;gap:12px;margin:0 0 24px}
.av{width:40px;height:40px;border-radius:50%;background:var(--accent);color:var(--paper);display:grid;place-items:center;font-weight:600;flex:none;overflow:hidden;border:2px solid var(--paper)}
.av img{width:100%;height:100%;object-fit:cover}
.warn{background:var(--warn-bg);border:1px solid var(--warn-line);border-radius:14px;padding:12px 14px;font-size:14px;color:var(--warn-ink);margin:0 0 20px}
.err{color:var(--err);font-size:14px;min-height:1px}
pre{background:var(--paper);border:1px solid var(--line2);border-radius:14px;padding:12px 14px;font:13px/1.5 var(--mono);white-space:pre-wrap;word-break:break-all}
code{font-family:var(--mono)}
a{color:var(--ink);text-underline-offset:3px;text-decoration-color:var(--line)}
a:hover{text-decoration-color:currentColor}
.cmd{display:flex;align-items:center;gap:8px;margin:8px 0 4px;border:1px solid var(--line);border-radius:14px;padding:7px 7px 7px 14px;background:var(--paper)}
.cmd code{flex:1;min-width:0;overflow-x:auto;white-space:nowrap;font:12.5px var(--mono);color:var(--ink)}
.cmd .copy{width:auto;height:32px;padding:0 14px;font-size:13px;flex:none}
.not-mac{display:none}
html[data-platform=other] .mac-only{display:none}
html[data-platform=other] .not-mac{display:block}
@media (hover:none) and (pointer:coarse){.mac-only{display:none!important}.not-mac{display:block!important}}
@media (max-width:520px){main{padding:28px 20px 48px}.mark{margin-bottom:36px}h1{font-size:30px}}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
`

// Copy buttons ([data-copy]) work on every page.
const COPY_JS = `document.addEventListener('click',e=>{const b=e.target.closest('[data-copy]');if(!b)return;navigator.clipboard?.writeText(b.dataset.copy).then(()=>{const t=b.textContent;b.textContent='Copied';setTimeout(()=>b.textContent=t,1500)}).catch(()=>{})})`

// yapping runs on a Mac. Pages mark Mac-only things .mac-only and the
// alternative .not-mac; the server picks from the user agent, and a CSS
// media query catches touch devices that claim to be a Mac (iPadOS Safari).
// No user agent (curl, crawlers): leave it to the CSS.
export type Platform = 'mac' | 'other' | undefined
export function platformOf(req: Request): Platform {
  const ua = req.headers.get('user-agent') || ''
  if (!ua) return undefined
  if (/iPhone|iPad|iPod|Android|Mobile|CrOS|Windows|Linux/i.test(ua)) return 'other'
  if (/Macintosh|Mac OS X/.test(ua)) return 'mac'
  return undefined
}

export function page(title: string, content: string, opts: { script?: string; status?: number; platform?: Platform } = {}) {
  return html(
    `<!doctype html><html lang="en"${opts.platform ? ` data-platform="${opts.platform}"` : ''}><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<link rel="icon" href="/static/icon-192.png">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@400;500;600&family=Instrument+Serif:ital@0;1&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
<title>${esc(title)} · yapping</title><style>${CSS}</style></head>
<body><main><div class="mark"><a href="/" aria-label="yapping home">yapping</a></div>${content}</main><script>${COPY_JS}${opts.script ? `\n${opts.script}` : ''}</script></body></html>`,
    opts.status,
  )
}

export function avatar(u: { name?: string; avatar?: string | null }) {
  const initial = esc((u.name || '?').trim().charAt(0).toUpperCase())
  return `<div class="av">${u.avatar ? `<img src="${esc(u.avatar)}" alt="" referrerpolicy="no-referrer">` : initial}</div>`
}

export function message(title: string, text: string, status = 200) {
  return page(title, `<h1>${esc(title)}</h1><p>${esc(text)}</p>`, { status })
}

// A line of text to copy: a command, a URL.
export function copyLine(text: string) {
  return `<div class="cmd"><code>${esc(text)}</code><button type="button" class="copy secondary" data-copy="${esc(text)}" aria-label="Copy ${esc(text)}">Copy</button></div>`
}

// "Add to Claude": the Mac download, or, anywhere else, the connector that
// works with no Mac (a hosted node, hosted.ts).
// The download is 60 MB of Mac app, so a phone never gets the link.
export function addToClaude(origin: string, opts: { cls?: string; macOnly?: boolean } = {}) {
  const mac = `<div class="mac-only">
    <a class="btn ${opts.cls ?? ''}" href="/dl/yapping.mcpb" download>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12m0 0-5-5m5 5 5-5M5 21h14"/></svg>
      Add to Claude
    </a>
    <p class="muted" style="margin:8px 0 0">For Claude on Mac. <a href="https://claude.ai/download">Don't have it yet?</a></p>
  </div>`
  if (opts.macOnly) return mac
  return `${mac}
  <div class="not-mac card" style="margin:0">
    <b>Use yapping in the Claude or ChatGPT app.</b>
    <p style="margin:4px 0 4px">No Mac needed. Add this link once as a connector, sign in, then say “open my chats”.</p>
    ${copyLine(`${origin}/mcp`)}
    <a class="btn" href="/add" style="margin:10px 0 0">Add to Claude or ChatGPT</a>
    <p class="muted" style="margin:8px 0 0">One button for Claude; step by step for ChatGPT, Claude Code and Codex.</p>
    <p class="muted" style="margin:12px 0 0">Without a Mac, your messages are kept on our server so the apps can reach them. On a Mac they stay on your Mac, end-to-end encrypted: <button type="button" class="link" data-copy="${esc(origin)}">copy this page's link</button> to set it up there.</p>
  </div>`
}
