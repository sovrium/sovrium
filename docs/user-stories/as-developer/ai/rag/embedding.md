# Vector Embedding Storage & Retrieval

> **Feature Area**: AI - RAG - Embedding

## US-AI-RAG-EMBEDDING: Vector Embedding Storage & Retrieval

**As a** developer,
**I want to** store and retrieve vector embeddings in PostgreSQL using pgvector,
**so that** RAG knowledge bases work with the same database infrastructure as the rest of the application -- no external vector database required.

### How It Works

When `AI_PROVIDER` is configured, the platform **natively** sets up pgvector for embedding storage. The pgvector extension is auto-created at startup, embedding tables are provisioned in the `ai` PostgreSQL schema, and HNSW indexes are created for fast similarity search. No YAML configuration is needed -- the embedding infrastructure is fully automatic. Embedding model and dimensions are auto-detected from the configured AI provider with sensible defaults.

### Environment Variables

| Variable                  | Description                                 | Default                            |
| ------------------------- | ------------------------------------------- | ---------------------------------- |
| `AI_EMBEDDING_MODEL`      | Embedding model to use                      | Provider's default embedding model |
| `AI_EMBEDDING_DIMENSIONS` | Vector dimensions (must match model output) | Auto-detected from model           |
| `AI_RAG_CHUNK_SIZE`       | Characters per chunk                        | `512`                              |
| `AI_RAG_CHUNK_OVERLAP`    | Overlap between adjacent chunks             | `50`                               |
| `AI_RAG_SIMILARITY`       | Minimum cosine similarity (0-1)             | `0.7`                              |
| `AI_RAG_MAX_RESULTS`      | Max chunks returned per query               | `5`                                |

### Embedding Storage Schema

```sql
-- pgvector extension (auto-created at startup if not exists)
CREATE EXTENSION IF NOT EXISTS vector;

-- Embedding storage table (in 'ai' PostgreSQL schema)
CREATE TABLE ai.embeddings (
  id            SERIAL PRIMARY KEY,
  agent_name    TEXT NOT NULL,           -- which agent owns this embedding
  source_type   TEXT NOT NULL,           -- 'table' or 'document'
  source_ref    TEXT NOT NULL,           -- table:record_id:field or document:path
  chunk_index   INTEGER NOT NULL,        -- position within source
  content       TEXT NOT NULL,           -- original text chunk
  embedding     vector(1536) NOT NULL,   -- vector (dimension matches model)
  metadata      JSONB DEFAULT '{}',      -- additional metadata
  created_at    TIMESTAMPTZ DEFAULT NOW(),
  updated_at    TIMESTAMPTZ DEFAULT NOW()
);

-- HNSW index for fast similarity search
CREATE INDEX ON ai.embeddings USING hnsw (embedding vector_cosine_ops);
```

### Similarity Search

```sql
-- Find top 5 most similar chunks for a query embedding
SELECT content, source_ref, 1 - (embedding <=> $1) AS similarity
FROM ai.embeddings
WHERE agent_name = $2
  AND 1 - (embedding <=> $1) >= $3  -- similarity threshold
ORDER BY embedding <=> $1
LIMIT $4;  -- maxResults
```

### Acceptance Criteria

| Spec ID              | Criterion                                                                                     | Status |
| -------------------- | --------------------------------------------------------------------------------------------- | ------ |
| APP-AI-RAG-EMBED-001 | pgvector extension is auto-created at startup if not already installed                        | ✅     |
| APP-AI-RAG-EMBED-002 | Embeddings are stored in the `ai` PostgreSQL schema (isolated from user tables)               | ✅     |
| APP-AI-RAG-EMBED-003 | Each embedding includes agent_name, source_type, source_ref, chunk_index, content, and vector | ✅     |
| APP-AI-RAG-EMBED-004 | Similarity search returns chunks above the configured `AI_RAG_SIMILARITY` threshold           | ✅     |
| APP-AI-RAG-EMBED-005 | Similarity search respects `AI_RAG_MAX_RESULTS` limit                                         | ✅     |
| APP-AI-RAG-EMBED-006 | HNSW index is created for fast approximate nearest neighbor search                            | ✅     |
| APP-AI-RAG-EMBED-007 | Embedding model is configurable via `AI_EMBEDDING_MODEL` env var                              | ✅     |
| APP-AI-RAG-EMBED-008 | Embedding model falls back to AI provider's default when `AI_EMBEDDING_MODEL` is not set      | ✅     |
| APP-AI-RAG-EMBED-009 | Vector dimensions are auto-detected from the configured embedding model                       | ✅     |
| APP-AI-RAG-EMBED-010 | Stale embeddings are cleaned up when source records or documents are removed                  | ✅     |
| APP-AI-RAG-EMBED-011 | Embedding generation handles rate limiting from the AI provider gracefully                    | ✅     |
| APP-AI-RAG-EMBED-012 | Chunk settings are configurable via `AI_RAG_CHUNK_SIZE` and `AI_RAG_CHUNK_OVERLAP` env vars   | ✅     |

### E2E Spec File

- `specs/ai/rag/embedding.spec.ts`

### Implementation References

- **pgvector Integration**: `src/infrastructure/database/repositories/ai/ai-embedding-repository-live.ts` (+ `src/infrastructure/database/ai-knowledge-listener.ts`)
- **Embedding Service**: `src/infrastructure/ai/embed.ts` (+ `embed-pipeline.ts`)
- **Similarity Search**: `src/infrastructure/database/repositories/ai/ai-embedding-repository-live.ts` (pg) and `src/infrastructure/database/sql/sqlite-vec-search.ts` (SQLite)
