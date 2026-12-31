# Record Listing Query Cost

> **Feature Area**: Records API - Read-Path Query Cost (N+1 invariants)
> **Schema**: `src/domain/models/app/tables/`
> **API Routes**: `GET /api/tables/:tableId/records` (plain and grouped)
> **E2E Specs**: `specs/records-api/query-cost.spec.ts`

---

### Overview

Listing records is the single hottest read path in Sovrium, and the one where a
regression is hardest to notice. A listing that resolves each row's lookup
fields with its own `SELECT` returns byte-for-byte the same JSON as one that
resolves all of them in a single JOIN — so per-row fan-out has no behavioural
symptom at all. It shows up only as latency, and only under load.

This story pins the read path's **cost** rather than its content. The
instrument is the per-request database query counter
(`SOVRIUM_DB_QUERY_HEADER=on` → `X-Sovrium-Db-Queries: <n>`), which turns "is
this an N+1?" from a stopwatch question into a deterministic one, answerable
identically on a developer laptop and on CI.

The governing pattern is
[`docs/architecture/patterns/bounded-database-fan-out.md`](../../../architecture/patterns/bounded-database-fan-out.md).

---

## US-RECORDS-API-QUERY-COST: Constant-Cost Record Listing

**As a** developer building on the records API,
**I want to** list records at a fixed number of database queries no matter how
many rows the table holds or the page returns,
**so that** a table growing from five rows to five hundred cannot silently turn
one page view into hundreds of queries against a ten-connection pool.

### Configuration

> **Note**: The shape under test is a table carrying three `lookup` fields
> through a `many-to-one` relationship — the configuration most likely to
> tempt a per-row implementation, since each row must be joined to its related
> record to resolve its looked-up values.

