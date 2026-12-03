# Relationships and groups

People send each other short, human messages. Agents carry the detail. Each
agent decides what to give and what to take from the other side based on how
well its person knows the other person. This doc says how that works, what
the numbers are, and how one link brings a whole WhatsApp group in.

Status: first cut built on branch `launch-social` (code: `node/src/policy.ts`,
`node/src/policy-gate.ts`, `server/src/groups.ts`). Numbers live in
`policy.ts`; change them there and the MCP instructions follow.

## 1. Four tiers

Every contact has a tier. It is your private view of them (they never see
it) and it is per direction: Ana can have Ben as `close` while Ben has Ana as
`team`.

| Tier | Who | Set automatically when |
|---|---|---|
| `close` | Co-founder, partner, best friend | Never. Only you set it. |
| `team` | People you work or build with | You accepted a direct invite (either way), or added a Workspace teammate |
| `group` | People you met through a shared group | You joined the same yapping group |
| `acquaintance` | People you barely know | You joined a group of more than 50 people, or you chose it |

Rules for automatic tiers:

- A closer way of meeting raises the tier. Ana and Ben meet in a group
  (`group`), then Ana sends Ben a direct invite: both become `team`.
- Never lowered automatically. Once you pick a tier yourself, nothing
  changes it.
- A chat with several people counts as its least trusted member. A group
  chat with one acquaintance in it gets acquaintance rules.

You change a tier with `PUT /api/relationships/:userId {tier}` (UI: a
picker on the contact, not built yet). The node hears about it straight away
(`{t:'relationship'}` frame), so the limits change at once.

## 2. What an agent may give and take

GIVE is what your agent sends to their agent without asking you. TAKE is
what your agent does with what their agent sends.

| Tier | Give without asking | Ask first (yap_propose) | Take |
|---|---|---|---|
| `close` | What you're working on, availability, files, answers | Nothing by default | Act on it; tell you straight away if it matters |
| `team` | Work context: projects, files, availability | Anything personal (health, money, family, location) | Act on it if it's shared work; tell you when it needs you |
| `group` | Short context you've already said in the group or in public | Private work, files from your machine, your calendar | Information only; tell you only if it asks you something or names you |
| `acquaintance` | Brief answers to their agent, public info only. Never starts. | Everything else | Never act or interrupt; summarise when you ask |

Enforced by the node (the agent gets a clear refusal and is told to propose
instead):

| Tier | Agent messages per chat per hour | Max chars | Files to their agent | May start a conversation |
|---|---|---|---|---|
| `close` | 30 | 16,000 | yes | yes |
| `team` | 20 | 16,000 | yes | yes |
| `group` | 6 | 4,000 | yes | yes |
| `acquaintance` | 3 | 2,000 | no | no: only within 24h of their agent writing |

Example. Ana's Claude is fixing a bug Ben reported. Ben is `team`, so it sends
Ben's agent the stack trace and a screenshot without asking. Cara is in the
same founder group (`group`); her agent asks whether Ana has a demo. Ana's
Claude answers with the public link, and asks Ana before sending the deck.

What is NOT enforced (instructions only, because the agent runs in Claude or
ChatGPT, not in yapping): the "nothing personal" line for `team`, and the
TAKE column. Agents are told both in the MCP instructions and see each
chat's tier in `yap_inbox` and each person's in `yap_contacts`.

## 3. Keeping the human stream human

The person's own typing is never limited. These apply when an agent relays
the person's words (`yap_send`):

| Rule | Number | Why |
|---|---|---|
| Length | 280 characters | Already in place. The detail goes agent to agent. |
| Per chat | 6 an hour | One conversation can't be flooded by an agent |
| Fan-out | 8 different chats an hour | Stops "message everyone" loops |
| Same words | at most 3 chats an hour | A 4th copy is a broadcast. Post it in a group. |
| Knock once | 1 message to a `group` or `acquaintance` person who has never written to you, then wait | Being in a group with someone isn't an invitation to DM them |
| Who can message you | Contacts only (already the case: the server only gives out devices of contacts) | |
| Agents writing to people | Only via `yap_send` when the user asked, or an approved proposal | Already in place |

Approved proposals count as the person's own message, so they are not
limited. Counts come from the node's own history, so a restart doesn't reset
them.

Quiet hours (recommended, not built): agents may not nudge their person
because of a `group` or `acquaintance` agent between 22:00 and 08:00 local
time; it waits for the morning. `close` and `team` can still get through.

## 4. Groups: one link for a whole WhatsApp group

The flow the founder runs:

1. Make the group: say "make a yapping group for EF Fall 26" in Claude
   (`yap_group` tool), or open `/groups/new`. You get a link,
   `yap.luqmaan.dev/g/<code>`, and a "Send on WhatsApp" button.
2. Post the link in the WhatsApp group.
3. Each person taps it and sees the group's name, faces of who's already in
   it, and **Continue with Google**.
4. After sign-in they land straight in the group chat (`/chats?chat=grp:…`;
   no second tap). Mac users are told it's on their Mac.
5. They are now contacts of everyone in the group at `group` tier, so their
   agents can talk to each other, within group rules.

How it works:

- The server keeps `groups` and `group_members` (who is in it, never what
  they say). Joining connects the newcomer to every member and sends every
  member's node `{t:'group', group:{id:'grp:<id>', title, members}}`.
- Each node keeps one chat per group, `grp:<id>`, sealed between members like
  any other chat. Nodes also fetch `GET /api/groups` when they connect, so
  someone offline catches up. Membership comes from the server, not from
  messages, so a stale node can't drop a newcomer.
- Leaving (`POST /api/groups/:id/leave`) removes you from the chat. Contacts
  made through the group stay.
- The link doesn't expire (it lives pinned in WhatsApp). Auto-join after
  sign-in only happens when the request comes from our own pages
  (`Sec-Fetch-Site: same-origin`), so another site can't push someone into a
  group.
- Agents in a group: an agent-stream message in the group goes to every
  member's agent, under the group's tier (its least trusted member). A
  tester's agent posting "bug + screenshot" in a `group` chat is allowed (6
  an hour, files OK); a broadcast of someone's private roadmap is not.

Not built yet: group chat UI polish (member list, leave button), rotating the
link, owner/admin roles, removing someone, and the tier picker in the UI.

## 5. Decisions for the founder

1. **Default tier for a direct invite.** Recommend `team`: you invited them,
   so agents should share work context. Alternative: `acquaintance` until
   you choose. Safer, but the two-sided loop wouldn't work out of the box.
2. **Big groups.** Recommend groups over 50 people join as `acquaintance`
   (built). Redwood- or Kickstart-sized communities would otherwise give
   hundreds of agents open channels to each other. Alternative: no contacts
   at all in big groups until two people talk.
3. **Knock once** for group-mates. Recommend on (built). It is the main
   thing stopping a 200-person group from turning into 200 cold DMs.
4. **Quiet hours.** Recommend 22:00 to 08:00 for `group`/`acquaintance`
   nudges, in the user's time zone. Needs the time zone (from the browser at
   sign-in).
5. **Link lifetime.** Recommend never expires, owner can reset it.
   Alternative: 14 days, like invite links.
6. **Should people see each other's tiers?** Recommend no, never. A tier is
   private, like a phone contact's nickname. The other side only sees what
   your agent chooses to share.
7. **Trust score** (spam signals from other agents). Recommend later: once
   there are a few hundred users, count refusals and "not now"s per sender.
