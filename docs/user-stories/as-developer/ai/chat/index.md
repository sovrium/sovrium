# AI Chat

> **Feature Area**: AI - Chat Interface
> **API Schema**: `src/domain/models/api/ai/chat.ts`
> **API Routes**: `POST /api/ai/chat`, `POST /api/ai/transcriptions`

---

## Overview

AI Chat provides a conversational interface for interacting with application data. It enables users to query records, create/update/delete records, and trigger automations -- all through natural language. Chat is available both as a REST API endpoint (`POST /api/ai/chat`) and as a page component (`ai-chat` section type).

**What chat CAN do**:

- Query records across tables using natural language
- Create, update, and delete records (with confirmation for destructive operations)
- Trigger automations that the user has permission to run (manual trigger type)
- Maintain conversation context within a session

**What chat CANNOT do**:

- Modify table schemas (add/remove fields, change field types)
- Create or modify automations
- Access records outside the user's RBAC permissions
- Bypass field-level permissions

### Architecture

Chat references an agent (if configured in the `agents` schema) or falls back to the default AI provider. All record mutations performed through chat are logged in the activity monitoring system, ensuring full auditability.

```
User Message
    │
    ▼
POST /api/ai/chat ──▶ Resolve Agent (or default AI) ──▶ Inject Context
    │                                                        │
    │   ┌────────────────────────────────────────────────────┘
    │   │
    ▼   ▼
AI Provider ──▶ Tool Calls (query, mutate, trigger) ──▶ Activity Log
    │
    ▼
Structured Response (text + actions taken)
```

## Sub-Feature Index

| Feature             | Description                                               | User Story                                       |
| ------------------- | --------------------------------------------------------- | ------------------------------------------------ |
| Record queries      | Query records via natural language                        | [record-queries.md](record-queries.md)           |
| Record mutations    | Create, update, delete records via chat                   | [record-mutations.md](record-mutations.md)       |
| Trigger automations | Run automations and view results via chat                 | [trigger-automations.md](trigger-automations.md) |
| Context awareness   | System context injection (schemas, permissions, page)     | [context.md](context.md)                         |
| Streaming           | SSE streaming for real-time response delivery             | [streaming.md](streaming.md)                     |
| Error handling      | AI provider failure recovery and user-friendly errors     | [error-handling.md](error-handling.md)           |
| Rate limiting       | Per-user message rate limits and quota management         | [rate-limiting.md](rate-limiting.md)             |
| Tool calling        | Function/tool calling for structured AI operations        | [tool-calling.md](tool-calling.md)               |
| Voice input         | Push-to-talk dictation transcribed by the speech endpoint | [voice-input.md](voice-input.md)                 |
| Message parts       | Text, image and file parts in one message                 | [message-parts.md](message-parts.md)             |
| Attachments         | Uploads into an operator-named bucket, export and erasure | [attachments.md](attachments.md)                 |
| Ask the user        | Structured questions that pause and resume a turn         | [ask-user.md](ask-user.md)                       |
| Citations           | Answers name the knowledge passages they used             | [citations.md](citations.md)                     |
| Conversations       | List, switch, edit, regenerate and branch                 | [conversations.md](conversations.md)             |
| View summary        | A page button asking an agent to summarise a view         | [view-summary.md](view-summary.md)               |
| AI drafts           | A page button asking an agent to draft records            | [ai-drafts.md](ai-drafts.md)                     |
| Embed               | An agent as a chat widget on another website              | [embed.md](embed.md)                             |

---

## Cross-Cutting Acceptance Criteria

The following criteria apply to ALL chat sub-features. They are documented as
`US-AI-CHAT-CROSS-001` in [cross-cutting.md](cross-cutting.md), which is the
canonical story — this index links to it rather than restating it, so the
acceptance-criteria table has exactly one home.

---

## Where a Criterion Lives

A criterion about how the `ai-chat` panel draws or sends something (a slot, a hook, a state) is the panel's contract: it lives in `specs/design-system/component-types/ai/ai-chat.spec.ts` (`APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-015` and up). A criterion about what the agent does lives here, in `specs/ai/chat/`. That includes the window criteria that need an agent pause or a conversation route (`ASK-008`, `ASK-009`, `CONV-001`).

| Subject                  | Panel criteria                                 | Agent criteria (`specs/ai/chat/`)                          |
| ------------------------ | ---------------------------------------------- | ---------------------------------------------------------- |
| Streaming conversation   | AI-CHAT-015 to 021                             | STREAM-013 to 018                                          |
| Attachments              | AI-CHAT-022, 023                               | ATTACH-001 to 007, PARTS-001 to 004                        |
| `ask_user`               | none                                           | ASK-001 to 009                                             |
| Skills                   | none (a `load_skill` call is a tool line, 018) | none (`specs/ai/agents/skills.spec.ts`, SKILLS-001 to 005) |
| Citations, conversations | AI-CHAT-024, 025                               | CITE-001, 002, CONV-001 to 004                             |

Two rules hold across them: the panel's Markdown goes through `sanitizeRichTextHTML` (rule S2), never a second sanitizer, and the questionnaire's agent mode is set by the chat, never by an author, so it has no AppSchema key.

## Regression Tests

| Spec ID                             | Description                                | Spec File                                   |
| ----------------------------------- | ------------------------------------------ | ------------------------------------------- |
| APP-AI-CHAT-CROSS-REGRESSION        | Cross-cutting chat configuration and auth  | `specs/ai/chat/cross-cutting.spec.ts`       |
| APP-AI-CHAT-QUERY-REGRESSION        | Record query workflow via natural language | `specs/ai/chat/record-queries.spec.ts`      |
| APP-AI-CHAT-MUTATE-REGRESSION       | Record mutation workflow via chat          | `specs/ai/chat/record-mutations.spec.ts`    |
| APP-AI-CHAT-TRIGGER-REGRESSION      | Automation triggering via chat             | `specs/ai/chat/trigger-automations.spec.ts` |
| APP-AI-CHAT-CONTEXT-REGRESSION      | Context awareness and injection            | `specs/ai/chat/context.spec.ts`             |
| APP-AI-CHAT-STREAM-REGRESSION       | Streaming response delivery                | `specs/ai/chat/streaming.spec.ts`           |
| APP-AI-CHAT-ERROR-REGRESSION        | AI provider failure recovery               | `specs/ai/chat/error-handling.spec.ts`      |
| APP-AI-CHAT-RATE-REGRESSION         | Chat rate limiting enforcement             | `specs/ai/chat/rate-limiting.spec.ts`       |
| APP-AI-CHAT-TOOL-REGRESSION         | Function/tool calling workflow             | `specs/ai/chat/tool-calling.spec.ts`        |
| APP-AI-CHAT-VOICE-REGRESSION        | Push-to-talk voice input                   | `specs/ai/chat/voice-input.spec.ts`         |
| APP-AI-CHAT-VIEW-SUMMARY-REGRESSION | A view summarised by an agent              | `specs/ai/chat/view-summary.spec.ts`        |
| APP-AI-CHAT-AI-DRAFTS-REGRESSION    | Records drafted by an agent                | `specs/ai/chat/ai-drafts.spec.ts`           |
| APP-AI-CHAT-EMBED-REGRESSION        | An agent embedded on another website       | `specs/ai/chat/embed.spec.ts`               |
