# AI Providers

> The language and embedding backend, selected entirely by environment variable: six providers, their keys, and the variables each one reads.

Use when the person asks: "use Claude for the AI", "switch the AI to a local model", "plug in our own AI gateway", "use Mistral instead of OpenAI".

## Operation

No operation ships for this yet: the operator sets the environment variables below, never the app config. `AI_PROVIDER` turns the AI layer on.

## Config

```bash
AI_PROVIDER=anthropic
AI_API_KEY=sk-ant-...
AI_MODEL=claude-sonnet-5-6 # the one model every agent, AI field and AI step calls
```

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

## The six providers

| Provider          | Value                    | Key | Base URL                                     | Models                               |
| ----------------- | ------------------------ | --- | -------------------------------------------- | ------------------------------------ |
| Anthropic         | `anthropic`              | yes | no (defaults to the public API)              | Claude                               |
| OpenAI            | `openai`                 | yes | no (defaults to the public API)              | GPT and o-series                     |
| Mistral           | `mistral`                | yes | no (defaults to `https://api.mistral.ai/v1`) | Mistral and Codestral                |
| Google Gemini     | `google`, alias `gemini` | yes | no (defaults to the public API)              | Gemini                               |
| Ollama            | `ollama`                 | no  | yes                                          | local and self-hosted                |
| OpenAI-compatible | `openai-compatible`      | yes | yes                                          | any endpoint speaking the OpenAI API |

## The variables

- `AI_PROVIDER`: the provider identifier, and the master switch.
- `AI_API_KEY`: the key for a cloud provider; unused by Ollama.
- `AI_BASE_URL`: the endpoint; required for Ollama and compatible endpoints, optional for the others.
- `AI_MODEL`: the default model, falling back to the provider's recommended one.
- `AI_TEMPERATURE`: the default sampling temperature, 0 to 1 inclusive. On Anthropic it reaches Claude 4.6 and earlier only: later models refuse a temperature, so none is sent. Mistral 5 models are sent none either.
- `AI_MAX_TOKENS`: the default maximum output length, thinking included.
- `AI_EMBEDDING_MODEL`: the embedding model for retrieval, defaulting per provider.
- `AI_EMBEDDING_DIMENSIONS`: the vector width, which must match the embedding model's output.
- `AI_VISION`: `1` declares the model able to read images; a chat message carrying a picture is refused without it.

## Constraints

- A blank `AI_PROVIDER` counts as unset: the app starts with AI off.
- An agent may set its own temperature and maximum length, never its own model.
- Each provider's default model, its conventional key variable and the warning on an unknown model name are on **AI Provider Models and Aliases**. Transcription has its own server: **Speech-to-Text**.

## Prove it live

Restart with the variables set: the startup banner no longer warns that AI is disabled, and a chat answers.
