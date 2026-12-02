# AI RAG

> Grounding answers in your own records and documents: what gets embedded, where the vectors live on each dialect, and why each agent's corpus is isolated.

`knowledge` lets an agent answer from your records and documents. Sovrium embeds them in your own database and hands the closest passages to the model on each turn.

```yaml
agents:
  - name: support-agent
    role: support
    systemPrompt: Answer using the FAQ and published docs.
    knowledge:
      tables:
        - { table: faq, fields: [question, answer] }
        - { table: docs, fields: [content], filter: { status: published } }
```

<!-- sovrium:options AgentKnowledgeSchema -->

## Storage

Vectors live in your database: a pgvector column on PostgreSQL, a blob on SQLite. No external vector database is needed. Each agent's knowledge is its own; one agent never retrieves another's.

**Table knowledge needs PostgreSQL.** On PostgreSQL, a change to a record updates its embedding. Documents work on both.

:::details When an agent retrieves nothing from its tables

- On SQLite, `knowledge.tables` embeds nothing. The skip is logged, and the agent answers as if the tables were empty. Point `DATABASE_URL` at PostgreSQL.

:::

## Documents

```yaml
knowledge:
  documents:
    - { path: /knowledge/product-manual.pdf, label: Product Manual }
```

Files in the knowledge directory (`AI_KNOWLEDGE_DIR`, default `./knowledge`) are found, chunked and embedded on their own.

| Format     | Extension | Notes                                      |
| ---------- | --------- | ------------------------------------------ |
| PDF        | `.pdf`    | Text only; a scanned page is not supported |
| Markdown   | `.md`     | Formatting stripped, structure kept        |
| Plain text | `.txt`    | Ingested directly                          |

## Answers that cite their sources

An agent with knowledge searches it on every chat turn and numbers the passages it hands the model. The reply carries `citations` for each number the answer uses.

```json
{
  "reply": "You can upload files of up to 50MB [1].",
  "citations": [
    {
      "index": 1,
      "source": "/knowledge/product-manual.md",
      "label": "Product Manual",
      "excerpt": "The maximum file upload size is 50MB. Supported formats: PDF, PNG, JPG."
    }
  ]
}
```

A document's `source` is its `path`, its `label` the declared label or the path. A table passage names its row as `table:<name>:<recordId>`.

:::details Which passages a turn searches and cites

- The agent's table knowledge, plus the documents in `knowledge.documents`, or, if it lists none and `memory.knowledge.enabled` is set, the documents under `memory.knowledge.sources`.
- At most `AI_RAG_MAX_RESULTS` passages. `AI_RAG_SIMILARITY` applies only with `memory.knowledge` enabled.
- A number matching no passage is dropped. An answer citing nothing has no `citations`.

:::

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

## Rebuilding and searching

| Endpoint                   | Does                                                                                                                                 |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `POST /api/ai/rag/rebuild` | Re-embeds the configured sources and persists the vectors; admin-equivalent roles only, and `404` on an app without `auth`           |
| `POST /api/ai/rag/search`  | Embeds a query, searches, filters by threshold, and returns ranked results; `429` past the caller's AI budget (`AI_CHAT_RATE_LIMIT`) |

From the shell, `sovrium reindex` rebuilds without an account or a running server (see **Rebuilding the AI Knowledge Index**). On PostgreSQL every boot re-embeds table knowledge; searches may return fewer table results while it runs.

## Who sees a passage

A search returns only what the records API would show the caller. A table passage needs her to read its row and every field it holds. A document passage needs her to be allowed to call an agent that uses that document. `GET /api/ai/rag/status` follows the same rule.

:::details How search results are narrowed

- On an app with `auth`, a search needs a session. The check applies even when searching the knowledge of an agent with a wider role.
- Row checks: the table's read permission (role, groups, assignment roles), then its row-level read rule. A trashed record leaves the index; restoring it embeds it again.
- Field checks: listed fields are embedded in separate chunks per read permission. A member searching invoices finds the title, never the admin-only `cost_center`. A changed field permission applies from the next search.
- A chunk naming no fields, or a field the table no longer has, is returned to no one, so chunks from older versions are never served.
- A document no agent retrieves is returned to no one.
- A visitor signed in to nothing reaches knowledge only through an agent whose trigger is `all`: tables with `read: all`, fields she may read, rows her row rules admit.

:::
