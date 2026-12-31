# Write Refresh: Record Forms

> **Feature Area**: Pages - Data Loading
> **Schema**: none (no configuration, ADR-069)
> **API Routes**: the record writes under `/api/tables/` (including `POST /api/tables/:table/records/:id/restore` for Undo); `POST /api/forms/:name/submissions`
> **E2E Specs**: `specs/pages/data-loading/write-refresh/record-forms.spec.ts`
> **Decision**: DEC-1667 (points 7 to 9, 11 and 12, and amendment 2, point 3); DEC-1665; ADR-068
> **Status**: `[~]` Partial — every criterion but 015 is implemented

## Overview

Saving a form is the most common write of a business app, so it has to be the fastest.

Every form and every record action refreshes the page in place: the save goes by script, every concerned element is refreshed through the same entry point as any other write, a move to another page of the app is an in-app navigation that starts on the answer, and a delete offers to undo it.

### What others do

- **Gmail** and **Linear** show a short « Undo » after a delete or an archive instead of asking for confirmation every time.
- **Airtable** interfaces save a record form in place and update every element of the interface.
- **Supabase** apps (a single-page app over a client cache) never reload the document after a save; a delete of the record being viewed sends the person back to the list.

## US-PAGES-DATA-LOADING-WRITE-REFRESH-RECORD-FORMS: Saving or deleting from a form changes the page in place

**As a** developer whose pages edit, create and delete records through forms, dialogs, questionnaires and record pickers,
**I want to** have every save change the page in place, a move to another page of the app happen at once without loading the document, and a delete offer an Undo,
**so that** my app feels immediate to the people using it, and my config needs no reload or refresh setting to get there.

### How It Works

| Write                                                                          | What the person sees                                                                                                 | Target                                   |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| The default edit form of a record page                                         | the save goes by script; the page's own text bound to the record (its heading) shows the saved value; the form stays | 0 document loads                         |
| A form whose success moves to another page of the app (`redirect`, `navigate`) | the destination is drawn in place, starting on the answer, never after a timer                                       | 0 document loads                         |
| A form in a dialog                                                             | the dialog closes, the record shows in the lists of the page, focus returns to the control that opened the dialog    | 0 document loads                         |
| A questionnaire, a public form, a record picker's « create »                   | the written record shows in the elements of the page that read its table                                             | 0 document loads                         |
| Deleting the record the page shows                                             | the previous page of the app when there is one, else the parent path, else home, drawn in place, with « Deleted. »   | 0 document loads, never a not-found page |
| Any delete                                                                     | « Deleted. » with an « Undo » button until it is dismissed; Undo restores the record in every list                   | the record back in each list             |

**Without JavaScript** the default edit form still posts natively and the server answers with a page; that is the path for a reader whose browser runs no script.

**Leaving right after a save.** A save sent by script is not lost when the person leaves the page before it is answered: a move inside the app keeps the tab running, while a document load (an address typed, a bookmark, a link out of the app) started while the save is still on its way can cancel it (`-015`).

**Undo** is offered wherever the record can be restored, which is every table, by whoever deleted it (restoring needs the same right as deleting). An erasure (the `permanent` or `purge` delete, which only an administrator can make through the API or the console) is never offered an Undo: it cannot be undone. A page's own delete actions always make a restorable delete.

