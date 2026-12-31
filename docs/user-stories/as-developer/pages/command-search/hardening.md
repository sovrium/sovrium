# Command Palette Search Hardening

> **Feature Area**: Pages - Command Palette Search (`GET /api/command-search`)
> **Schema**: `src/application/use-cases/search/command-search.ts`
> **E2E Specs**: `specs/pages/command-search/hardening.spec.ts`

---

## Overview

`GET /api/command-search` answers the `⌘K` palette. The sibling story [Command Palette Search Indexing](./index.md) defines **what** the palette finds; this story defines **how much work the endpoint is allowed to do to find it**.

**Why it needs bounds**: the endpoint queries every declared table on each keystroke, so a plain substring scan would grow with every table of the app. Four levers bound that work:

| Lever                | Effect                                                                     |
| -------------------- | -------------------------------------------------------------------------- |
| FTS-accelerated scan | an index-servable candidate lookup                                         |
| Minimum query length | no search runs for a query too short to be useful                          |
| Rate limit           | bounds what one client can ask, signed in or not                           |
| Cache header         | removes the repeat round trips a palette generates by its normal operation |

**Competitive context**: Algolia and Notion both enforce a minimum query length before issuing a search and debounce client-side; neither exposes an unbounded substring scan to anonymous callers. Sovrium asks for no hand-maintained index: an engine-synced FTS index covers the tables the app declares.

---

## US-PAGES-COMMAND-SEARCH-HARDENING: Command Palette Search Hardening

**As a** developer running a Sovrium app whose command palette is reachable by the public,
**I want to** have `GET /api/command-search` refuse work it cannot do cheaply — an indexed record scan, a minimum query length, a per-client request ceiling, and a short client cache window,
**so that** a reader typing into the palette cannot time the endpoint out, and an abusive caller cannot take the app down with it.

### Configuration

The hardening is operator-controlled via environment variables (infrastructure concern, not app schema — matching the `SHARED_VIEWS_RATE_LIMIT_*` precedent). Both are optional:

```bash
# Palette request ceiling, per client IP, sliding window.
COMMAND_SEARCH_RATE_LIMIT_MAX=30          # default 30
COMMAND_SEARCH_RATE_LIMIT_WINDOW_MS=60000 # default 60_000
```

**Expected `GET /api/command-search?q=a` response** (below the 2-character floor):

```json
[]
```

**Expected response headers on any `200`:**

```
Cache-Control: private, max-age=10
```

**Expected `GET /api/command-search?q=pricing` response once the ceiling is exceeded:**

```json
{
  "success": false,
  "message": "Too many requests. Please try again later.",
  "code": "RATE_LIMITED"
}
```

### Acceptance Criteria

