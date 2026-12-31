# Write Refresh: Row Lists

> **Feature Area**: Pages - Data Loading
> **Schema**: none (no configuration: what changes and when is the engine's, ADR-069); the receipt it reads is `src/domain/models/api/write-receipt.ts`
> **API Routes**: the record writes under `/api/tables/` (their answers carry the receipt of US-PAGES-DATA-LOADING-WRITE-REFRESH)
> **E2E Specs**: `specs/pages/data-loading/write-refresh/row-lists.spec.ts`
> **Decision**: DEC-1667 (points 1 to 4, 6, 12, and amendment 2, points 1, 2 and 4); DEC-1665; DEC-1761 (amendment A3: a board's badges and the reader's own writes); ADR-068
> **Status**: `[~]` Partial — every criterion but 016 is implemented

## Overview

A page often shows one table in several elements: a grid to edit in, a list of the latest records, a board by status, a calendar by date, a gallery of cards, a picker in a form.

This story is the part of the write-refresh contract that concerns elements showing **rows**. An edit or a delete changes every one of them at once, before the server answers, because the browser already holds those rows. A create shows at once only where it was started, and reaches the other lists once the server has said where it belongs.

### What others do

- **Supabase** apps (with a client query cache) update a row optimistically through the cache, and every component reading that cache entry redraws; a component with a different query does not.
- **Airtable** changes a record in every view of the interface at once and shows a created record that the view's filter hides with a notice instead of dropping it silently.
- **Linear** applies every change locally first and lets the server confirm it; a refused change is reverted.

## US-PAGES-DATA-LOADING-WRITE-REFRESH-ROW-LISTS: Every list showing a record changes with it, at once

**As a** developer whose page shows a table in a grid, a list, a board, a calendar and a gallery,
**I want to** have an edit or a delete made in one of them show in all of them before the server has answered, and a create show where it was started,
**so that** the person editing sees one consistent page, without a reload and without my config listing what to refresh.

### How It Works

**Concerned elements and their target** (the write-refresh contract, `docs/architecture/patterns/write-refresh-contract.md`):

| Concerned element                                                                                                     | How it changes                                                                      | Target                  |
| --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ----------------------- |
| The touched row, card or event                                                                                        | drawn with the new value, marked as saving                                          | ≤ 50 ms after the input |
| Every other row list holding the record (grid, list, board, gallery, calendar, record picker), on an edit or a delete | patched by the record's id in the same frame; a card or event changes column or day | ≤ 50 ms after the input |
| The element that started a create                                                                                     | a saving record where the create was started                                        | ≤ 50 ms after the input |
| Every other row list, on a create                                                                                     | read again after the answer, once per table                                         | ≤ the answer + 300 ms   |
| The document                                                                                                          | never loaded again                                                                  | 0 document loads        |

**Saving.** A row, card or event whose write is not answered yet carries `aria-busy="true"` and shows the word « Saving… »: a word, never only a colour. Nothing is announced when the write succeeds.

**After the answer.** A saved create replaces the saving record with the saved one, at the place the list's sort gives it. When the list that opened the create does not show the saved record (its filter excludes it), the record leaves that list and a notice says « Saved. This list does not show it. ». A grid whose declared filter leaves one value possible for a field gives that value to the record typed in it (DEC-2145), so that record stays. The notice is for the other cases: a filter by a list of values, a range or an exclusion, or a value the person typed herself.

**After an edit's answer.** Every list holding the record takes the saved record from the answer, whole: a field the server computes (a formula, a lookup, a rollup, the last-changed time) shows its new value with no read, and a relationship shows the record it now points to by its display field, never by its key. A list whose filter, sort or search uses a field the edit changed is read again once, so the record moves to its new place or leaves; the element where the edit was made says « Saved. This list does not show it. » when it leaves there. A record the writer can no longer read after her edit (she handed it to someone else, under a rule showing her only her own) leaves every list on the answer, with the same notice, and nothing is read. An edit that changes nothing a list filters, sorts or searches by costs no read at all.

**A board's column badges.** A badge is the server's count of its column (DEC-1761), so the reader's own write moves it as it moves the card: a delete lowers the card's column by one, and a status edit moves one from the old column to the new, before the answer and with no read, because the browser knows which column the card stood in. A create shows no card on the board before the answer, so its count moves with the answer, never before. After the answer every badge equals the database's count, and a refused write puts the badges back with the card ([refused writes](./refused-writes.md)).

**The record drawer** is a row element like the others: an edit in the grid beside an open drawer shows in the drawer at once, and a write made from the drawer shows in the grid beside it.

**The first write.** The page fetches what it needs to write the first time a person puts the focus in a control that can write, so the first edit is as fast as the next.

**Writes from every element, whatever the live connection does.** A calendar event dragged to another day, a timeline bar resized, a gallery card's own toggle and a spreadsheet change are writes like a grid edit: each one names itself and the other elements reading the table take the change from its answer. They never wait for the server to echo the change back over the page's live connection, so they show it even when that connection is down.

**Scroll and focus.** The page's scroll position, each list's own scroll position and the focused element are kept through every refresh (the spec checks the page's scroll and the focus).

**How the targets are checked.** "≤ 50 ms after the input" is checked as "drawn while the server's answer is held back": a page that waits for the server cannot pass, however fast the server. "≤ the answer + 300 ms" is checked as "not changed while the answer is held, changed after it, in one read per table". The clock figures themselves are reported by `bun run perf:check --timed`.

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                                              | Status |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-WRITE-REFRESH-ROWS-001        | While a grid edit is unanswered, the edited cell shows the new value marked as saving and the list beside the grid shows it too, the save carries a mutation id, and no document is loaded                             | ✅     |
| APP-PAGES-WRITE-REFRESH-ROWS-002        | While a status edit in the grid is unanswered, the record's card moves to its new column on the board beside the grid                                                                                                  | ✅     |
| APP-PAGES-WRITE-REFRESH-ROWS-003        | While a date edit in the grid is unanswered, the record's event moves to its new day on the calendar beside the grid                                                                                                   | ✅     |
| APP-PAGES-WRITE-REFRESH-ROWS-004        | While a rename in the grid is unanswered, the gallery card and the record picker's choice show the new name                                                                                                            | ✅     |
| APP-PAGES-WRITE-REFRESH-ROWS-005        | While a delete from the grid is unanswered, the record leaves the grid, the list and the board, and it stays gone after the answer with no document loaded                                                             | ✅     |
| APP-PAGES-WRITE-REFRESH-ROWS-006        | A record created in the grid's new row shows in that grid marked as saving and in no other list while unanswered, then the list beside the grid shows it after the answer                                              | ✅     |
| APP-PAGES-WRITE-REFRESH-ROWS-007        | A created record that the grid's filter does not show leaves the grid after the answer, with a notice that it was saved                                                                                                | ✅     |
| APP-PAGES-WRITE-REFRESH-ROWS-008        | After an edit is saved, the page's scroll and the focused cell are both kept                                                                                                                                           | ✅     |
| APP-PAGES-WRITE-REFRESH-ROWS-009        | A record created by clicking a calendar day shows on that day while unanswered and in the list beside the calendar after the answer                                                                                    | ✅     |
| APP-PAGES-WRITE-REFRESH-ROWS-010        | An edit that takes a record out of a filtered grid and list removes it from both after the answer, with a notice in the grid that it was saved                                                                         | ✅     |
| APP-PAGES-WRITE-REFRESH-ROWS-011        | After an edit, the grid shows the field the server computed from the saved record, with no list read again                                                                                                             | ✅     |
| APP-PAGES-WRITE-REFRESH-ROWS-012        | An edit of the field a list is sorted by moves the record to its new place in that list after the answer                                                                                                               | ✅     |
| APP-PAGES-WRITE-REFRESH-ROWS-013        | A record its writer hands to someone else under a rule showing her only her own leaves her grid and list after the answer, with a notice                                                                               | ✅     |
| APP-PAGES-WRITE-REFRESH-ROWS-014        | An edit in the grid shows in the record drawer open on that record beside it, before the answer                                                                                                                        | ✅     |
| APP-PAGES-WRITE-REFRESH-ROWS-015        | A write from the record drawer footer shows in the grid beside the drawer, with no document loaded                                                                                                                     | ✅     |
| APP-PAGES-WRITE-REFRESH-ROWS-016        | Putting the focus in an editable cell fetches the page write runtime before any write is made                                                                                                                          | ⏳     |
| APP-PAGES-WRITE-REFRESH-ROWS-017        | After a relationship cell edit, the grid names the chosen record by its display field from the answer, with no read, and the same after a reload                                                                       | ✅     |
| APP-PAGES-WRITE-REFRESH-ROWS-018        | An event dragged to another day on the calendar shows in the count beside it from the write's own answer, with the live connection silent and no document loaded                                                       | ✅     |
| APP-PAGES-WRITE-REFRESH-ROWS-019        | A timeline bar resized to a new end shows in the count beside it from the write's own answer, with the live connection silent and no document loaded                                                                   | ✅     |
| APP-PAGES-WRITE-REFRESH-ROWS-020        | A gallery card the reader adds to her shortlist shows in the shortlist count beside the gallery from the write's own answer, with the live connection silent and no document loaded                                    | ✅     |
| APP-PAGES-WRITE-REFRESH-ROWS-021        | A sheet added to a spreadsheet shows in the grid of the same records beside it from the write's own answer, with the live connection silent and no document loaded                                                     | ✅     |
| APP-PAGES-WRITE-REFRESH-ROWS-022        | The reader’s own delete lowers the badge of the deleted card’s board column by one as the card leaves, before the answer; after it the badge equals the database count, with no list read again and no document loaded | ✅     |
| APP-PAGES-WRITE-REFRESH-ROWS-023        | While the reader’s own status edit is unanswered, the card stands in its new column and both column badges count it there; after the answer both equal the database counts                                             | ✅     |
| APP-PAGES-WRITE-REFRESH-ROWS-024        | The reader’s own create leaves the board and its badges as they were while unanswered; after the answer its column shows the card and its badge equals the database count                                              | ✅     |
| APP-PAGES-WRITE-REFRESH-ROWS-025        | The reader’s own edit that takes a card off a filtered board removes the card after the answer and lowers its column badge to the database count                                                                       | ✅     |
| APP-PAGES-WRITE-REFRESH-ROWS-REGRESSION | A morning at a joinery's order desk: every edit, delete and create in one element shows in every list of the page, at once where it can, with no document loaded                                                       | ✅     |

### Unit contracts (E2E cannot reach them)

- **Every island query says what it reads** (`planned-query.test.ts`): every query an island makes goes through the planned-query wrapper and declares `meta.reads` (lookup and rollup source tables included) and `meta.class` (`rows` or `derived`); a source scan of the island tree finds no other `useQuery`, `useInfiniteQuery` or `useQueries` call.
- **The patch** (`apply-write.test.ts`): an edit patches every cached row list holding the id and no other; a delete removes it from each; a create inserts a pending row only into the opener's cache; a receipt naming a table without ids marks every row list of that table for one re-read.
- **The echo**: a change event carrying the page's own mutation id causes no re-read.

### Implementation References

- **Client**: `src/presentation/islands/runtime/apply-write.ts` (the entry point and the snapshots) and `planned-query.ts` (the wrapper); `runtime/query-client.ts`, `runtime/batched-read.ts`, `runtime/event-bus.ts`, `deleted-row-refresh.ts`, `hooks/use-realtime-reconciliation.ts`, `data-table/use-row-save-queue.ts`, `kanban/build-drag-handler.ts`, `calendar/calendar-create-modal.tsx`, `calendar/calendar-handlers.ts`, `timeline/use-timeline-resize.ts`, `gallery/gallery-card-control.tsx`, `sheet/sheet-client.ts`, the record hooks of `list/`, `kanban/`, `gallery/`, `calendar/`, `parts/record-picker/`
- **Decision**: DEC-1667; DEC-1665 (the receipt); ADR-068 D4 to D6
- **Pattern**: `docs/architecture/patterns/write-refresh-contract.md`
- **E2E Spec**: `specs/pages/data-loading/write-refresh/row-lists.spec.ts`

---

## Coverage Summary

| User Story                                    | Title                                                | Spec Count            | Status  |
| --------------------------------------------- | ---------------------------------------------------- | --------------------- | ------- |
| US-PAGES-DATA-LOADING-WRITE-REFRESH-ROW-LISTS | Every list showing a record changes with it, at once | 25                    | Partial |
| **Total**                                     |                                                      | **25 + 1 regression** |         |
