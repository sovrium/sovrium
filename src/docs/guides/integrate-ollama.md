# Run Sovrium AI locally with Ollama

> Power Sovrium's AI fields and agents with a local Ollama model: private, free, and the sovereignty-first default, set with two environment variables.

Use when the person asks: "use AI without sending my data out", "run a local model", "AI with no API key".

## Operation

No operation ships for this yet: set the variables below where the server runs.

## Set the provider

Install and start Ollama, pull a model, then:

```bash
ollama pull llama3.1
export AI_PROVIDER=ollama
export OLLAMA_BASE_URL=http://localhost:11434
sovrium start app.yaml
```

AI fields, agents and retrieval then run on a model you host. No data leaves your server and there is no per-token bill.

## Constraints

- No API key is needed.
- To switch to a cloud provider later, change `AI_PROVIDER`; the config stays the same.
- With no provider configured, AI features stay off and the startup banner says so.

## Prove it live

Trigger any AI field or agent; your local model answers.

## Next

- **AI Overview**: the AI fields, agents and retrieval that use this provider.
- **AI Providers**: the full provider precedence and cloud options.
- **AI Eco Routing**: the local-first routing that keeps inference on your hardware.
