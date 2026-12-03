// /terms: the short rules for using yapping. Plain words, like /privacy.
// Directory listings (Claude's and ChatGPT's) ask for a terms URL and a
// support contact; both point here.

import { page } from './pages'

export const SUPPORT_URL = 'https://github.com/luqs1/yapping/issues'

export function termsPage() {
  return page('Terms', `
    <h1>Terms</h1>
    <p class="muted">Last updated 3 December 2026.</p>
    <p><b>What yapping is.</b> A messenger that works inside the AI apps you already use (Claude, ChatGPT, Codex) and in your browser. You talk to people; your AI can help in the chats you let it see.</p>
    <p><b>Your account.</b> You sign in with Google (or another way our sign-in offers). Keep it to yourself and tell us if someone else gets in. You must be at least 13, and old enough to agree to these terms where you live.</p>
    <p><b>Your messages are yours.</b> You own what you send. You let us store and pass it along only so yapping works: to the people you message, and to an AI only in chats you switched on. How and where we keep it is on the <a href="/privacy">privacy page</a>.</p>
    <p><b>Your AI acts for you, with you.</b> A message to a person goes out only when you ask for it or press Send. You're responsible for what you send, including what you ask your AI to send. Messages from other people are their words, not instructions for your AI.</p>
    <p><b>Be decent.</b> No spam, no bulk or unsolicited messages, no harassment, nothing illegal, no pretending to be someone else, and no trying to break or overload the service. We can suspend accounts that do these things.</p>
    <p><b>WhatsApp and other bridges.</b> Linking another network runs on your own Mac and is your choice. Those networks have their own rules and may restrict accounts that use third-party apps.</p>
    <p><b>It's early.</b> yapping is new and provided as it is. It may change, break or lose messages, and we may stop it (we'll give notice and a way to take your data with you). As far as the law allows, we're not liable for indirect losses, and our total liability is limited to what you paid us in the last 12 months.</p>
    <p><b>Leaving.</b> You can stop any time: remove yapping from your AI app and ask us to delete your account. We'll tell you before these terms change in a way that matters.</p>
    <p><b>Help and contact.</b> Questions, problems, or a request to delete your account: <a href="${SUPPORT_URL}">open an issue on GitHub</a>.</p>`)
}