| Spec ID                                         | Criterion                                                                                                                                                                                                                                                                     | Status |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-COMMAND-SEARCH-007                    | A record is matched by word prefix immediately after insert, and mid-word substrings no longer match                                                                                                                                                                          | ✅     |
| APP-PAGES-COMMAND-SEARCH-008                    | A single-character query returns an empty result without scanning, while a two-character query still searches                                                                                                                                                                 | ✅     |
| APP-PAGES-COMMAND-SEARCH-009                    | Requests past the per-client ceiling are rejected with 429 and `Retry-After`                                                                                                                                                                                                  | ✅     |
| APP-PAGES-COMMAND-SEARCH-010                    | A successful search response is privately cacheable for ten seconds                                                                                                                                                                                                           | ✅     |
| APP-PAGES-COMMAND-SEARCH-011                    | A punctuation-only query falls back to literal matching rather than tokenizing to nothing                                                                                                                                                                                     | ✅     |
| APP-PAGES-COMMAND-SEARCH-HARDENING-REGRESSION   | A reader searches the palette without the endpoint doing unbounded work                                                                                                                                                                                                       | ✅     |
| APP-PAGES-COMMAND-SEARCH-012                    | On Postgres, a table served as a view (it carries a `lookup`) is indexed on its base table, boot logs no reconcile warning for it or for any later table, and the palette still matches its rows                                                                              | ✅     |
| APP-PAGES-COMMAND-SEARCH-HARDENING-REGRESSION-2 | A Postgres app with a view-backed table boots with every palette index in place                                                                                                                                                                                               | ✅     |
| APP-PAGES-COMMAND-SEARCH-013                    | A visitor who is not signed in finds public pages in the palette, but no page, article title, excerpt or path that sits behind `access`                                                                                                                                       | ✅     |
| APP-PAGES-COMMAND-SEARCH-014                    | A signed-in reader finds the gated pages and articles their role may open in the palette, and none restricted to another role                                                                                                                                                 | ✅     |
| APP-PAGES-COMMAND-SEARCH-HARDENING-REGRESSION-3 | A visitor, a member and an admin each search the palette and each finds exactly the pages they may open                                                                                                                                                                       | ✅     |
| APP-PAGES-COMMAND-SEARCH-015                    | A record stays findable by what it says now through an edit, a delete and a restore, and the records beside it stay findable as they were, on both engines                                                                                                                    | ✅     |
| APP-PAGES-COMMAND-SEARCH-016                    | On SQLite, a write to one record reaches only that record's entry in the search index, so its cost does not grow with the table                                                                                                                                               | ✅     |
| APP-PAGES-COMMAND-SEARCH-HARDENING-REGRESSION-4 | An editor renames, trashes, restores and deletes notes, and the palette follows every change on SQLite                                                                                                                                                                        | ✅     |
| APP-PAGES-COMMAND-SEARCH-HARDENING-REGRESSION-5 | A large notes table on SQLite keeps its search index by key, so one edit costs the same at any size                                                                                                                                                                           | ✅     |
| APP-PAGES-COMMAND-SEARCH-017                    | A member whose row-level read rule hides a record finds neither its label nor its id in the palette, and the hidden rows never crowd out a record she may see                                                                                                                 | ✅     |
| APP-PAGES-COMMAND-SEARCH-018                    | A reader whose assignment role opens a table finds the records that assignment admits in the palette, and only those, as the records API lists them                                                                                                                           | ✅     |
| APP-PAGES-COMMAND-SEARCH-019                    | An admin finds in the palette every record a row-level rule would narrow for other readers                                                                                                                                                                                    | ✅     |
| APP-PAGES-COMMAND-SEARCH-020                    | A reader whose group opens a table that no account role opens finds its records in the palette, as the records API lists them, and a reader outside the group finds none                                                                                                      | ✅     |
| APP-PAGES-COMMAND-SEARCH-022                    | On PostgreSQL, a server whose palette index must be built answers its health check, and the palette finds records, before the build ends; the build completes once the table is free, with no restart                                                                         | ✅     |
| APP-PAGES-COMMAND-SEARCH-023                    | On PostgreSQL, a server stopped while its palette index waits to be built starts again and answers at once, and the table ends with exactly one usable palette index and no half-built leftover                                                                               | ✅     |
| APP-PAGES-COMMAND-SEARCH-024                    | On PostgreSQL, a second server of the deployment starting while the first builds a palette index leaves that index to the first and builds the indexes of its other tables meanwhile; the table ends with the one index the first server built, never dropped and built again | ✅     |
| APP-PAGES-COMMAND-SEARCH-025                    | On PostgreSQL, `sovrium migrate` run after a palette index build was cut off ends with that index usable and no unusable leftover                                                                                                                                             | ✅     |
| APP-PAGES-COMMAND-SEARCH-026                    | On PostgreSQL, a server that leaves a palette index to another session's build says once in its log which table it waits on, and once more when that build has ended and it has come back to the table                                                                        | ✅     |
| APP-PAGES-COMMAND-SEARCH-HARDENING-REGRESSION-6 | A scoped member, an assigned reader, an admin and a group member each search the palette and find exactly the records the records API shows them                                                                                                                              | ✅     |

#### AC-007 — matching semantics: FTS ∩ LIKE

Record matching is a **hybrid**:

```
FTS candidate match (word-prefix tokenization)  AND  the escaped LIKE
└─ index-servable, narrows the row set               └─ semantic authority
```

