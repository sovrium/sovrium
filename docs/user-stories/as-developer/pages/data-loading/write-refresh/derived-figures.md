# Write Refresh: Derived Figures

> **Feature Area**: Pages - Data Loading
> **Schema**: none (no configuration: what is read again and when is the engine's, ADR-069); the receipt and the read set it reads are `src/domain/models/api/write-receipt.ts`
> **API Routes**: `POST /api/reads` (the one batched re-read); the record writes under `/api/tables/` and the webhooks under `/api/automations/` (their answers carry the receipt and the read set of US-PAGES-DATA-LOADING-WRITE-REFRESH)
> **E2E Specs**: `specs/pages/data-loading/write-refresh/derived-figures.spec.ts`
> **Decision**: DEC-1667 (points 2 and 3); DEC-1665; ADR-068
> **Status**: `[x]` Complete

## Overview

A count, a sum, a chart, a badge beside a sidebar entry, a total rolled up from linked records, a figure an automation computes: none of them can be worked out in the browser, because the server applies filters and row rules the browser does not know.

This story is the part of the write-refresh contract that concerns these **derived** elements: they never change before the server answers, and after it they are read again, all together, in one request, and only those whose data the write changed.

### What others do

- **Supabase** apps (with a client query cache) invalidate the queries a mutation names by hand after it succeeds; a forgotten key leaves a stale figure.
- **Retool** re-runs the queries an author listed in a query's "on success" handlers; anything not listed stays stale.
- **Airtable** interfaces recompute every summary of the interface after a change, from the server.

Sovrium knows what each element reads and what each write changed (the receipt), so no list has to be written by hand.

## US-PAGES-DATA-LOADING-WRITE-REFRESH-DERIVED-FIGURES: Counts, charts and badges show a write once the server has answered

**As a** developer whose page shows counts, sums, charts and sidebar badges beside the records they summarise,
**I want to** have every figure that depends on a write read again once the write is saved, in one request, and only those figures,
**so that** the page's numbers always match its rows without a reload, without a refresh key in my config, and without reading what did not change.

### How It Works

| Concerned element                                                                                           | How it changes                                                       | Target                |
| ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | --------------------- |
| A KPI, an aggregate, a chart, a sidebar badge, an element showing a lookup or rollup over the written table | unchanged while the write is unanswered; read again after the answer | ≤ the answer + 300 ms |
| All such elements concerned by one write                                                                    | read again together, in one `POST /api/reads`                        | one request per write |
| An element bound to a webhook whose answer named what it read (`X-Sovrium-Read-Set`)                        | read again after a write to one of those tables, not after any other | ≤ the answer + 300 ms |
| An element whose answer named nothing it read                                                               | read again after any write the page makes                            | ≤ the answer + 300 ms |
| An element reading only tables the write did not change                                                     | not read again                                                       | no request            |
| The document                                                                                                | never loaded again                                                   | 0 document loads      |

**Never optimistic.** A figure is never computed in the browser: under row rules and filters it would be wrong. It stays as it was until the server has answered, then shows the server's figure.

**What "reads" means.** An element reads the tables its data comes from, and also the tables behind a lookup or a rollup it shows: a list of companies showing the total of their deals reads `deals` too.

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                       | Status |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-WRITE-REFRESH-DERIVED-001        | A total and a chart over deals keep their figures while an amount edit is unanswered, then the total shows the new figure after the answer, both read again in one batched read | ✅     |
| APP-PAGES-WRITE-REFRESH-DERIVED-002        | A sidebar badge counting deals shows the new count after a deal is created from the page, with no document loaded                                                               | ✅     |
| APP-PAGES-WRITE-REFRESH-DERIVED-003        | A count of notes is not read again after a deal is edited                                                                                                                       | ✅     |
| APP-PAGES-WRITE-REFRESH-DERIVED-004        | A list of companies showing the total of their deals shows the new total after a deal amount is edited                                                                          | ✅     |
| APP-PAGES-WRITE-REFRESH-DERIVED-005        | A figure fed by a webhook that reads deals is read again after a deal is edited, and not after a note is added                                                                  | ✅     |
| APP-PAGES-WRITE-REFRESH-DERIVED-006        | A figure fed by a webhook whose answer names nothing it read is read again after a note is added                                                                                | ✅     |
| APP-PAGES-WRITE-REFRESH-DERIVED-007        | Deleting a deal keeps the total while the delete is unanswered, then shows the new total after the answer, the figures read again in exactly one batched read                   | ✅     |
| APP-PAGES-WRITE-REFRESH-DERIVED-008        | A comment count beside a thread on the same page reads one more once a comment posted in the thread is answered, and not before, with no page reloaded                          | ✅     |
| APP-PAGES-WRITE-REFRESH-DERIVED-009        | A comment count beside a thread on the same page reads one fewer once a comment deleted in the thread is answered, and not before, with no page reloaded                        | ✅     |
| APP-PAGES-WRITE-REFRESH-DERIVED-010        | Two counts of a record beside its thread both move once a post is answered, from the answer or one shared batched read                                                          | ✅     |
| APP-PAGES-WRITE-REFRESH-DERIVED-011        | Two counts beside a thread read the server's figure once a post is answered, a comment written elsewhere meanwhile included                                                     | ✅     |
| APP-PAGES-WRITE-REFRESH-DERIVED-REGRESSION | A pipeline dashboard: every figure that a write concerns is read again once, together, after the answer, and no other figure is read                                            | ✅     |

### A comment count follows its thread (`-008`, `-009`)

A comment count is a figure like any other: the server draws it, and a post or a delete in a thread on the same page concerns it when both name the same record. It moves once the server has answered, never by a guess in the browser, and the page is not reloaded. Each criterion boots its own order page, a separate app from the pipeline dashboard; the regression replays them as one reboot step.

### Unit contracts (E2E cannot reach them)

- **The batch** (`apply-write.test.ts`): the derived queries concerned by one receipt are re-read in one batched read; a query reading only unwritten tables is left alone; a query with no known read set is always included.
- **Reads of lookups and rollups**: an element's declared reads include the source tables of every lookup and rollup field it shows (`planned-query.test.ts`).

### Implementation References

- **Client**: `src/presentation/islands/runtime/apply-write.ts` and `planned-query.ts`; `runtime/batched-read.ts` (the batch), `kpi/use-kpi-aggregate.ts`, `kpi/use-kpi-system-value.ts`, the chart hooks under `chart/`, `navigation/sidebar-badge-island.tsx`, `runtime/system-envelope-query.ts`
- **Decision**: DEC-1667; DEC-1665 (the receipt and the read set); ADR-068 D4 to D6
- **Pattern**: `docs/architecture/patterns/write-refresh-contract.md`
- **E2E Spec**: `specs/pages/data-loading/write-refresh/derived-figures.spec.ts`

---

## Coverage Summary

| User Story                                          | Title                                                               | Spec Count            | Status   |
| --------------------------------------------------- | ------------------------------------------------------------------- | --------------------- | -------- |
| US-PAGES-DATA-LOADING-WRITE-REFRESH-DERIVED-FIGURES | Counts, charts and badges show a write once the server has answered | 11                    | Complete |
| **Total**                                           |                                                                     | **11 + 1 regression** |          |
