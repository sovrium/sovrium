# Search — Where Each Search Lives

## Overview

**Packages**: None (PostgreSQL `tsvector`/`tsquery` with GIN expression indexes; SQLite FTS5)
**Purpose**: Map the engine's search features to the code that serves each one
**Ports**: `CommandSearchRepository`, `AdminSearchRepository` (Application layer)

There is **no generic record-search service**. An earlier `SearchService` port, its
PostgreSQL implementation (`search-service-live.ts`, `fts-manager.ts`) and the
infrastructure area that held them were never wired into the server and were deleted
on 2026-10-29. Each search feature below owns its own query path, and none
needs an external search engine or an environment variable of its own.

## The search features

| Feature                                                     | Endpoint                  | Code                                                                                                                                                                        |
| ----------------------------------------------------------- | ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Command palette (⌘K): records and pages the caller may read | `GET /api/command-search` | `src/application/use-cases/search/command-search.ts` → `src/infrastructure/database/repositories/command-search-repository-live.ts`                                         |
| Records list search term                                    | records list `?q=`        | `src/presentation/api/tables/list-records-search.ts`; word search on a `long-text` field declared `fullTextSearch`: `src/infrastructure/database/schema/word-search-ddl.ts` |
| Page search over declared pages and `contentDir` articles   | `GET /api/search/pages`   | `src/application/use-cases/search/page-search-corpus.ts`, `src/presentation/api/search/page-search-routes.ts`                                                               |
| Static-site page search (client-side TF-IDF index)          | none (built artefact)     | `src/application/use-cases/server/generate-search-index.ts`                                                                                                                 |
| Operator console global search                              | `GET /api/admin/search`   | `src/application/use-cases/admin/search.ts` → `src/infrastructure/database/repositories/admin-search-repository-live.ts`                                                    |

## Command palette full-text index

The palette's record search is the one with an index of its own. Its SQL lives in one
module, `src/infrastructure/database/schema/command-search-fts-ddl.ts`, so the index
DDL and the runtime query emit **byte-identical** expressions; the boot-time
reconciler that applies it is `command-search-fts.ts` beside it.

| Engine     | Index                                                                                           | Why a raw-SQL write is findable at once |
| ---------- | ----------------------------------------------------------------------------------------------- | --------------------------------------- |
| PostgreSQL | GIN expression index over `to_tsvector('simple', …)` of the row's own columns                   | The vector is computed at query time    |
| SQLite     | One FTS5 virtual table per user table (`fts__` prefix) plus AFTER INSERT/UPDATE/DELETE triggers | The trigger fires on any write          |

Why an expression index rather than a generated column, and why `'simple'` rather
than `'english'`: the module's header comment carries both arguments.

**Common pitfall**: on PostgreSQL the planner uses a GIN expression index only when
the `WHERE` expression matches the indexed one exactly. A query string built anywhere
but `command-search-fts-ddl.ts` silently falls back to a sequential scan, with no
error and no failing test. The word search follows the same rule through
`word-search-ddl.ts`.

## Vestigial tables

`system.search_indexes` and `system.search_index`
(`src/infrastructure/database/drizzle/schema/search.ts`) are still declared, but
nothing reads or writes them: they served the deleted service and stay only until a
migration drops them. Do not build on them. `system._admin_search_index`
(`src/infrastructure/database/drizzle/schema/admin-search.ts`) is a separate, live
table, the operator console's search index.

## References

- PostgreSQL full-text search: https://www.postgresql.org/docs/current/textsearch.html
- SQLite FTS5: https://www.sqlite.org/fts5.html
- Drizzle in Sovrium: `docs/infrastructure/database/drizzle.md`