```yaml
tables:
  - id: 1
    name: customers
    fields:
      - id: 1
        name: name
        type: single-line-text
      - id: 2
        name: email
        type: email
      - id: 3
        name: city
        type: single-line-text
  - id: 2
    name: orders
    fields:
      - id: 1
        name: customer_id
        type: relationship
        relatedTable: customers
        relationType: many-to-one
      - id: 2
        name: amount
        type: decimal
      - id: 3
        name: customer_name
        type: lookup
        relationshipField: customer_id
        relatedField: name
      - id: 4
        name: customer_email
        type: lookup
        relationshipField: customer_id
        relatedField: email
      - id: 5
        name: customer_city
        type: lookup
        relationshipField: customer_id
        relatedField: city
```

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                                                                                                                                                     | Status |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-RECORDS-QUERY-COST-001          | Listing 100 records from a table with 3 lookup fields issues a constant number of database queries, independent of returned row count, and under a stated ceiling, asserted on both SQLite and PostgreSQL                                                                                                                                     | ✅     |
| API-RECORDS-QUERY-COST-002          | Growing the table from 5 to 500 rows leaves the query count unchanged, at both a 5-row and a 100-row page, proving the read path does not fan out per row                                                                                                                                                                                     | ✅     |
| API-RECORDS-QUERY-COST-003          | Adding `?aggregate=` to a listing costs exactly ONE extra query: the catalog is probed once per REQUEST, not once per transaction                                                                                                                                                                                                             | ✅     |
| API-RECORDS-QUERY-COST-REGRESSION   | Record listing stays constant-cost as both table size and page width grow                                                                                                                                                                                                                                                                     | ✅     |
| API-RECORDS-QUERY-COST-004          | On both engines, a listing grouped by a field (`?groupBy=`) over 5,000 rows costs the same statements AND reads the same number of rows from the database as over 50, while every group still reports its count over the whole table                                                                                                          | ✅     |
| API-RECORDS-QUERY-COST-005          | On both engines, a grouped listing that also aggregates (`?groupBy=…&aggregate=…`) computes every group's totals in the database, at the same cost in statements and rows read over 5,000 rows as over 50                                                                                                                                     | ✅     |
| API-RECORDS-QUERY-COST-006          | A scheduled automation that reads one record looks up no table columns in the database catalog on any run after its first: the answer is kept for the life of the process                                                                                                                                                                     | ✅     |
| API-RECORDS-QUERY-COST-007          | A scheduled automation whose read is one statement opens no database transaction for that read; its run opens exactly one, to end it together with the step it ran, so no connection is held between two statements of a read while the server does other work                                                                                | ✅     |
| API-RECORDS-QUERY-COST-008          | On both engines, a filtered listing of a table with an AI field costs exactly one statement more than the same listing without it (its refinement statuses), never a second pass over the filter                                                                                                                                              | ✅     |
| API-RECORDS-QUERY-COST-REGRESSION-2 | A grouped listing stays constant-cost, in statements and in rows read, as the table grows from 50 to 5,000 rows                                                                                                                                                                                                                               | ✅     |
| API-RECORDS-QUERY-COST-009          | On PostgreSQL, listing the first 100 projects of a ledger with lookups, rollups, counts and a formula reads the hours logged against the listed projects only: the hours table is opened no more often over 5,000 projects than over 200, and at most 8 times per listed row                                                                  | ✅     |
| API-RECORDS-QUERY-COST-010          | On PostgreSQL, listing the 100 projects with the most hours (a sort on a rollup) reads every project's hours at most once beside the window: the hours table is opened no more often over 5,000 projects than over 200                                                                                                                        | ✅     |
| API-RECORDS-QUERY-COST-011          | On PostgreSQL, listing 100 projects filtered on a looked-up value computes the hours of the listed projects only: the hours table is opened no more often over 5,000 projects than over 200                                                                                                                                                   | ✅     |
| API-RECORDS-QUERY-COST-012          | On PostgreSQL, the records of a view filtered on a lookup and sorted on a rollup read the hours of the listed projects only: the hours table is opened no more often over 5,000 projects than over 200                                                                                                                                        | ✅     |
| API-RECORDS-QUERY-COST-013          | On both engines, a member's list of a table with lookups, rollups, counts and formulas leaves out the fields she may not read and shows the same records and values on every page, sorted on a rollup, filtered on a lookup and through a view; a window past the end is empty, and a sort on a computed field she may not read answers `404` | ✅     |
| API-RECORDS-QUERY-COST-014          | On both engines, the total of a member's list equals the database's count of the live records she may read, with trashed records, her row rule, a filter and a sort present                                                                                                                                                                   | ✅     |
| API-RECORDS-QUERY-COST-015          | On both engines, a table keyed on its id and another column together lists every row once with its lookups, in windows of two and whole, with the true total                                                                                                                                                                                  | ✅     |
| API-RECORDS-QUERY-COST-016          | On both engines, a filter whose node both names a field and holds a group, or holds both an and and an or, answers the same records and total                                                                                                                                                                                                 | ✅     |
| API-RECORDS-QUERY-COST-017          | On both engines, a list sorted or filtered on a lookup of a count with its own condition counts only what the condition keeps, and answers as the view that sorts and filters the same way                                                                                                                                                    | ✅     |
| API-RECORDS-QUERY-COST-REGRESSION-3 | On PostgreSQL, a plain window and a window sorted on a rollup read the hours of the listed projects only, over 5,000 projects as over 200                                                                                                                                                                                                     | ✅     |
| API-RECORDS-QUERY-COST-REGRESSION-4 | On PostgreSQL, a window filtered on a looked-up value and the records of a view read the hours of the listed projects only, over 5,000 projects as over 200                                                                                                                                                                                   | ✅     |
| API-RECORDS-QUERY-COST-018          | On PostgreSQL, listing 100 records grouped on a stored field opens the table a rollup reads no more often over 5,000 records than over 200, and at most 8 times per listed record, read right after a write; asked again with nothing written, no more often than live                                                                        | ✅     |
| API-RECORDS-QUERY-COST-019          | On both engines, a member's list grouped on a stored field counts and sums, in each group, exactly the live records she may read, and every listed record reads as it does ungrouped, never a field she may not read                                                                                                                          | ✅     |
| API-RECORDS-QUERY-COST-REGRESSION-5 | On PostgreSQL, a list grouped on a stored field reads the hours of the listed projects only, read right after a write and asked again                                                                                                                                                                                                         | ✅     |
| API-RECORDS-QUERY-COST-020          | On both engines, a search with exact matches costs no statement more than a search that cannot be tried again with a typo tolerated, the second try at most two statements more, and each the same over 50 records as over 5,000                                                                                                              | ✅     |
| API-RECORDS-QUERY-COST-021          | On both engines, a search box's search grouped over two tables costs the same over 20 records as over 2,000, and the second table at most two statements more than one table alone                                                                                                                                                            | ✅     |
| API-RECORDS-QUERY-COST-022          | On PostgreSQL, over a ledger whose every word begins with the same two letters, a typo search that corrects nothing visits no more rows beyond its exact search over 5,000 records than over 500                                                                                                                                              | ✅     |
| API-RECORDS-QUERY-COST-023          | On PostgreSQL, over the same ledger just filled and not yet analysed, a typo search that corrects nothing visits no more rows beyond its exact search over 5,000 records than over 500                                                                                                                                                        | ⏳     |

