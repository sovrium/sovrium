# AI Infrastructure

> **Feature Area**: AI Infrastructure
> **Env Vars**: `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL`, `AI_BASE_URL`, `AI_TEMPERATURE`, `AI_MAX_TOKENS`

---

## Overview

Sovrium's AI capabilities are powered by a single AI provider configured via environment variables -- the same pattern used for database (`DATABASE_URL`) and storage (`STORAGE_PROVIDER`). This ensures:

- **Infrastructure-level configuration**: AI is a deployment concern, not an app schema concern
- **Zero AI tax**: Bring your own API key, no per-seat markup
- **Air-gapped support**: Use Ollama for fully offline AI
- **Simple switching**: Change provider by updating env vars, no code changes

## AI Feature Areas

| Feature          | Directory                                              | Description                                             | Stories  |
| ---------------- | ------------------------------------------------------ | ------------------------------------------------------- | -------- |
| AI Configuration | [configuration.md](configuration.md)                   | Provider setup via env vars                             | 1 file   |
| Speech-to-Text   | [speech-to-text.md](speech-to-text.md)                 | Operator-run speech endpoint via `STT_*` env vars       | 1 file   |
| AI Fields        | [../tables/field-types/ai/](../tables/field-types/ai/) | AI-computed field types (summary, classification, etc.) | Complete |
| AI Chat          | [chat/](chat/)                                         | Record queries, mutations, automation triggering        | 5 files  |
| AI Agents        | [agents/](agents/)                                     | Multi-agent system with RBAC                            | Complete |
| AI RAG           | [rag/](rag/)                                           | Knowledge bases from tables and documents               | 5 files  |
| AI Memory        | [memory/](memory/)                                     | Conversation history and context persistence            | 2 files  |
| MCP Integration  | [mcp/](mcp/)                                           | MCP server and client for external tool integration     | 3 files  |

## Cross-Feature Dependencies

```
Environment Variables (AI_PROVIDER, AI_API_KEY, ...)
    │
    ▼
AI Configuration ◀──────────────────────────────────────────────┐
    │                                                            │
    ├──▶ AI Fields (table field types that call AI at write time)│
    │      └── depends on: Tables, AI Config                     │
    │                                                            │
    ├──▶ AI Chat (conversational interface to app data)          │
    │      └── depends on: AI Config, Tables, Records API        │
    │                                                            │
    ├──▶ AI Agents (autonomous multi-agent system)               │
    │      └── depends on: AI Config, Auth (RBAC), Tables        │
    │                                                            │
    ├──▶ AI RAG (retrieval-augmented generation)                 │
    │      └── depends on: AI Config, Tables, Storage            │
    │                                                            │
    ├──▶ AI Memory (conversation persistence)                    │
    │      └── depends on: AI Config, Auth (user context)        │
    │                                                            │
    └──▶ MCP Integration (tool use protocol)                     │
           └── depends on: AI Config, Connections ───────────────┘
```

## Design Principles

1. **Provider-agnostic**: All AI features use the abstract provider interface; no feature hardcodes a specific LLM
2. **Graceful degradation**: When `AI_PROVIDER` is not set, all AI features are disabled -- the app works without AI
3. **Cost transparency**: Token usage is tracked per-agent, per-field, per-chat session for billing visibility
4. **Self-hosted first**: Ollama support ensures all AI features work without external API calls
5. **Configuration over code**: Agent behavior, tool scoping, and approval workflows are all YAML-configurable

## Implementation Status

| Feature          | Status   |
| ---------------- | -------- |
| AI Configuration | Complete |
| AI Fields        | Complete |
| AI Chat          | Complete |
| AI Agents        | Complete |
| AI RAG           | Complete |
| AI Memory        | Complete |
| MCP Integration  | Complete |