FTS narrows through an index; the escaped `LIKE` stays the final arbiter, which keeps [AC-005's](./index.md) literal-metacharacter contract. A reader types left to right, so every intermediate state of a query is a prefix. For a record titled `Quarterly review`:

| Query       | Result    | Why                                          |
| ----------- | --------- | -------------------------------------------- |
| `quarterly` | found     | whole word — a token                         |
| `quart`     | found     | word **prefix** — `quart*` matches the token |
| `uarterl`   | not found | mid-word — no token starts with it           |

Pages and content-directory markdown are matched in memory with `String.includes` (`searchPages`, `searchContentDirPages`), not by a database scan, so a reader searching documentation has substring matching.

#### AC-007 — freshness: the index is engine-synced

**A record inserted by raw SQL is findable by the very next palette request, with no application step in between.** An index populated by application code on write could not offer that: a row inserted by a raw SQL insert or a restored dump would stay invisible until something re-indexed it.

| Engine     | Mechanism                                                                | Why it is fresh                    |
| ---------- | ------------------------------------------------------------------------ | ---------------------------------- |
| PostgreSQL | GIN expression index over `to_tsvector(…)` of the row's own columns      | the index is computed from the row |
| SQLite     | FTS5 virtual table with `INSERT`/`UPDATE`/`DELETE` triggers on the table | a raw `INSERT` fires the trigger   |

AC-007 is specced cross-dialect (`eachDialect`) because the two engines reach freshness by different mechanisms.

#### AC-008 — a query too short to be selective is never run

**The floor is 2 characters on the trimmed query, and the answer is `200 []` — not `400`.** A palette types into this endpoint character by character; a `400` mid-typing is an error state rendered for a user who has done nothing wrong. An empty list is the honest answer to "I do not have enough to go on yet". A floor of 3 would make two-letter searches unreachable.

#### AC-009 — a per-client request ceiling

`/api/command-search` answers with or without a session, and its requests are bounded per client.

| Aspect    | Contract                                                                                        |
| --------- | ----------------------------------------------------------------------------------------------- |
| Key       | **client IP** (an anonymous caller has no user id)                                              |
| Algorithm | in-memory sliding window, via the shared `createSlidingWindowLimiter()` primitive               |
| Default   | 30 requests / 60 s                                                                              |
| Env knobs | `COMMAND_SEARCH_RATE_LIMIT_MAX`, `COMMAND_SEARCH_RATE_LIMIT_WINDOW_MS` (read fresh per request) |
| On exceed | `429` + `Retry-After` in whole seconds + `{ success: false, message, code: 'RATE_LIMITED' }`    |

The envelope is the one every throttled endpoint answers. 30 is half the shared-views ceiling, because each request here costs more, and it clears a fast typist: debounced palette input produces a handful of requests per search. The key is the client and not the whole app, so one client reaching the ceiling changes nothing for the others.

#### AC-010 — a short private cache window

A palette re-issues the same `q` constantly — backspace-and-retype, reopening the palette, an arrow-key navigation that re-mounts the list. The response carries exactly `Cache-Control: private, max-age=10`:

- **`private`** — results depend on the session: the `favorited` boost reads the caller's own favorites, so a shared cache does not store them.
- **`max-age=10`** — long enough to absorb the re-issues above, short enough that a record created seconds ago is discoverable.

Empty results carry the same header.

#### AC-011 — the zero-token fallback

A full-text tokenizer handed `%%%` produces zero terms. When the query yields no terms, the candidate gate is skipped and the escaped `LIKE` runs alone, so a search for `%%%` returns only the rows literally containing `%%%`. A punctuation-only query is rare, and AC-008's floor means it is at least two characters of deliberate input.

#### Result caps — pages and contentDir

| Source                  | Cap | Note                                          |
| ----------------------- | --- | --------------------------------------------- |
| `searchPages`           | 10  | declared pages whose title contains the query |
| `searchContentDirPages` | 10  | markdown files of every content directory     |
| Records                 | 25  |                                               |
| Total                   | 45  |                                               |

The caps are held by unit tests on `searchPages` / `searchContentDirPages`, where the boundary (10 vs 11) is cheap to assert.

#### AC-013 / AC-014 — page results follow the page's `access`

Every page candidate — a declared page and each article a `contentDir` page generates — is filtered through the router's own page-access check for THIS caller: a visitor gets public pages only, a signed-in reader gets what their role may open. The filter is `checkPageAccess`, the same one the session-scoped page search box uses (US-PAGES-PUBLIC-SEARCH-010).

#### AC-012 — view-backed tables on Postgres

A table carrying a `lookup` field is served as a view over `<t>_base`. The palette's index belongs on the base table: every searchable column type lives there, and lookup, rollup and count columns are never searched. Its name derives from the configured table name. Each table is reconciled on its own, so a failure on one does not affect the others. SQLite indexes the physical table by construction, which is why this criterion runs on Postgres only.

#### AC-015 / AC-016 — the SQLite mirror is kept by key

A write to one record touches only that record's entries — a keyed delete and insert — so its cost does not depend on the size of the table. 016 asserts it without a clock: SQLite's query planner must report every statement the table's index triggers run as keyed (a `SEARCH`, or a virtual-table scan carrying a constraint), never as a scan of the whole mirror. 015 is the behavioural half, on both engines: an edit, a trash, a restore and a permanent delete each reach the palette, with no stale entry, no duplicate and no neighbour lost. PostgreSQL has no mirror — its index is computed from the row — so 016 is SQLite's alone.

#### AC-017 / AC-018 / AC-019 — record results follow the row-level read rule

The palette asks the records API's own questions, in the same order. The table gate runs over the effective roles the records route builds — account role, `group:<name>` memberships, and, on a table with row-level rules, every assignment role. The row-level `read` rule is projected for the reader and rendered into the scan by the records list's own WHERE builder, before the result cap, so a hidden row is never a candidate and never takes one of the twenty-five record slots from a row she may see. An admin-equivalent reader bypasses the rule, as on the records API.

018 and 019 are the controls: the reader the table admits through an assignment role finds the rows that assignment opens, and an admin is not narrowed.

#### AC-022 / AC-023 — on PostgreSQL the palette index is built after the server answers

The palette index is reconciled on every start. On PostgreSQL the server answers first and builds the index in the background: meanwhile the palette searches the table with the same expression, unindexed, so its answers are complete, only slower. A build interrupted by a stop leaves nothing the next start mistakes for a finished index: the table ends with one usable palette index. On SQLite the mirror is built before the server answers: one local file, one writer, and a build that takes a write lock either way.

#### AC-024 / AC-025 — two servers starting together, and the migrate command after a cut-off build

A server reading the catalogue while another builds a palette index sees that index as not usable yet, exactly as it sees an index whose build was cut off. A server tells the two apart: an index another session is building is left to that session, neither dropped nor built a second time, and the server goes on with its other tables; an unusable index nobody is building is a cut-off build, dropped and built again. So a rolling start of several servers builds each index once, never leaves a table without its index for a moment, and no server holds its other tables while another builds. Once its other tables are done, the server waits for that other build to end, however long it takes, and comes back to the table: an index the build left usable needs nothing, one it left unusable is built again. The wait holds none of the app's reads and writes, and a server that stops while waiting simply stops. It says once in its log which table it waits on, and once more when it has come back to it, so a long wait is never silent. The migrate command reads the catalogue the same way: an unusable palette index nobody is building is built again, so a migrate after a cut-off build ends with the index usable instead of leaving the repair to the next start.

### Implementation References

- **Route (AC-008, AC-009, AC-010)**: `src/presentation/api/search/routes.ts`
- **Rate-limit middleware (AC-009)**: `src/presentation/api/search/command-search-rate-limit.ts`, mounted in `src/presentation/api/compose-api-routes.ts` before the handler, so a rejected request never reaches the search
- **Use case (AC-007, caps)**: `src/application/use-cases/search/command-search.ts`
- **Record search (AC-007, AC-011)**: `src/infrastructure/database/repositories/command-search-repository-live.ts`
- **FTS index (AC-007, AC-012)**: `src/infrastructure/database/schema/command-search-fts.ts`
- **Mirror by key (AC-016)**: `src/infrastructure/database/schema/command-search-fts-ddl.ts`
- **Escaped LIKE (AC-011)**: `containsInsensitive` in `src/infrastructure/database/sql/dialect-sql-helpers.ts`, the semantic authority; the FTS predicate only narrows what it is asked to verify
- **Row-level read (AC-017..019)**: `src/application/use-cases/search/command-search.ts` (the composed read plan's `rowPredicate`) and `src/infrastructure/database/repositories/command-search-repository-live.ts` (`rowFilter`)

---

## Coverage Summary

| User Story                        | Title                            | Spec Count | Status |
| --------------------------------- | -------------------------------- | ---------- | ------ |
| US-PAGES-COMMAND-SEARCH-HARDENING | Command Palette Search Hardening | 25         | ✅     |
| **Total**                         |                                  | **25**     |        |
