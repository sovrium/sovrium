# Read-Set Cache

> **Feature Area**: Pages - Data Loading
> **Schema**: none: answers are kept by the engine; no key is added, in the schema or the environment
> **API Routes**: every page, `GET /api/tables/:tableId/records` and a view's records (asked by a signed-in reader's browser), `GET /api/tables/:tableId/aggregate` (alone or inside `POST /api/reads`); `X-Sovrium-Min-Generation` on reads; `X-Sovrium-Read-Set` on the automation entry points
> **E2E Specs**: `specs/pages/data-loading/read-set-cache.spec.ts`
> **Decision**: DEC-1671 with amendment A1; DEC-1676 amendment A4; DEC-1684; DEC-1783; ADR-070 (the read-set cache and the identity stamp)

## US-PAGES-DATA-LOADING-READ-SET-CACHE: A page's answers are kept until a write touches what they read, never shared between readers

> **Status**: `[~]` Partial: every criterion but 011 (two servers on one database) is implemented.

**As a** developer whose pages show the same figures and lists to many readers, many times a day,
**I want to** have the engine keep each reader's answers until a write changes what they were computed from,
**so that** a revisited page answers from memory, every reader still sees exactly what she may see, and nobody ever sees a figure older than the last write.

### How It Works

Nothing changes in the config, and nothing can be configured. The engine keeps the answers of a page's planned reads of the app's tables, and of a table's figures (`GET /api/tables/:tableId/aggregate`), in memory, per server process, up to 32 MB.

**An answer is kept for one reader, until something it read changes.** It is kept under who it was computed for (her role, groups, assignments and every attribute of hers a row rule compares), with the tables it actually read, linked tables included. It stops being used:

- at the first write to any table it read, for every reader, the writer's own next read included; an update that changes only a record's links is such a write;
- at once for a reader whose role, group, assignment or ban changed, whoever made the change, an operator's SQL client included;
- when the config is reloaded, when the server starts, and five minutes after it was computed, whatever happened.

**What is never kept.** An answer that compares a value with the clock or with a date (`$today`, `$now`, a day in a filter), an answer from an outside table source or a SQL view, and the answer of an automation bound to a page as a system source: that automation runs on every render. A table showing people or files, a table that tracks reading or takes comments, and a table whose records can be shared are read on every request too, and so is a visitor's page. A signed-in page's HTML is never kept; it is drawn from kept answers.

**One server, no replica.** On PostgreSQL a server keeps answers only while it is the one server of its database: while a second one runs on it (a second container, the old and the new one while a deployment rolls) both read every answer from the database, and each keeps answers again within a second of the other stopping. A server that reads from replicas keeps nothing (its criterion is with [scaling](../../infrastructure/scaling.md), `APP-SCALING-REPLICAS-012`).

**What a reader asks after her page loads.** A sort, a filter, a search or another window of a list, asked by a signed-in reader's browser, is kept exactly as her page's own reads are, under the same rules. A request carrying an API key or an `Authorization` token, and a visitor's, is read on every request.

**Who is reading, in one statement.** A page served from memory resolves its reader with one database statement, as an API read does. A revoked session, a changed role or a removed group membership still takes effect on her next page, whoever made the change.

**A refusal is kept as a refusal.** A table she may not read answers her the same 404 from memory as it would live, with the body a table that does not exist answers.

**Read your own write, across servers.** A write's answer carries the generation of each table it wrote (`X-Sovrium-Wrote`). A read that sends a floor, `X-Sovrium-Min-Generation: {"deals": 12}`, is read live when the server it reaches has not yet seen that generation, and its answer is not kept. A floor the server has reached, or a malformed one, changes nothing.

**What an administrator sees.** An administrator's page answer names each answer served from memory in its `Server-Timing`, as `cache;desc="hit deals"`. A member's answer says nothing about it, and a visitor's carries no `Server-Timing`.

