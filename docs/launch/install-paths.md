# Install paths: fewest clicks per app (2026-12-03)

This updates [../surfaces-and-install.md](../surfaces-and-install.md) (2026-11-04). The `/add` page ([server/src/add.ts](../../server/src/add.ts)) puts these paths in front of people. **[I]** marks my inference; everything else has a source number from the list at the end.

## What changed since November

- **Claude has a documented install link that fills in the connector.**
  - It opens the Add custom connector form with our name and URL already in it. The person clicks **Add** and signs in [S1, S6].
  - This is our "one button" for Claude.
- **ChatGPT dropped the Developer mode requirement for custom servers.** Instead, the person ticks a risk warning for each server [S18].
  - Writes from a custom server still only work on Business and Enterprise/Edu. Pro is read/fetch only [S18].
  - ChatGPT has **no** link that fills in a custom server (issue #223, still open) [S23].
- **Mobile.** Adding a connector in the Claude mobile app is now in beta. The web and desktop app are still the main path [S4].
- **Our old copy is wrong.** "Settings › Apps › Advanced › Developer mode › Create app" is out of date. `/add` replaces it.
  - The front page, `addToClaude()` and `phoneSetup()` still say the old thing. The brand/landing branch should link to `/add` instead.

## Per app

| App | Today: unlisted (custom connector) | After a directory listing |
|---|---|---|
| **claude.ai (web)** | 1. Tap **Add to Claude** on `/add`. It opens `claude.ai/customize/connectors?modal=add-custom-connector&connectorName=yapping&connectorUrl=…` [S1]. 2. Click **Add**. 3. Sign in with Google, then **Allow**. **3 clicks.** If they had to sign in to Claude first, the pre-fill is lost and they tap the button again [S7] | Listing URL `claude.ai/directory/connectors/<slug>` [S1], then **Connect**, then sign in. **2–3 clicks** |
| **Claude Desktop** | The same link. It opens in the browser, and connectors sync to Desktop [S2]. `claude://` has **no connector route** [S10] | Same as web |
| **Claude iOS/Android** | iOS: Apple's app-link file hands `?modal=add-custom-connector` links to the app [S8], but whether the app then shows the form is **untested** [I]. Fallback: add it once on the web; it then appears in the app [S2] | iOS: `/directory/*` opens Safari, not the app (#1238) [S9] |
| **Claude Team/Enterprise** | An owner adds it once: `claude.ai/admin-settings/connectors?modal=add-custom-connector&…` [S1]. Each member then clicks **Connect** [S2] | An owner enables the listing |
| **Cowork** | Shares the account's connectors [S2] | Same |
| **chatgpt.com** | 1. chatgpt.com/plugins. 2. **+**. 3. **Add custom MCP server**. 4. Name and URL. 5. Tick "I understand". 6. **Create as a plugin**. 7. Install. 8. OAuth. Then `@yapping` in a chat [S18, S20]. **About 8 clicks plus a paste** | Listing link `chatgpt.com/plugins/plugin_…`, then **Install plugin**, then **Connect** [S21, S24]. **3 clicks** |
| **ChatGPT desktop app** | Custom servers can only be added on the web; the desktop app then has it [S18] | Plugins in the sidebar [S21] |
| **ChatGPT iOS/Android** | Can't add a custom server on mobile [S18, S22] | The listing link opens the app, which then bounces to Safari (community report, 2026-11-04) [S25] |
| **Claude Code** (footnote) | `claude mcp add --transport http yapping https://yap.luqmaan.dev/mcp`, then `/mcp` to sign in [S16]. Connectors added on claude.ai also appear when Claude Code is signed in to the same account [S5] | Same |
| **Codex CLI and the Codex view** | `codex mcp add yapping --url https://yap.luqmaan.dev/mcp` detects OAuth and opens the sign-in. Sign in again later with `codex mcp login yapping` [S26, S27] | Same |

### ChatGPT by plan (help article updated about 2026-11-28) [S18, S19]

| Plan | Add a custom server? | `yap_send` (write) works? |
|---|---|---|
| Free, Go | No (pricing page: Developer mode = No) | No |
| Plus | The help article doesn't mention Plus. The pricing page lists "Developer mode (beta)" | **Unconfirmed, probably not** [I]. Test on a real Plus account |
| Pro | Yes | **No**: read/fetch only |
| Business | Admins and owners add it and publish it to the workspace | Yes |
| Enterprise/Edu | Admins, owners, and members given "Create plugins with MCPs" | Yes |

**What this means [I]:**
- Unlisted, ChatGPT only works fully for Business teams.
- For consumers, the ChatGPT directory listing is the real install path. Until then, `/add` tells Plus/Pro users that sending may be blocked, and points Free/Go users to Claude or `/chats`.

### `.mcpb` (Claude Desktop extension)

- Double-click, drag it in, or Settings › Extensions › Install. It works in **Claude Desktop only** [S12].
- It runs a *local stdio* server. Ours is the Mac node, which keeps messages on the Mac, end-to-end encrypted. That is the real advantage over the remote connector, which uses a hosted node our server can read.
- It does nothing on web, mobile, ChatGPT or Cowork [S12, S13].
- The directory no longer accepts `.mcpb` submissions [S12].
- Team/Enterprise can block it with an allowlist [S14].
- Wrapping the remote server in an `.mcpb` (via `mcp-remote`) would be a worse copy of the install link [S15; I].
- **Keep `.mcpb` as the "private, on my Mac" option**, not the default install.

## Sources

Dates: "u" = undated, retrieved 2026-12-03.

- S1 [Directory vs custom connectors](https://claude.com/docs/connectors/building/directory-vs-custom) (u)
- S2 [Get started with custom connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) (≈2026-11-30)
- S3 [Add an unlisted connector](https://claude.com/docs/connectors/custom/add-unlisted) (u)
- S4 [Use connectors](https://support.claude.com/en/articles/11176164-use-connectors-to-extend-claude-s-capabilities) (u)
- S5 [Connectors: getting started](https://claude.com/docs/connectors/getting-started) (u)
- S6 [claude-ai-mcp#74](https://github.com/anthropics/claude-ai-mcp/issues/74) (closed 2026-05-13)
- S7 [#895](https://github.com/anthropics/claude-ai-mcp/issues/895) (2026-08-19/21)
- S8 [claude.ai AASA](https://claude.ai/.well-known/apple-app-site-association) (2026-11-21)
- S9 [#1238](https://github.com/anthropics/claude-ai-mcp/issues/1238) (2026-11-08)
- S10 [Open Claude Desktop with a link](https://support.claude.com/en/articles/14729294-open-claude-desktop-with-a-link) (2026-06-30)
- S12 [MCPB](https://claude.com/docs/connectors/building/mcpb) (u)
- S13 [Desktop vs web connectors](https://support.claude.com/en/articles/11725091-when-to-use-desktop-and-web-connectors) (2026-10-23)
- S14 [Extension allowlist](https://support.claude.com/en/articles/12592343-enabling-and-using-the-desktop-extension-allowlist) (u)
- S15 [claude-code#105428](https://github.com/anthropics/claude-code/issues/105428) (2026-10-27)
- S16 [Claude Code MCP](https://code.claude.com/docs/en/mcp) (u)
- S18 [Connecting custom MCP servers](https://help.openai.com/en/articles/12584461) (≈2026-11-28)
- S19 [chatgpt.com/pricing](https://chatgpt.com/pricing/) (u)
- S20 [Connect and test your plugin](https://developers.openai.com/plugins/deploy/connect-chatgpt) (u)
- S21 [Plugins in ChatGPT](https://help.openai.com/en/articles/20001256-plugins-in-chatgpt) (u)
- S22 [Plugin guidelines](https://developers.openai.com/plugins/plugin-guidelines) (u)
- S23 [apps-sdk-examples#223](https://github.com/openai/openai-apps-sdk-examples/issues/223) (2026-07-04, open)
- S24 [Submit your plugin](https://developers.openai.com/plugins/deploy/submission) (u)
- S25 [Community: plugin links on iOS](https://community.openai.com/t/plugin-directory-links-chatgpt-com-plugins-open-the-ios-app-and-then-redirect-to-safari/1412807) (2026-11-04)
- S26 [Codex CLI reference](https://developers.openai.com/codex/cli/reference) (u)
- S27 [Codex MCP](https://developers.openai.com/codex/mcp) (u)

## Not verified (test with real accounts)

1. The Claude install link on a **Free** account that already has one custom connector: what error does it show?
2. The install link in the **Claude iOS app**.
3. Whether `yap_send` and the sidebar's app-only writes work for **Plus** and **Pro** custom servers.
4. Whether ChatGPT's custom-server path still reads "Create as a plugin". The UI wording changes often.
