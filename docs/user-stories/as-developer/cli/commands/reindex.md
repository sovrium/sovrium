# `sovrium reindex` — Rebuild the AI Knowledge Index From the Shell

> **Feature Area**: CLI - Operating an install
> **Command**: `sovrium reindex [config]`
> **Source**: `src/cli/commands/reindex.ts`
> **E2E Specs**: `specs/cli/commands/reindex.spec.ts`
> **Companion Stories**: [seed.md](./seed.md) (`US-CLI-COMMANDS-SEED` — the same config discovery and the same migrations before it writes); [cross-cutting.md](../../ai/rag/cross-cutting.md) (`US-AI-RAG-CROSS-001` — `-018` keeps `POST /api/ai/rag/rebuild` closed on an app without auth, `-019` sends that app's operator here); [document-knowledge.md](../../ai/rag/document-knowledge.md) and [table-knowledge.md](../../ai/rag/table-knowledge.md) (what the index holds)

---

## US-CLI-COMMANDS-REINDEX: `sovrium reindex` Rebuilds the AI Knowledge Index Without a Server or a Session

**As a** platform operator of a Sovrium app whose AI agents answer from knowledge documents and knowledge tables,
**I want to** run `sovrium reindex` to rebuild that knowledge index from the shell,
**so that** I can refresh it after changing the documents or the provider, on an app that declares no `auth` as well as on one that does, without a running server, an administrator account or an HTTP call.

### Why a command, and why it is the operator's

Besides this command, the index is rebuilt in two places: on every boot, and through `POST /api/ai/rag/rebuild`, which only an administrator may call. An app without `auth` has no administrator, so that route answers `404` there and stays closed (`APP-AI-RAG-CROSS-018`): opening it to anonymous visitors would let any visitor spend the operator's AI budget. Restarting the server to rebuild would be the only other road, and it is a poor one.

Whoever can run a command on the machine already holds the config, the database and the AI key. The shell is where the rebuild belongs: it needs no account, it opens no HTTP door, and it is reachable on every app.

The verb is named for what it does to the app's derived data, not for the AI vocabulary behind it. The index it rebuilds is the AI knowledge index, and every line it prints says so.

### Behavior

#### Arguments

| Argument | Default    | Meaning                                                  |
| -------- | ---------- | -------------------------------------------------------- |
| `config` | discovered | Path to the app config (`.json`, `.yaml`, `.yml`, `.ts`) |

With no `config`, the file is discovered in the current directory exactly as `sovrium seed` discovers it (`app.yaml` → `app.yml` → `app.ts`), and a missing file is refused with the same words: `Error: File not found: <path>`, exit `1`.

The database is the one the server would open: `DATABASE_URL` when set, otherwise the SQLite file in the data directory. The documents are the ones the server would read: the files in `AI_KNOWLEDGE_DIR` (default `./knowledge`). The AI provider is the one `AI_PROVIDER` and its companion variables name.

#### What it rebuilds

1. **Knowledge documents**, on both database engines: every supported file in `AI_KNOWLEDGE_DIR` is read, cut into chunks and embedded, replacing that document's previous chunks.
2. **Knowledge tables**, on PostgreSQL: for every agent whose `knowledge.tables` lists a table, every row the agent may read is embedded again, replacing that agent's previous table chunks.

On SQLite, knowledge tables are not indexed, and the command says so on its own line: `Table knowledge not indexed: it needs PostgreSQL (set DATABASE_URL)`. The documents are still indexed and the run still exits `0`.

Before it writes anything, the command brings the database forward with the same two steps `sovrium seed` runs (the system tables, then the app's own tables), so it works on a fresh database and on a stopped app.

A second run replaces what the first wrote; it never adds a second copy of a chunk.

#### What it prints

One line per document and one line per knowledge table, then a total:

```
Indexed document opening-hours.md: 1 chunk
Indexed document returns-policy.txt: 1 chunk
Indexed table faq for agent support-agent: 2 chunks
Knowledge index rebuilt: 4 chunks
```

`chunk` is singular for one and plural otherwise.

When there is nothing to index (no supported file in the knowledge directory and no agent knowledge table), the command prints `Nothing to index: no knowledge documents and no agent knowledge tables`, contacts no AI provider and exits `0`.

#### When the AI provider cannot be reached

The command asks the provider for one embedding before it touches the index. When that fails, it prints `Error: Could not reach the AI provider (<provider>): nothing was indexed` on stderr, with no stack trace, prints no `Indexed` line, and exits `1`. The existing index is left exactly as it was: a rebuild that cannot embed never empties it.

#### Exit codes

- **`0`** — the index was rebuilt, or there was nothing to index
- **`1`** — the config is missing or invalid, or the AI provider could not be reached

### Example Invocations

```bash
# Rebuild after editing the knowledge documents
$ sovrium reindex
Indexed document opening-hours.md: 1 chunk
Knowledge index rebuilt: 1 chunk

# A named config, against PostgreSQL
$ DATABASE_URL=postgres://… sovrium reindex /srv/helpdesk/app.yaml
Indexed table faq for agent support-agent: 2 chunks
Knowledge index rebuilt: 2 chunks

# The provider is down: the index is untouched
$ sovrium reindex
Error: Could not reach the AI provider (openai): nothing was indexed
```

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                     | Status |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-COMMANDS-REINDEX-001        | On a SQLite app without auth, the command indexes every knowledge document, prints one line per document with its chunk count and a total, and exits 0        | ✅     |
| CLI-COMMANDS-REINDEX-002        | On PostgreSQL, the command indexes each agent's knowledge table, printing the agent, the table and its chunk count, and stores one chunk per row              | ✅     |
| CLI-COMMANDS-REINDEX-003        | A second run replaces the chunks the first wrote, never adding a second copy                                                                                  | ✅     |
| CLI-COMMANDS-REINDEX-004        | When the AI provider cannot be reached, the command exits 1 with a plain message naming the provider, indexes nothing and leaves the existing index as it was | ✅     |
| CLI-COMMANDS-REINDEX-005        | A missing config file exits 1 naming the path                                                                                                                 | ✅     |
| CLI-COMMANDS-REINDEX-006        | With no knowledge document and no agent knowledge table, the command says there is nothing to index, contacts no AI provider and exits 0                      | ✅     |
| CLI-COMMANDS-REINDEX-007        | On SQLite, an agent's knowledge table is reported as not indexed because it needs PostgreSQL, while the documents are still indexed                           | ✅     |
| CLI-COMMANDS-REINDEX-008        | `reindex` appears in `sovrium --help`                                                                                                                         | ✅     |
| CLI-COMMANDS-REINDEX-REGRESSION | Full `sovrium reindex` workflow                                                                                                                               | ✅     |

### Implementation References

- Rebuild primitives: `runSyncDocuments` (`src/infrastructure/ai/document-sync.ts`) and `runSyncKnowledge` (`src/infrastructure/ai/knowledge-sync.ts`), the two halves the boot runs through `runRagKnowledgeStartup`; both return the per-document and per-table chunk counts the command prints
- Role filter on agent knowledge: `filterRagKnowledgeByRole`, as at boot
- Config discovery and refusal: `src/cli/commands/app-prelude.ts` (`discoverConfigFile`, `requireApp`, `applyDatabaseMigrations`)
- The HTTP route this complements: `src/presentation/api/agents/rag-routes.ts` (`POST /api/ai/rag/rebuild`, administrator only)
- E2E spec: `specs/cli/commands/reindex.spec.ts`
