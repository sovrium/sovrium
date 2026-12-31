# Conversation History

> **Feature Area**: AI - Memory - Conversation History
> **API Schema**: `src/domain/models/api/ai/conversations.ts`

## US-AI-MEMORY-CONVERSATION-HISTORY: PostgreSQL-Backed Conversation History

**As a** developer,
**I want to** have chat conversations automatically persisted in PostgreSQL with configurable retention,
**so that** the AI maintains context across sessions and users can review their conversation history.

### How It Works

When `AI_PROVIDER` is configured, conversation memory is **natively** enabled with sensible defaults. Every message in a chat session (user messages and AI responses) is automatically stored in PostgreSQL. Conversations are organized into threads identified by `sessionId`. The memory service injects recent conversation history into the AI context for continuity across messages. No YAML configuration is needed -- memory management is fully automatic.

### Storage Schema

```sql
-- Conversations table (in 'ai' PostgreSQL schema)
CREATE TABLE ai.conversations (
  id          SERIAL PRIMARY KEY,
  session_id  TEXT NOT NULL UNIQUE,
  user_id     TEXT NOT NULL,            -- Better Auth user ID
  agent_name  TEXT,                     -- null = default AI (no named agent)
  title       TEXT,                     -- auto-generated from first message
  created_at  TIMESTAMPTZ DEFAULT NOW(),
  updated_at  TIMESTAMPTZ DEFAULT NOW()
);

-- Messages table
CREATE TABLE ai.messages (
  id              SERIAL PRIMARY KEY,
  conversation_id INTEGER NOT NULL REFERENCES ai.conversations(id) ON DELETE CASCADE,
  role            TEXT NOT NULL,          -- 'user' | 'assistant' | 'system'
  content         TEXT NOT NULL,
  actions         JSONB DEFAULT '[]',    -- actions taken by AI (queries, mutations, triggers)
  token_usage     JSONB,                 -- { prompt: N, completion: N, total: N }
  created_at      TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX ON ai.conversations (user_id, updated_at DESC);
CREATE INDEX ON ai.messages (conversation_id, created_at);
```

### Environment Variables

Retention and context are configured via environment variables (sensible defaults, no YAML needed):

| Variable                     | Description                                                         | Default      |
| ---------------------------- | ------------------------------------------------------------------- | ------------ |
| `AI_MEMORY_MAX_MESSAGES`     | Max messages per conversation                                       | `100`        |
| `AI_MEMORY_MAX_AGE_DAYS`     | Delete conversations older than N days, with the files sent in them | unset (kept) |
| `AI_MEMORY_CONTEXT_MESSAGES` | Messages included in AI context                                     | unset (all)  |

The retention sweep runs at the start of each turn that runs, buffered or streamed. A turn the chat refuses (an agent the app does not declare, a file that is not the caller's) sweeps nothing.

### API Endpoints

All three endpoints are auth-gated (conversations are scoped per-user, `APP-AI-MEMORY-004`).
The **session cookie** is the only credential form Sovrium accepts on `/api/*` — an
`Authorization: Bearer` token authenticates nothing and yields `401`. See
[`15-authentication-testing-strategy.md`](../../../../architecture/testing-strategy/15-authentication-testing-strategy.md).

**List conversation threads**:

```http
GET /api/ai/conversations
Cookie: better-auth.session_token=<session-token>
```

**Response**:

```json
{
  "conversations": [
    {
      "sessionId": "sess_abc123",
      "title": "Ticket analysis and resolution",
      "agentName": "support-agent",
      "messageCount": 12,
      "createdAt": "2025-03-15T10:30:00Z",
      "updatedAt": "2025-03-15T11:45:00Z"
    },
    {
      "sessionId": "sess_def456",
      "title": "Monthly report generation",
      "agentName": null,
      "messageCount": 5,
      "createdAt": "2025-03-14T09:00:00Z",
      "updatedAt": "2025-03-14T09:15:00Z"
    }
  ],
  "total": 2
}
```

**Get conversation messages**:

```http
GET /api/ai/conversations/sess_abc123
Cookie: better-auth.session_token=<session-token>
```

**Delete a conversation**:

```http
DELETE /api/ai/conversations/sess_abc123
Cookie: better-auth.session_token=<session-token>
```

### A replay follows what the user may list

Each turn replays the conversation's earlier user and assistant messages to the model. An exchange whose answer came from a table the user can no longer list is left out of the replay — on a generic chat turn, on a System Agent turn, and when an answer is regenerated — while an exchange about a table she still lists is replayed (control). The stored conversation is unchanged: the exchange stays in it.

### Acceptance Criteria

| Spec ID                  | Criterion                                                                                                                                           | Status |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-MEMORY-001        | Chat messages (user + assistant) are automatically persisted in PostgreSQL when `AI_PROVIDER` is set                                                | ✅     |
| APP-AI-MEMORY-002        | Conversations are grouped by sessionId into threads                                                                                                 | ✅     |
| APP-AI-MEMORY-003        | Conversation title is auto-generated from the first user message                                                                                    | ✅     |
| APP-AI-MEMORY-004        | Conversations are scoped per-user (user can only see their own conversations)                                                                       | ✅     |
| APP-AI-MEMORY-005        | Conversations are scoped per-agent (agent_name column distinguishes conversations)                                                                  | ✅     |
| APP-AI-MEMORY-006        | Recent conversation history is injected into AI context (configurable via `AI_MEMORY_CONTEXT_MESSAGES`)                                             | ✅     |
| APP-AI-MEMORY-007        | `GET /api/ai/conversations` returns paginated list of user's conversation threads                                                                   | ✅     |
| APP-AI-MEMORY-008        | `GET /api/ai/conversations/:sessionId` returns all messages in a conversation                                                                       | ✅     |
| APP-AI-MEMORY-009        | `DELETE /api/ai/conversations/:sessionId` deletes a conversation and all its messages                                                               | ✅     |
| APP-AI-MEMORY-010        | Retention policy automatically deletes conversations older than `AI_MEMORY_MAX_AGE_DAYS`                                                            | ✅     |
| APP-AI-MEMORY-011        | An agent-bound `/api/ai/chat` turn persists its `agent_name` (attribution is transport-independent)                                                 | ✅     |
| APP-AI-MEMORY-012        | `DELETE /api/ai/conversations/:sessionId` answers `404` for a conversation the caller does not have, unknown or another user's, and deletes nothing | ✅     |
| APP-AI-MEMORY-013        | A streamed turn that is refused, for an agent the app does not declare, runs no retention sweep; the next turn that runs does                       | ✅     |
| APP-AI-MEMORY-014        | An earlier exchange answered from a table the user no longer lists is not replayed to the model, while one about a table she still lists is         | ✅     |
| APP-AI-MEMORY-015        | The System Agent replays no earlier exchange answered from a table the user no longer lists, and replays one about a table she still lists          | ✅     |
| APP-AI-MEMORY-016        | Regenerating an answer replays no earlier exchange answered from a table the user no longer lists, and replays one about a table she still lists    | ✅     |
| APP-AI-MEMORY-SQLITE-001 | A chat turn persists and is retrievable under the SQLite engine (cross-dialect conversation-memory parity)                                          | ✅     |

### E2E Spec File

- `specs/ai/memory/conversation-history.spec.ts`

### Implementation References

- **API Schema**: `src/domain/models/api/ai/conversations.ts`
- **Retention Service**: `src/application/use-cases/ai/conversation-memory.ts`
- **Context Injection**: `src/application/use-cases/agents/chat-turn/durable-memory.ts`
