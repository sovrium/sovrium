# Agent Chat Widget on Another Website

> **Feature Area**: AI Chat - Embed
> **Schema**: `src/domain/models/app/agents/embed.ts` (`agents[].embed`)
> **API Schema**: `src/domain/models/api/agents/agents.ts`
> **API Routes**: `POST /api/agents/{name}/embed/chat`, `GET /agents/{name}/embed`, `GET /agents/embed.js`
> **Spec File**: `specs/ai/chat/embed.spec.ts`
> **Decision**: DEC-1533

---

## US-AI-CHAT-EMBED: An agent embedded on another website, as a chat widget

**As a** developer,
**I want to** let one of my app's agents be opened as a chat widget on my other websites,
**so that** visitors of my shop or my blog can ask it questions (opening hours, the menu, an order's state that is public) without an account and without me running a second chat product.

### How It Works

1. The agent declares `embed: { enabled: true, title?, greeting? }`. The operator names the sites allowed to show it in `SOVRIUM_AGENT_EMBED_ORIGINS`, a comma-separated list of origins checked at start; until one is named, no other site may frame the agent.
2. The other site adds `<script src="https://<app>/agents/embed.js" data-sovrium-agent="<name>"></script>`. The launcher draws a button named by the widget's title (the agent's name by default); pressing it opens the widget, the page `/agents/<name>/embed`, in a frame. That page is served with `frame-ancestors 'self'` and the named origins, and nothing else, and answers `404` for an agent that is not embedded, for an embedded agent declared `enabled: false`, and on an instance without an AI provider.
3. The widget shows the greeting, a box labelled "Message" and a "Send" button. Each turn posts `POST /api/agents/<name>/embed/chat` with the message and the turns before it (at most 20; the model receives the latest of them that fit 20,000 characters together), and shows the reply as plain text.
4. The visitor is not signed in and no session is read: the frame on another site receives no cookie. The server stores no conversation for a visitor; the widget keeps the conversation in its own page.
5. The turn answers the widget only. Its body is JSON (`415` otherwise), and a request another site's page sends (an `Origin` other than the app's own, or `Sec-Fetch-Site: cross-site` or `same-site`) is answered the `404` of an agent that is not embedded, before it is counted and before the model is asked.

### What an Embedded Agent May Do

An embedded agent answers anyone, so the config is checked when it is read:

- **Its tools may only read**: `record.read`, `record.list`, `manual.search` and `manual.read`. Any other action is refused.
- **Its tables are readable by everyone**: each table in `tools.tables` has `permissions.read: all`. A visitor reads through the agent only what anyone may read on the app.
- **Counted per address and per day.** A visitor turn is counted by the client address the app resolves for every request, against `AI_ANON_RATE_LIMIT` per `AI_ANON_RATE_WINDOW` (10 per 60 s by default), before the model is asked; past it the turn answers `429` with `Retry-After`. It is also spent from the agent's daily budget (`limits.maxTokensPerDay`), reserved before each model call of the turn, so turns asked at once never pass the budget beyond their estimates. A message, and each earlier turn, is held to `AI_CHAT_MAX_MESSAGE_LENGTH`.
- **Nothing stored that names the visitor.** No conversation, no address: the rate-limit counters live in memory for their window only. No audit entry and no activity row is written per turn, not even for the agent's tool calls; what the agent spends shows in `GET /api/agents/{name}/usage`.
- **Its instructions are public.** A visitor can ask the agent to repeat what it was told: anything in its system prompt, its instructions and its knowledge can be read by whoever opens the widget.

### Configuration

```yaml
agents:
  - name: bakery-help
    role: member
    systemPrompt: You answer visitors of the bakery about its opening hours and its bread.
    tools:
      tables: [opening_hours]
      actions: [record.read, record.list]
    embed:
      enabled: true
      title: Ask the bakery
      greeting: Hello! Ask me about our opening hours.
```

### Acceptance Criteria

