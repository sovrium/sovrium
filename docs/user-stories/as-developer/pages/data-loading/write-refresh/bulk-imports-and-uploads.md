# Write Refresh: Bulk Changes, Imports and Uploads

> **Feature Area**: Pages - Data Loading
> **Schema**: none (no configuration, ADR-069)
> **API Routes**: the bulk change, bulk delete, batch restore (Undo) and import writes under `/api/tables/` (specified by the records API stories); the upload routes the upload control posts to
> **E2E Specs**: `specs/pages/data-loading/write-refresh/bulk-imports-and-uploads.spec.ts`
> **Decision**: DEC-1667 (points 3, 6 and 7); ADR-068
> **Status**: `[x]` Complete

## Overview

Some writes change many records at once: a bulk change from a grid's selection, a bulk delete, a spreadsheet imported in chunks. The other elements of the page (a board, a list, a count) must show them too.

They follow the same contract as a single write: the records the browser already holds change at once, everything else is read again after the answer, and a bulk delete can be undone in one go.

### What others do

- **Airtable** applies a bulk edit or a paste to every view of the interface at once, and offers one undo for the whole operation.
- **Gmail** offers a single « Undo » after deleting a whole selection.
- **Notion** shows imported rows as they arrive, in every view of the database.

## US-PAGES-DATA-LOADING-WRITE-REFRESH-BULK-IMPORTS-AND-UPLOADS: A bulk change or an import shows in every element of the page

**As a** developer whose grid lets people change, delete or import many records at once,
**I want to** have those writes show in every element of the page that reads the table, with one Undo for a bulk delete,
**so that** a large change is as immediate and as safe as a single one, without a reload.

### How It Works

| Write                                | Concerned elements                             | How they change                                                                              | Target                  |
| ------------------------------------ | ---------------------------------------------- | -------------------------------------------------------------------------------------------- | ----------------------- |
| A bulk change of the selection       | every row list holding the selected records    | patched by id before the answer                                                              | ≤ 50 ms after the input |
|                                      | every count, chart or badge over the table     | read again once after the answer                                                             | ≤ the answer + 300 ms   |
| A bulk delete of the selection       | every row list holding them                    | removed before the answer; one « {count} records deleted. » with one Undo restoring them all | ≤ 50 ms after the input |
| An import (chunked)                  | every element reading the table                | read again after the import ends (the receipt names the table without ids past 100 records)  | ≤ the answer + 300 ms   |
| An upload through the upload control | every element reading a table the upload wrote | as any other write: read again after the answer, never a timer before a move                 | ≤ the answer + 300 ms   |
| The document                         | —                                              | never loaded again                                                                           | 0 document loads        |

**Whatever the live connection does.** A paste into the grid and an import are writes like any other: the other elements take the new records from the write's answer, never from the server echoing the change back over the page's live connection, so they show them even when that connection is down.

**Uploads.** An upload control that writes a record (an attachment field) follows the receipt like any other write; an upload into a bucket writes no table and refreshes nothing. Its move to another page after success has no timer (the same rule as an action: see the actions story). An E2E criterion for an upload into a record's attachment field is not written here: it needs a storage double per test, which the record attachment specs own.

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                     | Status |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-WRITE-REFRESH-IMPORTS-001        | A bulk change of the grid selection moves the selected cards on the board beside it while unanswered, and the count of delivered orders shows the new figure after the answer | ✅     |
| APP-PAGES-WRITE-REFRESH-IMPORTS-002        | A bulk delete of the grid selection removes the records from the list beside it while unanswered, and one Undo puts them all back                                             | ✅     |
| APP-PAGES-WRITE-REFRESH-IMPORTS-003        | A spreadsheet import shows the imported rows in the list beside the grid and the new count, with no document loaded                                                           | ✅     |
| APP-PAGES-WRITE-REFRESH-IMPORTS-004        | Rows pasted into the grid from a spreadsheet show in the list beside it and in the count from the write's own answer, with the live connection silent and no document loaded  | ✅     |
| APP-PAGES-WRITE-REFRESH-IMPORTS-005        | A spreadsheet import shows the imported rows in the list beside the grid and in the count from the write's own answer, with the live connection silent and no document loaded | ✅     |
| APP-PAGES-WRITE-REFRESH-IMPORTS-REGRESSION | A stocktake at the workshop: many orders changed, deleted and imported at once show everywhere on the page                                                                    | ✅     |

### Unit contracts (E2E cannot reach them)

- **One Undo for a bulk delete** (`apply-write.test.ts`): Undo after a bulk delete restores through the batch restore route in one request.
- **An import is one write for the page** (`use-import.test.ts`): the chunks of one import end in one `applyWrite`, not one per chunk.

### Implementation References

- **Client**: `src/presentation/islands/data-table/island/bulk-action-execute.ts`, `data-table/import-csv-dialog/use-import.ts`, `open-import-island.tsx`, `file-upload/file-upload-submit.ts`, `data-table/paste-preview/paste-records.ts`; `runtime/apply-write.ts`
- **Decision**: DEC-1667; ADR-068
- **Pattern**: `docs/architecture/patterns/write-refresh-contract.md`
- **E2E Spec**: `specs/pages/data-loading/write-refresh/bulk-imports-and-uploads.spec.ts`

---

## Coverage Summary

| User Story                                                   | Title                                                         | Spec Count           | Status   |
| ------------------------------------------------------------ | ------------------------------------------------------------- | -------------------- | -------- |
| US-PAGES-DATA-LOADING-WRITE-REFRESH-BULK-IMPORTS-AND-UPLOADS | A bulk change or an import shows in every element of the page | 5                    | Complete |
| **Total**                                                    |                                                               | **5 + 1 regression** |          |
