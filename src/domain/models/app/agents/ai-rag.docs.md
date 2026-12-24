# AI RAG

> Grounding answers in your own records and documents: what gets embedded, where the vectors live on each database, and how retrieval is tuned.

Use when the person asks: "the assistant should answer from our FAQ", "use our product manual to answer customers", "only use published articles", "the assistant doesn't know our own documents".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
tables:
  - {
      id: 1,
      name: faq,
      fields:
        [
          { id: 1, name: question, type: single-line-text },
          { id: 2, name: answer, type: long-text },
        ],
    }
agents:
  - name: support-agent
    role: member
    systemPrompt: Answer using the FAQ and the product manual.
    knowledge:
      tables: [{ table: faq, fields: [question, answer] }] # add filter, e.g. { status: published }
      documents: [{ path: /knowledge/product-manual.pdf, label: Product Manual }]
```

Sovrium embeds them in your own database and hands the closest passages to the model on each turn.

<!-- sovrium:options AgentKnowledgeSchema -->

## Constraints

- Vectors live in your database: a pgvector column on PostgreSQL, a blob on SQLite. No external vector database is needed. Each agent's knowledge is its own; one agent never retrieves another's.
- **Table knowledge needs PostgreSQL.** There, a change to a record updates its embedding. On SQLite, `knowledge.tables` embeds nothing: the skip is logged, and the agent answers as if the tables were empty. Point `DATABASE_URL` at PostgreSQL. Documents work on both.
- Files in the knowledge directory (`AI_KNOWLEDGE_DIR`, default `./knowledge`) are found, chunked and embedded on their own.
- Formats: PDF (`.pdf`, text only; a scanned page is not supported), Markdown (`.md`, formatting stripped, structure kept), plain text (`.txt`, ingested directly).
- Sources in answers: **AI RAG Citations**. Rebuilding, searching and who sees a passage: **AI RAG Search and Access**.

## Tuning

| Variable                  | Controls                              | Default                |
| ------------------------- | ------------------------------------- | ---------------------- |
| `AI_EMBEDDING_MODEL`      | The embedding model                   | the provider's default |
| `AI_EMBEDDING_DIMENSIONS` | The vector width, matching the model  | auto-detected          |
| `AI_KNOWLEDGE_DIR`        | Where documents are discovered        | `./knowledge`          |
| `AI_RAG_CHUNK_SIZE`       | Characters per chunk                  | `512`                  |
| `AI_RAG_CHUNK_OVERLAP`    | Overlap between adjacent chunks       | `50`                   |
| `AI_RAG_SIMILARITY`       | The minimum score a result must reach | `0.5`                  |
| `AI_RAG_MAX_RESULTS`      | The maximum chunks returned per query | `5`                    |

Raise the overlap when you raise the chunk size, or a sentence split across two chunks may be missed.

## Prove it live

`GET /api/ai/rag/status` reports the indexed sources. Ask the agent a question the FAQ answers: the reply carries `citations` naming `table:faq:<recordId>`.
