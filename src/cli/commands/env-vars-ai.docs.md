# Environment Variables: AI and Speech

> AI is off until a provider is set, and every limit below is the operator's: none of them appears in the app config. Unset, each keeps the default the table gives.

Set a provider and AI turns on. Every limit here is the operator's, never in the app config.

```bash
AI_PROVIDER=ollama
AI_BASE_URL=http://localhost:11434
AI_MODEL=llama3.1
```

## Provider

| Variable                  | Default          | Description                                                                                                                                                            |
| ------------------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AI_PROVIDER`             | unset (disabled) | `anthropic`, `openai`, `mistral`, `google`, `ollama` or `openai-compatible`; `gemini` aliases `google`                                                                 |
| `AI_API_KEY`              | —                | Provider API key; required for every provider except `ollama`                                                                                                          |
| `AI_BASE_URL`             | `mistral` only   | Endpoint URL; required for `ollama` and `openai-compatible`, and today for `openai`, `anthropic` and `google`; optional for `mistral`, whose public API is the default |
| `AI_MODEL`                | per provider     | Model identifier                                                                                                                                                       |
| `AI_TEMPERATURE`          | `0.7`            | Sampling temperature, 0 to 1 inclusive                                                                                                                                 |
| `AI_MAX_TOKENS`           | `4096`           | Maximum output tokens of one answer, a positive whole number, on every provider; an agent's `maxTokens` overrides it                                                   |
| `AI_VISION`               | unset (off)      | `1` declares the model able to read pictures; a chat message carrying a PNG, JPEG, GIF or WebP is refused with `422` without it                                        |
| `AI_EMBEDDING_MODEL`      | —                | Embedding model identifier                                                                                                                                             |
| `AI_EMBEDDING_DIMENSIONS` | —                | Embedding vector dimensions                                                                                                                                            |

`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `MISTRAL_API_KEY` and `GOOGLE_API_KEY` stand in for `AI_API_KEY`, and `OLLAMA_BASE_URL` for `AI_BASE_URL`. The generic name wins when both are set. Where a call may go (local, cloud, or local only) is `ECO_AI_PROVIDER_PRECEDENCE`, in **Env Vars: Services**.

:::details When the boot refuses or warns

- **An unknown provider, or a value out of range** (`AI_TEMPERATURE=1.5`, `AI_MAX_TOKENS=-5`) stops the boot, naming the variable and the value.
- **No provider, in an app that uses AI**: the banner warns that agents are inert and AI fields keep their baseline.

:::

## Chat

A turn that breaks a limit gets an error the chat window shows.

| Variable                       | Default                                       | Description                                                                                                                                                                                                                                                          |
| ------------------------------ | --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AI_CHAT_RATE_LIMIT`           | `60` on a hosted provider, unset on Ollama    | Chat messages allowed per user per window, and as many transcriptions, attachment uploads and knowledge searches each; the next one answers `429`. `0` lifts the limit                                                                                               |
| `AI_CHAT_RATE_WINDOW`          | `60`                                          | Length of that window, in seconds                                                                                                                                                                                                                                    |
| `AI_ANON_RATE_LIMIT`           | `10`                                          | Anonymous transcriptions and chat messages allowed per window, per client address, on an app without `auth`, and visitor turns with an embedded agent on any app                                                                                                     |
| `AI_ANON_RATE_WINDOW`          | `60`                                          | Length of that window, in seconds                                                                                                                                                                                                                                    |
| `SOVRIUM_AGENT_EMBED_ORIGINS`  | unset (no site may frame an agent)            | Comma-separated origins allowed to show an agent declaring `embed.enabled` as a chat widget, from `/agents/embed.js`, such as `https://shop.example`. Only those agents' widget pages may be framed, by those sites; every other address keeps refusing to be framed |
| `AI_CHAT_MAX_MESSAGE_LENGTH`   | `10000` on a hosted provider, unset on Ollama | Longest question accepted, in characters; a longer one answers `400`. `0` lifts the cap                                                                                                                                                                              |
| `AI_CHAT_TIMEOUT`              | unset (none)                                  | Time one model call may take, in milliseconds; past it the turn answers `504`                                                                                                                                                                                        |
| `AI_CHAT_STREAM_TIMEOUT`       | unset (none)                                  | Time a streamed answer may take to send its first words, in milliseconds; past it the stream answers `504`                                                                                                                                                           |
| `AI_CHAT_MAX_RETRIES`          | unset (none)                                  | Retries of a model call the provider refused as busy (`429` or `503`)                                                                                                                                                                                                |
| `AI_CHAT_MAX_TOOL_ITERATIONS`  | `5`                                           | Rounds of tool calls the model may make before it must answer                                                                                                                                                                                                        |
| `AI_CHAT_MAX_QUERY_ROWS`       | `100`                                         | Most records one table query from the chat returns                                                                                                                                                                                                                   |
| `AI_CONFIRMATION_TTL_MS`       | `300000`                                      | How long a delete or bulk update the chat proposes waits for its confirmation, in milliseconds; after it, it expires                                                                                                                                                 |
| `AI_CHAT_MAX_FILE_CHARS`       | `20000`                                       | Most characters of any one file sent in a chat that the model reads                                                                                                                                                                                                  |
| `AI_CHAT_MAX_TURN_FILE_CHARS`  | `50000`                                       | Most characters of all the files one turn carries, together                                                                                                                                                                                                          |
| `SOVRIUM_AI_SUMMARY_MAX_ROWS`  | `500`                                         | Most rows of a view a page's summary button (`openAiSummary`) sends to the model, a whole number from 1 to 5000; a view holding more sends its first rows and the panel says how many were read                                                                      |
| `SOVRIUM_AI_SUMMARY_MAX_CHARS` | `200000`                                      | Most characters the rows a page's summary button sends hold together, a whole number from 1000 to 2000000; rows are taken in the view's order until the next one would pass it, and the panel says how many were read                                                |

