# Sheet Limits and Refusals

> The ceilings a sheet batch is held to and every refusal code it can answer, each with what triggered it.

Use when the person asks: "my sheet batch answers sheet-max-work", "how big can a sheet field be", "why can't I delete the last sheet", "what does sheet-move-cuts-merge mean".

## Operation

No operation ships for this yet: a refused batch answers `400` with one of the codes below in `errors[].code` and stores nothing. Fix the batch and send it again to `POST /api/tables/:tableId/records/:recordId/sheets/:field/operations`.

```json
{
  "success": false,
  "code": "VALIDATION_ERROR",
  "errors": [
    {
      "field": "plan",
      "message": "A document keeps at least one sheet",
      "code": "sheet-keeps-one-sheet"
    }
  ]
}
```

## Constraints on size

- At most 5,000 operations (`sheet-max-operations`), 200 sheets (`sheet-max-sheets`), the field's `maxCells` (`sheet-max-cells`, 50,000 by default, at most 200,000) and `maxBytes` (`sheet-max-bytes`, 5 MB by default, at most 10 MB).
- At most 500,000 cells reached by moving, clearing, clean-up, layout and replace operations in one batch (`sheet-max-work`). Long text counts extra, about one cell per 32 characters.
- A formula: at most 8,192 characters (`sheet-formula-length`), 64 levels of nesting (`sheet-formula-depth`), ranges of 100,000 cells (`sheet-formula-range`). One change computes at most 1,000,000 steps (`sheet-max-steps`).
- A grid ends at row 1,048,576 and column XFD; pushing a filled cell past it is `sheet-off-grid`.
- At most 5,000 merges (`sheet-max-merges`), 1,000 spans of one kind (`sheet-max-spans`), 8 levels of groups (`sheet-group-depth`). A search pattern of more than 2,048 steps is refused (`sheet-find-pattern`).

## Constraints on cells, sheets and names

- `sheet-outside`: a cell, line or range outside the sheet. `sheet-not-a-range`: not A1 notation. `sheet-not-found`: a missing sheet.
- `sheet-keeps-one-line`, `sheet-keeps-one-sheet`: deleting the last row, column or sheet.
- `sheet-id-taken`, `sheet-name-taken`: a sheet id or name in use. Names alike once normalised (case, full-width letters, runs of spaces) are the same name.
- `sheet-name-characters`, `sheet-name-spaces`: control, direction or invisible characters, or a leading or trailing space. Names are never trimmed.
- `sheet-function-parse`, `sheet-function-reference`: a function formula that cannot be read, or that reads a cell.

## Constraints on operations

- `sheet-split-one-column`, `sheet-split-columns`, `sheet-split-over-formula`: a split over several columns, into more pieces than `columns`, or over a formula.
- `sheet-range-holds-formula`, `sheet-range-holds-merge`: removing duplicates or shuffling over a formula or a merge.
- `sheet-merge-single`, `sheet-merge-overlap`, `sheet-merged-cell`, `sheet-freeze-cuts-merge`, `sheet-move-cuts-merge`, `sheet-move-cuts-group`: a merge of one cell, a merge cutting another, a write into a merged cell, a freeze or move through a merge or group.
- `sheet-hide-all`, `sheet-group-overlap`, `sheet-group-not-found`: hiding every row or column, overlapping groups, a missing group.
- `sheet-find-pattern`: a back-reference, look-around, or a pattern that matches without reading a character.

## Prove it live

A batch with one `deleteSheet` on a document of one sheet answers `sheet-keeps-one-sheet`, and the record's version is unchanged.
