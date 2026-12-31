# Interaction Reads

> **Feature Area**: Pages - Data Loading
> **Schema**: none (no configuration: what an element shows while it reads, and what it reads ahead, are the engine's, ADR-069)
> **API Routes**: `GET /api/tables/:tableId/records` and `POST /api/reads`, unchanged
> **E2E Specs**: `specs/pages/data-loading/interaction-reads.spec.ts`
> **Decision**: DEC-1669; DEC-1638 (the read-ahead policy it reuses); ADR-067, ADR-068
> **Status**: `[x]` Complete

## Overview

A data element reads again each time the person narrows it: a filter pressed, a term typed in a picker, a page turned. On a slow connection, a filter that was taken must not look like a filter that was ignored, and a page turn should not wait a full round trip.

Every element says that it is reading, without throwing away what it shows, and reads the next page while the person is still looking at the current one.

### What others do

- **Airtable** keeps the records of a view on screen while a filter is applied and shows a thin loading bar above the grid.
- **Linear** and **Notion** keep the list in place while a new query answers and never draw a skeleton after the first one.
- **TanStack Query**, which Sovrium's islands use, keeps the previous answer while a new key loads (`placeholderData`) and prefetches the next page of a paged list as a documented pattern.

## US-PAGES-DATA-LOADING-INTERACTION-READS: Narrowing or paging an element keeps it readable and says it is reading

**As a** developer whose pages show records in grids, boards, galleries, calendars and pickers,
**I want to** have every element keep what it shows while it reads again for a filter, a search or a page, say clearly that it is reading, and read the next page ahead,
**so that** the person using my app never faces a blank or jumping element, always knows her action was taken, and turns pages at once, without my config saying any of it.

### How It Works

**What stays on screen.** Once an element has drawn its first rows, a read started by an interaction (a filter from a control or a filter bar, a sort, a page turn, a page size, a term typed in a picker, a calendar period) leaves the current rows, cards or events on screen until the new answer replaces them. No skeleton and no empty state is drawn in between, and an answer for an interaction a newer one replaced is never drawn. The skeleton is the first load only.

**Saying that it is reading.**

| Element                                        | While the read is on its way                                                                                                        |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Grid, list, board, gallery, calendar, timeline | the element carries `aria-busy="true"` at once; after 100 ms a thin bar shows at its top (`role="progressbar"`, named « Updating ») |
| Record picker                                  | its list carries `aria-busy="true"`, and the word « Searching… » shows under the suggestions it keeps                               |

Both go when the answer is drawn or the read fails. A shape and a name, never a colour alone; nothing is announced, because the result is where the person is looking. « Updating » is the engine word `read.updating` (« Mise à jour » in French), overridable like every engine word.

**A replaced read is given up.** A read an interaction started is given up in the browser as soon as a later interaction replaces it, whatever element sent it: a view, a figure, a chart, a picker, a drawer. One interaction, one read on its way; the read ahead is the one exception (`US-INFRASTRUCTURE-SERVER-CAPACITY-ABANDONED-READS`). On the server, a read given up stops as an abandoned read does (DEC-1778 D).

**No wait before a sort or a filter.** A sort, a filter from a control, a page turn and a page size send their read at once. Only typed search terms wait, as the search box decides.

**The next page, read ahead.** When the pager of a paged element (the grid's, the gallery's) comes into view, the next page at the current filter, sort and size is read once and kept, so turning to it draws at once with no request. One page ahead only; after a turn, the following page is read when the pager is in view again; nothing is read past the last page. An infinite list asks for its next page when its end marker comes into view, one page per scroll; it reads nothing ahead (DEC-1669, amended).

**When nothing is read ahead.** When the browser asks to save data, on a 2g connection, and in the server's low-data mode, the same rule as the navigation's prefetch. A page read ahead is an ordinary read: judged under the reader's permissions, counted in her read budget, dropped silently if it fails.

**How it is checked.** A read the test holds unanswered by a route is the window in which only what the element had before can be on screen; the read ahead is checked by counting the requests for the next page, never by a clock.

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                                                                                                         | Status |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-INTERACTION-READS-001        | While a grid reads again for a filter, its rows stay on screen, no skeleton is drawn, and it is marked busy with a progress bar named Updating                                                    | ✅     |
| APP-PAGES-INTERACTION-READS-002        | While a board reads again for a filter, its cards stay in their columns, no loading state is drawn, and it is marked busy with a progress bar named Updating                                      | ✅     |
| APP-PAGES-INTERACTION-READS-003        | While a gallery reads again for a filter, its cards stay on screen, no loading state is drawn, and it is marked busy with a progress bar named Updating                                           | ✅     |
| APP-PAGES-INTERACTION-READS-004        | While a calendar reads again for a filter, its events stay on their days, no loading state is drawn, and it is marked busy with a progress bar named Updating                                     | ✅     |
| APP-PAGES-INTERACTION-READS-005        | While a record picker searches for a new term, the suggestions it shows stay listed under the word Searching…, and the list is marked busy                                                        | ✅     |
| APP-PAGES-INTERACTION-READS-006        | Once a grid’s pager comes into view, its next page is read exactly once, and turning to it sends no request                                                                                       | ✅     |
| APP-PAGES-INTERACTION-READS-007        | When the browser asks to save data, nothing is read ahead, and turning the page reads it then                                                                                                     | ✅     |
| APP-PAGES-INTERACTION-READS-008        | While a list reads again for a filter, its items stay on screen, no loading state is drawn, and it is marked busy with a progress bar named Updating                                              | ✅     |
| APP-PAGES-INTERACTION-READS-009        | While a timeline reads again for a filter, its bars stay on their days, no loading state is drawn, and it is marked busy with a progress bar named Updating                                       | ✅     |
| APP-PAGES-INTERACTION-READS-010        | On a grid, a board, a gallery, a calendar, a list and a timeline, pressing a second region while the first one is read gives up the first read in the browser and ends on the deals of the second | ✅     |
| APP-PAGES-INTERACTION-READS-011        | On a page of figures, pressing a second region while the first one is read gives up the first read of the count and of the chart in the browser, and the count ends on the deals of the second    | ✅     |
| APP-PAGES-INTERACTION-READS-REGRESSION | A reader filters every view of the harbour office, searches a picker and pages the ledger without a blank screen or a wasted read                                                                 | ✅     |

### Not in this story

- **How long a typed search waits** before its read, and which search a table uses: one fixed search delay, with no key to set it.
- **A write's effect on the elements beside it**: the write-refresh stories (DEC-1667).
- **The low-data mode and the 2g case of the read ahead**, which no browser emulates reliably, are held by the read-ahead policy's unit test, as for the navigation's prefetch.

### Implementation References

- **Client**: `src/presentation/islands/hooks/use-records-query.ts`, `data-table/use-data-table-query.ts`, `hooks/use-infinite-sentinel.ts`, `parts/use-candidate-search.ts`, `parts/crud-form/record-picker-chrome.tsx`, the record hooks of `kanban/`, `gallery/`, `calendar/` and `list/`, and the grid's pager `data-table/pagination/pagination-controls.tsx`; the read-ahead policy `navigation/spa-nav-prefetch.ts` (`shouldPrefetch`)
- **Decision**: DEC-1669; DEC-1778 D (a replaced read is given up)
- **E2E Spec**: `specs/pages/data-loading/interaction-reads.spec.ts`

---

## Coverage Summary

| User Story                              | Title                                                                   | Spec Count            | Status   |
| --------------------------------------- | ----------------------------------------------------------------------- | --------------------- | -------- |
| US-PAGES-DATA-LOADING-INTERACTION-READS | Narrowing or paging an element keeps it readable and says it is reading | 11                    | Complete |
| **Total**                               |                                                                         | **11 + 1 regression** |          |
