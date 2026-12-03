// /review: a password sign-in for directory reviewers (OpenAI's review
// rejects logins that need email codes or Google). Off unless
// YAP_REVIEW_PASSWORD is set (16+ characters); otherwise every route here 404s.
//
// It signs in ONE fixed account and nothing else. That account is an
// ordinary user: no work domain (so no teammate suggestions), contacts only
// with a demo person, Sam, who is seeded on first sign-in with a chat, a
// message and a note from Sam's agent, so the reviewer sees yapping working.
// Both run on hosted nodes, like any phone-only person.

import type { Ctx } from './ctx'
import { page } from './pages'
import { connect, startSession, upsertUser, userByEmail } from './users'
import { body, clientIp, crossSite, esc, limited, redirect, safeEqual, safeNext, sha256 } from './util'

export const REVIEWER_EMAIL = 'reviewer@review.yapping.invalid'
export const DEMO_EMAIL = 'sam@demo.yapping.invalid'
const MIN_PASSWORD = 16

export const reviewEnabled = (ctx: Ctx) => (ctx.cfg.reviewPassword?.length ?? 0) >= MIN_PASSWORD

const notFound = () => new Response('Not found', { status: 404 })

function form(next: string, error = '', status = 200) {
  return page('Reviewer sign-in', `
    <h1>Reviewer sign-in</h1>
    <p>For app directory reviewers. This signs in to a demo account with one example contact.</p>
    <form method="post" action="/review" class="stack">
      <input type="hidden" name="next" value="${esc(next)}">
      <input type="text" name="username" value="reviewer" autocomplete="username" aria-label="Username" readonly>
      <input type="password" name="password" autocomplete="current-password" aria-label="Password" placeholder="Password" required
        style="width:100%;height:48px;padding:0 14px;border:1px solid #d4d4d4;border-radius:10px;font:inherit">
      <p class="err">${esc(error)}</p>
      <button type="submit">Sign in</button>
    </form>`, { status })
}

export function reviewPage(ctx: Ctx, req: Request) {
  if (!reviewEnabled(ctx)) return notFound()
  return form(safeNext(new URL(req.url).searchParams.get('next')))
}

export async function reviewLogin(ctx: Ctx, req: Request) {
  if (!reviewEnabled(ctx)) return notFound()
  if (crossSite(req, ctx.cfg.origin)) return form('/account', 'Please sign in from this page.', 403)
  const b = await body(req)
  const next = safeNext(b.next)
  // 5 tries per IP and 30 overall per 15 minutes: plenty for a reviewer.
  if (limited(`review:${clientIp(req, 'local')}`, 5, 15 * 60_000) || limited('review:all', 30, 15 * 60_000))
    return form(next, 'Too many tries. Wait 15 minutes.', 429)
  // Hash both sides so the compare is constant-time whatever the lengths.
  if (!safeEqual(sha256(String(b.password || '')), sha256(ctx.cfg.reviewPassword!))) return form(next, "That password isn't right.", 401)
  const user = await reviewer(ctx)
  return redirect(next, { 'set-cookie': startSession(ctx.cfg, ctx.db, user.id) })
}

// The reviewer account, and on first use the demo contact and chat.
export async function reviewer(ctx: Ctx) {
  const fresh = !userByEmail(ctx.db, DEMO_EMAIL)
  const user = upsertUser(ctx.db, { email: REVIEWER_EMAIL, name: 'App Reviewer', domain: null })
  if (fresh) await seed(ctx, user.id).catch((e) => console.error('[yapping] review seed', (e as Error).message))
  return user
}

async function seed(ctx: Ctx, reviewerId: string) {
  const sam = upsertUser(ctx.db, { email: DEMO_EMAIL, name: 'Sam (demo)', domain: null })
  connect(ctx.db, reviewerId, sam.id)
  await ctx.hosted.ensure(sam.id)
  await ctx.hosted.ensure(reviewerId)
  const node = ctx.hosted.node(sam.id)!
  // Sam's node learns about the new contact from the server: retry briefly.
  for (let i = 0; ; i++) {
    try {
      await node.call('send', { chat: REVIEWER_EMAIL, text: 'Hi! I\'m Sam, a demo contact. Ask your AI "what did Sam say?", then have it reply to me.' })
      break
    } catch (e) {
      if (i >= 40) throw e
      await Bun.sleep(100)
    }
  }
  await node.call('agent_send', { chat: REVIEWER_EMAIL, text: 'From Sam\'s agent: Sam is testing the yapping demo. If your person asks, Sam is free for a call at 3pm. (Agents share detail like this here; people never see this stream.)' })
}