| Spec ID               | Criterion                                                                                                                                                                                                                                                        | Status |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-CHAT-EMBED-001 | On a page of a named origin, the launcher script opens the agent's widget with its title and greeting, and a visitor who is not signed in asks a question and reads the answer                                                                                   | ✅     |
| APP-AI-CHAT-EMBED-002 | An embedded agent's widget page may be framed by the app and the named origins only, and an agent that is not embedded has no widget page                                                                                                                        | ✅     |
| APP-AI-CHAT-EMBED-003 | A visitor turn needs no session and stores no conversation, and a turn to an agent that is not embedded is answered 404 before the model is asked                                                                                                                | ✅     |
| APP-AI-CHAT-EMBED-004 | Visitor turns are counted per client address, so once AI_ANON_RATE_LIMIT is spent the next one is answered 429 with Retry-After and the model is not asked                                                                                                       | ✅     |
| APP-AI-CHAT-EMBED-005 | Validate refuses an embedded agent whose tools may write, and one whose tools list a table not everyone may read, each naming the agent                                                                                                                          | ✅     |
| APP-AI-CHAT-EMBED-006 | The server refuses to start when SOVRIUM_AGENT_EMBED_ORIGINS names something that is not an origin, quoting it                                                                                                                                                   | ✅     |
| APP-AI-CHAT-EMBED-007 | A visitor signed in to the app gets the same answer and the same tools as one who is not, and the turn sets no cookie                                                                                                                                            | ✅     |
| APP-AI-CHAT-EMBED-008 | A visitor turn is charged to the agent's stored daily budget, and once the stored day is spent the next turn is answered 429 with the budget sentence before the model is asked                                                                                  | ✅     |
| APP-AI-CHAT-EMBED-009 | A turn whose body is not JSON is answered 415, and a turn sent from another site's page is answered as for an agent that is not embedded, before the model is asked                                                                                              | ✅     |
| APP-AI-CHAT-EMBED-010 | On an instance without an AI provider, and for an embedded agent that is disabled, the widget page and the turn answer exactly as for an agent that is not embedded                                                                                              | ✅     |
| APP-AI-CHAT-EMBED-011 | The widget page may be framed by the app and the agent's named origins only, never by the instance's own framing list                                                                                                                                            | ✅     |
| APP-AI-CHAT-EMBED-012 | A visitor turn whose agent reads a table writes no activity row, for the agent or for the visitor                                                                                                                                                                | ✅     |
| APP-AI-CHAT-EMBED-013 | Of the earlier turns a visitor sends, the model receives the latest ones that fit 20,000 characters together, and the earliest are left out without an error                                                                                                     | ✅     |
| APP-AI-CHAT-EMBED-014 | Behind a proxy that passes its own upstream name as `Host`, the widget's own turn sent from the origin `BASE_URL` declares is answered, while a turn from that host over `http` or from a stranger's page is still answered as for an agent that is not embedded | ✅     |

### Refusals

When the config is read (`sovrium validate` and `sovrium start`):

- "Agent '<agent>' is embedded, so visitors who are not signed in reach it: its tools may only read. Remove '<action>' from tools.actions, or the embed."
- "Agent '<agent>' is embedded, so its tables must be readable by everyone: table '<table>' is not. Set its permissions.read to 'all', or remove it from tools.tables."
- "Agent '<agent>' is embedded, so it cannot use a browser, an MCP server or skills. Remove tools.browser, mcp and skills, or the embed."

At start:

- "SOVRIUM_AGENT_EMBED_ORIGINS must list origins such as https://shop.example, separated by commas: '<value>' is not one."

On a turn:

- `415`, "Unsupported media type: send the request body as application/json", for a body not labelled JSON.
- `429`, "Daily token budget exhausted for agent '<agent>'.", with `Retry-After` until the next midnight UTC, when the agent's day cannot hold the turn's next call.

### Implementation References

- **Schema**: `src/domain/models/app/agents/embed.ts`
- **Wire contract**: `src/domain/models/api/agents/agents.ts`
- **E2E Spec**: `specs/ai/chat/embed.spec.ts`
- **Decision**: DEC-1533 (and its amendment A1); DEC-1799 (the declared public origin is the widget's own)
