# RAG Pipeline - Embedding + pgvector + Knowledge Sources

## Overview

The RAG (Retrieval-Augmented Generation) pipeline provides knowledge-grounded AI responses by combining vector embeddings, PostgreSQL pgvector similarity search, and configurable knowledge sources. It uses raw SQL via `bun:sql` for pgvector operations (no extra npm package required) and integrates with the AI and embedding services.

**Database Extension**: pgvector (PostgreSQL native)
**Vector Dimensions**: 1536 (OpenAI ada-002 default, configurable)
**No Extra Packages**: pgvector operations use raw SQL via `bun:sql`

## Configuration

### Database Tables (system schema)

| Table                         | Purpose                   | Key Columns                                                             |
| ----------------------------- | ------------------------- | ----------------------------------------------------------------------- |
| `system.ai_embeddings`        | Vector storage            | `id`, `content_hash`, `embedding vector(1536)`, `metadata`, `source_id` |
| `system.ai_knowledge_sources` | Knowledge source registry | `id`, `type`, `config`, `status`, `last_synced_at`                      |

### Configuration Files

| File                                                               | Purpose         | Key Settings                     |
| ------------------------------------------------------------------ | --------------- | -------------------------------- |
| `src/application/ports/repositories/ai/ai-embedding-repository.ts` | Embedding port  | Vector CRUD + similarity search  |
| `src/infrastructure/ai/embed.ts`                                   | Embedding calls | One vector per chunk             |
| `src/infrastructure/ai/embed-pipeline.ts`                          | Chunk + ingest  | Batching, backpressure           |
| `src/infrastructure/ai/knowledge-sync.ts`                          | Source sync     | Registration + sync status       |
| `src/infrastructure/ai/document-parser.ts`                         | Extraction      | Text out of an uploaded document |

