# AI Chat Rate Limits

> Per-user caps on what chat costs: messages per window, message length and the first-chunk deadline, and the stricter cap for anonymous callers.

Use when the person asks: "stop one person from running up the AI bill", "limit how many questions someone can ask", "messages are too long", "the chat says too many requests".

## Operation

No operation ships for this yet: the operator sets the environment variables below.

## Config

```bash
AI_CHAT_RATE_LIMIT=30 # messages per window, per user
AI_CHAT_RATE_WINDOW=60 # seconds
AI_CHAT_MAX_MESSAGE_LENGTH=4000 # characters
AI_CHAT_STREAM_TIMEOUT=30000 # milliseconds to the first streamed chunk
```

| Variable                     | Controls                                                   | Unset means                                     |
| ---------------------------- | ---------------------------------------------------------- | ----------------------------------------------- |
| `AI_CHAT_RATE_LIMIT`         | Messages per window, per user                              | 60 on a hosted provider, **no limit** on Ollama |
| `AI_CHAT_RATE_WINDOW`        | The window length, in seconds                              | 60                                              |
| `AI_CHAT_MAX_MESSAGE_LENGTH` | The longest message, in characters                         | 10000 on a hosted provider, no limit on Ollama  |
| `AI_CHAT_STREAM_TIMEOUT`     | The deadline for the first streamed chunk, in milliseconds | No deadline                                     |

## Constraints

- A hosted provider is any `AI_PROVIDER` but `ollama`, `openai-compatible` included. A number you set always wins, and `0` lifts the cap.
- Over the limit: `429`, with a retry header and the remaining quota. Each user has their own counter.
- A message over the length cap: `400`.
- A chat with a named agent, at `/api/agents/{name}/chat` or `/api/ai/agents/{name}/chat`, counts against the same per-user limit.
- The same limit counts separately for a user's transcriptions, attachment uploads and knowledge searches (`POST /api/ai/rag/search`).
- An agent's own calls are limited only once you set `AI_CHAT_RATE_LIMIT`.
- In an app without `auth`, every caller is anonymous: `AI_ANON_RATE_LIMIT` messages and transcriptions per `AI_ANON_RATE_WINDOW` seconds per client address (default 10 per 60 s), whatever else you set.
- An agent's token budget and each member's allowance are on **Agent Limits** and **Agent Member Allowance**.

## Prove it live

With `AI_CHAT_RATE_LIMIT=2`, send three messages within a minute: the third answers `429` with a retry header.
