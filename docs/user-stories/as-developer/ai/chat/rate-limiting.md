# Chat Rate Limiting

> **Feature Area**: AI Chat - Rate Limiting
> **Spec File**: `specs/ai/chat/rate-limiting.spec.ts`

---

## US-AI-CHAT-RATE-LIMITING: Chat Rate Limiting

**As a** developer,
**I want to** have the AI chat enforce per-user rate limits,
**so that** individual users cannot overwhelm the AI provider or incur excessive costs.

### Acceptance Criteria

| Spec ID              | Criterion                                                                                                                                                                                                                               | Status |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-CHAT-RATE-001 | Chat enforces per-user message rate limit (default 60/min)                                                                                                                                                                              | ✅     |
| APP-AI-CHAT-RATE-002 | Rate-limited request returns 429 with `Retry-After` header                                                                                                                                                                              | ✅     |
| APP-AI-CHAT-RATE-003 | Rate limit resets after the configured window expires                                                                                                                                                                                   | ✅     |
| APP-AI-CHAT-RATE-004 | Rate limit threshold is configurable via `AI_CHAT_RATE_LIMIT` env var                                                                                                                                                                   | ✅     |
| APP-AI-CHAT-RATE-005 | Rate limit window is configurable via `AI_CHAT_RATE_WINDOW` env var                                                                                                                                                                     | ✅     |
| APP-AI-CHAT-RATE-006 | Different users have independent rate limit counters                                                                                                                                                                                    | ✅     |
| APP-AI-CHAT-RATE-007 | Rate limit response includes remaining quota information                                                                                                                                                                                | ✅     |
| APP-AI-CHAT-RATE-008 | Agent API calls respect same rate limits as user chat                                                                                                                                                                                   | ✅     |
| APP-AI-CHAT-RATE-009 | The streamed chat counts against the same per-user limit as the buffered chat, and over it answers the same 429 before any model call                                                                                                   | ✅     |
| APP-AI-CHAT-RATE-010 | On a hosted model provider a signed-in user is limited to 60 chat messages a minute when `AI_CHAT_RATE_LIMIT` is unset, a local Ollama model is not limited, and `AI_CHAT_RATE_LIMIT=0` lifts the limit                                 | ✅     |
| APP-AI-CHAT-RATE-011 | The per-user budget reaches every AI surface a person can call: transcription, attachment upload and knowledge search each answer 429 with `Retry-After` once it is spent, before any provider call, while another person is unaffected | ✅     |
| APP-AI-CHAT-RATE-012 | A chat addressed to a named agent, at `/api/agents/{name}/chat` or at `/api/ai/agents/{name}/chat`, counts against the same per-user limit as the chat, and over it answers 429 with `Retry-After` before any model call                | ✅     |

### One limit, both transports

The chat answers on two routes: `POST /api/ai/chat` returns the whole reply at once, and `POST /api/ai/chat/stream` streams it. A user has **one** window, whichever route she uses: a message sent on either counts against the same `AI_CHAT_RATE_LIMIT`, so switching transport never doubles her budget. Over the limit, the stream refuses the message exactly as the buffered chat does, the same `429` with the same body and a `Retry-After`, before the model is called and before anything is saved.

### A default limit where each question costs money (`-010`)

When `AI_PROVIDER` names a hosted provider (anything but `ollama`), a user who leaves the variable unset gets 60 messages a minute; a local Ollama model stays uncapped, since a question costs nothing there. `AI_CHAT_RATE_LIMIT=0` lifts the limit on purpose. The default covers the person chatting, on the buffered chat, its stream and a branched conversation. An app without `auth` keeps its own anonymous limit.

### One budget for every AI surface a person calls (`-011`)

The chat is not the only door to the provider. A signed-in person can also dictate (`POST /api/ai/transcriptions`), attach a file to a chat whose agent she may talk to, on a page she may open (`POST /api/ai/chat/attachments`, DEC-2091), and search the knowledge base (`POST /api/ai/rag/search`, one embedding call each). Each of those is held to the same per-person limit as the chat, counted in a window of its own so dictating a message does not spend the message, and read from the same variables: `AI_CHAT_RATE_LIMIT` when set, otherwise 60 calls a minute when `AI_PROVIDER` names a hosted provider, and no limit on a local Ollama model or with `AI_CHAT_RATE_LIMIT=0`. Over it, each surface answers the chat's `429` with a `Retry-After`, before the provider is contacted. No new variable is introduced. The per-surface criteria live with their surfaces: `APP-AI-CHAT-VOICE-011` and `APP-AI-CHAT-ATTACH-012` pin the hosted-provider default on transcription and upload. A file refused because the chat is not hers to talk to counts in no window (`APP-AI-CHAT-ATTACH-015`).

### Environment Variables

> **Note**: AI chat rate limiting is configured via environment variables, not app schema.

| Variable              | Default                                                 | Description                                           |
| --------------------- | ------------------------------------------------------- | ----------------------------------------------------- |
| `AI_CHAT_RATE_LIMIT`  | `60` on a hosted provider, none on a local Ollama model | Max messages per user per window; `0` lifts the limit |
| `AI_CHAT_RATE_WINDOW` | `60`                                                    | Window duration in seconds                            |

### Response Headers

| Header                  | Description                          |
| ----------------------- | ------------------------------------ |
| `X-RateLimit-Remaining` | Messages remaining in current window |
| `X-RateLimit-Limit`     | Total messages allowed per window    |
| `X-RateLimit-Reset`     | Timestamp when window resets         |
| `Retry-After`           | Seconds until next request allowed   |

### Implementation References

- **Spec**: `specs/ai/chat/rate-limiting.spec.ts`
- **Infrastructure**: Configured via environment variables (see table above)
