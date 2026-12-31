# Cross-Cutting AI RAG Configuration

> **Feature Area**: AI - RAG - Cross-Cutting
> **API Schema**: `src/domain/models/api/ai/rag.ts`
> **E2E Specs**: `specs/ai/rag/cross-cutting.spec.ts`

---

## US-AI-RAG-CROSS-001: RAG Configuration

**As a** developer,
**I want to** configure knowledge bases for agents via the app schema,
**so that** AI responses are grounded in my application's actual data.

### Configuration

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
        - path: /knowledge/troubleshooting-guide.md
```

`agents[].knowledge` accepts **`tables` and `documents` only** — it names the
data SOURCES to embed, and nothing else. It carries no `settings` sub-object; a
config declaring one is refused by `sovrium validate` with
`Unknown property 'settings' at agents[0].knowledge`.

**Chunking is not configurable per agent.** `chunkSize` and `chunkOverlap` are
operator-controlled env vars — `AI_RAG_CHUNK_SIZE` (default 512) and
`AI_RAG_CHUNK_OVERLAP` (default 50), resolved in
`src/domain/models/app/agents/rag-chunking.ts` — and deliberately so: chunk geometry
must match the embedding column width the migration created, so it is an
instance property, not an app property. The same holds for the search floor and
cap applied at the `/api/ai/rag/search` boundary: `AI_RAG_SIMILARITY`
(default 0.5) and `AI_RAG_MAX_RESULTS` (default 5), resolved in
`src/domain/models/app/agents/rag-config.ts`.

**There is no per-agent retrieval tuning.** An agent only turns its knowledge
memory on (`agents[].memory.knowledge.enabled`, with its `sources`); how many
passages it draws and how similar they must be are the same operator values,
`AI_RAG_MAX_RESULTS` and `AI_RAG_SIMILARITY`, for every agent. A config naming
`retrievalLimit` or `similarityThreshold` is refused, the message naming the
variable.

### Acceptance Criteria

| Spec ID              | Criterion                                                                                                                                                                                                                     | Status |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-RAG-CROSS-001 | RAG endpoints require `AI_PROVIDER` to be configured                                                                                                                                                                          | ✅     |
| APP-AI-RAG-CROSS-002 | RAG requires the pgvector PostgreSQL extension to be installed                                                                                                                                                                | ✅     |
| APP-AI-RAG-CROSS-003 | RAG search validates inputs and degrades gracefully on empty indexes                                                                                                                                                          | ✅     |
| APP-AI-RAG-CROSS-004 | Knowledge base is configured per-agent under the `knowledge` property                                                                                                                                                         | ✅     |
| APP-AI-RAG-CROSS-005 | A single agent can combine table and document knowledge sources                                                                                                                                                               | ✅     |
| APP-AI-RAG-CROSS-006 | RAG respects the agent's declared role: an unreadable knowledge table is refused at boot                                                                                                                                      | ✅     |
| APP-AI-RAG-CROSS-007 | `AI_EMBEDDING_MODEL` env var overrides the embedding model used by the RAG pipeline                                                                                                                                           | ✅     |
| APP-AI-RAG-CROSS-008 | When `AI_EMBEDDING_MODEL` is unset, the embedding model falls back to the AI provider default                                                                                                                                 | ✅     |
| APP-AI-RAG-CROSS-009 | An anonymous `POST /api/ai/rag/search` is refused `401` when the app configures auth, while the identical query succeeds once signed in                                                                                       | ✅     |
| APP-AI-RAG-CROSS-010 | RAG search results are filtered to tables the caller may READ: a readable chunk is returned and an `admin`-only table's chunk is absent by reference and by content                                                           | ✅     |
| APP-AI-RAG-CROSS-011 | A RAG search returns no chunk of a row the row-level read rule hides from its caller                                                                                                                                          | ✅     |
| APP-AI-RAG-CROSS-012 | A RAG search admits a caller granted the table only through an assignment role, narrowed by the row-level rule, as the records API does                                                                                       | ✅     |
| APP-AI-RAG-CROSS-013 | A RAG search returns no chunk of a row moved to the trash, as the records API omits it                                                                                                                                        | ✅     |
| APP-AI-RAG-CROSS-014 | A RAG search returns no value of a field its caller may not read, though the caller may read its row                                                                                                                          | ✅     |
| APP-AI-RAG-CROSS-015 | A RAG search hands a viewer no value of a field only members read, and hands the member that value                                                                                                                            | ✅     |
| APP-AI-RAG-CROSS-016 | A RAG search serves no chunk that does not record which fields it holds                                                                                                                                                       | ✅     |
| APP-AI-RAG-CROSS-017 | Once the config makes a field admin-only, a member who found its value before no longer receives it                                                                                                                           | ✅     |
| APP-AI-RAG-CROSS-018 | On an app without auth, a rebuild of the knowledge index answers 404 and embeds nothing, since no visitor can be an administrator                                                                                             | ✅     |
| APP-AI-RAG-CROSS-019 | On an app without auth, the rebuild route stays 404 while the operator rebuilds the same app's knowledge index from the shell with `sovrium reindex`                                                                          | ✅     |
| APP-AI-RAG-CROSS-020 | An agent open to everyone grounds a signed-out visitor's turn only on the rows a public table's row-level read rule admits her, as the records API lists them, and on no row of a table whose rule names the signed-in person | ✅     |

## The RAG Read Boundary (APP-AI-RAG-CROSS-009 / -010)

`handleSearch` (`src/presentation/api/agents/rag-routes.ts`) calls `requireSearchSession`
before any other work and `filterResultsByTableReadAccess` on the way out (`-009`, `-010`).

A hit's `content` is the concatenated field values of a source row, and its `sourceRef`
(`table:<name>:<recordId>:<chunk>`) names the row. `agent` is optional in the request
body **by design**: a request that names none searches every agent's knowledge. An agent
is not a permission boundary, a table is (DEC-093), so what a search returns is decided by
what its caller may read, at two tiers.

**Tier 1 — enforced at the route, pinned by `-009` and `-010`.** A caller must
be authenticated, and a result must come from a table the caller may READ.
Anonymous is `401`, matching the sibling `authorizeRebuild` in the same file rather
than inventing a status: `/api/ai/rag/*` is a fixed documented route, so there is
no object id to enumerate and the `404` anti-enumeration rule does not apply. The
auth check precedes input validation (standing rule S1), so `APP-AI-RAG-CROSS-001` and
`-003` sign in before asserting their `503` and `400`.

**Tier 2 — decided at ingest, pinned by `-014` to `-017`.** Each chunk records which fields
it holds, and a search serves only the chunks whose fields its caller may read; a chunk
that does not record its fields is served to nobody (`-016`).

**Why the fixture uses two different roles.** `-010` sets the AGENT to `admin` and
the CALLER to `member`, and the distinction is what makes the spec non-vacuous.
The agent's role answers an INGEST-time question — may this agent embed this
table (`validateKnowledgeTablePermission`) — so a `member` agent has
`board_minutes` dropped by `filterAgentKnowledgeTables` before ingest, and the
exclusion assertion then passes against a chunk that never existed. The caller's
role answers the READ-time question the filter actually decides, and it must be
non-admin because `hasReadPermission` grants admins read on every table
unconditionally. The spec asserts both tables ingested before asserting one is
filtered out, so an ingest-side absence can no longer masquerade as a read-side
exclusion.

## The RAG Read Boundary, row by row and field by field (APP-AI-RAG-CROSS-011 … -014)

A search returns to its caller what the records API would list for her, no more:

- **the row-level read rule applies** (`-011`): on a desk whose rule shows members the northern tickets only, her search returns none of the southern ones;
- **an assignment role is resolved** (`-012`): a member granted the tickets table only through a `user_access` assignment finds her client's tickets, and only those;
- **a trashed row is not searchable** (`-013`);
- **a field the caller may not read is not returned** (`-014`): the Tier 2 rule above.

## Relationship to Sibling Specs

This story asserts AI RAG behavior at the **cross-feature contract level**. Some acceptance criteria below intentionally overlap with feature-specific sibling stories — this duplication is **architectural redundancy**, not a cleanup target.

| Cross-cutting AC       | Sibling AC             | Sibling file             | Distinction                                                                                                                                                             |
| ---------------------- | ---------------------- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `APP-AI-RAG-CROSS-002` | `APP-AI-RAG-EMBED-001` | `embedding.md`           | CROSS asserts pgvector availability as a precondition for the RAG subsystem as a whole; sibling asserts the auto-`CREATE EXTENSION` step inside the embedding bootstrap |
| `APP-AI-RAG-CROSS-004` | `APP-AI-RAG-AGENT-001` | `per-agent-knowledge.md` | CROSS asserts knowledge is scoped per-agent at the schema-config level (`agents[].knowledge`); sibling asserts the storage-layer enforcement via `agent_name` isolation |
| `APP-AI-RAG-CROSS-006` | `APP-AI-RAG-TABLE-006` | `table-knowledge.md`     | CROSS asserts RBAC is enforced uniformly across all knowledge source types; sibling asserts it specifically for the table-record embedding pipeline                     |
| `APP-AI-RAG-CROSS-007` | `APP-AI-RAG-EMBED-007` | `embedding.md`           | CROSS asserts the `AI_EMBEDDING_MODEL` override propagates through the entire RAG pipeline; sibling asserts the env var is read by the embedding service at config time |
| `APP-AI-RAG-CROSS-008` | `APP-AI-RAG-EMBED-008` | `embedding.md`           | CROSS asserts the fallback behavior is observable end-to-end; sibling asserts the fallback resolution inside the embedding service                                      |

These cross-cutting ACs have **no feature-level analog** and are purely cross-cutting:

- `APP-AI-RAG-CROSS-001` (RAG endpoints require `AI_PROVIDER`) — gates the entire RAG API surface; not specific to any one knowledge source type.
- `APP-AI-RAG-CROSS-003` (input validation + graceful degradation on empty indexes) — a contract that must hold across all RAG entry points.
- `APP-AI-RAG-CROSS-005` (single agent combines table + document sources) — asserts composition behavior across two siblings (`table-knowledge.md` + `document-knowledge.md`) that neither sibling asserts in isolation.
- `APP-AI-RAG-CROSS-009` / `-010` (the read boundary) — the search endpoint is the one RAG surface reachable by an HTTP caller, so its authorization contract belongs at the platform boundary rather than to any single knowledge source.

**Test-ID prefix convention**: `APP-AI-RAG-CROSS-NNN` (cross-cutting) vs `APP-AI-RAG-{TABLE,DOC,EMBED,AGENT}-NNN` (feature-level). The `-CROSS-` infix is the canonical marker.

**Both must pass; do not de-duplicate.** When refactoring removes the appearance of redundancy, treat it as a regression: the cross-cutting test catches contract drift at the platform boundary (RAG activation, pgvector availability, RBAC-at-ingest invariants, env-var resolution); the feature test catches behavioral drift within a single knowledge source or pipeline stage. They fail under different conditions.

### Implementation References

- **API Schema**: `src/domain/models/api/ai/rag.ts`
- **Config Resolver**: `src/domain/models/app/agents/rag-config.ts`
- **Chunking**: `src/domain/models/app/agents/rag-chunking.ts`
- **Knowledge Schema**: `src/domain/models/app/agents/knowledge.ts` (`tables`, `documents`)
- **Per-Agent Retrieval Schema**: `src/domain/models/app/agents/memory.ts` (`memory.knowledge`)
- **pgvector Migration**: `src/infrastructure/database/drizzle/migrate.ts` (`CREATE EXTENSION IF NOT EXISTS vector`)

---

## Regression Tests

| Spec ID                       | Workflow                                   | Status |
| ----------------------------- | ------------------------------------------ | ------ |
| `APP-AI-RAG-CROSS-REGRESSION` | Cross-cutting RAG configuration end-to-end | `[x]`  |
