# The Sheet — Formulas a Sheet Computes

> **Feature Area**: Pages - Spreadsheet Component over a `sheet` Field (formulas)
> **Schema**: `src/domain/models/app/tables/fields/field-types/advanced/sheet-field-document.ts` (the cell's `v`, `f` and `e`; the document's `settings.names` and `settings.functions`)
> **API Routes**: `POST /api/tables/:table/records/:id/sheets/:field/operations`
> **E2E Specs**: `specs/pages/data-components/sheet/formulas.spec.ts`
> **Decision**: DEC-1536 Amendment A6 (the formula pass that computes a sheet's cells) and Amendment A7 (what a change's recalculation charges, `INDEX`, comparisons across kinds); DEC-1558 (named ranges and named functions); DEC-1537 (the sheet)
> **Status**: `[x]` Complete

---

## Overview

A spreadsheet is a grid whose cells compute: a total under a column, a share of it, a line on another sheet that reads the first. The parent story ([`sheet.md`](../sheet.md)) stores a formula; this story computes it. The engine computes a sheet's formulas when a change is saved, from the same formula language a table's formula field uses, and stores each value beside its formula. Everything a reader, an export or the records API sees is what was stored; the page never computes a value itself.

A formula in a sheet reads cells of its own document and nothing else. When it cannot give a value it shows an error value, as a spreadsheet does, and the change that wrote it is still saved; when it would cost more than a change may compute, the change is refused whole and the document stays as it was.

The criteria of the parent story that compute (APP-PAGES-SHEET-010, -011 and -027) are in it; this story holds what else a computed formula must do.

### What others do

| Product       | Errors                                                                       | What Sovrium takes                                                                  |
| ------------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Google Sheets | `#DIV/0!`, `#VALUE!`, `#REF!`, `#NAME?`, `#N/A`, `#ERROR!`; a circle `#REF!` | The error values and their meaning, a circle shown as `#REF!`, a reason on the cell |
| Excel         | The same values; a circle warned once and shown as 0                         | Nothing for circles: a value of 0 would hide one                                    |
| Airtable      | A field shows `#ERROR!` with the reason on hover                             | The reason given in words beside the value                                          |

| Product       | Named ranges and named functions                                                                                                                    | What Sovrium takes                                                                                                                                  |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Google Sheets | A name for a range, used in place of it; named functions with placeholders, calling each other and themselves, never named like a built-in function | Both, for the whole document, with the same naming rules in ASCII; recursion bounded; a function reads its arguments and named ranges, never a cell |
| Excel         | The Name Manager; `LAMBDA` saved as a name, recursive, `#NUM!` past its depth                                                                       | `#NUM!` when calls nest too deep                                                                                                                    |

## US-PAGES-DATA-COMPONENTS-SHEET-FORMULAS: Formulas a Sheet Computes

**As a** developer giving a team a `sheet` field to plan in,
**I want to** have the formulas they type to be computed by the engine, reading only their own document, with an error value where a formula cannot give one,
**so that** the sheet's totals are right for everyone who reads it, a mistake shows where it is, and no formula can reach the record's other fields, another table or the server's time.

### Configuration

Nothing beyond the parent story: any `sheet` field computes its formulas.

```yaml
tables:
  - id: 1
    name: budgets
    fields:
      - { id: 1, name: title, type: single-line-text, required: true }
      - { id: 2, name: workbook, type: sheet }
```

### Behaviour