**The Undo notice, for every person.** It has no timer: it stays until the person closes it (its close button, or Escape inside it), presses Undo, a later delete replaces it (one Undo notice at a time, the newest), or the page moves to another address. It is a polite status, so « Deleted. » is read once when it appears, and the focus stays where the person was. The notices sit in a landmark named « Notifications » that names its shortcut: Alt+T (Option+T on macOS) moves the focus to the newest notice, and Tab reaches its buttons from there. When a notice holding the focus closes, the focus goes back to where it was before, or to the page's main region when that place is gone; never to the page body. After Undo, « Restored. » closes on its own after 5 seconds.

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                                                                      | Status |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-WRITE-REFRESH-FORMS-001        | Saving the default edit form of a record page sends the save by script and the page heading shows the new name, with no document loaded                                                        | ✅     |
| APP-PAGES-WRITE-REFRESH-FORMS-002        | Without JavaScript, the default edit form of a record page still saves the record by a native post                                                                                             | ✅     |
| APP-PAGES-WRITE-REFRESH-FORMS-003        | A form whose success redirects to the new record page draws that page in place, with the new record and no document loaded                                                                     | ✅     |
| APP-PAGES-WRITE-REFRESH-FORMS-004        | A record created in a dialog form closes the dialog, shows in the list on the page and returns focus to the button that opened it, with no document loaded                                     | ✅     |
| APP-PAGES-WRITE-REFRESH-FORMS-005        | Deleting the record a page shows, from a page reached from its list, returns to that list in place with a deleted notice and the record gone, never a not-found page                           | ✅     |
| APP-PAGES-WRITE-REFRESH-FORMS-006        | Deleting the record a page shows when that page was opened directly moves in place to its parent path                                                                                          | ✅     |
| APP-PAGES-WRITE-REFRESH-FORMS-007        | A delete offers Undo, and Undo puts the record back in the list                                                                                                                                | ✅     |
| APP-PAGES-WRITE-REFRESH-FORMS-008        | A questionnaire whose form writes a table shows the sent answer in the list of that table on the page, with no document loaded                                                                 | ✅     |
| APP-PAGES-WRITE-REFRESH-FORMS-009        | Creating a client from a record picker in the grid links it and adds it to the clients list on the page                                                                                        | ✅     |
| APP-PAGES-WRITE-REFRESH-FORMS-010        | A visitor signing the public guestbook form sees the entry in the guestbook list on the page, with no document loaded                                                                          | ✅     |
| APP-PAGES-WRITE-REFRESH-FORMS-011        | On a record page whose app shell names its own main region, saving the edit form draws the heading taken from the record again in place, with no document loaded                               | ✅     |
| APP-PAGES-WRITE-REFRESH-FORMS-012        | The Undo notice of a delete stays until it is dismissed, Undo still restores the record after six and a half seconds, and the Restored notice then closes on its own                           | ✅     |
| APP-PAGES-WRITE-REFRESH-FORMS-013        | With the keyboard alone, a person deletes a record, reaches Undo with Alt+T and restores it, and the focus goes back where it was                                                              | ✅     |
| APP-PAGES-WRITE-REFRESH-FORMS-014        | The Undo notice is a polite status in a Notifications landmark that names its Alt+T shortcut, and a later delete replaces it                                                                   | ✅     |
| APP-PAGES-WRITE-REFRESH-FORMS-015        | A save the person leaves the page right after, by a document load, still reaches the record                                                                                                    | ⏳     |
| APP-PAGES-WRITE-REFRESH-FORMS-016        | A record form whose success moves on to the same page with another query always draws the page its address names, ten saves in a row, even when a read of the page left answers after the move | ✅     |
| APP-PAGES-WRITE-REFRESH-FORMS-017        | A form whose success redirects to its own page with a `#fragment` keeps the fragment in the address and scrolls to it, in place, with no document loaded                                       | ✅     |
| APP-PAGES-WRITE-REFRESH-FORMS-REGRESSION | A day at a joinery's project desk: every form saves in place, moves on at once and lets a delete be undone                                                                                     | ✅     |

### Unit contracts (E2E cannot reach them)

- **No timer before a move** (`submit-pipeline.test.ts`, `action-outcome.test.ts`): a success that moves on starts the navigation in the same task as the answer; no `setTimeout` stands between them.
- **Undo is never offered on an erasure** (`apply-write.test.ts`): a delete sent with `permanent` or `purge` shows « Deleted. » without Undo; no page action sends one.
- **Where a deleted page's record sends the person** (`deleted-record-destination.test.ts`): previous entry of this app when it is not the deleted record's page, else the parent path when it is a page of the app, else `/`.

### Implementation References

- **Client**: `src/presentation/islands/crud-form-island/submit-pipeline.ts`, `crud-form-island/create-update-form.tsx` (`postsNatively`), `parts/crud-delete-view.tsx`, `overlays/dialog-confirm-action.ts`, `questionnaire-island.tsx`, `parts/record-candidates.ts` (`createRelatedRecord`), `src/presentation/render/forms/form-runtime-submit.ts` and `form-runtime-script.ts`, `runtime/action-outcome.ts`, `runtime/success-exit.ts`; `runtime/apply-write.ts`
- **Server**: `src/presentation/api/runtime/content-partial.ts` (the destination's partial); the restore route `POST /api/tables/:table/records/:id/restore`
- **Words**: `write.deleted`, `write.undo`, `write.restored` in `src/domain/models/app/languages/interpreter-ui-strings.ts`
- **Decision**: DEC-1667; ADR-068 D7
- **Pattern**: `docs/architecture/patterns/write-refresh-contract.md`
- **E2E Spec**: `specs/pages/data-loading/write-refresh/record-forms.spec.ts`

---

## Coverage Summary

| User Story                                       | Title                                                    | Spec Count            | Status  |
| ------------------------------------------------ | -------------------------------------------------------- | --------------------- | ------- |
| US-PAGES-DATA-LOADING-WRITE-REFRESH-RECORD-FORMS | Saving or deleting from a form changes the page in place | 17                    | Partial |
| **Total**                                        |                                                          | **17 + 1 regression** |         |
