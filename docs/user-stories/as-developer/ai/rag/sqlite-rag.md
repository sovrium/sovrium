# AI RAG on SQLite (BLOB embeddings + app-side cosine)

> **Feature Area**: AI - RAG - SQLite runtime
> **API Schema**: `src/domain/models/api/ai/rag.ts`
> **E2E Specs**: `specs/ai/rag/sqlite-rag.spec.ts` (`APP-AI-RAG-SQLITE-001`..`007` + `APP-AI-RAG-SQLITE-REGRESSION`)
> **Decision**: DEC-029

---

## Why this exists

SQLite + Ollama is the flagship sovereign/frugal Sovrium configuration (the documented zero-config defaults: `DATABASE_URL` → SQLite, `AI_PROVIDER` → local Ollama — docs/vision/VISION.md L62). RAG semantic search works there as it does on PostgreSQL, so the frugal default is not the degraded one.

The RAG route depends on the dialect-agnostic `AiEmbeddingRepository` port. On SQLite, vectors are stored as BLOBs and cosine is computed in application code: **no native extension, no pgvector, no operator knob**.

---

## US-AI-RAG-SQLITE-RAG: RAG Semantic Search Works on the SQLite Runtime

**As a** Sovrium operator running the zero-config SQLite default with a local Ollama embedding model,
**I want to** run `POST /api/ai/rag/search` and `POST /api/ai/rag/rebuild` and get real ranked results,
**so that** my agents are grounded in my data on the frugal default deployment — without being forced onto a managed PostgreSQL just to use a headline AI feature.

### Behavior

- Embeddings are stored in the existing SQLite `system.ai_embeddings` table in an `embedding` **BLOB** column (packed `Float32Array` bytes — no pgvector, no native extension).
- `POST /api/ai/rag/rebuild` embeds the configured agent/document knowledge and persists the vectors as BLOBs (admin-only when `app.auth` is configured, identical authorization to Postgres).
- `POST /api/ai/rag/search` embeds the query, reads candidate rows (scoped by `agentName` when an `agent` is supplied), computes **cosine similarity in application code** (`dot(a,b) / (‖a‖·‖b‖)`, normalized to `[0,1]` to match the Postgres `1 - cosine_distance` contract), filters by the resolved `similarityThreshold`, sorts descending, and caps at `maxResults`.
- The response envelope and each result's shape (`agentName`, `sourceRef`, `content`, `similarity`) are **identical to the Postgres response**.

### Configuration (unchanged from Postgres — same app schema)

```yaml
agents:
  - name: support-agent
    knowledge:
      tables:
        - table: faq
          fields: [question, answer]
```

### API Representation

`POST /api/ai/rag/search` on SQLite returns **200** with the same body as Postgres:

```jsonc
{
  "results": [
    {
      "agentName": "support-agent",
      "sourceRef": "table:faq:1:0",
      "content": "To reset your password, open Settings → Security…",
      "similarity": 0.93,
    },
    {
      "agentName": "support-agent",
      "sourceRef": "table:faq:3:0",
      "content": "Billing invoices are emailed monthly…",
      "similarity": 0.71,
    },
  ],
}
```

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                                                                                                                            | Status |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-RAG-SQLITE-001        | On the SQLite runtime, `POST /api/ai/rag/search` (and `/rebuild`) returns 200 with a `results` array                                                                                                                 | ✅     |
| APP-AI-RAG-SQLITE-002        | On SQLite, rebuild then search returns the seeded chunks ranked by cosine similarity descending, through app-side cosine in `ai-embedding-repository-sqlite.ts` (also proves the BLOB vector round-trips losslessly) | ✅     |
| APP-AI-RAG-SQLITE-003        | On SQLite, search caps the result count at `maxResults` (`AI_RAG_MAX_RESULTS`), applied AFTER cosine ranking                                                                                                         | ✅     |
| APP-AI-RAG-SQLITE-004        | On SQLite, search filters out chunks below `similarityThreshold` (`AI_RAG_SIMILARITY`)                                                                                                                               | ✅     |
| APP-AI-RAG-SQLITE-005        | On SQLite, rebuild persists embeddings as a Float32 BLOB, and a subsequent search surfaces the embedded chunk (`aiEmbeddings.embedding` BLOB column)                                                                 | ✅     |
| APP-AI-RAG-SQLITE-006        | `agentName` scoping is honored on SQLite: a search scoped to agent A never returns agent B's embeddings, in parity with the Postgres `agent_name` filter                                                             | ✅     |
| APP-AI-RAG-SQLITE-007        | RAG still requires `AI_PROVIDER` on SQLite: unset yields `503 AI_PROVIDER_NOT_CONFIGURED`. The provider gate is dialect-independent                                                                                  | ✅     |
| APP-AI-RAG-SQLITE-REGRESSION | Cross-dialect parity: the same seeded corpus and the same query return the same ranked `sourceRef` order on SQLite and Postgres (top-k ordering is identical, via `eachDialect`)                                     | ✅     |

### Relationship to sibling specs

- **The `AI_PROVIDER` gate (`APP-AI-RAG-CROSS-001`) is dialect-independent**: RAG refuses with `503` when no provider is configured, on both dialects.

### Implementation References

- **Port (dialect-agnostic)**: `src/application/ports/repositories/ai/ai-embedding-repository.ts`
- **SQLite implementation**: `src/infrastructure/database/repositories/ai/ai-embedding-repository-live.ts` (`AiEmbeddingRepositorySqlite` — both dialects live in this module)
- **PostgreSQL implementation**: `src/infrastructure/database/repositories/ai/ai-embedding-repository-live.ts`
- **Route**: `src/presentation/api/agents/rag-routes.ts`
- **SQLite schema + migration**: `src/infrastructure/database/drizzle/schema-sqlite/ai.ts` (`embedding` BLOB column)
- **Decision**: DEC-029 (`docs/user-stories/decisions.md`)

---

## Regression Tests

| Spec ID                        | Workflow                                                                                                                                                             | Status |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `APP-AI-RAG-SQLITE-REGRESSION` | SQLite RAG end-to-end: rebuild → search → ranked results → maxResults → minSimilarity → agent scoping → cross-dialect parity (`eachDialect` runs it on both engines) | `[x]`  |

---

## Summary

| User Story           | Title                               | Acceptance Criteria | Status   |
| -------------------- | ----------------------------------- | ------------------- | -------- |
| US-AI-RAG-SQLITE-RAG | RAG semantic search works on SQLite | 8                   | Complete |
