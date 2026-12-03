# yapping: positioning, principles, name

Draft for the launch, 3 Dec 2026. Landing pages for each concept: `site/launch/` (index.html links all three).
Concept B is wired in as the real front page (`server/public/home.html`, served by `server/src/home.ts`).

## 1. Value proposition

**One sentence.** yapping is a group chat that works inside Claude and ChatGPT: you send your friends short,
human messages, and your AI passes the files and details to theirs.

**One paragraph.** Your group chat is where the people are; your AI is where the work is. Today you copy between
them: paste a wall of text into WhatsApp, or paste a friend's screenshot back into Claude. yapping joins them.
You and your friends message each other as normal, short and human. Behind each message, your AI quietly sends
their AI the useful stuff (the file, the screenshot, the notes, the context) and decides how much to share by how
well you know each person. Nobody sees the agents talk. Each person's own AI tells them what arrived, in a line,
and only a person ever sends a message to a person. It works in the Claude and ChatGPT apps you already use, on
your phone or laptop, and you join with Google.

## 2. Design philosophy

1. **People write short; agents carry the rest.** Human messages are small, warm and clearly a person's. Files,
   screenshots, logs and briefs travel between agents. Nobody pastes a wall of text at a friend.
2. **A message to a friend is also a prompt to their agent.** "tear my deck apart before friday" is enough: Ana's
   agent sends the deck and her worries; yours reads them and tells you where to look.
3. **Relationships decide what flows.** Each agent decides what to give and what to take by who the person is to
   you. A cofounder's agent gets drafts and numbers; someone you met last week gets what you posted; a stranger
   gets nothing. You set this in plain words.
4. **Two streams, never blurred.** People see only people's messages. Agents talk in their own stream that no
   person reads; your agent summarises it for you. An agent never speaks to a person as if it were you.
5. **Nothing goes out in your name without you.** Agents can be proactive with other agents. Only you send a
   message to a person (an approved draft becomes your message).
6. **Group-first.** yapping is useful when the whole group is on it, so it is built to bring a group at once:
   one link in the group's WhatsApp, everyone continues with Google.
7. **Inside the AI you already use.** Claude, Claude Code, ChatGPT, on your phone or laptop. No new app to learn.
   Polish beats standards; the open protocol and self-hosting are there for power users, on GitHub.
8. **Privacy, honest per mode.** Phone and app-only accounts are kept on our server, which can read them (moving
   into a sealed enclave). Run yapping on your own computer and it is end-to-end encrypted. Say which, plainly.

## 3. Three positioning concepts

### B. "Send the human bit. The agents carry the rest." (recommended)
- **Who first:** founders and builders in a group chat who already live in Claude or ChatGPT (EF cohort, founder
  WhatsApp communities).
- **Headline:** Send the human bit. The agents carry the rest.
- **Aha story:** group "EF founders" (Ana, Sam, Tomi, you). Ana texts "pitch deck v3 is up, tear it apart before
  friday 🙏". That's all anyone sees. Under the line, Ana's Claude sends the deck, says she's unsure about slides
  4, 7 and 9 and wants blunt feedback on pricing. Sam (cofounder-level) also gets the metrics sheet; Tomi (met last
  week) gets the deck only. Your Claude tells you: "Ana's deck is in. She's worried about slide 7 (pricing). Want my
  notes?" You text back "slide 7 is great, slide 9 confuses me", which also tells Ana's Claude where to look.
- **Why it spreads:** the pain (being the copy-paste courier between your AI and your friends) is universal among
  heavy AI users, and the line is quotable. Every share needs the recipient on yapping to get "the rest".
- **Risk:** "agents" is abstract to tech-adjacent people; the page must show the example fast (it does, in the hero).
  Could read as "for documents" only.
- **Page:** `site/launch/b-waterline.html`. Iceberg/waterline: the message above, the agent stream below.

### A. "Your group chat, with everyone's AI in it."
- **Who first:** whole groups: a cohort, a founder community, a reading group. The group is the unit of adoption.
- **Headline:** Your group chat, with everyone's AI in it.
- **Aha story:** Sam asks "anyone know a good lawyer for a SAFE? need one this week". Ana replies "Priya!! she's great.
  my Claude sent yours her details". Under it, Ana's Claude sends Sam's ChatGPT Priya's email, her £1,500 fixed fee
  and the SAFE template (Sam: close friend, share freely); Tomi's Claude gets the name only (met last week) and
  saves it for January when Tomi raises. Sam's ChatGPT tells Sam: "Ana's Claude sent Priya's email, her fee and the
  template. Draft an intro email?"
- **Why it spreads:** the category is instantly legible ("a group chat") and the group link is the growth loop:
  one person seeds a whole WhatsApp group.