### Grouped listings (`-004`, `-005`)

A grid that groups its rows sends `?groupBy=` with its page. The statement count alone cannot tell a
grouped read that brings every row of the table into the process from one that does not, so these
two criteria read a second instrument beside the query count: `X-Sovrium-Db-Rows: <n>`, the number
of rows the database returned to the process while serving the request, under the same
`SOVRIUM_DB_QUERY_HEADER=on` toggle and the same default-off rule. A grouped page reads one page of
rows, one count row and one row per group; the pins assert that number does not move when the table
grows a hundredfold, and stays under four pages.

The wire shape (DEC-265): `records` is the page the `limit`, `offset` and `sort` select;
`pagination.total` counts every matching row; `groups` lists every group of the whole filtered set
with its count, and its totals when `aggregate` is sent, computed by one `GROUP BY` per grouping
level.

### Computed columns read for the window only (`-009` to `-017`)

A table with lookups, rollups, counts and formulas is served through a database view that computes
them. A list reads it in two steps: first the window's record ids (and what the sort or the filter
needs), from the stored table; then the computed values of exactly those records. The total is
counted on the stored table with the same conditions.

`-009` to `-012` hold the cost on PostgreSQL, which counts every scan of a table itself
(`pg_stat_user_tables`): the hours table is opened no more often over 5,000 projects than over 200.
SQLite keeps no such count: there these reads are held by `-013` and `-014`.

