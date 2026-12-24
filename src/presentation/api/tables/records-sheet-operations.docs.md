# Writing a Sheet Field

> Write a `sheet` field's document by batches of operations against a version, and what happens when someone else wrote first.

Use when the person asks: "fill the budget spreadsheet from my script", "set cell B2 of the plan", "add a row to the sheet through the API", "my sheet write answers 409".

## Operation

No operation ships for this yet: `POST /api/tables/:tableId/records/:recordId/sheets/:field/operations` with the version the batch was made on. The batch is applied whole or not at all, and the answer lists every cell it reached.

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

```json
{
  "version": 4,
  "rebased": false,
  "cells": { "sheet1": { "B2": { "v": 2400 }, "B5": { "f": "=SUM(B2:B4)", "v": 2400 } } }
}
```

## Config

```yaml
tables:
  - name: budgets
    fields:
      - { id: 1, name: title, type: single-line-text }
      - { id: 2, name: plan, type: sheet, maxCells: 50000 } # written only by operations
```

## Constraints on writing

- A `sheet` field is read like any field, but `POST` and `PATCH` refuse a value for it with `400`.
- A cell takes a `value` or a `formula`, never both. In the answer, `f` is a formula, `v` its value, `e` sits beside an error value, and `null` marks an emptied cell.
- Every operation is listed in **Sheet Operations**; formulas and goal seek in **Sheet Formulas**; limits and refusal codes in **Sheet Limits and Refusals**.

## Constraints on conflicts

- A batch made on an older version is rebased (`rebased: true`) when it only changes content, writes no names or functions, and touches no cell changed since.
- Any other batch answers `409` with `code: CONFLICT`, "The sheet changed since the version this batch was made on" and the current `version`; nothing of it is stored. Read the record again and replay your edits on the new version.

## Constraints on access and visibility

- A batch is an update of the field: table, field and row rules apply. Every denial answers `404`, as does a field that is not a sheet. Signed out, it answers `401`.
- Lists, the trash, search results, CSV and XLSX exports and automations see a sheet field as its summary (version, cell counts, size, sheet names), never its cells.
- Each batch is one history entry. Restoring a record version leaves a sheet field as it is.

## Prove it live

Send the batch with `"version": 3` twice: the first answers `version: 4`; the second, touching the same cells, answers `409` with `version: 4`.
