# Per-Agent Knowledge Scoping

> **Feature Area**: AI - RAG - Per-Agent Knowledge

## US-AI-RAG-PER-AGENT-KNOWLEDGE: Per-Agent Knowledge Scoping

**As a** developer,
**I want to** have each agent maintain its own isolated knowledge base,
**so that** agents only access knowledge relevant to their purpose and don't leak information across domains.

### How It Works

Each agent's knowledge is **stored** isolated: every chunk carries the writing agent's name in the `agent_name` column of the embeddings table, and no YAML configuration is needed to get that — it is built into the embedding storage layer.

**Scoping at READ time is opt-in, and the permission boundary is the table, not the agent.** `agent` is optional on `POST /api/ai/rag/search`; when it is supplied the query is filtered to that agent's chunks, and when it is **omitted the search deliberately spans every agent** — `ai-embedding-repository-live.ts` drops the `agent_name` predicate on both dialects, and the request schema says so verbatim (_"searches all agents if omitted"_). Two reasons:

- Global document chunks are stored with `agent_name = NULL`, so an unconditional equality filter would make them unreachable. The agent action handler (`action-handlers/ai-agent.ts`) passes `agentName: undefined` on purpose for exactly this, then applies the agent's `sources` allowlist as a post-search `sourceRef` prefix filter.
- An agent is not a permission boundary; a table is (DEC-093). What always applies is the caller's **table read permission** — `filterResultsByTableReadAccess` drops any chunk whose source table the caller may not READ, and an anonymous caller is refused `401` outright (`APP-AI-RAG-CROSS-009` / `-010`).

The chat interface (when not using a named agent) likewise scopes knowledge to the user's table permissions.

### Agent Knowledge Configuration

Agents define their knowledge sources in app schema (what to embed), while chunking/embedding settings use sensible defaults from env vars:

```yaml
agents:
  - name: support-agent
    knowledge:
      tables:
        - table: faq
          fields: [question, answer]
        - table: policies
          fields: [title, content]
      documents:
        - path: /knowledge/product-manual.pdf

  - name: sales-agent
    knowledge:
      tables:
        - table: products
          fields: [name, description, pricing]
        - table: testimonials
          fields: [customer, quote]
      documents:
        - path: /knowledge/pricing-guide.pdf

  # Each agent only sees its own knowledge:
  # support-agent: faq + policies + product-manual.pdf
  # sales-agent: products + testimonials + pricing-guide.pdf
```

### Knowledge Rebuild API

Rebuilding requires an **admin** caller, authenticated with that admin's **session cookie** —
the only credential form Sovrium accepts on `/api/*`. An `Authorization: Bearer` token
authenticates nothing and yields `401`. See
[`15-authentication-testing-strategy.md`](../../../../architecture/testing-strategy/15-authentication-testing-strategy.md).

```http
# Rebuild knowledge base for a specific agent
POST /api/ai/rag/rebuild
Content-Type: application/json
Cookie: better-auth.session_token=<admin-session-token>

{
  "agent": "support-agent"    # optional, rebuilds all agents if omitted
}
```

**Response**:

```json
{
  "status": "completed",
  "agent": "support-agent",
  "stats": {
    "tables": { "faq": 150, "policies": 25 },
    "documents": { "/knowledge/product-manual.pdf": 48 },
    "totalChunks": 223,
    "duration": 12400
  }
}
```

### Who May Read a Knowledge Document (`-010`, `-011`)

A knowledge document is served by `POST /api/ai/rag/search` and named by `GET /api/ai/rag/status` only to a person who may ask at least one agent that may retrieve it: an agent whose `permissions.trigger` admits her and that declares the document in `knowledge.documents`, or, declaring none, has `memory.knowledge.enabled` with the document under one of its `memory.knowledge.sources` (any when none are named). That is the rule a chat turn applies to the passages it hands the model. A document no agent declares is served to no one, an admin included. Table passages keep their own gate: the rows and fields the records API would show the caller.

### Acceptance Criteria

| Spec ID              | Criterion                                                                                                                                                                                                                                                  | Status |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-RAG-AGENT-001 | Each agent's embeddings are isolated by agent_name (no cross-agent knowledge leakage)                                                                                                                                                                      | ✅     |
| APP-AI-RAG-AGENT-002 | Similarity search filters by agent_name to return only the agent's own knowledge                                                                                                                                                                           | ✅     |
| APP-AI-RAG-AGENT-003 | Two agents with different knowledge sources return different results for the same query                                                                                                                                                                    | ✅     |
| APP-AI-RAG-AGENT-004 | Knowledge rebuild API rebuilds embeddings for a specific agent                                                                                                                                                                                             | ✅     |
| APP-AI-RAG-AGENT-005 | Knowledge rebuild API rebuilds all agents when no agent name specified                                                                                                                                                                                     | ✅     |
| APP-AI-RAG-AGENT-006 | Knowledge rebuild API requires admin role                                                                                                                                                                                                                  | ✅     |
| APP-AI-RAG-AGENT-007 | Knowledge rebuild returns stats (chunks per table, chunks per document, total, duration)                                                                                                                                                                   | ✅     |
| APP-AI-RAG-AGENT-008 | Chat interface without a named agent scopes knowledge to user's table permissions                                                                                                                                                                          | ✅     |
| APP-AI-RAG-AGENT-009 | A search with no `agent` deliberately spans every agent's embeddings; supplying `agent` narrows it                                                                                                                                                         | ✅     |
| APP-AI-RAG-AGENT-010 | Given a handbook any member may ask about and a payroll policy only an admin may ask about, when a member searches the knowledge index and reads its status, then she is served the handbook and never the payroll policy nor a document no agent declares | ✅     |
| APP-AI-RAG-AGENT-011 | Given a payroll policy only an admin may ask about, when an admin searches the knowledge index and reads its status, then she is served the payroll policy and the handbook, and still never a document no agent declares                                  | ✅     |

### E2E Spec File

- `specs/ai/rag/per-agent-knowledge.spec.ts`

### Implementation References

- **API Schema**: `src/domain/models/api/ai/rag.ts`
- **Rebuild Use Case**: `src/infrastructure/ai/knowledge-sync.ts`
