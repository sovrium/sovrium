# Write Refresh: Refused Writes

> **Feature Area**: Pages - Data Loading
> **Schema**: none (no configuration, ADR-069); the engine words are in `src/domain/models/app/languages/interpreter-ui-strings.ts` (`write.*`, overridable under `sovrium.write.*`)
> **API Routes**: the record writes under `/api/tables/`
> **E2E Specs**: `specs/pages/data-loading/write-refresh/refused-writes.spec.ts`
> **Decision**: DEC-1667 (points 5 and 6); DEC-1761 (amendment A3, point 3); DEC-1775 (point 4, the busy write); ADR-068
> **Status**: `[x]` Complete

## Overview

A page that changes before the server answers has to be able to change back. When the server refuses a write (a value it does not accept, a record that is gone, a conflict, an error) or never answers (the connection dropped), every element the page changed must show again exactly what it showed before, a record that was being created must disappear, and the person must be told why, in words, at the place they acted.

### What others do

- **Linear** reverts a refused change locally and shows a toast; the typed text of an issue is kept.
- **Airtable** reverts a cell and shows the reason beside it when a value is refused.
- **Notion** keeps an offline edit and says it is not synced; Sovrium has no offline queue, so it says the change was not saved.

## US-PAGES-DATA-LOADING-WRITE-REFRESH-REFUSED-WRITES: A refused write puts the page back as it was, and says why

**As a** developer whose page changes at once when someone edits, deletes or creates a record,
**I want to** have every change undone when the server refuses the write or does not answer, with the reason shown where the person acted,
**so that** the page never shows a value, a row or a card the database does not hold.

### How It Works

| Concerned element                            | When                | What happens                                                                          | Target                    |
| -------------------------------------------- | ------------------- | ------------------------------------------------------------------------------------- | ------------------------- |
| Every element the page changed for the write | the refusal arrives | shows its state from before the write; nothing is put back before the refusal arrives | ≤ 100 ms after the answer |
| A record being created                       | the refusal arrives | removed from the element that opened it; the typed values stay where they were typed  | ≤ 100 ms after the answer |
| A field the server names in its refusal      | the refusal arrives | the server's message beside the field or under the cell, marked `aria-invalid`        | at the answer             |
| Any other refusal                            | the refusal arrives | an alert (`role="alert"`) with the engine's words                                     | at the answer             |
| The document                                 | at any time         | never loaded again                                                                    | 0 document loads          |

**The words** (English and French ship; an app may override them under `sovrium.write.*`):

| Case                          | English                                                           | French                                                                                          |
| ----------------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| any refusal not covered below | Your change was not saved.                                        | Votre modification n'a pas été enregistrée.                                                     |
| the record is gone (`404`)    | This record is no longer available.                               | Cet enregistrement n'est plus disponible.                                                       |
| a conflict (`409`)            | Someone changed this record meanwhile. Your change was not saved. | Quelqu'un a modifié cet enregistrement entre-temps. Votre modification n'a pas été enregistrée. |
| no answer                     | Your change was not saved: the connection was lost.               | Votre modification n'a pas été enregistrée : la connexion a été perdue.                         |

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                                                                                            | Status |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-WRITE-REFRESH-ROLLBACK-001        | A grid edit refused for its value puts the saved value back in the grid and in the list beside it once the refusal arrives, and shows the server message under the cell              | ✅     |
| APP-PAGES-WRITE-REFRESH-ROLLBACK-002        | A grid edit refused because the record is gone puts every list back and says in an alert that the record is no longer available                                                      | ✅     |
| APP-PAGES-WRITE-REFRESH-ROLLBACK-003        | A refused delete brings the record back in the grid and the list at its place, and says in an alert that the change was not saved                                                    | ✅     |
| APP-PAGES-WRITE-REFRESH-ROLLBACK-004        | A refused create removes the saving row from the grid, keeps what was typed with the server message, and the list beside it never showed the record                                  | ✅     |
| APP-PAGES-WRITE-REFRESH-ROLLBACK-005        | A board card whose move is refused goes back to its column at its place, and an alert says the change was not saved                                                                  | ✅     |
| APP-PAGES-WRITE-REFRESH-ROLLBACK-006        | An edit whose connection drops puts every list back and says the connection was lost                                                                                                 | ✅     |
| APP-PAGES-WRITE-REFRESH-ROLLBACK-007        | A refused delete puts the card back in its board column at its place and the column badge back to what it read, after the badge had dropped with the card while the refusal was held | ✅     |
| APP-PAGES-WRITE-REFRESH-ROLLBACK-008        | A new record answered busy says it was not saved and how many seconds to wait, keeps what was typed where it was typed, and is not sent again by itself once the wait is over        | ✅     |
| APP-PAGES-WRITE-REFRESH-ROLLBACK-REGRESSION | An afternoon of refusals at the order desk: whatever the server refuses, every element shows again what it showed before, with the reason where the person acted                     | ✅     |

### Unit contracts (E2E cannot reach them)

- **The snapshot** (`apply-write.test.ts`): a snapshot is taken of every cache an optimistic change touches, restored on refusal and dropped on success; two writes in flight on one record restore in order, so the second refusal never restores the first write's value over a saved one.
- **The words** (`interpreter-ui-strings.test.ts`): every `write.*` key exists in English and French.

### Implementation References

- **Client**: `src/presentation/islands/runtime/apply-write.ts` (snapshots and rollback); `runtime/write-refusal.ts`, `runtime/refusal-message.ts`, `runtime/toast.ts`, `kanban/build-drag-handler.ts`, `data-table/use-row-save-queue.ts`, `data-table/island/conflict-toast.tsx`
- **Words**: `src/domain/models/app/languages/interpreter-ui-strings.ts`
- **Decision**: DEC-1667; ADR-068 D6
- **Pattern**: `docs/architecture/patterns/write-refresh-contract.md`
- **E2E Spec**: `specs/pages/data-loading/write-refresh/refused-writes.spec.ts`

---

## Coverage Summary

| User Story                                         | Title                                                      | Spec Count           | Status   |
| -------------------------------------------------- | ---------------------------------------------------------- | -------------------- | -------- |
| US-PAGES-DATA-LOADING-WRITE-REFRESH-REFUSED-WRITES | A refused write puts the page back as it was, and says why | 8                    | Complete |
| **Total**                                          |                                                            | **8 + 1 regression** |          |
