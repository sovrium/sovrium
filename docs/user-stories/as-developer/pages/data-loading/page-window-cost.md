# Page Window Cost

> **Feature Area**: Pages - Data Loading
> **Schema**: none: no key is added; the cost of a page's reads is engine behaviour (ADR-069)
> **E2E Specs**: `specs/pages/data-loading/page-window-cost.spec.ts`
> **Decision**: DEC-1763 (amendments A1, A2 and A3); DEC-1780 A7 (criterion 004, a read that finishes after its page was sent)

## US-PAGES-DATA-LOADING-PAGE-WINDOW-COST: A page drawing a window of a computed table computes that window only

> **Status**: `[x]` Complete: criteria 001 to 012 are implemented. The records list chooses its window on the stored rows first (DEC-1763 A1); every page read of a grid goes through that list read, so criteria 001 to 006 hold it for pages. A grid's summary and a figure over a computed column read the stored rows too, with one grouped read of each rollup (009, 010). The cost criteria measure once PostgreSQL has analyzed the seeded ledger.

**As a** developer whose pages show tables with lookups, rollups, counts and formulas,
**I want to** have a page compute those values for the rows it draws, and compute a total over them once,
**so that** a page over a table of 100,000 rows answers as fast as one over 200, and shows exactly the same values.

### How It Works

Nothing changes in the config. A grid on a page, sorted, filtered, bound to a view, loading more rows on demand, or the console's records grid, reads its window the way the records list reads it: the records of the window are chosen on the table's own rows, computing only what the sort or the filter needs, then the lookups, rollups, counts and formulas of exactly those records are computed. The total the grid draws is counted on the table's own rows, with the reader's row rule and the grid's filter. The values, the order, the fields a reader may not read and the total are the same as when every row is computed, on both engines.

A summary below a grid (the hours logged in all) and a figure over a computed column read every row by nature: they read the source of the rollup once, as a whole, never once per row of the table. A figure showing a share (a ratio of two counts on stored fields) computes no rollup at all.

The cost is held on PostgreSQL, which counts every scan of a table: the table a rollup reads is opened no more often when the page is opened over 5,000 records than over 200. SQLite keeps no such count; there the page is held by the parity criteria, which run on both engines.

A grid's read may finish after its page was sent (a read that only feeds an island is waited for a second at most past the draw): its island then asks after load, and is handed the page's own answer rather than reading the window again. Criterion 004 counts that whatever the timing: the opening costs what one live read of the very window the grid was answered costs, never twice.

### Acceptance Criteria

| Spec ID                   | Criterion                                                                                                                                                                                                                                                                                      | Status |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-WINDOW-COST-001 | A page drawing 100 records of a table with lookups, rollups, counts and a formula opens the table its rollups read no more often over 5,000 records than over 200 (PostgreSQL)                                                                                                                 | ✅     |
| APP-PAGES-WINDOW-COST-002 | A page drawing the 100 records with the highest rollup value opens the table the rollup reads no more often over 5,000 records than over 200 (PostgreSQL)                                                                                                                                      | ✅     |
| APP-PAGES-WINDOW-COST-003 | A page drawing 100 records filtered on a lookup opens the table its rollups read no more often over 5,000 records than over 200 (PostgreSQL)                                                                                                                                                   | ✅     |
| APP-PAGES-WINDOW-COST-004 | A page drawing a view filtered on a lookup and sorted on a rollup opens the table the rollup reads as one read of its window does, never twice, whether the page carried the grid's answer or the grid read it after load, and no more often over 5,000 records than over 200 (PostgreSQL)     | ✅     |
| APP-PAGES-WINDOW-COST-005 | A page whose grid loads more records on demand opens the table its rollups read no more often over 5,000 records than over 200 for its first 100 (PostgreSQL)                                                                                                                                  | ✅     |
| APP-PAGES-WINDOW-COST-006 | The console's records page of a table with rollups opens the table they read no more often over 5,000 records than over 200 (PostgreSQL)                                                                                                                                                       | ✅     |
| APP-PAGES-WINDOW-COST-007 | A member reads each page drawing the table with its records in their order and its computed values, never a field she may not read, on both engines                                                                                                                                            | ✅     |
| APP-PAGES-WINDOW-COST-008 | The total each page draws for a member is the database's count of the live records her row rule and the page's filter admit, on both engines                                                                                                                                                   | ✅     |
| APP-PAGES-WINDOW-COST-009 | A page drawing 100 records above a summary of a rollup over every record opens the table the rollup reads no more often over 5,000 records than over 200 (PostgreSQL)                                                                                                                          | ✅     |
| APP-PAGES-WINDOW-COST-010 | A figure summing a rollup over every record shows the exact sum and opens the table the rollup reads no more often over 5,000 records than over 200 (PostgreSQL)                                                                                                                               | ✅     |
| APP-PAGES-WINDOW-COST-011 | A figure showing the share of records matching a condition on a stored field shows its two exact counts and opens the table a rollup reads no more often over 5,000 records than over 200, opened right after a write; opened again with nothing written, no more often than live (PostgreSQL) | ✅     |
| APP-PAGES-WINDOW-COST-012 | The two counts of such a share are, for a member, the database's counts of the live records her row rule admits, and its percentage their quotient, on both engines                                                                                                                            | ✅     |

