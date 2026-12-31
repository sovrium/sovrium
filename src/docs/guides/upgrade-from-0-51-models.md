# Upgrade from 0.51: AI models

> Which AI model an app calls after the move to Sovrium 0.52.0 when it names none, and what its provider now receives.

Use when the person asks: "which model does my app use now?", "our AI gateway refuses max_completion_tokens", "the start says my AI model is not known", "how do I keep the model I had?".

## Operation

No operation ships for this yet: set the environment variables on the server. To keep the model 0.51 used, name it:

```bash
AI_PROVIDER=openai
AI_MODEL=gpt-4o   # unset: gpt-5.4
```

## Upgrading from 0.51: the default models

An app that sets `AI_MODEL` keeps its model. One that does not now calls:

| Provider  | 0.51                | 0.52.0              |
| --------- | ------------------- | ------------------- |
| Anthropic | `claude-sonnet-4-5` | `claude-sonnet-5-6` |
| OpenAI    | `gpt-4o`            | `gpt-5.4`           |
| Google    | `gemini-2.0-flash`  | `gemini-3.8-flash`  |

Mistral and Ollama keep theirs. Prices and answers differ from one model to the next: try your agents and AI fields once.

## Upgrading from 0.51: what the provider receives

- With `AI_PROVIDER=openai`, the length limit is sent as `max_completion_tokens`, to a custom `AI_BASE_URL` too. For a gateway that reads only `max_tokens`, set `AI_PROVIDER=openai-compatible`, with `AI_BASE_URL` and `AI_MODEL`: that provider has no default model.
- Claude models later than 4.6 are sent no temperature, even when the config sets one. Say in the prompt how free the answer may be.
- More old model names print `AI model "…" is not a known model for the "…" provider` at start, `gpt-3.5-turbo`, `gpt-4` and `gemini-1.5-pro` among them. The server starts all the same. Check that your provider still serves the model.

## Prove it live

Ask an agent a question after the restart: it answers, and the provider's own usage page names the model.
