// The public front page. It is a static page, designed on its own:
// server/public/home.html, a copy of site/launch/b-waterline.html (edit the
// one in site/launch, then copy it here). It says what yapping is in plain
// words, shows the two streams with a group example, and has one button:
// Continue with Google. Signed-in visitors get "Open your chats" instead.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Platform } from './pages'
import { html } from './util'

const PAGE = readFileSync(join(import.meta.dir, '..', 'public', 'home.html'), 'utf8')
const HEAD = '<link rel="icon" href="/static/icon-192.png"><link rel="apple-touch-icon" href="/static/icon-192.png">'

const SIGNED_IN = PAGE.replace('</head>', `${HEAD}</head>`)
  .replace('href="/signin?next=/chats">Sign in</a>', 'href="/chats">Your chats</a>')
  .replace(/href="\/signin\?next=\/chats"(.*?)Continue with Google<\/a>/g, 'href="/chats"$1Open your chats</a>')
const SIGNED_OUT = PAGE.replace('</head>', `${HEAD}</head>`)

export function homePage(_origin: string, signedIn: boolean, _platform?: Platform) {
  return html(signedIn ? SIGNED_IN : SIGNED_OUT)
}