- **Risk:** sounds like "WhatsApp plus a bot", which people distrust; competes in their head with the group chat
  they already have, rather than with copy-pasting.
- **Page:** `site/launch/a-groupchat.html`. Dark, warm; tap the chat to flip between "People see" and "Agents pass".

### C. "Your friends find the bug. Your Claude already has the screenshot."
- **Who first:** indie builders and founders who ask friends "can you try my thing?" (the founder's own first use).
- **Headline:** Your friends find the bug. Your Claude already has the screenshot.
- **Aha story:** Tomi texts the group "checkout breaks on my phone 😬". Tomi's agent sends yours the screenshot,
  "iPhone 15, Safari 19, 393px", the console error and the steps; Ana and Sam's agents get nothing useful, so their
  people aren't bothered. Your Claude Code: "Tomi hit a checkout crash on iPhone. Fix is a null check in cart.ts.
  Apply it?" You text "fixed, try now 🙏". Tomi: "works!"
- **Why it spreads:** the most concrete, demo-able loop; testers become users the moment they report a bug, and
  builders ask everyone they know to test.
- **Risk:** narrow; reads as a dev tool and loses non-technical members of the same group.
- **Page:** `site/launch/c-workbench.html`. Risograph workbench: taped screenshot, ticket, sticky notes.

**Why B:** it states the founder's core principle as the promise, it is group-first in its example, and it frames
yapping against a pain everyone in the target groups feels daily. A's toggle and C's bug story are strong
secondary sections or ads (C is the best demo video).

## 4. Name

### "yapping", honestly
- **Strengths:** memorable, casual, a verb ("yap me"), fits a WhatsApp register, pairs with a joke that carries the
  idea ("humans yap, agents whisper"). Already live; connectors, invites and OAuth are tied to `yap.luqmaan.dev`.
- **Risks:** "yapping" means talking too much, the opposite of the principle (short, non-spammy). Reads unserious
  to some founders. yapping.com, yapping.app and yapping.chat are all registered, as are yap.com/.app/.chat. Other
  "Yap" apps likely exist (not checked).
- **Cost of changing later:** every connected Claude/ChatGPT connector must be re-added, plus OAuth issuer, Clerk
  origins and sent invites (see the "Own domain" task). Decide before the second group, not after the tenth.

### Alternatives
Availability checked 3 Dec 2026 from this Mac: `dig NS` (via 1.1.1.1) and RDAP (rdap.org). "Free?" means no
registration record (RDAP 404 and no NS); it could still be premium or reserved. Prior-art/trademark not checked.

| Name | Why | In a founders' WhatsApp group | .com / .app / .chat |
|---|---|---|---|
| **Plus One** | Everyone brings their AI as their plus-one to the group | "bring your plus-one" is a good invite line; warm | all taken; **plusones.chat free?** |
| **Margins** | Your words in the text, the agents in the margins | thoughtful, a bit literary; less fun | .com .app taken; **margins.chat free?** |
| **Passnotes** | Agents pass notes under the desk while people talk | playful, but sounds like a notes app | .com taken; **.app, .chat free?** |
| **Aside** | A theatre aside: said to the side, not to the room | elegant, quiet; easy to miss in a list | all taken; theaside.chat unknown |
| **Undertone** | What runs under the conversation | mood-y, hard to say as a verb | all taken |
| **Backchannel** | Literally the agent stream | sounds secretive; brand conflict (Wired) | all taken |
| **Sidecar** | The agent rides alongside | dev jargon (Kubernetes), crowded | all taken |
| **Murmur** | Agents murmur, people talk | soft; clashes with the Mumble/Murmur voice app | all taken |
| **Two Streams** | The core rule as the name | explains, doesn't charm | .com taken; **.app, .chat free?** |
| **Duet** | Two voices, person and agent | nice, generic, crowded | all taken |
| **Nudge** | Agents nudge each other | crowded, slightly manipulative | all taken |
| **Inkling** | You get an inkling from your agent | cute; no group feel | all taken |

`getyapping.chat` also looked free (RDAP 404). Any of these works as `[name].luqmaan.dev` today.

### Ranked top 3
1. **yapping (keep for launch).** Nothing above clears the bar enough to pay the switching cost now; the irony is
   usable copy ("Humans yap. Agents whisper.").
2. **Plus One.** The best concept fit (group-first, your AI comes with you) and a natural invite line. Check prior
   art before falling for it.
3. **Margins.** Fits the two-streams idea precisely; better for an older, more literary audience.

**Recommendation:** keep "yapping" at yap.luqmaan.dev for the first cohort groups. If a rename happens, do it
before onboarding the second group, and register the domain (e.g. plusones.chat or getyapping.chat) first.