**The read set names linked tables.** An automation entry point's `X-Sovrium-Read-Set` names the tables its read steps reached through a lookup, a rollup or a count, as well as the tables they read directly, filtered for the caller as before.

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                                                                                        | Status |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-READ-SET-CACHE-001        | A page's figures are kept: requesting it again costs no data statement; after a write to their table, the writer's next request and another reader's next request show the new figure, on PostgreSQL and SQLite                                                                  | ✅     |
| APP-PAGES-READ-SET-CACHE-002        | An admin's kept answer is never served to a member: the margins only admins may read are absent from the member's page, while the admin's own repeat is served from memory                                                                                                       | ✅     |
| APP-PAGES-READ-SET-CACHE-003        | A member asking a table's figures twice for a table she may not read gets the same 404 both times, with the body of a table that does not exist                                                                                                                                  | ✅     |
| APP-PAGES-READ-SET-CACHE-004        | A member whose role an operator lowers in the database is refused the figures she was served from memory a moment before, on her next request                                                                                                                                    | ✅     |
| APP-PAGES-READ-SET-CACHE-005        | An automation bound to a page as a system source runs on every request of the page, while the page's table figures beside it are served from memory                                                                                                                              | ✅     |
| APP-PAGES-READ-SET-CACHE-006        | A figure filtered on today's date is read again on every request, while a figure with no date filter is served from memory                                                                                                                                                       | ✅     |
| APP-PAGES-READ-SET-CACHE-007        | A read sending a generation floor the server has not reached is read live and its answer not kept, while the same read with no floor is served from memory before and after                                                                                                      | ✅     |
| APP-PAGES-READ-SET-CACHE-008        | An admin's page answer names the figures served from memory in its Server-Timing, and a member's answer to the same page does not                                                                                                                                                | ✅     |
| APP-PAGES-READ-SET-CACHE-009        | A read step reaching a linked table through a lookup names that table in its read set, and renaming the linked record shows the new name on a kept page's next request                                                                                                           | ✅     |
| APP-PAGES-READ-SET-CACHE-010        | A page served from memory is read again after an update that changes only a record's many-to-many links, and shows the counts computed from them as they stand after                                                                                                             | ✅     |
| APP-PAGES-READ-SET-CACHE-011        | On PostgreSQL, while a second server runs on the same database both servers read every answer from the database, and each answers from memory again within a second of the other stopping                                                                                        | ⏳     |
| APP-PAGES-READ-SET-CACHE-012        | A sort a signed-in reader asks of a list, on a column counting each record's links, is served from memory when she asks it again with nothing written, and after a write that changes the counts her next sort and another reader's show the new order, on PostgreSQL and SQLite | ✅     |
| APP-PAGES-READ-SET-CACHE-013        | A member asking the same sort right after an admin's kept answer gets none of the margins only admins may read, and the same sort asked with an API key costs as much every time it is asked                                                                                     | ✅     |
| APP-PAGES-READ-SET-CACHE-014        | A page served from memory costs no more database statements than the same reader's kept figures asked through the API                                                                                                                                                            | ✅     |
| APP-PAGES-READ-SET-CACHE-015        | A reader whose page is served from memory is drawn as her new role on her next page once an operator lowers it in the database, and a reader whose session an operator deletes is drawn signed out on his next page                                                              | ✅     |
| APP-PAGES-READ-SET-CACHE-REGRESSION | A co-op's ledger answers repeat requests from memory, for each reader exactly what she may see, and never a figure older than the last write                                                                                                                                     | ✅     |

### Unit contracts (E2E cannot reach them)

- **The key**: the compiled read, the read set computed from the schema, the permission fingerprint, the digest of the decoded app and the generation of each table read; a changed config digest misses (a config reload empties the cache).
- **The fingerprint's inputs**: every field the authorisation evaluator reads about the caller is an input of the fingerprint (a unit test holds the two lists equal).
- **The budget**: 32 MB per process, least recently used evicted first, no answer above a quarter of the budget kept.
- **The ceiling**: an answer older than five minutes is computed again.
- **A cache failure is a live read**: a lookup or a store that fails is logged with its cause and the read is made live.
- **The cross-process floor**: a process whose generation for a table is below the floor reads it live and keeps nothing (the E2E criterion sends a floor above any generation; two processes are not booted).
- **Another server heard**: while another server of the same database was heard within the last 750 ms, nothing kept is served or stored, and every table moves each time one is heard; a word of the server's own is ignored.

### Not in this story

- **How a page plans and carries its reads**: [the page data plan](./page-data-plan.md).
- **Kept answers of declarative read models**: their own story.
- **The identity stamp** that makes a lost grant exact: the grant-revocation story in `specs/records-api/real-time-subscriptions/grant-revocation.spec.ts` holds each grant kind; criterion 004 holds the cache's side of it.

### Implementation References

- **Decision**: DEC-1671; ADR-070 D1 to D7, D9 and D10; pattern `docs/architecture/patterns/page-data-plan.md`
- **Homes**: the port `application/ports/services/read-set-cache.ts`; the Live layer `infrastructure/server/cache/read-set-cache-live.ts`; the generations `infrastructure/server/cache/write-generations.ts`; the fingerprint `application/use-cases/tables/permissions/permission-fingerprint.ts`
- **E2E Spec**: `specs/pages/data-loading/read-set-cache.spec.ts`
- **Inspiration**: HTTP validators keyed by representation (an answer is valid until what it was computed from changes), Rails' key-based cache expiration (the key carries the version of what was read), Hasura's cached queries keyed by the session's variables (one entry per permission context).

---

## Coverage Summary

| User Story                           | Title                                                                                        | Spec Count            | Status  |
| ------------------------------------ | -------------------------------------------------------------------------------------------- | --------------------- | ------- |
| US-PAGES-DATA-LOADING-READ-SET-CACHE | A page's answers are kept until a write touches what they read, never shared between readers | 15                    | Partial |
| **Total**                            |                                                                                              | **15 + 1 regression** |         |
