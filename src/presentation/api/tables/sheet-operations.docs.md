# Sheet Operations

> Every operation a sheet batch takes: content, clean-up, moving rows and sheets, layout, and find and replace, with what each one does.

Use when the person asks: "split the full names into two columns", "remove duplicate rows from the sheet", "freeze the first row", "find and replace in every sheet".

## Operation

No operation ships for this yet: put one or more of these in a batch sent to `POST /api/tables/:tableId/records/:recordId/sheets/:field/operations` (**Writing a Sheet Field**).

```json
{
  "version": 7,
  "operations": [
    {
      "op": "splitText",
      "sheet": "sheet1",
      "range": "A2:A200",
      "separator": "space",
      "columns": 2
    },
    { "op": "removeDuplicates", "sheet": "sheet1", "range": "A1:C200", "header": true },
    { "op": "setFrozen", "sheet": "sheet1", "rows": 1 }
  ]
}
```

## Constraints on the operation list

- Content: `setCells`, `clearRange`, `setSettings`. Clean-up: `splitText`, `removeDuplicates`, `trimWhitespace`, `randomizeRange`. Search: `findReplace`.
- Moving: `insertRows`, `deleteRows`, `moveRows`, `insertColumns`, `deleteColumns`, `moveColumns`, `insertCells`, `deleteCells`, `moveRange`, `addSheet`, `renameSheet`, `deleteSheet`.
- Layout: `mergeCells`, `unmergeCells`, `setFrozen`, `hideRows`, `showRows`, `hideColumns`, `showColumns`, `groupRows`, `ungroupRows`, `groupColumns`, `ungroupColumns`, `setGroupCollapsed`, `resizeRows`, `resizeColumns`.
- `goalSeek` must be alone in its batch (**Sheet Formulas**).

## Constraints on what each does

- `splitText` cuts each text of a one-column `range` at a `separator` (`detect`, `comma`, `semicolon`, `period`, `space`, or `custom` with 1 to 10 characters) into at most `columns` columns (2 to 1,000, the source included). A piece in plain decimals becomes a number (`1.0` and `0123` stay text), `TRUE`/`FALSE` a boolean; `asText: true` keeps every piece as text. Numbers, booleans and formulas are left alone.
- `removeDuplicates` removes rows of a `range` that repeat a row above on the compared `columns` (all by default), ignoring letter case and accent encoding; a `header` row and rows empty in those columns stay. Kept rows move up.
- `trimWhitespace` removes spaces, zero-width spaces, word joiners and byte order marks at both ends of a text, and collapses inner runs to one space (or one line break).
- `randomizeRange` orders the rows by its `seed` (0 to 4,294,967,295); the same seed gives the same order.
- `setSettings` changes only the settings it names. `spellcheck: false` turns suggestions off. `names` (at most 1,000: `name`, `sheet`, `range`) and `functions` (at most 100: `name`, `params` up to 30, `formula` starting with `=`, optional `description`) are written whole.
- `mergeCells` takes `how`: `all`, `horizontally` or `vertically`. Layout lives on each sheet as `merges`, `frozen`, `hiddenRows`, `hiddenColumns`, `rowGroups`, `columnGroups`, `rowHeights` and `columnWidths`.
- `findReplace` takes `find`, `replacement`, `matchCase`, `matchEntireCell`, `searchByRegex`, `includeFormulas`, and a scope: `allSheets: true`, a `sheet`, or a `sheet` with a `range`.

## Prove it live

After the batch, the record's `plan` field shows first names in column A and last names in B, the duplicate rows gone, and `frozen` set on `sheet1`.