### Related criteria held elsewhere

- **The records list reads its window only**: [Record listing query cost](../../records-api/query-cost.md), `API-RECORDS-QUERY-COST-009` to `-014` (the list read every page read above goes through).
- **A page reads its data once, as its reader**: [Page data plan](./page-data-plan.md).

### Not in this story

- **Grouped grids and boards** (`groupBy`): the list read they reach is held by [Record listing query cost](../../records-api/query-cost.md), `API-RECORDS-QUERY-COST-018` and `-019` (DEC-1763 A3 point 2).
- **Grid windows that stay on the view by design** (DEC-1763 A2): a grid with no window, a grid over a table keyed on other columns than `id` (its summaries and figures read the stored rows all the same), a word search's relevance order, a sort or filter on a lookup masked for the reader, on a formula over computed columns, or on a rollup with its own filters.
- **Server-drawn lists, sidebars, option lists and collection pages** read through the page's own record reader (DEC-1763 A2).

### Implementation References

- **Decision**: DEC-1763 A1, A2 and A3; ADR-067 (the page data plan), ADR-073 D1
- **A share** (011, DEC-1763 A3 point 1): PostgreSQL leaves the view's computed columns a count does not name uncomputed, so a share whose two counts filter on stored fields opens the rollup's table no time at all. A share whose condition names a computed column still reads the view, as the figure path does.
- **The list read every page read reaches**: `src/application/use-cases/tables/list-records-query.ts`, `src/infrastructure/database/table-queries/query-helpers/list-window.ts`, `src/infrastructure/database/lookup/lookup-window-columns.ts`
- **Summaries and figures** (009, 010): the summary of a grid (`?aggregate=`, `computeListRecordsAggregations` in `list-records-query.ts`) and the figure route (`src/application/use-cases/tables/aggregate-records-program.ts`) aggregate over the stored rows with the grouped rollup the list's window already uses (`aggregateRelationOf` in `list-window.ts`)
- **E2E Spec**: `specs/pages/data-loading/page-window-cost.spec.ts`
- **Inspiration**: PostgreSQL's own advice on views over correlated subqueries (filter and limit before computing), the keyset-first pagination of Airtable's and Baserow's list endpoints.

---

## Coverage Summary

| User Story                             | Title                                                                 | Spec Count            | Status   |
| -------------------------------------- | --------------------------------------------------------------------- | --------------------- | -------- |
| US-PAGES-DATA-LOADING-PAGE-WINDOW-COST | A page drawing a window of a computed table computes that window only | 12                    | Complete |
| **Total**                              |                                                                       | **12 + 1 regression** |          |
