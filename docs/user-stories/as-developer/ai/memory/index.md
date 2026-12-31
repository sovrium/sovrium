# AI Memory

> **Feature Area**: AI - Memory
> **API Schema**: `src/domain/models/api/ai/conversations.ts`
> **API Routes**: `GET /api/ai/conversations`, `GET /api/ai/conversations/:sessionId`, `DELETE /api/ai/conversations/:sessionId`

---

## Overview

AI Memory provides persistent conversation history for chat sessions and agent interactions. Conversations are stored in PostgreSQL, scoped per-agent and per-user, with configurable retention policies. This enables the AI to maintain context across multiple interactions and reference previous conversations.

### Architecture

```
Chat / Agent Interaction
    │
    ▼
Memory Service ──▶ PostgreSQL (ai.conversations, ai.messages)
    │
    ├── Store new messages
    ├── Retrieve conversation history (for context injection)
    └── Clean up expired conversations (retention policy)
```

Memory is NOT a separate feature that needs to be explicitly enabled -- it is automatically active when AI is configured. Retention policies control how long conversations are kept.

## Sub-Feature Index

| Feature              | Description                                                           | User Story                                         |
| -------------------- | --------------------------------------------------------------------- | -------------------------------------------------- |
| Cross-cutting        | Activation, schema isolation, per-user scoping contract               | [cross-cutting.md](cross-cutting.md)               |
| Conversation history | PostgreSQL-backed conversation storage and retrieval                  | [conversation-history.md](conversation-history.md) |
| Facts memory         | Opt-in persistent atomic facts per agent (namespace-isolated, capped) | [facts-memory.md](facts-memory.md)                 |

---

## Regression Tests

| Spec ID                        | Description                                | Spec File                                      |
| ------------------------------ | ------------------------------------------ | ---------------------------------------------- |
| APP-AI-MEMORY-CROSS-REGRESSION | Cross-cutting memory configuration         | `specs/ai/memory/cross-cutting.spec.ts`        |
| APP-AI-MEMORY-REGRESSION       | Conversation history storage and retrieval | `specs/ai/memory/conversation-history.spec.ts` |