On a hosted provider (anything but `ollama`), the rate and length caps are on by default, so a chat never opens an uncapped path to the provider's bill. Set a number for your own limit, or `0` to lift it.

:::details How the chat limits count

- **The rate limit** counts the person, across `POST /api/ai/chat`, its stream and branched conversations. Transcriptions, uploads and knowledge searches each have their own window. An agent's own budget is limited only when you set `AI_CHAT_RATE_LIMIT`.
- **AI fields are paced per app**: at most 4 refinements at once, and on a hosted provider 600 per window, 500 of them from one person's rows. The rest wait and keep their baseline; none is dropped. Seeds, imports and automations count against the app only. `AI_CHAT_RATE_LIMIT=0` lifts this pacing too.
- **File limits apply on every turn**, since a file is re-read each turn, newest files first. A cut file ends with `[…truncated, N more characters]`. Raise both for a large context window. An SVG is read as text; only raster pictures go as images, with `AI_VISION=1`.
- **An embedded agent's visitor message**, and each earlier turn sent with it, is held to `AI_CHAT_MAX_MESSAGE_LENGTH`, or 10,000 characters when it sets no cap.
- **`SOVRIUM_AGENT_EMBED_ORIGINS`** with anything but an origin (a bare host, a path, a wildcard, `http://` other than localhost) stops the start, quoting the entry.

:::

## AI fields

| Variable                     | Default | Description                                                                          |
| ---------------------------- | ------- | ------------------------------------------------------------------------------------ |
| `AI_PROPOSALS_MAX_PER_FIELD` | `10000` | Most proposals one AI field declared `review: true` keeps waiting at once, per table |

At the ceiling, the field reads `failed` with an error naming it, until someone accepts or dismisses waiting proposals. Concurrent refinements may pass it by a few. An invalid value keeps the default.

## Conversation memory

| Variable                     | Default      | Description                                                                                              |
| ---------------------------- | ------------ | -------------------------------------------------------------------------------------------------------- |
| `AI_MEMORY_CONTEXT_MESSAGES` | unset (all)  | Most recent stored messages of the conversation sent with each turn                                      |
| `AI_MEMORY_MAX_AGE_DAYS`     | unset (kept) | Days a conversation is kept after its last message; older ones are deleted, with every file sent in them |

Retention runs when the user sends their next message on `POST /api/ai/chat` or `POST /api/ai/chat/stream`. Older conversations are hard-deleted with their files. A sweep that cannot finish retries next time. An invalid value keeps every conversation.

## Retrieval

| Variable               | Default       | Description                            |
| ---------------------- | ------------- | -------------------------------------- |
| `AI_KNOWLEDGE_DIR`     | `./knowledge` | Where documents are discovered         |
| `AI_RAG_CHUNK_SIZE`    | `512`         | Characters per chunk                   |
| `AI_RAG_CHUNK_OVERLAP` | `50`          | Overlap between adjacent chunks        |
| `AI_RAG_SIMILARITY`    | `0.5`         | The minimum score a passage must reach |
| `AI_RAG_MAX_RESULTS`   | `5`           | The most passages returned per query   |

An agent's `memory.knowledge` settings win over the last two.

## Speech-to-text

Transcription uses its own endpoint, never `AI_BASE_URL`. Unset `STT_PROVIDER` keeps it off.

| Variable             | Default          | Purpose                                                                      |
| -------------------- | ---------------- | ---------------------------------------------------------------------------- |
| `STT_PROVIDER`       | unset (disabled) | `openai-compatible`, `whisper-cpp`, `openai` or `mistral`                    |
| `STT_BASE_URL`       | provider default | Speech server URL (`/audio/transcriptions`, or `/inference` for whisper.cpp) |
| `STT_API_KEY`        | —                | Required for `openai` and `mistral`; startup refuses without it              |
| `STT_MODEL`          | per provider     | Default speech model                                                         |
| `STT_MODEL_FAST`     | `STT_MODEL`      | Model for the `fast` tier                                                    |
| `STT_MODEL_ACCURATE` | `STT_MODEL`      | Model for the `accurate` tier                                                |
| `STT_TIMEOUT_MS`     | `600000`         | Upper bound on one transcription request, in ms; at most 2147483647          |
| `STT_MAX_FILE_BYTES` | `104857600`      | Largest recording sent, in bytes (chat dictation is capped at 25 MB)         |
