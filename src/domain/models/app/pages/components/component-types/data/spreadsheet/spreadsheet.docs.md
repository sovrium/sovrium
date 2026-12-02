# Spreadsheets

> The `spreadsheet` component: the `sheet` field of one record, edited in place as a spreadsheet.

A `spreadsheet` edits the `sheet` field of one record: a formula bar, a grid of lettered columns and numbered rows, and the document's sheets as tabs. `table`, `record` and `field` say which document.

```yaml
pages:
  - name: budget
    path: /budgets/:id
    components:
      - type: spreadsheet
        table: budgets
        record: $param.id # the record named in the page path
        field: workbook # a sheet field of budgets
```

Changes save as you make them, and the line beside the tabs says **Saving…** then **Saved**. Others' changes appear when you reload. A reader who may read but not change the sheet gets the grid without editing.

:::details When a spreadsheet is refused or unavailable

- A component naming no `sheet` field of a declared table stops the app at startup. Point `field` at a `sheet` field.
- A reader who may not read the record or the field sees « This sheet is not available to you. »
- A document that does not read as a sheet shows « This sheet could not be opened. » Ask the administrator to check the stored value.
- Without JavaScript, the page shows the first 30 rows and 26 columns of the first sheet, read-only.

:::

## Editing cells

Select a cell and type to replace it, or press Enter or F2 to edit it. A row or column header's menu inserts or deletes lines. **Add sheet** adds a tab, and a double-click renames it. On a phone, tap a cell, then type in the formula bar.

## Formulas

Text starting with `=` is a formula. It reads cells of its own document (`B2`, `B2:B9`, `Costs!B2`, `'Q4 costs'!B2`), never another field or table. `INDEX` counts from 1, and a number sorts before any text.

:::details Error values and limits

- `#DIV/0!` divides by zero. `#VALUE!` gets a wrong type or a text over 32,768 characters. `#NUM!` is too large to compute.
- `#N/A` comes from `ERROR()` or a wrong argument count. `#REF!` reads outside the sheet, a missing sheet, or its own result.
- `#NAME?` calls an unknown name or a function a sheet does not compute yet: dates, times, regular expressions and random numbers.
- A formula holds at most 8,192 characters and 64 nested levels. A range covers at most 100,000 cells.
- One change computes at most 1,000,000 steps. A change over any limit is refused whole.
- While a document holds a formula or a named range, lines and cells cannot be inserted, deleted or moved, and sheets cannot be renamed or deleted. Clear the formulas and names first.
- A deleted row or column cannot be undone yet.

:::

## Named ranges and functions

A document's `settings.names` lists named ranges (`name`, `sheet`, `range`), and `settings.functions` lists functions (`name`, `params`, `formula`, `description`). Write them through the sheet operations endpoint with a `setSettings` operation. Then `=SUM(amounts)` reads a range and `=WITH_VAT(B2)` calls a function.

:::details Naming rules

- A name uses letters, digits and underscores, starts with a letter or underscore, and is not a cell address, `TRUE`, `FALSE` or a built-in function name, in any case.
- Two definitions cannot share a name in any letter case.
- A function never reads a cell: name the cell and pass the name. At most 32 calls may be open at once.
- A removed name or function gives `#NAME?`.

:::

## Cleaning data

The **Data** menu cleans a range: **Split text to columns**, **Remove duplicates**, **Trim whitespace**, **Randomize range** and **Goal seek…**. Each opens a dialog proposing the range in use. **Spelling suggestions** turns the browser's spell check on or off for everyone editing the sheet.

:::details What the data tools refuse or change

- A split never replaces a formula. It is refused, naming the cell. A plain number piece is stored as a number; `1.0` and `0123` stay text.
- Remove duplicates ignores letter case; `café` typed two ways is one text.
- A range holding a formula cannot have its rows removed or shuffled.
- Goal seek tries at most 100 values. When none works, nothing changes.
- A reader who may not change the sheet has no Data menu.

:::

## Laying out a sheet

Drag, or Shift with a click or an arrow, to select a range. **Format** merges and unmerges cells. A header's menu hides, groups, resizes and freezes lines. Everyone opening the document sees these.

:::details Layout limits

- A merge keeps only the top-left value.
- Groups nest up to 8 levels. Up to 100 rows and 26 columns freeze.
- A row is 20 to 500 pixels high, a column 20 to 1000 wide.
- A move that would cut a merge or a group in two, or leave no line shown, is refused.
- Hidden rows still count in every formula.

:::

## Find and replace

Ctrl+F (⌘F) finds in the sheet shown. Ctrl+H (⌘⇧H) replaces, in all sheets, one sheet or a range, with match case, whole cell, regular expressions and formulas.

:::details Replace limits

- A regular expression may use `$1` capture groups, but no back-references or look-around. One that repeats too much is refused.
- A formula's value is found, but only its formula text is replaced.
- A reader who may not change the sheet finds and never replaces.

:::

:::details When a save is refused

- A change over the field's `maxCells` or `maxBytes` is refused before it is sent, and said so under the tabs.
- When someone else saved first, the change is retried, then applied on the reloaded document. After a few reloads it is given up.
- A refused change is undone, with the reason under the tabs.

:::

Elsewhere on a page, a sheet field reads as its sheets' names, or as one badge per sheet in a grid or a card.

<!-- sovrium:options type:spreadsheet depth=2 -->