- A formula is computed when the change that writes it is saved, and so is every formula that reads, directly or through another formula, a cell the change writes or clears. Its value is stored beside it (`v`), with the code of its error when it gives one (`e`).
- A formula reads an address (`B2`, `$B$2`), a range (`B2:B9`) and either on another sheet (`Costs!B2`, `'Q4 costs'!B2`). A bare name, a field of the record, a function that reads the record and every form of the table formula language that a spreadsheet does not have give an error value.
- The error values: `#DIV/0!` (a division by zero), `#VALUE!` (a value of the wrong type), `#NUM!` (a number too large), `#N/A` (`ERROR()`), `#REF!` (a cell outside its sheet, a sheet that does not exist, or a circle), `#NAME?` (a function or name a sheet does not know), `#ERROR!` (a formula that cannot be read).
- A formula holds at most 8,192 characters and nests at most 64 levels; a range covers at most 100,000 cells; a change may compute at most 1,000,000 steps of its formulas. A change crossing one is refused whole, with its code: `sheet-formula-length`, `sheet-formula-depth`, `sheet-formula-range`, `sheet-max-steps`.
- Dates, times, regular expressions and random numbers are not computed in a sheet: such a formula shows `#NAME?`.
- A step is each token of each formula the document holds (every change reads them all), each operation and function evaluated, each cell a formula reads, each formula found reading a changed cell, and every 32 characters of text a formula reads or writes. Each step is charged before the work it pays for, so a change past the ceiling is refused before that work is done.
- A text a formula computes holds at most 32,768 characters; a function whose result would be longer, or that is given arguments it cannot compute, gives `#VALUE!` without building anything. A function called with the wrong number of arguments gives `#N/A`.
- `INDEX(range, row, column)` counts rows and columns from 1. Comparing values of two kinds never fails: a number is less than any text, a text less than any boolean, and two values of different kinds are never equal.

#### Named ranges and named functions

- A document's settings hold its named ranges (`settings.names`: a name, the id of a sheet, a cell or a rectangle) and its named functions (`settings.functions`: a name, its placeholders, a formula, a description). A change writes either list whole with `setSettings`, and such a change is saved only on the version it was made on: on a newer one it is answered 409.
- A formula reads a name where it would read its range (`=SUM(amounts)`, `=vat_rate*100`) and calls a function by its name with one argument per placeholder (`=WITH_VAT(B2)`), both in any letter case. A name or a function the document does not hold gives `#NAME?`; a call with the wrong number of arguments gives `#N/A`.
- A function computes over its placeholders, the document's named ranges and literals; it may call other functions and itself. It may mention a name the document does not define yet: a call gives `#NAME?` until the name is added, and is computed again when it is. At most 32 calls of functions are open at once: past that, `#NUM!`. An error given as an argument passes through to the result unless the function catches it.
- When a cell of a named range changes, every formula reading the name is computed again; so is every formula reading a name or calling a function that a change adds, removes or rewrites. A formula reading a removed name or calling a removed function gives `#NAME?`.
- A change is refused whole, with its code, when a definition is named like a cell (`B2`, `R1C1`), like `TRUE` or `FALSE`, or like a built-in function (`sheet-definition-name`); when two definitions share a name in any letter case (`sheet-definition-taken`); when a function's formula cannot be read (`sheet-function-parse`) or reads a cell (`sheet-function-reference`); when a name is on a sheet the document does not hold (`sheet-not-found`), past its sheet (`sheet-outside`) or over 100,000 cells (`sheet-formula-range`); and when a function's formula is over 8,192 characters or 64 levels (`sheet-formula-length`, `sheet-formula-depth`).
- Reading definitions, and every name read and function called, count in a change's steps: a change whose functions would compute more than 1,000,000 steps is refused whole with `sheet-max-steps`.
- While a document holds a named range, rows, columns and cells cannot be inserted, deleted or moved, and sheets cannot be renamed or deleted (`sheet-formula-references`); removing the names lifts it. A named function alone blocks nothing.

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                                             | Status |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-SHEET-050                 | A formula that cannot give a value stores its error value with the error's code, the change is still saved, IFERROR gives another value instead, and the grid shows the error value with its reason in words                          | ✅     |
| APP-PAGES-SHEET-051                 | Formulas that read each other in a circle each show #REF! as a circle, a formula reading one shows it too, and clearing one cell of the circle computes the others again                                                              | ✅     |
| APP-PAGES-SHEET-052                 | A formula reads a cell of another sheet by its name, quoted or not, and a cell outside its sheet or on a sheet that does not exist gives #REF! until that sheet is added                                                              | ✅     |
| APP-PAGES-SHEET-053                 | A formula over 8192 characters, nested over 64 levels or reading a range over 100000 cells, and a change whose formulas would compute more than 1000000 steps, are refused whole with their code and the document stays as it was     | ✅     |
| APP-PAGES-SHEET-054                 | A formula reads only cells of its own document: a field of the record, the record's id, a function outside what a sheet computes and the table language's SQL forms each give an error value and never the field's value              | ✅     |
| APP-PAGES-SHEET-055                 | The texts a formula reads and writes count in a change's steps: a change whose formulas build and measure long texts is refused whole with sheet-max-steps, and the same formulas in fewer cells are stored                           | ✅     |
| APP-PAGES-SHEET-056                 | A function given arguments it cannot compute, or asked for a text longer than 32768 characters, gives #VALUE! with the code value, never #ERROR!, and a text of exactly 32768 characters is stored                                    | ✅     |
| APP-PAGES-SHEET-057                 | Every change reads every formula of the document and their reading counts in its steps: once the formulas held are too long to read within the ceiling, a change adding more is refused whole, while a change clearing some is stored | ✅     |
| APP-PAGES-SHEET-058                 | INDEX counts rows and columns from 1: it reads a cell of a range by its row, and by its row and column, gives #REF! past the range and #VALUE! for a whole row or column, while AT keeps counting from 0                              | ✅     |
| APP-PAGES-SHEET-059                 | A comparison between a number, a text and a boolean orders them instead of failing and never finds them equal, and a function called with the wrong number of arguments gives #N/A, shown on the grid with its reason                 | ✅     |
| APP-PAGES-SHEET-075                 | A named range is read in place of its range in any letter case, its formulas are computed again when one of its cells or its range changes, and a removed name gives #NAME?, through the operations endpoint and on the grid          | ✅     |
| APP-PAGES-SHEET-076                 | A named function is called with one argument per placeholder, reads named ranges, calls other functions and itself, is computed again when a range it reads changes, and gives #N/A for a wrong count of arguments                    | ✅     |
| APP-PAGES-SHEET-077                 | An error given to a named function passes through to its result unless the function catches it, calls nested past 32 give #NUM!, and a function can reach neither a field of the record nor anything outside its document             | ✅     |
| APP-PAGES-SHEET-078                 | A definition named like a cell, like TRUE, or like a built-in function, two definitions sharing a name, and a function reading a cell or that cannot be read are each refused whole with their code                                   | ✅     |
| APP-PAGES-SHEET-079                 | A named range of 100000 cells is kept and one of 100001 refused, a function over 8192 characters is refused for its length, and a change whose functions would compute more than 1000000 steps is refused whole                       | ✅     |
| APP-PAGES-SHEET-080                 | While a document holds a named range its rows, columns and sheets cannot be moved, a named function alone blocks nothing, and a change to the definitions made on an older version is answered 409                                    | ✅     |
| APP-PAGES-SHEET-081                 | A function mentioning a name defined after it reads that name from then on: the cells calling it are computed again when the name is added, when its cells change and when it is removed                                              | ✅     |
| APP-PAGES-SHEET-FORMULAS-REGRESSION | A developer's budget computes its totals, shows its mistakes and its circles, reads another sheet, is held to its ceilings and reads nothing outside its document                                                                     | ✅     |

