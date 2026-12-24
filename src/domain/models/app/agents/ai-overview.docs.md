# AI Overview

> The whole AI layer is off until one environment variable is set, and the line between what an operator controls and what a schema author declares.

Use when the person asks: "turn on the AI in my app", "can my app use Claude or a local model?", "why does it say AI is disabled?", "what can the AI do in my app?".

## Operation

No operation ships for this yet: the operator sets the environment variables below; the config never names a provider.

## Config

Every AI capability is off until `AI_PROVIDER` is set. A local model takes an address:

```bash
AI_PROVIDER=ollama
AI_BASE_URL=http://localhost:11434
AI_MODEL=llama3.1
```

A cloud provider takes a key instead:

```bash
AI_PROVIDER=anthropic
AI_API_KEY=sk-ant-...
AI_MODEL=claude-sonnet-4-5
```

## Who decides what

| Concern                               | Decided by   | Expressed as                               |
| ------------------------------------- | ------------ | ------------------------------------------ |
| Which provider, model and key         | The operator | `AI_PROVIDER`, `AI_MODEL`, `AI_API_KEY`    |
| Provider routing precedence           | The operator | `ECO_AI_PROVIDER_PRECEDENCE`               |
| Whether the MCP server mounts         | The operator | `MCP_ENABLED` and its siblings             |
| What a connected AI client may do     | The schema   | the tables' and automations' `permissions` |
| An agent's identity, tools and limits | The schema   | the `agents` block                         |
| AI computed columns                   | The schema   | `ai-*` field types on a table              |

## The building blocks

| Capability      | Does                                                                                           |
| --------------- | ---------------------------------------------------------------------------------------------- |
| Providers       | Picks the language and embedding backend                                                       |
| Eco routing     | Prefers a local model and falls back to cloud                                                  |
| AI fields       | Computed columns that summarise, categorise, extract or translate (with the other field types) |
| AI chat         | A conversational interface over your data                                                      |
| AI agents       | Autonomous users with scoped tools, approval gates, schedules and limits                       |
| RAG knowledge   | Grounds answers in your tables and documents through semantic search                           |
| Agent memory    | Conversation history, knowledge, and persistent learned facts                                  |
| MCP integration | Exposes Sovrium as an MCP server, and lets agents consume external tools                       |

## Constraints

- `AI_PROVIDER` unset, or blank: AI fields skip computation, the chat shows a disabled state instead of an error, agents do not run, no embeddings are built. The app still starts.
- Fields, chat, agents and MCP share one authorization layer. A chat reads as the person, agent or not; a lone agent run, as its role; an MCP client, as its token's role.
- Agents are stored as users, and chat and MCP need roles, so they need authentication. AI fields work without it.
- RAG embeddings live in PostgreSQL with pgvector, or in SQLite, never in an external database.

## Prove it live

With an AI surface declared (an `ai-*` field, an agent, an AI automation action or an AI component) and `AI_PROVIDER` unset, `sovrium start` prints this warning in its startup banner:

```text
⚠ AI disabled — AI_PROVIDER not set (agents are inert, ai-* fields fall back to their baseline)
```

Set the variables and restart: the warning is gone.