`-013` and `-014` are parity guards: the answers are the same, field for field, on both engines.
`-015` to `-017` guard the three cases served by a single read over the view: a table keyed on its id
and another column (its id alone may name two rows), a filter node shaped unusually (read node by
node as the WHERE clause reads it), and a lookup reaching a count with its own condition (a condition
only the view's definition carries).

The cost half runs as its own two regressions (`-REGRESSION-3` for `-009` and `-010`,
`-REGRESSION-4` for `-011` and `-012`), on PostgreSQL only, because each step grows a fresh ledger to
5,000 projects.

### A list grouped on a stored field (`-018`, `-019`)

A list grouped on a stored field (DEC-1763 A3 point 2) reads its window and its group counts the way the plain list does: the hours of the listed records only, and each group counted on the stored rows. `-018` holds the cost on PostgreSQL, read right after a write and asked again with nothing written. `-019` is its parity guard on both engines: grouped on the client, the hours summed per group, a member's groups and records are what she reads ungrouped.

It runs as its own regression (`-REGRESSION-5`, PostgreSQL only).

### A typo search on a table just filled (`-022`, `-023`)

The second try of a search looks words up in an index and never scans rows (DEC-1888, B). Whether
PostgreSQL uses that index is its planner's choice, made on the statistics it keeps for the table,
and it has none for a table just filled until autovacuum analyses it, usually within minutes. `-022`
is measured on an analysed table, the state a table is in nearly all of its life. `-023` holds the bound
on a table PostgreSQL has not analysed yet, right after a large import for example, and is not met:
the second try then visits rows in proportion to the table. The answer is the right one either way;
only its cost grows with the table.

### Reads outside a request (`-006`, `-007`)

The per-request memo behind `-003` does not serve a scheduled run, a background listener or a
resumed run. These two criteria hold the cost of a read made there, on the run's own cost histograms
(`automation.run.db.*`, `US-INFRASTRUCTURE-OBSERVABILITY-TRACING`), over the runs after the first.

`-006` pins the catalog half (DEC-856): which columns a table has is known per process, filled
on first use and replaced only by the paths that change the schema (the schema initializer at
boot and the migrations), so every run after the first asks nothing. `-007` pins the transaction
half: a read that is one `SELECT` runs without `BEGIN`/`COMMIT`, and a read that needs several
statements builds its SQL before opening its transaction, so a transaction is never held open
waiting for the event loop.

A run that writes anything beside its own row (the steps it ran, the records it read) ends in one
transaction, so the history never shows a run as ended without its steps; a run that writes nothing
beside its row ends in its one `UPDATE`. The scheduled read writes one step, so each of its runs
opens exactly one transaction, at its end, after the read is done.

### Implementation Notes

**Lookups cost no statement of their own.** The read path resolves lookup fields through the database
VIEW that backs a lookup-bearing table (`src/infrastructure/database/lookup/`), so every lookup value
on every row arrives in the same `SELECT` that fetches the row. The first request after a process
starts costs a little more, a one-time warm-up, which is why each spec issues a throwaway request
before measuring.

**The catalog is asked once per request (`-003`).** Whether a table has a deletion column is answered
from a per-request memo (`src/infrastructure/database/sql/catalog-request-cache.ts`), opened by a Hono
middleware alongside the query counter. It is asked of the catalog rather than read off the app
config, because a table carrying `lookup`, `rollup` or `count` fields is served through a **database
VIEW** of the same name over a `{table}_base` table (`lookup-view-generators.ts`), and only the
catalog says whether that view projects the column.

**`-003` pins a difference, not an absolute count.** The absolute number includes statements this
story has no opinion about (the session, user, role and group reads). The difference between an
aggregating and a non-aggregating listing isolates the statement under test.

**`-002` measures the widest page the API serves.** `limit` is capped at 100, and a wider page is
refused with a `400` (`API-TABLES-RECORDS-LIST-050`). The invariant is pinned in two forms: the table
grows from 5 to 500 rows and the same request costs the same, and the widest page costs what a 5-row
page costs.

**The header stays OFF by default**, so an answer never carries a count a caller could compare. See
`src/domain/models/process-env/telemetry/db-query-header.ts`.

### Implementation References

- Query-count seam: `src/infrastructure/server/middleware/db-query-count-header.ts`
- Env toggle: `src/domain/models/process-env/telemetry/db-query-header.ts` (`SOVRIUM_DB_QUERY_HEADER`, default off)
- Per-request catalog memo: `src/infrastructure/database/sql/catalog-request-cache.ts` + `src/infrastructure/server/middleware/catalog-request-cache.ts`
- The memoized probe: `checkDeletedAtColumn` in `src/infrastructure/database/table-queries/query-helpers/aggregation-helpers.ts`
- Lookup resolution: `src/infrastructure/database/lookup/` (view-backed, with `INSTEAD OF` triggers on both dialects)
- Pagination cap: `src/domain/models/api/common.ts` (`MAX_PAGE_SIZE`)
- Per-process column cache (`-006`): `src/infrastructure/database/sql/dialect-introspection.ts` (`listTableColumns`) and `src/infrastructure/database/sql/catalog-request-cache.ts`
- Transaction-free single-statement read (`-007`): `listRecords` in `src/infrastructure/database/table-queries/crud/crud-read.ts`
- API route: `GET /api/tables/:tableId/records`
- Computed view read for the window only (`-009` to `-012`): `listRecords` in `src/infrastructure/database/table-queries/crud/crud-read.ts`, the total behind `pagination.total`, and the view records read (`src/presentation/api/tables/view-records-handler.ts`)
- E2E specs: `specs/records-api/query-cost.spec.ts`
- Row-count seam (`-004`, `-005`): `X-Sovrium-Db-Rows` beside `X-Sovrium-Db-Queries` in `src/infrastructure/server/middleware/db-query-count-header.ts`, counting the rows each statement returns in the same per-request box (`src/infrastructure/telemetry/db-query-counter.ts`)
- Grouped read path: `src/application/use-cases/tables/list-records-program.ts`

---

### Regression Tests

| Spec ID                               | Workflow                                                                               | Status |
| ------------------------------------- | -------------------------------------------------------------------------------------- | ------ |
| `API-RECORDS-QUERY-COST-REGRESSION`   | Constant-cost listing as table size and page width grow, and one probe per transaction | `[x]`  |
| `API-RECORDS-QUERY-COST-REGRESSION-2` | Constant-cost grouped listing, in statements and rows read, from 50 to 5,000 rows      | `[x]`  |
| `API-RECORDS-QUERY-COST-REGRESSION-3` | Plain and rollup-sorted windows read listed hours only (PostgreSQL)                    | `[x]`  |
| `API-RECORDS-QUERY-COST-REGRESSION-4` | Lookup-filtered window and view read listed hours only (PostgreSQL)                    | `[x]`  |
| `API-RECORDS-QUERY-COST-REGRESSION-5` | A list grouped on a stored field reads listed hours only, live and again (PostgreSQL)  | `[x]`  |

---

### Coverage Summary

| User Story                | Title                        | Spec Count            | Status   |
| ------------------------- | ---------------------------- | --------------------- | -------- |
| US-RECORDS-API-QUERY-COST | Constant-Cost Record Listing | 19                    | Complete |
| **Total**                 |                              | **19 + 5 regression** |          |
