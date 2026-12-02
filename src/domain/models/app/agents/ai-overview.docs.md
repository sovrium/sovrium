# AI Overview

> The whole AI layer is off until one environment variable is set, and the line between what an operator controls and what a schema author declares.

Every AI capability is off until you set `AI_PROVIDER`. Once on, AI goes through the same roles and field permissions as everyone else.

```bash
AI_PROVIDER=ollama
AI_BASE_URL=http://localhost:11434
AI_MODEL=llama3.1
```

A cloud provider takes a key instead of a local address:

```bash
AI_PROVIDER=anthropic
AI_API_KEY=sk-ant-...
AI_MODEL=claude-sonnet-4-5
```

## Who decides what

The operator picks the infrastructure with environment variables. The schema declares what AI may touch.

| Concern                               | Decided by   | Expressed as                                    |
| ------------------------------------- | ------------ | ----------------------------------------------- |
| Which provider, model and key to use  | The operator | `AI_PROVIDER`, `AI_MODEL`, `AI_API_KEY`         |
| Provider routing precedence           | The operator | `ECO_AI_PROVIDER_PRECEDENCE`                    |
| Whether the MCP server mounts         | The operator | `MCP_ENABLED` and its siblings                  |
| Which entities are AI-eligible        | The schema   | `aiAccess` on tables, automations and templates |
| An agent's identity, tools and limits | The schema   | the `agents` block                              |
| AI computed columns                   | The schema   | `ai-*` field types on a table                   |

## The building blocks

| Capability      | Does                                                                     |
| --------------- | ------------------------------------------------------------------------ |
| Providers       | Picks the language and embedding backend                                 |
| Eco routing     | Prefers a local model and falls back to cloud                            |
| AI fields       | Computed columns that summarise, categorise, extract or translate        |
| AI chat         | A conversational interface over your data                                |
| AI agents       | Autonomous users with scoped tools, approval gates, schedules and limits |
| RAG knowledge   | Grounds answers in your tables and documents through semantic search     |
| Agent memory    | Conversation history, knowledge, and persistent learned facts            |
| MCP integration | Exposes Sovrium as an MCP server, and lets agents consume external tools |

The `ai-*` field types are documented with the other field types.

## When `AI_PROVIDER` is not set

AI fields skip computation, the chat answers with a disabled state, agents do not run and no embeddings are built. The app still starts.

If your config declares an AI surface (an `ai-*` field, an agent, an AI automation action or an AI component), the startup banner warns:

```text
⚠ AI disabled — AI_PROVIDER not set (agents are inert, ai-* fields fall back to their baseline)
```

A blank value counts as unset.

## Permissions

Fields, chat, agents and MCP all pass through the same authorization layer. An agent has its role's permissions. A chat user sees what their session may read. An MCP client is bounded by its token's role.

## What each capability needs

| Requirement            | Why                                                                                |
| ---------------------- | ---------------------------------------------------------------------------------- |
| `AI_PROVIDER` set      | The master switch; without it the whole layer is dormant                           |
| Authentication, mostly | Agents are stored as users, and chat and MCP need roles; AI fields work without    |
| A vector store         | RAG embeddings use PostgreSQL with pgvector, or SQLite, never an external database |
