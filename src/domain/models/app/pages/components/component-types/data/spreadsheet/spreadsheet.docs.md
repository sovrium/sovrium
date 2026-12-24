# Spreadsheets

> The `spreadsheet` component: the `sheet` field of one record, edited in place with a formula bar, lettered columns, numbered rows and sheet tabs.

Use when the person asks: "a budget spreadsheet on each project", "let me edit the workbook in the app", "freeze the first row", "find and replace in the sheet".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: budgets
    fields:
      - { id: 1, name: title, type: single-line-text }
      - { id: 2, name: workbook, type: sheet }
pages:
  - name: budget
    path: /budgets/:id
    components:
      - type: spreadsheet
        table: budgets
        record: $param.id # the record named in the page path
        field: workbook # a sheet field of budgets
```

<!-- sovrium:options type:spreadsheet depth=2 -->

## Constraints on opening and saving

- Refused at startup: a component naming no `sheet` field of a declared table. Point `field` at a `sheet` field.
- A reader who may not read the record or the field sees « This sheet is not available to you. » A reader who may read but not change it gets the grid without editing, no Data menu, and find without replace.
- A document that does not read as a sheet shows « This sheet could not be opened. » Ask the administrator to check the stored value.
- Without JavaScript, the page shows the first 30 rows and 26 columns of the first sheet, read-only.
- Changes save as you make them; the line beside the tabs says **Saving…** then **Saved**. Others' changes appear on reload.
- A change over the field's `maxCells` or `maxBytes` is refused before it is sent, and said so under the tabs. A refused change is undone, with the reason there.
- When someone else saved first, the change is retried on the reloaded document; after a few reloads it is given up.
- Elsewhere on a page, a sheet field reads as its sheets' names, or as one badge per sheet in a grid or a card.

## Constraints on editing and layout

- Select a cell and type to replace it, or press Enter or F2 to edit it. On a phone, tap a cell, then type in the formula bar.
- A row or column header's menu inserts, deletes, hides, groups, resizes and freezes lines. **Add sheet** adds a tab; a double-click renames it.
- Drag, or Shift with a click or an arrow, to select a range. **Format** merges and unmerges cells; a merge keeps only the top-left value. Everyone opening the document sees the layout.
- Groups nest up to 8 levels. Up to 100 rows and 26 columns freeze. A row is 20 to 500 pixels high, a column 20 to 1000 wide.
- Refused: a move that would cut a merge or a group in two, or leave no line shown. Hidden rows still count in every formula.
- A deleted row or column cannot be undone yet.
- Ctrl+F (⌘F) finds in the sheet shown. Ctrl+H (⌘⇧H) replaces in all sheets, one sheet or a range, with match case, whole cell, regular expressions and formulas.
- A replace's regular expression may use `$1` capture groups, but no back-references or look-around; one that repeats too much is refused. A formula's value is found, but only its formula text is replaced.
- Formulas, named ranges and the **Data** menu: **Spreadsheet Formulas and Data Tools**.

## Prove it live

Open `/budgets/<id>`, type `1200` in B2: **Saving…** then **Saved** shows beside the tabs, and a reload keeps it.
