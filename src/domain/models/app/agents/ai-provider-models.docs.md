# AI Provider Models and Aliases

> The model each provider resolves to when none is named, the conventional key variables each one also reads, and the warning on a model name it does not know.

Use when the person asks: "which model does it use by default?", "I already have OPENAI_API_KEY set, will it work?", "the server warns my model is unknown".

## Operation

No operation ships for this yet: the operator sets the environment variables below.

## Config

```bash
AI_PROVIDER=openai
OPENAI_API_KEY=sk-... # read when AI_API_KEY is unset
# AI_MODEL unset: calls go to gpt-4o
```

## Default models

| Provider          | Default `AI_MODEL`     |
| ----------------- | ---------------------- |
| Anthropic         | `claude-sonnet-4-5`    |
| OpenAI            | `gpt-4o`               |
| Mistral           | `mistral-large-latest` |
| Google Gemini     | `gemini-2.0-flash`     |
| Ollama            | `llama3.1`             |
| OpenAI-compatible | none: set it yourself  |

## Conventional aliases

| Provider      | Key alias           | Base-URL alias    |
| ------------- | ------------------- | ----------------- |
| Anthropic     | `ANTHROPIC_API_KEY` | none              |
| OpenAI        | `OPENAI_API_KEY`    | none              |
| Mistral       | `MISTRAL_API_KEY`   | none              |
| Google Gemini | `GOOGLE_API_KEY`    | none              |
| Ollama        | no key              | `OLLAMA_BASE_URL` |

## Constraints

- The `AI_*` value wins when both it and the alias are set.
- For Anthropic, OpenAI, Mistral and Google, an unknown `AI_MODEL` prints a startup warning, usually after a typo or a name from another provider. The server still starts. Check the name against the provider's catalogue.
- Ollama and OpenAI-compatible model names are not checked.
- Prefer `google` to its alias `gemini` in a new configuration.

## Prove it live

Start with a misspelt `AI_MODEL` such as `gpt-4oo`: the startup output warns `AI model "gpt-4oo" is not a known model for the "openai" provider`. Fix it and restart: the warning is gone.
