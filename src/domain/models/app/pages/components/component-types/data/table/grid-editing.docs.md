# Working in the Grid

> What a `table` with editable columns does unconfigured: the cell cursor, ranges and the fill handle, the trailing row that creates records, and live refresh.

Use when the person asks: "let me edit the amounts right in the table", "work in it like a spreadsheet", "add a quote by typing in the last row", "copy this status down to the rows below".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: quotes
    fields:
      - { id: 1, name: customer, type: single-line-text }
      - { id: 2, name: amount, type: currency, currency: EUR }
      - { id: 3, name: status, type: single-select, options: [draft, sent, signed] }
pages:
  - name: quotes
    path: /quotes
    components:
      - type: table
        dataSource: { table: quotes } # others' changes arrive live
        columns:
          - { field: customer }
          - { field: amount, editable: true }
          - { field: status, editable: true }
```

## Constraints on editing cells

- A double-click opens a cell's editor and `Enter` saves it. Arrow keys move the cursor and Shift-click selects a range of cells.
- A reader who may not write a field sees its value without an editor.
- A grid that declares no `columns` edits nothing in place. Declare its columns, with `editable: true` on those to edit.
- A `datetime` cell reads and saves on its `timeZone`, else the operator zone (`SOVRIUM_TIMEZONE`), whatever the reader's browser zone, as a form does.
- Drag the square at the cursor's corner to copy its value down or across, one record per row; a double-click on it fills down to the end of the neighbouring column.
- A fill value the target column cannot hold is refused, naming the column and what it takes. The rest of the fill still lands.
- An action column's `editSelect` is the dropdown a row editor offers for a choice field. Refused: both `options` and `optionsSource`, or neither. `multiple: true` saves the picked values as an array.

## Constraints on adding records

- Type into the grid's blank last row and press `Enter` to create a record. A grouped grid has one per group, prefilled with the group's value.
- In a grid showing one record's lines, the new line belongs to that record. When the filter leaves several values possible, the field stays empty. A grid that reads through a `view` does the same with the view's `equals` filters.
- A reader who may not create gets none. An empty grid offers it under its message as « New <label> », else « New record ».
- Refused: a commit missing a required field, with the column named. What was typed stays, to be corrected. `Escape` discards an unsaved blank row.
- A **New** button placed above the grid is drawn for every reader: give it `visibility: { roles: [admin, member] }`, the same roles as the table's `permissions.create`.

## Constraints on live changes

- An edit or a delete shows at once in every grid, list, board and calendar on the page, with **Saving…** on the row (an auto-saved table says it in its save status). Computed fields update from the server's answer.
- A delete offers **Undo** in a notice; Alt+T (Option+T on macOS) moves the focus to it. Undo is not offered after an erasure.
- A signed-in reader's open grid receives changes made elsewhere on its own. A change made elsewhere never overwrites a cell being edited.
- A list whose filter, order or search reads the changed field reads again. The list the edit was made in says « Saved. This list does not show it. » when the record left it.
- A record the writer may no longer read after the edit leaves every list of her page.
- A refused change is put back everywhere, with the reason at the cell or in an alert. Counts, totals and charts update once the server answers.

## Prove it live

Double-click an amount on `/quotes`, type `1500` and press `Enter`: **Saving…** shows on the row, and a reload keeps the new amount.
