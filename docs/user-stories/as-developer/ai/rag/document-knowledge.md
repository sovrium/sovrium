# Document Upload as Knowledge Source

> **Feature Area**: AI - RAG - Document Knowledge

## US-AI-RAG-DOCUMENT-KNOWLEDGE: Document Upload as Knowledge Source

**As a** developer,
**I want to** upload documents (PDF, Markdown, plain text) as knowledge sources for AI agents,
**so that** the agent can answer questions based on documentation, manuals, and other unstructured content.

### How It Works

Documents placed in the knowledge directory are **natively** discovered, parsed, chunked, embedded, and stored in PostgreSQL via pgvector. The platform auto-detects supported file types and processes them without any YAML configuration. Agents that have `knowledge.documents` configured in their app schema will use these document embeddings when answering user questions. Chunking and embedding settings use sensible defaults configurable via env vars.

### Knowledge Directory

The platform monitors a knowledge directory for document files:

| Variable               | Description                        | Default       |
| ---------------------- | ---------------------------------- | ------------- |
| `AI_KNOWLEDGE_DIR`     | Path to knowledge documents folder | `./knowledge` |
| `AI_RAG_CHUNK_SIZE`    | Characters per chunk               | `512`         |
| `AI_RAG_CHUNK_OVERLAP` | Overlap between adjacent chunks    | `50`          |
| `AI_RAG_SIMILARITY`    | Minimum cosine similarity (0-1)    | `0.7`         |
| `AI_RAG_MAX_RESULTS`   | Max chunks returned per query      | `5`           |

### Supported Document Types

| Format     | Extension | Parser                 | Notes                                  |
| ---------- | --------- | ---------------------- | -------------------------------------- |
| PDF        | `.pdf`    | PDF text extraction    | Text-only; scanned PDFs not supported  |
| Markdown   | `.md`     | Markdown to plain text | Strips formatting, preserves structure |
| Plain text | `.txt`    | Direct text ingestion  | No parsing needed                      |

### Document Processing Pipeline

```
Knowledge Directory (AI_KNOWLEDGE_DIR)
    |
    v
Auto-Detect Files (PDF, MD, TXT)
    |
    v
Parse to Text (PDF -> text, MD -> text, TXT -> text)
    |
    v
Chunk (split into segments of AI_RAG_CHUNK_SIZE with AI_RAG_CHUNK_OVERLAP)
    |
    v
Embed (generate vector for each chunk)
    |
    v
Store in pgvector (document_id, chunk_index, content, embedding)
```

### Agent-Level Document Scoping (Optional)

Agents can reference specific documents in their app schema config:

```yaml
agents:
  - name: support-agent
    knowledge:
      documents:
        - path: /knowledge/product-manual.pdf
          label: Product Manual
        - path: /knowledge/troubleshooting-guide.md
          label: Troubleshooting Guide
```

### Acceptance Criteria

| Spec ID            | Criterion                                                                                  | Status |
| ------------------ | ------------------------------------------------------------------------------------------ | ------ |
| APP-AI-RAG-DOC-001 | Platform auto-discovers documents in `AI_KNOWLEDGE_DIR`                                    | ✅     |
| APP-AI-RAG-DOC-002 | PDF documents are parsed to text, chunked, and embedded                                    | ✅     |
| APP-AI-RAG-DOC-003 | Markdown documents are parsed to plain text, chunked, and embedded                         | ✅     |
| APP-AI-RAG-DOC-004 | Plain text documents are chunked and embedded directly                                     | ✅     |
| APP-AI-RAG-DOC-005 | Unsupported file extensions are skipped with a warning log                                 | ✅     |
| APP-AI-RAG-DOC-006 | Agent answers questions using knowledge from embedded documents                            | ✅     |
| APP-AI-RAG-DOC-007 | Document chunks include source metadata (file path, chunk index) for attribution           | ✅     |
| APP-AI-RAG-DOC-008 | Chunk size and overlap are configurable via `AI_RAG_CHUNK_SIZE` and `AI_RAG_CHUNK_OVERLAP` | ✅     |
| APP-AI-RAG-DOC-009 | Documents are re-embedded when the file content changes (detected via checksum)            | ✅     |
| APP-AI-RAG-DOC-010 | Multiple documents are processed from the knowledge directory                              | ✅     |

### E2E Spec File

- `specs/ai/rag/document-knowledge.spec.ts`

### Implementation References

- **Document Parser**: `src/infrastructure/ai/document-parser.ts` (+ `document-sync.ts`)
- **Embedding Service**: `src/infrastructure/ai/embed.ts` (+ `embed-pipeline.ts`)
