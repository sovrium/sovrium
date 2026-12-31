# Facts Memory

> **Feature Area**: AI - Memory - Facts Memory
> **Schema**: `src/domain/models/app/agents/memory.ts` (`FactsMemorySchema`)
> **API Schema**: `src/domain/models/api/ai/agents.ts`
> **API Routes**: `POST /api/ai/agents` (agent route group: `:name/chat`, `:name/recall`)
> **E2E Spec**: `specs/ai/memory/facts-memory.spec.ts`

## US-AI-MEMORY-FACTS-MEMORY: Persistent Learned Facts per Agent

**As a** developer,
**I want to** opt an AI agent into a persistent _facts memory_ store,
**so that** the agent retains discrete facts learned from prior interactions (e.g., user preferences, customer profile data, tool-call results) across sessions, scoped to a configurable namespace.

### How It Works

Facts memory is **opt-in** (disabled by default) and is configured per-agent in the schema via `app.agents[].memory.facts`. When enabled, the agent runtime extracts atomic facts from conversation turns and stores them in PostgreSQL. On subsequent invocations, relevant facts for the agent's namespace are injected into the context window before the LLM call. Unlike conversation history (full transcript), facts are deduplicated, structured statements that the agent can recall regardless of how recent the originating conversation was.

### Configuration

```yaml
agents:
  - name: customer-success
    role: member
    systemPrompt: Help users by recalling their preferences and prior context.
    memory:
      facts:
        enabled: true
        maxFacts: 100 # cap per namespace; oldest evicted when exceeded
        namespace: customer-facts # default: agent name
```

### Storage Schema

```sql
-- Facts table (in 'ai' PostgreSQL schema)
CREATE TABLE ai.facts (
  id          SERIAL PRIMARY KEY,
  namespace   TEXT NOT NULL,            -- e.g., 'customer-facts' or agent name
  user_id     TEXT NOT NULL,            -- Better Auth user ID
  agent_name  TEXT NOT NULL,            -- references app.agents[].name
  fact        TEXT NOT NULL,            -- the atomic fact statement
  source      JSONB,                    -- { sessionId, messageId, extractedAt }
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX ON ai.facts (namespace, user_id, agent_name, created_at DESC);
CREATE UNIQUE INDEX ON ai.facts (namespace, user_id, agent_name, fact);
```

### Schema Field Reference

| Field       | Type    | Default    | Description                                                                                                                  |
| ----------- | ------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `enabled`   | boolean | `false`    | Whether facts memory is active for this agent.                                                                               |
| `maxFacts`  | integer | `100`      | Maximum number of facts retained per namespace. When exceeded, oldest facts (by `created_at`) are evicted.                   |
| `namespace` | string  | agent name | Logical container for fact isolation. Multiple agents can share a namespace (cross-agent recall) or use distinct namespaces. |

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                                           | Status |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-MEMORY-FACTS-MEMORY-001 | `facts.enabled: true` activates fact extraction + recall for the agent                                                                                                                              | ✅     |
| APP-AI-MEMORY-FACTS-MEMORY-002 | `maxFacts` cap is enforced; oldest fact is evicted when the cap is exceeded                                                                                                                         | ✅     |
| APP-AI-MEMORY-FACTS-MEMORY-003 | `namespace` isolates facts: an agent with namespace `A` cannot recall facts stored under namespace `B`                                                                                              | ✅     |
| APP-AI-MEMORY-FACTS-MEMORY-004 | Facts are scoped per-user: user X cannot recall user Y's facts even within the same namespace                                                                                                       | ✅     |
| APP-AI-MEMORY-FACTS-MEMORY-005 | When `facts.enabled` is omitted or `false`, no facts are extracted or injected into the agent's context                                                                                             | ✅     |
| APP-AI-MEMORY-FACTS-MEMORY-006 | Recall leaves out a fact learned from a table the user no longer lists, keeps one learned from a table she still lists and one stored before facts recorded their tables, and the fact stays stored | ✅     |

### Regression Test

| Spec ID                               | Description                          | Spec File                              |
| ------------------------------------- | ------------------------------------ | -------------------------------------- |
| APP-AI-MEMORY-FACTS-MEMORY-REGRESSION | Full facts-memory lifecycle workflow | `specs/ai/memory/facts-memory.spec.ts` |

### Implementation References

- **Schema**: `src/domain/models/app/agents/memory.ts` (`FactsMemorySchema`)
- **Agent action that consumes facts**: `specs/automations/actions/ai/agent.spec.ts` (`APP-AUTOMATION-ACTION-AI-AGENT-006`)
- **Storage**: PostgreSQL `ai.facts` table

### Scope Notes

- Fact-extraction prompts (how the LLM decides what to extract as a "fact") are runtime-tunable via env vars; not schema-driven.
- Facts memory is independent from `memory.conversation` (full transcript) and `memory.knowledge` (RAG document retrieval). All three can be enabled simultaneously.
- Cross-namespace queries are NOT supported — each agent reads only from its declared namespace.
