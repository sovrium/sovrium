# AI Providers

> The language and embedding backend, selected entirely by environment variable: six providers, their keys, and the defaults each one resolves to.

You pick the AI provider with environment variables, never in the app schema. `AI_PROVIDER` turns the AI layer on.

```bash
AI_PROVIDER=anthropic
AI_API_KEY=sk-ant-...
AI_MODEL=claude-sonnet-4-5
```

`AI_MODEL` is the one model every agent, AI field and AI step calls. An agent may set its own temperature and maximum length.

## The six providers

| Provider          | Value                    | Key | Base URL                                     | Notes                                |
| ----------------- | ------------------------ | --- | -------------------------------------------- | ------------------------------------ |
| Anthropic         | `anthropic`              | yes | yes (no default yet)                         | Claude models                        |
| OpenAI            | `openai`                 | yes | yes (no default yet)                         | GPT and o-series models              |
| Mistral           | `mistral`                | yes | no (defaults to `https://api.mistral.ai/v1`) | Mistral and Codestral                |
| Google Gemini     | `google`, alias `gemini` | yes | yes (no default yet)                         | Gemini models                        |
| Ollama            | `ollama`                 | no  | yes                                          | Local and self-hosted; no key needed |
| OpenAI-compatible | `openai-compatible`      | yes | yes                                          | Any endpoint speaking the OpenAI API |

A local Ollama needs no key:

```bash
AI_PROVIDER=ollama
AI_BASE_URL=http://localhost:11434
AI_MODEL=llama3.1
AI_EMBEDDING_MODEL=nomic-embed-text
```

A compatible endpoint has no default model, so set `AI_MODEL`:

```bash
AI_PROVIDER=openai-compatible
AI_BASE_URL=https://my-gateway.internal/v1
AI_API_KEY=...
AI_MODEL=my-deployed-model
```

## The variables

| Variable                  | Holds                                                                                                                                                          |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AI_PROVIDER`             | The provider identifier, and the master switch                                                                                                                 |
| `AI_API_KEY`              | The key for a cloud provider; unused by Ollama                                                                                                                 |
| `AI_BASE_URL`             | The endpoint; required for Ollama and compatible endpoints, and today for OpenAI, Anthropic and Google; optional for Mistral, whose public API is the default. |
| `AI_MODEL`                | The default model, falling back to the provider's recommended one                                                                                              |
| `AI_TEMPERATURE`          | The default sampling temperature, 0 to 1 inclusive                                                                                                             |
| `AI_MAX_TOKENS`           | The default maximum output length                                                                                                                              |
| `AI_EMBEDDING_MODEL`      | The embedding model for retrieval, defaulting per provider                                                                                                     |
| `AI_EMBEDDING_DIMENSIONS` | The vector width, which must match the embedding model's output                                                                                                |
| `AI_VISION`               | `1` declares the model able to read images; a chat message carrying a picture is refused without it                                                            |

A blank `AI_PROVIDER` counts as unset: the app starts with AI off.

## Conventional aliases

Each cloud provider also reads its usual variable. The `AI_*` value wins when both are set.

| Provider      | Key alias           | Base-URL alias    |
| ------------- | ------------------- | ----------------- |
| Anthropic     | `ANTHROPIC_API_KEY` | —                 |
| OpenAI        | `OPENAI_API_KEY`    | —                 |
| Mistral       | `MISTRAL_API_KEY`   | —                 |
| Google Gemini | `GOOGLE_API_KEY`    | —                 |
| Ollama        | no key              | `OLLAMA_BASE_URL` |

## Default models

| Provider          | Default                |
| ----------------- | ---------------------- |
| Anthropic         | `claude-sonnet-4-5`    |
| OpenAI            | `gpt-4o`               |
| Mistral           | `mistral-large-latest` |
| Google Gemini     | `gemini-2.0-flash`     |
| Ollama            | `llama3.1`             |
| OpenAI-compatible | none: set it yourself  |

:::details When the model name is not recognised

- For Anthropic, OpenAI, Mistral and Google, an unknown `AI_MODEL` prints a startup warning, usually after a typo or a name from another provider. The server still starts. Check the name against the provider's catalogue.
- Ollama and compatible endpoints are not checked.
- Prefer `google` to its alias `gemini` in a new configuration.

:::

## Speech-to-text

Transcription uses its own speech server, set apart from the language model. Sovrium ships no speech model. Point it at a server you run, such as Speaches, LocalAI or whisper.cpp's server.

```bash
STT_PROVIDER=whisper-cpp
STT_BASE_URL=http://127.0.0.1:8080
STT_MODEL=large-v3
STT_MODEL_FAST=large-v3-turbo
```

| Variable             | Holds                                                                                         |
| -------------------- | --------------------------------------------------------------------------------------------- |
| `STT_PROVIDER`       | `openai-compatible`, `whisper-cpp`, `openai` or `mistral`; the master switch                  |
| `STT_BASE_URL`       | The speech endpoint; requests go to `/audio/transcriptions` (or `/inference` for whisper.cpp) |
| `STT_API_KEY`        | Required for `openai` and `mistral` (startup refuses without it); local servers need none     |
| `STT_MODEL`          | The default model, used by any tier not set on its own                                        |
| `STT_MODEL_FAST`     | The model for the `fast` tier (live dictation)                                                |
| `STT_MODEL_ACCURATE` | The model for the `accurate` tier (recordings you keep)                                       |
| `STT_TIMEOUT_MS`     | The upper bound on one transcription request (default 600000)                                 |
| `STT_MAX_FILE_BYTES` | The largest recording sent (default 104857600)                                                |

Your config names a tier or a model, never a server. `/api/health` shows the speech provider and each tier's model to an admin, or to everyone in an app without authentication.

:::details When transcription fails or is refused

- `STT_PROVIDER` unset: the app starts, and a transcription step fails with "speech-to-text is not configured".
- Under `ECO_AI_PROVIDER_PRECEDENCE=local-only`, a cloud speech provider is refused at startup.

:::
