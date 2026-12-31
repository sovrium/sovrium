# Environment Variables: AI Chat Limits

> Cap how often people may chat, how long a question may be, how long a model call may take and how far the chat may go before it must answer.

Use when the person asks: "stop one user running up my AI bill", "limit visitors on the public assistant", "the assistant times out on long answers", "let the chat show more than 100 records".

## Operation

No operation ships for this yet: edit the config below. The config is the environment: `.env` beside the app or the host's environment, read at start, so a change needs a restart.

## Config

```bash
AI_CHAT_RATE_LIMIT=30        # 30 messages per person per window
AI_CHAT_RATE_WINDOW=60       # a window of 60 seconds
AI_CHAT_TIMEOUT=120000       # a model call may take 2 minutes
```

## Rate and length

- `AI_CHAT_RATE_LIMIT` (`60` on a hosted provider, unset on Ollama): chat messages allowed per user per window, and as many transcriptions, attachment uploads and knowledge searches each; the next one answers `429`. `0` lifts the limit.
- `AI_CHAT_RATE_WINDOW` (`60`): length of that window, in seconds.
- `AI_ANON_RATE_LIMIT` (`10`): anonymous transcriptions and chat messages allowed per window, per client address, on an app without `auth`, and visitor turns with an embedded agent on any app.
- `AI_ANON_RATE_WINDOW` (`60`): length of that window, in seconds.
- `AI_CHAT_MAX_MESSAGE_LENGTH` (`10000` on a hosted provider, unset on Ollama): longest question accepted, in characters; a longer one answers `400`. `0` lifts the cap.

## Time and depth

- `AI_CHAT_TIMEOUT` (unset: none): time one model call may take, in milliseconds; past it the turn answers `504`.
- `AI_CHAT_STREAM_TIMEOUT` (unset: none): time a streamed answer may take to send its first words, in milliseconds; past it the stream answers `504`.
- `AI_CHAT_MAX_RETRIES` (unset: none): retries of a model call the provider refused as busy (`429` or `503`).
- `AI_CHAT_MAX_TOOL_ITERATIONS` (`5`): rounds of tool calls the model may make before it must answer.
- `AI_CHAT_MAX_QUERY_ROWS` (`100`): most records one table query from the chat returns.
- `AI_CONFIRMATION_TTL_MS` (`300000`): how long a delete or bulk update the chat proposes waits for its confirmation, in milliseconds; after it, it expires.

## Constraints

- On a hosted provider (anything but `ollama`) the rate and length caps are on by default, so a chat never opens an uncapped path to the provider's bill. Set a number for your own limit, or `0` to lift it.
- A turn that breaks a limit gets an error the chat window shows.
- The rate limit counts the person, across `POST /api/ai/chat`, its stream and branched conversations. Transcriptions, uploads and knowledge searches each have their own window.
- An agent's own budget is limited only when you set `AI_CHAT_RATE_LIMIT`.
- An embedded agent's visitor message, and each earlier turn sent with it, is held to `AI_CHAT_MAX_MESSAGE_LENGTH`, or 10,000 characters when it sets no cap.
- The provider itself, file limits and the embed origins: **Env Vars: AI** and **Env Vars: AI Files**.

## Prove it live

With `AI_CHAT_RATE_LIMIT=2`, send three messages within a minute: the third answers `429` and the chat window shows the error.
