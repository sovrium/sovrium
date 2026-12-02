# Working in the Grid

> What a `table` with editable columns does without being configured: the cell cursor, ranges and the fill handle, the trailing row that creates records, and live refresh.

A grid with editable columns works like a spreadsheet. Mark a column `editable` and readers who may write that field edit it in place.

```yaml
- type: table
  dataSource: { table: quotes } # others' changes arrive live
  columns:
    - { field: customer }
    - { field: amount, editable: true }
    - { field: status, editable: true }
```

A double-click opens a cell's editor, and `Enter` saves it. Arrow keys move the cursor and Shift-click selects a range of cells. A reader who may not write a field sees its value without an editor.

## Filling a range

Drag the square at the cursor's corner to copy its value down or across, one record per row. A double-click on it fills down to the end of the neighbouring column.

:::details When a fill is refused

- A value the target column cannot hold is refused, and the column is named with what it takes. The rest of the fill still lands.

:::

## Adding records

The last row of the grid is blank. Type into it and press `Enter` to create a record. A grouped grid has one such row per group, prefilled with the group's value. A reader who may not create records gets no blank row.

A **New** button you place above the grid is drawn for every reader. Give it the same roles as the table's `permissions.create`:

```yaml
- type: button
  label: New quote
  action: { action: openSheet, component: quote-sheet }
  visibility: { roles: [admin, member] }
```

:::details When a new record is refused

- A commit missing a required field is refused, with the column named. What you typed stays, to be corrected.
- `Escape` discards an unsaved blank row.

:::

## Seeing changes everywhere

An edit or a delete shows at once in every grid, list, board and calendar on the page, with **Saving…** on the row. Computed fields update from the server's answer. A delete offers **Undo** in a notice, and Alt+T (Option+T on macOS) moves the focus to it.

A signed-in reader's open grid receives changes made elsewhere on its own.

:::details When an edited record leaves a list

- A list whose filter, order or search reads the changed field reads again. The list the edit was made in says « Saved. This list does not show it. » when the record left it.
- A record the writer may no longer read after the edit leaves every list of her page.
- A refused change is put back everywhere, with the reason at the cell or in an alert.
- Counts, totals and charts update once the server answers.
- Undo is not offered after an erasure.
- A change made elsewhere never overwrites a cell being edited: what was typed stays.
- A grid that declares no `columns` edits nothing in place. Declare its columns, with `editable: true` on those to edit.

:::

## Choice columns in a row editor

An action column's `editSelect` is the dropdown a row editor offers for a choice field. Give it exactly one of `options` and `optionsSource`: both, or neither, is refused. `multiple: true` edits a list and saves the picked values as an array.
