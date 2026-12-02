# Writing a Sheet Field

> How a `sheet` field's document is written: batches of operations against a version, how a batch is rebased or refused, and the limits a batch is held to.

A `sheet` field is read like any field, but `POST` and `PATCH` refuse a value for it with `400`. Write it with a batch of operations, sent with the version the batch was made on:

```
POST /api/tables/budgets/records/12/sheets/plan/operations
```

```json
{
  "version": 3,
  "operations": [
    {
      "op": "setCells",
      "sheet": "sheet1",
      "cells": { "B2": { "value": 2400 }, "B5": { "formula": "=SUM(B2:B4)" } }
    },
    { "op": "insertRows", "sheet": "sheet1", "at": 3, "count": 1 }
  ]
}
```

A cell takes a `value` or a `formula`, never both. The batch is applied whole or not at all, and the answer lists every cell it reached:

```json
{
  "version": 4,
  "rebased": false,
  "cells": { "sheet1": { "B2": { "v": 2400 }, "B5": { "f": "=SUM(B2:B4)", "v": 2400 } } }
}
```

`f` is a formula, `v` its value, `e` sits beside an error value, and `null` marks an emptied cell.

## Operations

| Kind     | Operations                                                                                                                                                                                                        |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Content  | `setCells`, `clearRange`, `setSettings`                                                                                                                                                                           |
| Clean-up | `splitText`, `removeDuplicates`, `trimWhitespace`, `randomizeRange`                                                                                                                                               |
| Moving   | `insertRows`, `deleteRows`, `moveRows`, `insertColumns`, `deleteColumns`, `moveColumns`, `insertCells`, `deleteCells`, `moveRange`, `addSheet`, `renameSheet`, `deleteSheet`                                      |
| Layout   | `mergeCells`, `unmergeCells`, `setFrozen`, `hideRows`, `showRows`, `hideColumns`, `showColumns`, `groupRows`, `ungroupRows`, `groupColumns`, `ungroupColumns`, `setGroupCollapsed`, `resizeRows`, `resizeColumns` |
| Search   | `findReplace`                                                                                                                                                                                                     |

:::details What the clean-up operations do

- `splitText` cuts each text of a one-column `range` at a `separator` (`detect`, `comma`, `semicolon`, `period`, `space`, or `custom` with 1 to 10 characters) into at most `columns` columns (2 to 1,000, the source included). A piece in plain decimals becomes a number (`1.0` and `0123` stay text), `TRUE`/`FALSE` a boolean; `asText: true` keeps every piece as text. Numbers, booleans and formulas are left alone.
- `removeDuplicates` removes rows of a `range` that repeat a row above on the compared `columns` (all by default), ignoring letter case and accent encoding; a `header` row and rows empty in those columns stay. Kept rows move up.
- `trimWhitespace` removes spaces, zero-width spaces, word joiners and byte order marks at both ends of a text, and collapses inner runs to one space (or one line break).
- `randomizeRange` orders the rows by its `seed` (0 to 4,294,967,295); the same seed gives the same order.
- `setSettings` changes only the settings it names. `spellcheck: false` turns suggestions off. `names` (at most 1,000: `name`, `sheet`, `range`) and `functions` (at most 100: `name`, `params` up to 30, `formula` starting with `=`, optional `description`) are written whole.
- `mergeCells` takes `how`: `all`, `horizontally` or `vertically`. Layout lives on each sheet as `merges`, `frozen`, `hiddenRows`, `hiddenColumns`, `rowGroups`, `columnGroups`, `rowHeights` and `columnWidths`.
- `findReplace` takes `find`, `replacement`, `matchCase`, `matchEntireCell`, `searchByRegex`, `includeFormulas`, and a scope: `allSheets: true`, a `sheet`, or a `sheet` with a `range`.

:::

## Goal seek

A `goalSeek` operation must be alone in its batch. The server finds the value of `changing` that makes the formula in `set` reach `to`, writes it, and answers every formula it recomputed.

```json
{
  "version": 4,
  "operations": [
    {
      "op": "goalSeek",
      "sheet": "sheet1",
      "set": "B5",
      "to": 10000,
      "changing": "B2",
      "tries": 100
    }
  ]
}
```

:::details When a goal seek is refused

- `sheet-goal-set`: `set` holds no formula. `sheet-goal-changing`: `changing` holds a formula or text. `sheet-goal-alone`: other operations share the batch. `sheet-goal-not-found`: no value within one ten-millionth was found.
- A goal seek made before a change that wrote `changing` answers `409`.

:::

## When someone else wrote first

A batch made on an older version is rebased (`rebased: true`) when it only changes content, writes no names or functions, and touches no cell changed since. Any other batch answers `409`, and nothing of it is stored:

```json
{
  "success": false,
  "code": "CONFLICT",
  "message": "The sheet changed since the version this batch was made on",
  "version": 7
}
```