### Unit contracts (E2E cannot reach them)

DEC-1536 Amendment A6 point 6 and Amendment A7 point 10 list every case: the parser's sheet context, the evaluator, the recalculation (only dependents recomputed, a formula with no stored value computed, the rebase, a chain of 50,000 cells without a stack overflow), the ceilings with the steps a batch counts, the time a batch may take with its formulas (each case under 1,000 ms in the pure function), and the island's words and its import graph (no module under `src/domain/models/app/tables/formula/`). DEC-1558 lists the cases of named ranges and named functions: the naming rules, resolution and precedence, recursion and its 32 frames, the charges of reading, indexing and calling, the version rule, and an island that gains no byte.

### Implementation References

- **Schema**: `src/domain/models/app/tables/fields/field-types/advanced/sheet-field-document.ts` (`SheetCellSchema`, `SheetCellErrorSchema`)
- **Wire**: `src/domain/models/api/tables/operations.ts` (the batch's answer carries every cell the change computed)
- **Decision**: DEC-1536 Amendments A6 and A7; DEC-1558
- **E2E Spec**: `specs/pages/data-components/sheet/formulas.spec.ts`

---

## Coverage Summary

| User Story                              | Title                     | Spec Count            | Status   |
| --------------------------------------- | ------------------------- | --------------------- | -------- |
| US-PAGES-DATA-COMPONENTS-SHEET-FORMULAS | Formulas a Sheet Computes | 17                    | Complete |
| **Total**                               |                           | **17 + 1 regression** |          |