> **Two rows left this table in W8.** The path **src/application/ports/repositories/ai-knowledge-source-repository.ts**
> has never existed and no such port is declared — the repository ports under
> `ports/repositories/ai/` are `ai-activity-log`, `ai-embedding`, `ai-facts`,
> `ai-memory` and `approval`. **src/infrastructure/ai/rag/** has never existed
> either: the implementation is FLAT in `src/infrastructure/ai/`, as the rows
> above now name. **The prose below has not been audited against the code**; the
> code sample at the "embedding-repository" heading imports from the directory
> that does not exist.

### pgvector Setup

pgvector is enabled as a PostgreSQL extension in the migration:

```sql
-- drizzle/migrations/XXXX_enable_pgvector.sql
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE system.ai_embeddings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  content TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  embedding vector(1536) NOT NULL,
  metadata JSONB DEFAULT '{}',
  source_id UUID REFERENCES system.ai_knowledge_sources(id),
  created_at TIMESTAMPTZ DEFAULT now()
);

-- HNSW index for fast similarity search
CREATE INDEX ON system.ai_embeddings
  USING hnsw (embedding vector_cosine_ops);
```

### Knowledge Source Types

| Type       | Description                     | Config                              |
| ---------- | ------------------------------- | ----------------------------------- |
| `document` | Uploaded files (PDF, DOCX, TXT) | `{ path, mimeType }`                |
| `url`      | Web page content                | `{ url, selector?, schedule? }`     |
| `database` | Query results from app tables   | `{ table, columns, filter? }`       |
| `api`      | External API responses          | `{ endpoint, headers?, schedule? }` |

## Usage

### Ingestion Workflow

```
Source → Fetch Content → Chunk → Embed → Store
```

```typescript
import { Effect } from 'effect'
import { AiEmbeddingRepository } from '@/application/ports/repositories/ai-embedding-repository'
import { EmbeddingService } from '@/application/ports/services/embedding-service'

const ingestDocument = (content: string, sourceId: string) =>
  Effect.gen(function* () {
    const embeddings = yield* EmbeddingService
    const repo = yield* AiEmbeddingRepository

    // 1. Chunk the content
    const chunks = chunkText(content, {
      maxTokens: 512,
      overlap: 50,
    })

    // 2. Generate embeddings for all chunks
    const vectors = yield* embeddings.embedBatch(chunks.map((c) => c.text))

    // 3. Store embeddings with metadata
    yield* repo.insertMany(
      chunks.map((chunk, i) => ({
        content: chunk.text,
        contentHash: hashContent(chunk.text),
        embedding: vectors[i],
        metadata: { position: chunk.position, sourceId },
        sourceId,
      }))
    )
  })
```

### Similarity Search

```typescript
import { Effect } from 'effect'
import { AiEmbeddingRepository } from '@/application/ports/repositories/ai-embedding-repository'
import { EmbeddingService } from '@/application/ports/services/embedding-service'

// `limit` and `threshold` come from the operator's AI_RAG_MAX_RESULTS (5 when unset)
// and AI_RAG_SIMILARITY (0.5 when unset), the same for search and every agent's
// knowledge memory; no app config key sets them (ADR-039 D2r, DEC-1646).
const searchSimilar = (query: string, limit: number, threshold: number) =>
  Effect.gen(function* () {
    const embeddings = yield* EmbeddingService
    const repo = yield* AiEmbeddingRepository

    // 1. Embed the query
    const queryVector = yield* embeddings.embed(query)

    // 2. Similarity search via pgvector
    const results = yield* repo.findSimilar({
      vector: queryVector,
      limit,
      threshold, // Minimum cosine similarity
    })

    return results
    // Returns: { content, similarity, metadata }[]
  })
```

### Raw SQL for pgvector (via bun:sql)

```typescript
// src/infrastructure/ai/rag/embedding-repository.ts
import { sql } from 'bun:sql'

// Cosine similarity search
const findSimilar = async (vector: number[], limit: number, threshold: number) => {
  const results = await sql`
    SELECT
      id,
      content,
      metadata,
      1 - (embedding <=> ${JSON.stringify(vector)}::vector) AS similarity
    FROM system.ai_embeddings
    WHERE 1 - (embedding <=> ${JSON.stringify(vector)}::vector) > ${threshold}
    ORDER BY embedding <=> ${JSON.stringify(vector)}::vector
    LIMIT ${limit}
  `
  return results
}
```

### Full RAG Query

```typescript
import { Effect } from 'effect'
import { AiService } from '@/application/ports/services/ai-service'

const ragQuery = (userQuery: string) =>
  Effect.gen(function* () {
    const ai = yield* AiService

    // 1. Find relevant context
    const context = yield* searchSimilar(userQuery, 5)

    // 2. Build augmented prompt
    const contextText = context.map((doc) => doc.content).join('\n\n---\n\n')

    // 3. Generate response with context
    const response = yield* ai.complete({
      prompt: userQuery,
      systemPrompt: `Answer based on the following context. If the context doesn't contain relevant information, say so.\n\nContext:\n${contextText}`,
    })

    return {
      answer: response.content,
      sources: context.map((doc) => ({
        content: doc.content.substring(0, 200),
        similarity: doc.similarity,
        metadata: doc.metadata,
      })),
    }
  })
```

## Integration

### Architecture Integration

| Layer              | Usage                           | Pattern                                     |
| ------------------ | ------------------------------- | ------------------------------------------- |
| **Domain**         | Chunking, hashing               | Pure functions for text processing          |
| **Application**    | Repository + service ports      | `AiEmbeddingRepository`, `EmbeddingService` |
| **Infrastructure** | pgvector SQL, provider adapters | Raw `bun:sql` queries, SDK calls            |
| **Presentation**   | Hono RAG routes                 | `/api/ai/search`, `/api/ai/ingest`          |

### Knowledge Source Sync

```typescript
import { Effect } from 'effect'
import { AiKnowledgeSourceRepository } from '@/application/ports/repositories/ai-knowledge-source-repository'

const syncKnowledgeSource = (sourceId: string) =>
  Effect.gen(function* () {
    const sourceRepo = yield* AiKnowledgeSourceRepository

    // Get source config
    const source = yield* sourceRepo.findById(sourceId)

    // Fetch fresh content based on source type
    const content = yield* fetchSourceContent(source)

    // Re-ingest (deletes old embeddings, creates new)
    yield* ingestDocument(content, sourceId)

    // Update sync timestamp
    yield* sourceRepo.updateSyncedAt(sourceId)
  })
```

### Vector Dimensions

The default 1536 dimensions match OpenAI's `text-embedding-ada-002` model. For other models:

| Model                    | Dimensions | Provider |
| ------------------------ | ---------- | -------- |
| `text-embedding-ada-002` | 1536       | OpenAI   |
| `text-embedding-3-small` | 1536       | OpenAI   |
| `text-embedding-3-large` | 3072       | OpenAI   |
| `nomic-embed-text`       | 768        | Ollama   |
| `mxbai-embed-large`      | 1024       | Ollama   |

Dimension is configurable via the `AiEnvSchema` and must match the pgvector column definition.

## Testing

### Unit Tests

```typescript
import { describe, expect, test } from 'bun:test'
import { chunkText, hashContent } from '@/domain/models/ai/chunking'

describe('RAG chunking', () => {
  test('chunks text at token boundaries', () => {
    const text = 'A '.repeat(1000)
    const chunks = chunkText(text, { maxTokens: 100, overlap: 10 })

    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks[0].text.length).toBeLessThan(text.length)
  })

  test('content hash is deterministic', () => {
    const hash1 = hashContent('hello world')
    const hash2 = hashContent('hello world')
    expect(hash1).toBe(hash2)
  })
})
```

### E2E Tests

```typescript
import { test, expect } from '@playwright/test'

test('RAG search returns relevant results', async ({ request }) => {
  // Ingest test document
  await request.post('/api/ai/ingest', {
    data: {
      content: 'Sovrium is a configuration-driven application platform.',
      sourceType: 'document',
    },
  })

  // Search
  const response = await request.post('/api/ai/search', {
    data: { query: 'What is Sovrium?' },
  })

  expect(response.ok()).toBe(true)
  const data = await response.json()
  expect(data.sources.length).toBeGreaterThan(0)
  expect(data.sources[0].similarity).toBeGreaterThan(0.7)
})
```

## References

- pgvector: https://github.com/pgvector/pgvector
- OpenAI Embeddings: https://platform.openai.com/docs/guides/embeddings
- bun:sql: https://bun.sh/docs/api/sql
- AI Service: `@docs/infrastructure/ai/ai-service.md`
- Effect Service Layer: `@docs/infrastructure/framework/effect.md`
- Database: `@docs/infrastructure/database/drizzle.md`
