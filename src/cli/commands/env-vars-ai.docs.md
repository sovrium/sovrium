# Environment Variables: AI Provider and Conversations

> Name a provider and a model to turn AI on; it stays off until then. None of this goes in the app config.

Use when the person asks: "use my OpenAI key for the assistant", "run the AI on my own Ollama", "let the assistant read pictures", "delete old chat conversations after a month", "put the assistant on my shop's website".

## Operation

No operation ships for this yet: edit the config below. The config is the environment: `.env` beside the app or the host's environment, read at start, so a change needs a restart.

## Config

```bash
AI_PROVIDER=ollama
AI_BASE_URL=http://localhost:11434
AI_MODEL=llama3.1
AI_MEMORY_MAX_AGE_DAYS=30   # delete conversations 30 days after their last message
```

## The provider

- `AI_PROVIDER` (unset: AI is off): `anthropic`, `openai`, `mistral`, `google`, `ollama` or `openai-compatible`; `gemini` aliases `google`.
- `AI_API_KEY`: the provider's key, required for every provider except `ollama`. `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `MISTRAL_API_KEY` and `GOOGLE_API_KEY` stand in for it; the generic name wins when both are set.
- `AI_BASE_URL` (per provider): required for `ollama` and `openai-compatible`; optional for the others, whose public API is the default. `OLLAMA_BASE_URL` stands in for it.
- `AI_MODEL` (per provider): the model identifier.
- `AI_TEMPERATURE` (`0.7`): sampling temperature, 0 to 1 inclusive; not sent to Claude models later than 4.6, nor to Mistral 5 models, which refuse it.
- `AI_MAX_TOKENS` (`4096`): most output tokens of one answer, thinking included; an agent's `maxTokens` overrides it. A step cut there before it answers fails naming it: raise it. Unset, a classification, an extraction or a structured AI field may take 12,288 on OpenAI, Anthropic, Mistral and Google. Setting it below that lowers their limit too. On Ollama they keep a smaller one.
- `AI_VISION` (unset: off): `1` declares the model able to read pictures.
- `AI_EMBEDDING_MODEL`, `AI_EMBEDDING_DIMENSIONS`: the embedding model and its vector dimensions.

Where a call may go (local, cloud, or local only) is `ECO_AI_PROVIDER_PRECEDENCE`, in **Environment Variables: Ecoconception**.

## Conversations, embedding and AI fields

- `AI_MEMORY_CONTEXT_MESSAGES` (unset: all): most recent stored messages of the conversation sent with each turn.
- `AI_MEMORY_MAX_AGE_DAYS` (unset: kept): days a conversation is kept after its last message; older ones are hard-deleted, with every file sent in them.
- `SOVRIUM_AGENT_EMBED_ORIGINS` (unset: no site may frame an agent): comma-separated origins, such as `https://shop.example`, allowed to show an agent declaring `embed.enabled` as a chat widget from `/agents/embed.js`. Nothing else may be framed, and by no other site.
- `AI_PROPOSALS_MAX_PER_FIELD` (`10000`): most proposals one AI field declared `review: true` keeps waiting at once, per table.

## Constraints

- An unknown provider, or a value out of range (`AI_TEMPERATURE=1.5`, `AI_MAX_TOKENS=-5`), stops the boot, naming the variable and the value.
- No provider, in an app that uses AI: the banner warns that agents are inert and AI fields keep their baseline.
- Without `AI_VISION=1`, a chat message carrying a PNG, JPEG, GIF or WebP is refused with `422`.
- Retention runs when the user sends their next message on `POST /api/ai/chat` or `POST /api/ai/chat/stream`. An invalid `AI_MEMORY_MAX_AGE_DAYS` keeps every conversation.
- `SOVRIUM_AGENT_EMBED_ORIGINS` with anything but an origin (a bare host, a path, a wildcard, `http://` other than localhost) stops the start, quoting the entry.
- At `AI_PROPOSALS_MAX_PER_FIELD`, the field reads `failed` with an error naming it, until someone accepts or dismisses waiting proposals. An invalid value keeps the default.
- Chat limits: **Env Vars: AI Chat**. File, summary and AI-field limits: **Env Vars: AI Files**. Retrieval and speech-to-text: **Env Vars: Knowledge and Speech**.

## Prove it live

Restart, then send one message from the chat window: it answers, and the boot banner no longer warns that agents are inert.