Read the record again and replay your edits on the new version.

## Formulas

A formula reads cells of its own document, named ranges and named functions:

```
=SUM(B2:B9)   =Costs!B2 * 2   ='Q4 costs'!B2   =SUM(amounts)   =WITH_VAT(B2)
```

It cannot read a record's fields or another table. Dates, times, regular expressions and random numbers are not computed yet and show `#NAME?`.

| Error value | Cause                                                                             |
| ----------- | --------------------------------------------------------------------------------- |
| `#DIV/0!`   | A division by zero                                                                |
| `#VALUE!`   | A value of the wrong type, or a text over 32,768 characters                       |
| `#NUM!`     | A number too large, or more than 32 nested function calls                         |
| `#N/A`      | `ERROR()`, or a function called with the wrong number of arguments                |
| `#REF!`     | A cell outside the sheet, a missing sheet, or a formula that reads its own result |
| `#NAME?`    | A function not computed yet, or a name the document does not define               |
| `#ERROR!`   | A formula that cannot be read                                                     |

:::details Formula rules that surprise

- Comparing values of two kinds never fails: a number is less than any text, a text less than any boolean. `=A1=0` is FALSE when `A1` holds text.
- `INDEX(range, row, column)` counts from 1. Names and functions match in any letter case.
- A named function never reads a cell; give the cell a name. It may call other functions and itself.
- A name or function uses letters, digits and underscores, does not start with a digit, and is not a cell address, an R1C1 reference, `TRUE`, `FALSE` or a built-in function name (`sheet-definition-name`). Two definitions, or two placeholders, cannot share a name (`sheet-definition-taken`).
- A name's range must sit inside a sheet of the document (`sheet-not-found`, `sheet-outside`).
- While the document holds a formula or a named range, inserting, deleting or moving rows, columns or cells, or renaming or deleting a sheet, is refused (`sheet-formula-references`). Clear the formulas and names first.

:::

## Limits

:::details Batch limits and their codes

- At most 5,000 operations (`sheet-max-operations`), 200 sheets (`sheet-max-sheets`), the field's `maxCells` (`sheet-max-cells`) and `maxBytes` (`sheet-max-bytes`).
- At most 500,000 cells reached by moving, clearing, clean-up, layout and replace operations in one batch (`sheet-max-work`). Long text counts extra, about one cell per 32 characters.
- A formula: at most 8,192 characters (`sheet-formula-length`), 64 levels of nesting (`sheet-formula-depth`), ranges of 100,000 cells (`sheet-formula-range`). One change computes at most 1,000,000 steps (`sheet-max-steps`).
- A grid ends at row 1,048,576 and column XFD; pushing a filled cell past it is `sheet-off-grid`.
- At most 5,000 merges (`sheet-max-merges`), 1,000 spans of one kind (`sheet-max-spans`), 8 levels of groups (`sheet-group-depth`). A search pattern of more than 2,048 steps is refused (`sheet-find-pattern`).

:::

:::details Other refusal codes

- `sheet-outside`: a cell, line or range outside the sheet. `sheet-not-a-range`: not A1 notation. `sheet-not-found`: a missing sheet.
- `sheet-keeps-one-line`, `sheet-keeps-one-sheet`: deleting the last row, column or sheet.
- `sheet-id-taken`, `sheet-name-taken`: a sheet id or name in use. Names alike once normalised (case, full-width letters, runs of spaces) are the same name.
- `sheet-name-characters`, `sheet-name-spaces`: control, direction or invisible characters, or a leading or trailing space. Names are never trimmed.
- `sheet-split-one-column`, `sheet-split-columns`, `sheet-split-over-formula`: a split over several columns, into more pieces than `columns`, or over a formula.
- `sheet-range-holds-formula`, `sheet-range-holds-merge`: removing duplicates or shuffling over a formula or a merge.
- `sheet-merge-single`, `sheet-merge-overlap`, `sheet-merged-cell`, `sheet-freeze-cuts-merge`, `sheet-move-cuts-merge`, `sheet-move-cuts-group`: a merge of one cell, a merge cutting another, a write into a merged cell, a freeze or move through a merge or group.
- `sheet-hide-all`, `sheet-group-overlap`, `sheet-group-not-found`: hiding every row or column, overlapping groups, a missing group.
- `sheet-find-pattern`: a back-reference, look-around, or a pattern that matches without reading a character.
- `sheet-function-parse`, `sheet-function-reference`: a function formula that cannot be read, or that reads a cell.

:::

:::details Permissions, and where the cells do not appear

- A batch is an update of the field: table, field and row rules apply. Every denial answers `404`, as does a field that is not a sheet. Signed out, it answers `401`.
- Lists, the trash, search results, CSV and XLSX exports and automations see a sheet field as its summary (version, cell counts, size, sheet names), never its cells.
- Each batch is one history entry. Restoring a record version leaves a sheet field as it is.

:::
