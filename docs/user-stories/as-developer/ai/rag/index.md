# AI RAG (Retrieval-Augmented Generation)

> **Feature Area**: AI - RAG
> **API Schema**: `src/domain/models/api/ai/rag.ts`
> **API Routes**: `POST /api/ai/rag/rebuild`

---

## Overview

RAG enables AI agents and the chat interface to answer questions grounded in the application's actual data -- table records and uploaded documents. Instead of relying solely on the AI model's training data, RAG retrieves relevant content from a vector-indexed knowledge base before generating a response.

**Architecture**:

- **Embedding storage**: dialect-aware via the `AiEmbeddingRepository` port — PostgreSQL with pgvector (cosine distance in SQL) **or** SQLite with Float32 BLOB vectors + app-side cosine similarity (DEC-029). No external vector database on either dialect.
- **Knowledge sources**: Table records (specified fields) and uploaded documents (PDF, Markdown, plain text)
- **Scoping**: Each agent has its own isolated knowledge base; chat can also access knowledge scoped to user permissions
- **Auto-sync**: When source records change, embeddings are automatically updated

```
Knowledge Sources                    Vector Store (pgvector)
    │                                      │
    ├── Table Records ──▶ Chunk + Embed ──▶ │
    │   (specified fields)                  │
    │                                       │
    └── Documents ──────▶ Chunk + Embed ──▶ │
        (PDF, MD, TXT)                      │
                                            ▼
                                    Similarity Search
                                            │
                                            ▼
                                    AI Provider (generate response with retrieved context)
```

## Sub-Feature Index

| Feature             | Description                                            | User Story                                                     |
| ------------------- | ------------------------------------------------------ | -------------------------------------------------------------- |
| Cross-cutting       | Activation, pgvector dependency, RBAC, embedding model | [cross-cutting.md](cross-cutting.md)                           |
| Table knowledge     | Use table record fields as knowledge source            | [table-knowledge.md](table-knowledge.md)                       |
| Document knowledge  | Upload documents as knowledge source                   | [document-knowledge.md](document-knowledge.md)                 |
| Embedding storage   | pgvector-based embedding storage and retrieval         | [embedding.md](embedding.md)                                   |
| Per-agent knowledge | Isolated knowledge bases per agent                     | [per-agent-knowledge.md](per-agent-knowledge.md)               |
| SQLite RAG          | RAG on SQLite via BLOB embeddings + app-side cosine    | [sqlite-rag.md](sqlite-rag.md)                                 |
| SQLite acceleration | sqlite-vec index and FTS5 hybrid retrieval, opt-in     | [sqlite-vector-acceleration.md](sqlite-vector-acceleration.md) |

---

## Regression Tests

| Spec ID                      | Description                                  | Spec File                                  |
| ---------------------------- | -------------------------------------------- | ------------------------------------------ |
| APP-AI-RAG-CROSS-REGRESSION  | Cross-cutting RAG configuration and setup    | `specs/ai/rag/cross-cutting.spec.ts`       |
| APP-AI-RAG-TABLE-REGRESSION  | Table records as knowledge source workflow   | `specs/ai/rag/table-knowledge.spec.ts`     |
| APP-AI-RAG-DOC-REGRESSION    | Document upload as knowledge source workflow | `specs/ai/rag/document-knowledge.spec.ts`  |
| APP-AI-RAG-EMBED-REGRESSION  | Embedding storage and retrieval workflow     | `specs/ai/rag/embedding.spec.ts`           |
| APP-AI-RAG-AGENT-REGRESSION  | Per-agent knowledge scoping workflow         | `specs/ai/rag/per-agent-knowledge.spec.ts` |
| APP-AI-RAG-SQLITE-REGRESSION | SQLite RAG (BLOB + app-side cosine) workflow | `specs/ai/rag/sqlite-rag.spec.ts`          |
