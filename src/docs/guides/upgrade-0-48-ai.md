# Upgrade to 0.48: AI keys removed

> The AI keys Sovrium 0.48 removes from steps, fields and agents: the model, the provider and the retrieval settings now come from the server.

Use when the person asks: "validate refuses model on my AI step", "how do I choose the AI model now?", "similarityThreshold is refused since 0.48".

## Operation

No operation ships for this yet: delete each key where `sovrium validate` points, and set the model on the server.

```bash
AI_PROVIDER=ollama AI_MODEL=llama3.1 AI_RAG_MAX_RESULTS=5 AI_RAG_SIMILARITY=0.5 sovrium start app.yaml
```

## Upgrading from 0.47 to 0.48: AI models

| Removed                                                                        | Replace with                                                                                                                                                                  |
| ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `automations[].actions[].props.provider` on an `ai` step                       | `AI_PROVIDER` on the server, which every AI step already used: the key was a label nothing read. Delete it.                                                                   |
| `automations[].actions[].props.model` on an `ai` step that is not `transcribe` | `AI_MODEL` on the server: every AI step calls the model it names, for the provider `AI_PROVIDER` selects, and that provider's default model when it is unset. Delete the key. |
| `automations[].actions[].props.model` on an `ai` `transcribe` step             | `STT_MODEL` on the server, or `STT_MODEL_FAST` and `STT_MODEL_ACCURATE` for the tier the step's `quality` picks. Delete the key.                                              |
| `tables[].fields[].model` on an AI field                                       | `AI_MODEL` on the server: every AI field calls the model it names. Delete the key.                                                                                            |
| `agents[].model`                                                               | `AI_MODEL` on the server: every agent calls the model it names. Delete the key.                                                                                               |

## Upgrading from 0.47 to 0.48: agent knowledge

| Removed                                         | Replace with                                                                                  |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `agents[].memory.knowledge.retrievalLimit`      | `AI_RAG_MAX_RESULTS` on the server (5 when unset), the same for every agent. Delete the key.  |
| `agents[].memory.knowledge.similarityThreshold` | `AI_RAG_SIMILARITY` on the server (0.5 when unset), the same for every agent. Delete the key. |

## Prove it live

`sovrium validate app.yaml` with 0.48 prints `Valid configuration: <app name>`, and an AI step's run in the run history names the model `AI_MODEL` sets.
