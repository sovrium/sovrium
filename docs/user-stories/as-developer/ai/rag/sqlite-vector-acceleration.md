# SQLite Vector Acceleration

> **Feature Area**: AI - RAG - SQLite runtime - performance
> **API Schema**: `src/domain/models/api/ai/rag.ts`
> **E2E Specs**: `specs/ai/rag/sqlite-vector-acceleration.spec.ts`
> **Status**: Complete. App-side cosine over Float32 BLOB embeddings ([sqlite-rag.md](sqlite-rag.md)) is the default everywhere and the only path in the compiled binary; the acceleration below is opt-in.
> **Decision**: DEC-029 (Option D, phased)

---

## Why an acceleration path

SQLite RAG computes cosine similarity in application code over Float32 BLOB vectors: exact, dependency-free, and of the **same algorithmic complexity (brute-force O(n·d)) as sqlite-vec's stable release**. That makes app-side cosine the correct default: it costs nothing relative to sqlite-vec for the corpus sizes the frugal default targets, and it works inside the `--compile` standalone binary, where native extensions cannot be loaded ([Bun #30717](https://github.com/oven-sh/bun/issues/30717)).

The acceleration covers two cases app-side cosine does not optimise:

1. **Large corpora on non-compiled / Docker deployments**, where an index cuts search latency.
2. **Recall/precision**, where pure cosine over dense embeddings misses exact-term matches that a lexical index catches.

### Constraints

- **Not in the `--compile` binary**: embedding a native SQLite extension into Bun's standalone binary does not work ([Bun #30717](https://github.com/oven-sh/bun/issues/30717)), so sqlite-vec is **only** for deployments where the extension can be loaded at runtime.
- **macOS**: requires `Database.setCustomSQLite` (system SQLite lacks `sqlite3_load_extension` enabled by default).
- **Frugal by default**: the toggle defaults **off** and is an **operator env var** (`RAG_SQLITE_VEC`), never an `app.*` schema field.

---

## US-AI-RAG-SQLITE-VECTOR-ACCELERATION: Opt-in ANN + lexical-hybrid retrieval for SQLite RAG

**As a** Sovrium operator running a non-compiled / Docker deployment with a large RAG corpus,
**I want to** opt into sqlite-vec ANN acceleration and FTS5-hybrid retrieval,
**so that** large-corpus SQLite RAG scales and recalls better than pure app-side cosine, without disturbing the frugal default or the compiled-binary path.

### Behavior

- **sqlite-vec (opt-in, Docker/non-compiled)**: when `RAG_SQLITE_VEC=on`, RAG search uses a sqlite-vec index and returns the **same response contract** as app-side cosine. On the compiled `--compile` binary the toggle is a **no-op with a clear startup log** (falls back to app-side cosine; never crashes) — the Bun #30717 guard.
- **FTS5-hybrid retrieval**: an FTS5 index over `ai_embeddings.content` provides BM25 lexical candidates that are then cosine-reranked, recovering exact-term matches that pure dense-vector cosine misses, while preserving the response shape.

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                                                   | Status |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-RAG-SQLITE-VEC-001        | `RAG_SQLITE_VEC` defaults OFF. App-side cosine remains the frugal default path with the unchanged response contract                                                                                         | ✅     |
| APP-AI-RAG-SQLITE-VEC-002        | When `RAG_SQLITE_VEC=on` (opt-in) on a non-compiled deployment, RAG search uses the sqlite-vec index and returns the same response contract as app-side cosine                                              | ✅     |
| APP-AI-RAG-SQLITE-VEC-003        | sqlite-vec results are rank-equivalent to app-side cosine for the same corpus within the configured `similarityThreshold` (ANN approximation does not change top-k for distinct vectors)                    | ✅     |
| APP-AI-RAG-SQLITE-VEC-004        | On the compiled `--compile` binary, `RAG_SQLITE_VEC=on` is a no-op with a clear startup log. It falls back to app-side cosine and never crashes (Bun #30717 guard)                                          | ✅     |
| APP-AI-RAG-SQLITE-VEC-005        | An FTS5 index over `ai_embeddings.content` exists and a BM25 lexical query returns exact-term matches that pure cosine misses                                                                               | ✅     |
| APP-AI-RAG-SQLITE-VEC-006        | Hybrid retrieval (BM25 candidates then cosine rerank) returns superset-or-equal recall vs cosine-only AND preserves the response contract (`agentName`/`sourceRef`/`content`/`similarity`)                  | ✅     |
| APP-AI-RAG-SQLITE-VEC-007        | With `RAG_SQLITE_VEC=on` in an app serving several customer organisations, a search finds the passages of the organisation asking, even when a nearer one belongs to another; staff find the nearest of all | ✅     |
| APP-AI-RAG-SQLITE-VEC-REGRESSION | Full acceleration workflow: default-off → opt-in ANN parity → compiled no-op fallback → FTS5 hybrid recall                                                                                                  | ✅     |

### Implementation References

- **Decision**: DEC-029 (`docs/user-stories/decisions.md`)
- **SQLite RAG**: [sqlite-rag.md](sqlite-rag.md) (`US-AI-RAG-SQLITE-RAG`)
- **SQLite repository**: `src/infrastructure/database/repositories/ai/ai-embedding-repository-live.ts` (`AiEmbeddingRepositorySqlite` — both dialects live in this module)
- **SQLite embeddings table**: `src/infrastructure/database/drizzle/schema-sqlite/ai.ts` (`aiEmbeddings`)
- **Bun blocker**: [Bun #30717](https://github.com/oven-sh/bun/issues/30717)
- **Spec**: `specs/ai/rag/sqlite-vector-acceleration.spec.ts`

---

## Summary

| User Story                           | Title                                                | Acceptance Criteria | Status   |
| ------------------------------------ | ---------------------------------------------------- | ------------------- | -------- |
| US-AI-RAG-SQLITE-VECTOR-ACCELERATION | Opt-in ANN + lexical-hybrid retrieval for SQLite RAG | 8                   | Complete |
