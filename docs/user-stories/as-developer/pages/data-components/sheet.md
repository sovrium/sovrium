# The Sheet

> **Feature Area**: Pages - Spreadsheet Component over a `sheet` Field
> **Schema**: `src/domain/models/app/tables/fields/field-types/advanced/sheet-field.ts` (the `sheet` field), `src/domain/models/app/tables/fields/field-types/advanced/sheet-field-document.ts` (the document), `src/domain/models/app/tables/fields/field-types/advanced/sheet-field-operations.ts` (the operations), `src/domain/models/app/pages/components/component-types/data/spreadsheet/fields.ts` (the `spreadsheet` component)
> **API Routes**: `POST /api/tables/:table/records/:id/sheets/:field/operations`
> **E2E Specs**: `specs/pages/data-components/sheet.spec.ts`
> **Decision**: DEC-1537 and its Amendments A1 to A5; DEC-1536 (the formula language; Amendment A6 for what a sheet's formula computes); ADR-063 (the island and the write protocol); ADR-062 (the formula language in the domain)
> **Status**: `[~]` Partial — APP-PAGES-SHEET-011 is not implemented yet

---

## Overview

A team that plans a budget, a payroll or a stock count works in a spreadsheet: a grid of free cells, any of which holds a value or a formula, on several sheets. A Sovrium table gives every column one type and puts a formula on a column; a sheet gives the free grid.

A table can hold a spreadsheet in a record. A `sheet` field holds the document, and a page's `spreadsheet` component edits it in place. The record keeps everything a record has: its permissions, its row rules, its history, its realtime updates. The cells are data: drawn as text, never as markup.

### What others do

| Product              | Model                                                                                  | What Sovrium takes                                                                             |
| -------------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Google Sheets, Excel | A file of sheets; every cell free; edits merged by the server, the last writer winning | The free grid, several sheets, the formula bar, rows, columns and cells moved with their cells |
| Airtable, Baserow    | Typed columns, a formula per column                                                    | Nothing for the sheet: a table keeps its typed columns                                         |
| Notion               | A database per page; no free grid                                                      | The document living inside a record of the app                                                 |
| Coda                 | Tables in a document, formulas over them                                               | One formula language for tables and sheets (DEC-1536)                                          |

### What other stories hold

- **Merge, freeze, group, hide, find and replace** (`-002`), **notes, images and drawings** (`-003`), **paste special and Markdown** (`-004`), **clean-up, goal seek and spelling** (`-005`), **Excel files and document copies** (`-006`), **a video in a cell** (`-007`), **another sheet document read in place** (`-008`), **sheet automation** (`-009`) and the formula stories (`-010` to `-014`) are their own stories.
- **Cell formats** (number formats, colours, fonts) come with the stories that draw them; this story writes values and formulas.

## US-PAGES-DATA-COMPONENTS-SHEET: A Sheet Field Edited by a Spreadsheet Component

**As a** developer building an app whose people plan budgets, payrolls or counts in a grid,
**I want to** give a table a `sheet` field holding a spreadsheet document and put a `spreadsheet` component on a record's page,
**so that** those people edit several sheets of free cells, values and formulas, in place, under the permissions, row rules and history of the record that holds them.

### Configuration

```yaml
tables:
  - id: 30
    name: budgets
    fields:
      - { id: 1, name: title, type: single-line-text, required: true }
      - id: 2
        name: workbook
        type: sheet
        maxCells: 50000 # the default; at most 200000
        maxBytes: 5242880 # the default (5 MB); at most 10485760
    permissions:
      read: [admin, member]
      update: [admin, member]
pages:
  - name: budget
    path: /budgets/:id
    components:
      - type: spreadsheet
        table: budgets
        record: $param.id
        field: workbook
```

### Behaviour

- **The document.** A `sheet` field holds a JSON document: a version, from 0, and its sheets in tab order, each with an id kept across renames, a name, a row and a column count, and its cells keyed by A1 address (`{ v: value, f: formula }`). A new record's document has one empty sheet, id `sheet1`, named `Sheet1`, of 1000 rows and 26 columns, at version 0.
- **One road for writes.** The document is written only by batches of operations sent to `POST /api/tables/{table}/records/{id}/sheets/{field}/operations` with the version they were made on: `setCells`, `clearRange`, `insertRows`, `deleteRows`, `moveRows`, `insertColumns`, `deleteColumns`, `moveColumns`, `insertCells`, `deleteCells`, `moveRange`, `addSheet`, `renameSheet`, `deleteSheet`. The records API reads the document and refuses a value for the field on create and update. A batch is applied whole or not at all; the answer gives the new version, whether it was rebased, and every cell it reached as stored after it.
- **Values are data.** A value written through the API is a value, even text beginning with `=`; a cell is a formula only when its operation says `formula`, or when a person types text beginning with `=` into the editor. A value is drawn as text, never as markup.
- **Concurrent edits.** A batch is computed outside any transaction, then stored only if the document is still at the version it read. On a newer version, a batch of `setCells` and `clearRange` whose cells nobody changed since is applied on top of it (rebased), at most three times; a batch touching a cell changed since, or holding any other operation, is refused with 409 and the current version, and nothing of it is stored.
- **Ceilings**, each refusing the whole batch with 400 and a code naming it: the field's `maxCells` (`sheet-max-cells`), its `maxBytes` (`sheet-max-bytes`), 200 sheets (`sheet-max-sheets`) and 5000 operations per batch (`sheet-max-operations`).
- **A batch's work is judged before any of it is done.** Its work is the number of operations that move cells (rows, columns, cells inserted, deleted or moved) times the cells the document holds plus the cells the batch writes; above 500,000 the batch is refused with `sheet-max-work`. A batch whose `setCells` write more cells than `maxCells`, a cell written twice counting twice, is refused with `sheet-max-cells`. Applying a batch copies the document once, so a batch at the ceiling on a full document applies in well under a second.
- **Nothing is pushed off the grid.** An operation that would push a cell holding something past row 1,048,576 or column XFD refuses the batch, naming the cell; empty rows and columns pushed past the edge go.
- **A broken document fails closed.** A stored value that does not read as a document is read as `null`, never as an empty sheet; a batch on it answers 500 and stores nothing, and the server logs the table, the record and the field; the page says `This sheet could not be opened.` and `Ask the app's administrator to check it.`
- **Where the document travels.** The records API's single read (once, under `fields`; the top-level copy of the fields leaves sheets out) and the account export carry the document; a list carries the summary recorded at the last batch, read without the document; a history entry other than a batch's carries `{ "version": n }`; an automation trigger payload, a webhook payload and a realtime update event carry the summary. The server's log of recent edits, used to decide a rebase, never leaves the server.
- **Other components.** A form naming a sheet field is refused at boot. A record editor leaves a sheet field out. A data table cell, a kanban card and a record detail show it as its sheets' names, one badge each, never a cell value and never an input.
- **Not in this story**: restoring a record version leaves a sheet as it is; seed files and imports refuse a sheet value; a duplicated record starts with an empty sheet.
- **Permissions are the field's.** A batch is a write of the field: the table's update permission, the field's write rule and the row rules apply. A reader without the field's read rule gets the record without it; the operations endpoint answers 404 for a record or a field the caller may not read, and for one she may read but not write, as a record update does.
- **Lists and history.** A list of records shows the field as a summary: the version, the cell count, the stored size, and each sheet's id, name and cell count; never a cell. Each batch writes one history entry holding, under the field's name in `changes.after`, its operations and the versions before and after (`fromVersion`, `toVersion`), never the whole document.

### The page (the DOM contract)

- The component is `[data-component-type="spreadsheet"]`.
- The grid is `role="grid"` named after the sheet it shows; its column headers are `role="columnheader"` (`A`, `B`, …), its row headers `role="rowheader"` (`1`, `2`, …), its cells `role="gridcell"` carrying `data-address` (`B2`).
- The sheets are `role="tab"` inside a `role="tablist"` named `Sheets`; a button named `Add sheet` adds one, named `Sheet2`, `Sheet3`, …; double-clicking a tab opens a textbox named `Sheet name`.
- Above the grid, a textbox named `Name box` shows the selected cell's address and a textbox named `Formula bar` its content: a formula as typed, otherwise the value.
- Typing on a selected cell edits it; `Enter` saves it and selects the cell below.
- A row header's context menu holds `Insert 1 row above`, `Insert 1 row below` and `Delete row`; a column header's holds `Insert 1 column left`, `Insert 1 column right` and `Delete column`.
- When the reader may not read the record or the field, the component says `This sheet is not available to you.` and, under it, `If you need it, ask the app's administrator for access.`, and shows no grid.
- When the stored document cannot be read, the component says `This sheet could not be opened.` and, under it, `Ask the app's administrator to check it.`, and shows no grid.
- Both sentences, and every word the grid draws, are in the page's language (`spreadsheet.*` interpreter strings).
- **Saving is said.** A status line beside the sheet tabs (`role="status"`) reads `Saving…` while a change is being saved and `Saved.` once it is; closing or leaving the page while a change is being saved asks first.
- **A reader who may not write** sees `You can view this sheet but not change it.` in that place, and her row and column headers are labels, not buttons.
- **A refused change** says why and what to do in the `role="alert"` line, which clears when the reader selects another cell or makes another change. While the document holds a formula, the header menus show their items disabled with the reason, and a tab cannot be renamed.
- **Every width.** The Name box (96 px), the Formula bar (the rest of its line) and the rename box (144 px) are drawn whole at any width; on a phone a writer selects a cell by tapping it and types its content in the Formula bar; a header menu stays inside the window.
- **Text keeps its direction** (`dir="auto"` on cell text, the cell editor, the Formula bar, the tabs and the server's table), and a number is right-aligned in figures of one width.
- **Before the editor mounts**, the server draws at most the first 30 rows and 26 columns of the first sheet, in a scrolling box the size of the grid, and says so when the sheet holds more; the component keeps its size when the editor mounts.
- **Only a writer edits.** The editable formula bar, `Add sheet`, the header menus and typing into a cell exist only when the reader may write the field; a reader who may only read sees the grid and a formula bar she cannot edit, and typing sends nothing.
- **The page carries what she may read, and no more.** The island's props hold the served document only for a reader of the field; no cell value is in any `data-*` attribute or JSON script beyond it; the page is answered with a private `Cache-Control`, never from a cache shared between readers.
- **The client writes one way.** It writes only through the operations endpoint, never through a record write. It applies a batch with the same module as the server and the same work ceiling, refusing locally a batch the server would refuse, so the tab never holds work the server would not take. On a 409 to a batch of `setCells` and `clearRange` only, it sends the same batch on the same version again after a random wait of 50 to 250 ms, up to five times, before reloading and replaying.

### Acceptance Criteria

The criteria marked **(formula)** compute formulas. The rest of what a sheet's formula computes, its error values, circles, other sheets, ceilings and what it may read, is the sub-story [`sheet/formulas.md`](./sheet/formulas.md) (APP-PAGES-SHEET-050 to -054).

| Spec ID                    | Criterion                                                                                                                                                                                                                                                         | Status |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-SHEET-001        | A spreadsheet component whose field is not a sheet field of its table, or whose table is not declared, is refused at boot naming the field or the table, and the same page bound to a sheet field boots                                                           | ✅     |
| APP-PAGES-SHEET-002        | A new record's sheet field reads back as a document of one empty sheet named Sheet1, of 1000 rows and 26 columns, at version 0                                                                                                                                    | ✅     |
| APP-PAGES-SHEET-003        | A batch writing values into two sheets, one of them added by the batch, is stored whole at version 1, and the record reads back each value with its type                                                                                                          | ✅     |
| APP-PAGES-SHEET-004        | A value written through the API is stored as a value even when its text begins with =, and only a cell the batch marks as a formula holds a formula                                                                                                               | ✅     |
| APP-PAGES-SHEET-005        | The records API refuses a sheet field value on create and on update, naming the field, and the document stays as it was                                                                                                                                           | ✅     |
| APP-PAGES-SHEET-006        | Rows inserted, deleted and moved carry their cells with them                                                                                                                                                                                                      | ✅     |
| APP-PAGES-SHEET-007        | Columns inserted, deleted and moved carry their cells with them                                                                                                                                                                                                   | ✅     |
| APP-PAGES-SHEET-008        | Cells inserted with a shift down, cells deleted with a shift left and a range moved carry the other cells as the shift says                                                                                                                                       | ✅     |
| APP-PAGES-SHEET-009        | A sheet renamed and a sheet deleted leave the other sheets' cells in place, and deleting the last sheet of a document is refused, leaving it as it was                                                                                                            | ✅     |
| APP-PAGES-SHEET-010        | A formula cell stores the value computed when the batch is saved, and a later batch changing a cell it reads recomputes it and every formula that reads it, the answer carrying each                                                                              | ✅     |
| APP-PAGES-SHEET-011        | A row inserted above a cell a formula reads rewrites the formula to read that cell where it moved, and deleting the row it reads turns the reference into #REF!                                                                                                   | ⏳     |
| APP-PAGES-SHEET-012        | A content batch made on an older version whose cells nobody changed since is rebased on the newer version, answered as rebased, and both edits are kept                                                                                                           | ✅     |
| APP-PAGES-SHEET-013        | A content batch made on an older version that touches a cell changed since is refused with 409 and the current version, and nothing of it is stored                                                                                                               | ✅     |
| APP-PAGES-SHEET-014        | A structural batch made on an older version is refused with 409 and the current version, even when no cell it moves has changed, and nothing of it is stored                                                                                                      | ✅     |
| APP-PAGES-SHEET-015        | Two batches sent at the same moment from the same version, as by two people editing different cells, are both stored: one is answered as rebased, the version moves by two, and no edit is lost                                                                   | ✅     |
| APP-PAGES-SHEET-016        | A batch that would take the document over its field's maxCells is refused whole with sheet-max-cells, and nothing of it is stored                                                                                                                                 | ✅     |
| APP-PAGES-SHEET-017        | A batch that would make the stored document heavier than its field's maxBytes is refused whole with sheet-max-bytes, and nothing of it is stored                                                                                                                  | ✅     |
| APP-PAGES-SHEET-018        | A batch of more than 5000 operations and a batch that would make the document hold more than 200 sheets are refused whole, each naming its ceiling                                                                                                                | ✅     |
| APP-PAGES-SHEET-019        | A list of records shows a sheet field as its summary, the version, the cell counts and the sheet names, and never a cell's value                                                                                                                                  | ✅     |
| APP-PAGES-SHEET-020        | Each batch writes one history entry holding its operations and the versions before and after, never the whole document                                                                                                                                            | ✅     |
| APP-PAGES-SHEET-021        | A reader who may not read the sheet field gets the record without it, no summary in the list, 404 from the operations endpoint, and no cell value in any answer or on the page                                                                                    | ✅     |
| APP-PAGES-SHEET-022        | A reader who may read the sheet field but not write it gets 404 from the operations endpoint, and nothing of the batch is stored                                                                                                                                  | ✅     |
| APP-PAGES-SHEET-023        | Operations on a record that does not exist, on a field that is not a sheet field and on a field the table does not declare are answered 404 alike, and a visitor who is not signed in gets 401                                                                    | ✅     |
| APP-PAGES-SHEET-024        | Cell text is drawn as text, never as markup: a cell holding an image tag shows the tag's characters, and no element or script from it reaches the page                                                                                                            | ✅     |
| APP-PAGES-SHEET-025        | The page shows the record's sheet as a grid with its sheet tabs, its column and row headers and each value in its cell, and a tab shows its own sheet                                                                                                             | ✅     |
| APP-PAGES-SHEET-026        | Typing into a selected cell and pressing Enter saves the value to the record, the formula bar shows the selected cell's content, and the value is there after a reload                                                                                            | ✅     |
| APP-PAGES-SHEET-027        | Typing text beginning with = into a cell saves a formula, shown as typed until the server answers with its value, and typing into a cell it reads redraws it                                                                                                      | ✅     |
| APP-PAGES-SHEET-028        | Inserting a row above from a row header's menu and deleting a column from a column header's menu move the cells on the page and in the record                                                                                                                     | ✅     |
| APP-PAGES-SHEET-029        | Adding a sheet with the Add sheet button and renaming it from its tab saves both to the record                                                                                                                                                                    | ✅     |
| APP-PAGES-SHEET-030        | A batch whose operations that move or clear cells would reach more than 500000 cells is refused whole with sheet-max-work before any operation applies, and a batch at the ceiling is stored                                                                      | ✅     |
| APP-PAGES-SHEET-031        | A batch writing more cells than the field's maxCells, a cell written twice counting twice, is refused whole with sheet-max-cells, even when the document would hold fewer after it                                                                                | ✅     |
| APP-PAGES-SHEET-032        | An operation that would push a cell holding something past the last row or column a sheet may have is refused whole, naming the cell, while empty rows and columns pushed past the edge still go                                                                  | ✅     |
| APP-PAGES-SHEET-033        | A stored document that does not read as a document fails closed: the record reads the field as null, a batch answers 500 and stores nothing, and the page says the sheet could not be opened and whom to ask                                                      | ✅     |
| APP-PAGES-SHEET-034        | A list shows the summary recorded at the last batch, read without reading the document, and a record never written lists as the empty document                                                                                                                    | ✅     |
| APP-PAGES-SHEET-035        | A history entry other than a batch, of a creation, an update that leaves the sheet alone, a deletion or a restoration, holds no sheet field, cell or document, and once the record is deleted for good every entry stays and holds no value                       | ✅     |
| APP-PAGES-SHEET-036        | Sheets whose ids are names every object inherits, such as **proto**, constructor, toString and hasOwnProperty, are written, rebased and read back like any other                                                                                                  | ✅     |
| APP-PAGES-SHEET-037        | An automation's trigger payload carries a sheet field as its summary, and neither it, the account export nor the record's read carries the server's log of recent edits                                                                                           | ✅     |
| APP-PAGES-SHEET-038        | A form naming a sheet field is refused at boot, naming the form and the field, and the same form without it boots                                                                                                                                                 | ✅     |
| APP-PAGES-SHEET-039        | A data table shows a sheet field as its sheets' names, one badge each, never a cell value or an input                                                                                                                                                             | ✅     |
| APP-PAGES-SHEET-040        | A record's read and its update's answer carry its sheet document once, under fields, and the top-level copy of the record's fields leaves the sheet out                                                                                                           | ✅     |
| APP-PAGES-SHEET-041        | A reader who may read the sheet but not write it sees the grid on a page private to her, with a formula bar she cannot edit, no Add sheet button, a line saying she may view it but not change it, headers that are not buttons, and typing that sends nothing    | ✅     |
| APP-PAGES-SHEET-042        | A kanban card prints a sheet field it names as its sheets' names and draws them as badges, decided by the field's type: a JSON field shaped like a sheet's summary draws no badge                                                                                 | ✅     |
| APP-PAGES-SHEET-043        | The Name box, the Formula bar and the rename box are drawn whole and at their size at 1280, 768 and 375 pixels wide, where a writer edits a cell through the Formula bar and a header menu stays inside the window                                                | ✅     |
| APP-PAGES-SHEET-044        | After renaming a sheet, whether the name is saved, the rename is cancelled with Escape or the name is refused, the keyboard is back on that sheet's tab                                                                                                           | ✅     |
| APP-PAGES-SHEET-045        | A status line says Saving… while a change is being saved and Saved. once it is, and closing the page while a change is being saved asks first                                                                                                                     | ✅     |
| APP-PAGES-SHEET-046        | Before the editor mounts, the server draws at most the first 30 rows and 26 columns in a scrolling box the size of the grid, says so, and the component keeps its size when the editor mounts                                                                     | ✅     |
| APP-PAGES-SHEET-047        | A refused change says why and what to do and clears when another cell is selected, a fault of the editor itself reads as a change that could not be saved, and while the document holds a formula the row and column menus offer their items disabled and say why | ✅     |
| APP-PAGES-SHEET-048        | Text in a cell, its editor, the Formula bar, a tab and the server-drawn table takes its own direction, and a number is right-aligned in figures of one width                                                                                                      | ✅     |
| APP-PAGES-SHEET-049        | On a French page, the save status, a refusal, the reader's line and the sentence for a sheet the reader may not read are in French                                                                                                                                | ✅     |
| APP-PAGES-SHEET-REGRESSION | A developer's budget sheet is written, moved, merged against a concurrent edit, bounded, listed and shown, and kept from the people who may not read or write it                                                                                                  | ✅     |

The operations endpoint's door in the row-level door matrix is `APP-TABLES-ROW-LEVEL-DOOR-026` (`as-developer/tables/permissions/row-level-door-matrix.md`): a row the rule hides answers the operations endpoint exactly as a record that does not exist.

### Unit contracts (E2E cannot reach them)

- A batch that loses the version race is rebased at most three times before the 409: driven by a unit test of the operations use-case with a store whose conditional update fails a set number of times (three failures then success stores the batch; four answer 409 and store nothing). Two concurrent requests in an E2E spec cannot force a fourth loss.
- The update program's field-version precondition holds on both dialects (`json_extract` on SQLite, `->>` on PostgreSQL), and a failed precondition writes nothing (ADR-063 D4).
- The operation algebra: apply, rebase and reference rewriting are pure functions beside the document schema, tested on their own, the island using the same module.
- A history entry of a sheet edit holds no document (ADR-063 D3).
- **The work of a batch** (`sheet-batch-service.ts`, DEC-1537 A4 point 1): the sum over the batch's operations of C + W for an operation that moves cells (`insertRows`, `deleteRows`, `moveRows`, `insertColumns`, `deleteColumns`, `moveColumns`, `insertCells`, `deleteCells`, `moveRange`), the smaller of the range's area and C + W for a `clearRange`, and 0 for any other operation; C the cells of the stored document, W the entries of the batch's `setCells`, a repeated address counting each time. `SHEET_MAX_WORK = 500_000`. `sheetBatchPrecheck` refuses, before applying any operation and before the rebase check, a batch of more than 5,000 operations, then one whose W exceeds `maxCells` (`sheet-max-cells`, `A batch writes at most <maxCells> cells, the field's maxCells; this one writes <W>`), then one whose work exceeds the ceiling (`sheet-max-work`, `A batch may reach at most 500000 cells; this one would reach <work> (<S> operations that move cells and <R> that clear them, in a document of <C + W> cells)`). The cases are DEC-1537 A4's implementer list, item 2.
- **The time one batch may take**, in the pure function, each case asserted under 1,000 ms (a red under load that passes alone is load): (a) a document of 50,000 cells (A1:Y2000) and 10 `moveRows` (work 500,000); (b) a document of 2,000 cells (A1:T100) and 250 `moveRows` (work 500,000); (c) a document of 50,000 cells and 5,000 `setCells` of one cell each; (d) a document of 50,000 cells and 5,000 `moveRows` refused with `sheet-max-work` in under 50 ms, no operation applied. The batch is applied on one working copy of each sheet it touches, never a copy of the cell map per operation, and the cells it reached are kept as a set.
- **Off the grid**: `insertRows`, `insertColumns`, `insertCells` and `moveRange` refuse a batch that would move a cell holding a value or a formula past row 1,048,576 (`Cell <address> would be pushed past the last row a sheet may have (1048576)`) or column 16,384 (`... past the last column a sheet may have (XFD)`); a row or column count still grows to the edge and no further.
- **Reading a stored value** (`sheet-document-service.ts`): `null`, `undefined` and an empty column read as the empty document; any other value that does not decode reads as unreadable, never as the empty document, and every road that meets it (the read, the batch, the page pass) logs one error line naming the table, the record id and the field, never the content.
- **Own keys only**: every lookup by sheet id (`reached`, an edit's `ranges`, the answer's `cells`) reads own properties (`Object.hasOwn`, or a `Map`); `applySheetBatch` and `mayApplyOn` with the ids `__proto__`, `constructor`, `toString`, `hasOwnProperty` and `valueOf` apply and rebase as any id.
- **Sheet names** (DEC-1537 A4 point 3): a name holding a code point of `Cc`, `Cs`, `Zl`, `Zp`, `Bidi_Control` or `Default_Ignorable_Code_Point` (emoji variation selectors, joiners and tag runs excepted) is refused with `sheet-name-characters`; one beginning or ending with `White_Space` with `sheet-name-spaces`; the key is NFKC, U+FE0E and U+FE0F removed, lowercased, white-space runs made one space. The cases are A4's implementer list, item 4.
- **Formulas before the evaluator** (A4 point 8): a cell shows its formula only when it has no `v` key; a structural operation on a working copy holding a formula is refused with `sheet-formula-references`. The display rule stays when formulas are computed (a cell just typed has no `v` until the answer); the refusal stands until a structural operation rewrites references (APP-PAGES-SHEET-011).
- **Formulas computed** (DEC-1536 A6 point 6): the parser's sheet context, the evaluator, the recalculation, the ceilings, the time a batch may take with its formulas and the island's words.
- **Refusal codes and words** (A4 point 9): every refusal carries a code, and the island shows its own word for it, never the domain's sentence. **Own keys in the island**, **summaries keyed by field id**, **one log line per broken document per process** and **one serialisation per batch** (A4 point 2).
- **The history snapshot of a sheet field**: the writer of a history entry that is not a batch's replaces a sheet field's value by `{ version }` (0 for an empty column) in `before` and `after`, for create, update, delete, restore and permanent delete.
- **The stored summary**: written in the same conditioned update as the document, so a list never reads a summary of a document that was not stored; never set by any other write; left out of exports and payloads as a field of its own.
- **The page pass** (`spreadsheet-document-resolver.ts`): `resolveSheets` removes an author's `_sheetDocument` and `_sheetUnavailable` from the component's props before stamping its own; with an author's `_sheetDocument` and a reader who may not read the field, the result holds `_sheetUnavailable: true` and no `_sheetDocument`.
- **The grid's drawing** (DEC-1537 A5): the island's input copy holds no width or height and the Name box, Formula bar and rename box each hold one; the save status after each event (`saveStatusAfter`); the refusal words and the two codes shown as a change that could not be saved; `holdsFormula`; the header menu's disabled items, note and destructive delete; the menu's placement inside the window (`sheetMenuPlacement`); Ctrl+End to the last filled cell.
- **Field behaviour**: `field-type-behavior.ts` maps `sheet` to no editing widget; the record editors leave the field out.

### Implementation References

- **Schema**: the `sheet` field in `src/domain/models/app/tables/fields/field-types/advanced/sheet-field.ts`, wired into `FieldUnionSchema` in `src/domain/models/app/tables/fields/field.ts`; the document and the operations in `sheet-field-document.ts` and `sheet-field-operations.ts` beside it; the `spreadsheet` component in `src/domain/models/app/pages/components/component-types/data/spreadsheet/`; the rule that the component names a sheet field of a declared table belongs in a validation file beside the page schema
- **Wire**: `src/domain/models/api/tables/operations.ts` (the batch, its answer, the conflict, the ceiling codes) and `src/domain/models/api/tables/sheets.ts` (the list summary)
- **Architecture**: ADR-063 (the lazy island, the write protocol by compare-and-set, history as operations plus snapshots); ADR-062 (the formula language)
- **Decision**: DEC-1537, Amendments A1 to A5
- **E2E Spec**: `specs/pages/data-components/sheet.spec.ts`; the door matrix step in `specs/tables/permissions/row-level-door-matrix.spec.ts`

## Later stories

These parts of a spreadsheet have, or will have, a story of their own:

- `US-PAGES-DATA-COMPONENTS-SHEET-002`: merge, freeze, group, hide, find and replace, with range selection in the grid: [`sheet/layout-and-find.md`](sheet/layout-and-find.md) (`US-PAGES-DATA-COMPONENTS-SHEET-LAYOUT-AND-FIND`)
- `US-PAGES-DATA-COMPONENTS-SHEET-003`: notes on cells, images and drawings over the grid
- `US-PAGES-DATA-COMPONENTS-SHEET-004`: paste special, and Markdown copy and paste
- `US-PAGES-DATA-COMPONENTS-SHEET-005`: clean-up, goal seek and spelling: [`sheet/clean-up.md`](sheet/clean-up.md) (`US-PAGES-DATA-COMPONENTS-SHEET-CLEAN-UP`)
- `US-PAGES-DATA-COMPONENTS-SHEET-006`: Excel files opened and saved, a document copied
- `US-PAGES-DATA-COMPONENTS-SHEET-007`: a video recorded into a cell
- `US-PAGES-DATA-COMPONENTS-SHEET-008`: another sheet document of the app read in place
- `US-PAGES-DATA-COMPONENTS-SHEET-009`: sheet automation
- `US-PAGES-DATA-COMPONENTS-SHEET-010`: array formulas
- `US-PAGES-DATA-COMPONENTS-SHEET-011`: named ranges and named functions
- `US-PAGES-DATA-COMPONENTS-SHEET-012`: references to a table of the app
- `US-PAGES-DATA-COMPONENTS-SHEET-013`: calculation settings: locale, time zone, iterative calculation
- `US-PAGES-DATA-COMPONENTS-SHEET-014`: the spreadsheet function families

---

## Coverage Summary

| User Story                     | Title                                           | Spec Count            | Status  |
| ------------------------------ | ----------------------------------------------- | --------------------- | ------- |
| US-PAGES-DATA-COMPONENTS-SHEET | A Sheet Field Edited by a Spreadsheet Component | 49                    | Partial |
| **Total**                      |                                                 | **49 + 1 regression** |         |
