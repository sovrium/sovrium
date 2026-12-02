# Run Sovrium AI locally with Ollama

> Power Sovrium's AI fields and agents with a local Ollama model: private, free, and the sovereignty-first default, set with two environment variables.

Run AI fields, agents and retrieval on a model you host. No data leaves your server and there is no per-token bill. Install and start Ollama, pull a model, then set the provider:

```bash
ollama pull llama3.1
export AI_PROVIDER=ollama
export OLLAMA_BASE_URL=http://localhost:11434
sovrium start app.yaml
```

No API key is needed. To switch to a cloud provider later, change `AI_PROVIDER`; the config stays the same.

## Verify

Trigger any AI field or agent; your local model answers. With no provider configured, AI features stay off and the startup banner says so.

## Next

- **AI Overview**: the AI fields, agents and retrieval that use this provider.
- **AI Providers**: the full provider precedence and cloud options.
- **AI Eco Routing**: the local-first routing that keeps inference on your hardware.
