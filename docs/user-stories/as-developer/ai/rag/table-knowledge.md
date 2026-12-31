# Table Records as Knowledge Source

> **Feature Area**: AI - RAG - Table Knowledge

## US-AI-RAG-TABLE-KNOWLEDGE: Table Records as Knowledge Source

**As a** developer,
**I want to** have table records automatically available as a knowledge source for AI agents,
**so that** the agent can answer questions grounded in my application's actual record data.

### How It Works

When an agent has `knowledge.tables` configured in its app schema, the platform **natively** handles the embedding pipeline. Records from the specified tables and fields are chunked, embedded into vectors, and stored in PostgreSQL via pgvector. When the agent receives a question, relevant chunks are retrieved via similarity search and included as context for the AI response. Chunking and embedding settings use sensible defaults configurable via env vars. Embeddings stay synchronized with source records automatically -- no manual sync configuration needed.

### Agent-Level Table Knowledge (App Schema)

Agents define which tables and fields to embed in their app schema config:

```yaml
agents:
  - name: support-agent
    knowledge:
      tables:
        - table: faq
          fields: [question, answer]
          # Only text-like fields are valid: single-line-text, long-text, rich-text, markdown
        - table: policies
          fields: [title, content]
        - table: product-docs
          fields: [name, description, specifications]
          filter:
            status: published # optional: only embed records matching filter
```

### Environment Variables

Chunking and embedding settings use sensible defaults:

| Variable               | Description                     | Default |
| ---------------------- | ------------------------------- | ------- |
| `AI_RAG_CHUNK_SIZE`    | Characters per chunk            | `512`   |
| `AI_RAG_CHUNK_OVERLAP` | Overlap between adjacent chunks | `50`    |
| `AI_RAG_SIMILARITY`    | Minimum cosine similarity (0-1) | `0.7`   |
| `AI_RAG_MAX_RESULTS`   | Max chunks returned per query   | `5`     |

### Native Auto-Sync Behavior

Embeddings stay synchronized with source records automatically:

| Event                | Behavior                                              |
| -------------------- | ----------------------------------------------------- |
| Record created       | New record is chunked and embedded                    |
| Record updated       | Old embeddings deleted, new embeddings created        |
| Record deleted       | Associated embeddings deleted                         |
| Field config changed | Knowledge base rebuilds for affected table            |
| Manual rebuild       | `POST /api/ai/rag/rebuild` triggers full re-embedding |

### Acceptance Criteria

| Spec ID              | Criterion                                                                                                                                                                                                                 | Status |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-RAG-TABLE-001 | Agent knowledge config accepts `tables` array with table name and fields                                                                                                                                                  | ✅     |
| APP-AI-RAG-TABLE-002 | Only text-like field types are valid knowledge sources (single-line-text, long-text, rich-text, markdown)                                                                                                                 | ✅     |
| APP-AI-RAG-TABLE-003 | Schema validation rejects non-text fields in knowledge table config                                                                                                                                                       | ✅     |
| APP-AI-RAG-TABLE-004 | Records from configured tables/fields are chunked and embedded on startup                                                                                                                                                 | ✅     |
| APP-AI-RAG-TABLE-005 | Agent answers questions using knowledge from embedded table records                                                                                                                                                       | ✅     |
| APP-AI-RAG-TABLE-006 | Agent's RBAC permissions are respected (agent cannot embed tables it lacks read access to)                                                                                                                                | ✅     |
| APP-AI-RAG-TABLE-007 | New records are automatically embedded when created                                                                                                                                                                       | ✅     |
| APP-AI-RAG-TABLE-008 | Updated records trigger re-embedding of affected chunks                                                                                                                                                                   | ✅     |
| APP-AI-RAG-TABLE-009 | Deleted records trigger removal of associated embeddings                                                                                                                                                                  | ✅     |
| APP-AI-RAG-TABLE-010 | Optional `filter` property restricts which records are embedded                                                                                                                                                           | ✅     |
| APP-AI-RAG-TABLE-011 | Schema validation rejects references to non-existent tables or fields                                                                                                                                                     | ✅     |
| APP-AI-RAG-TABLE-012 | Multiple tables can be configured as knowledge sources for a single agent                                                                                                                                                 | ✅     |
| APP-AI-RAG-TABLE-013 | A table declaring no read permission is embedded for a `member` agent                                                                                                                                                     | ✅     |
| APP-AI-RAG-TABLE-014 | A knowledge table the agent cannot read fails the boot instead of being dropped silently                                                                                                                                  | ✅     |
| APP-AI-RAG-TABLE-015 | A table declaring no read permission is embedded for a custom-role agent                                                                                                                                                  | ✅     |
| APP-AI-RAG-TABLE-016 | An agent grounded on a table named with a space (`Help Articles`, stored as `help_articles`) embeds the records written to it: the knowledge read and the change trigger address the table by the name it is stored under | ✅     |
| APP-AI-RAG-TABLE-017 | A knowledge record erased with its author takes its embedding with it                                                                                                                                                     | ✅     |

### Knowledge-source access at boot (`-014`, `-015`)

The guard in `knowledge-validation.ts` applies to **every** agent role: an agent that names a
table its role may not read is refused at decode time, so `sovrium validate` reports it without
booting, and the message names both the agent and the table. `filterAgentKnowledgeTables` is the
ingest-time backstop.

A table that declares no `read` permission is embedded for any agent whose role is not `viewer`,
the rule `hasReadPermission` applies to a person, so an agent with a custom role may embed what a
person with that role may read over the records API. `-013` holds the `member` half and `-015` the
custom-role half; `APP-AI-RAG-CROSS-006` (`cross-cutting.md`) asserts the boot refusal.

### An erased author leaves nothing of hers in the index (`-017`)

Account erasure deletes every record the erased user authored, and the delete reaches the knowledge sync: the chunk embedding her note leaves `system.ai_embeddings` with the note. `-017` holds it.

### Per-record scoping

`APP-AI-RAG-TABLE-006` holds the agent's table-level access: an agent cannot embed a table it lacks
read access to. Which rows of an embedded table a search answers is decided by the caller, as
`cross-cutting.md` states (`APP-AI-RAG-CROSS-011`).

### E2E Spec File

- `specs/ai/rag/table-knowledge.spec.ts`

### Implementation References

- **Embedding Service**: `src/infrastructure/ai/embed.ts` (+ `embed-pipeline.ts`)
- **Auto-Sync Hooks**: `src/infrastructure/ai/knowledge-sync.ts` (+ `src/infrastructure/database/ai-knowledge-listener.ts`)
