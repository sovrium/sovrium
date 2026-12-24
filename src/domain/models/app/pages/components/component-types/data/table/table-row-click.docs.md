# Clicking a Row in a Grid

> What a click on a `table` row does: open the record in a panel beside the grid (`rowExpand`), go to a page, open a sheet, or move a player (`onRowClick`).

Use when the person asks: "when I click a client, show me their details", "open the invoice page when I click a row", "show the full record next to the list", "make the details read-only".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: deals
    fields:
      - { id: 1, name: name, type: single-line-text }
      - { id: 2, name: stage, type: single-select, options: [Lead, Won, Lost] }
      - { id: 3, name: notes, type: long-text }
pages:
  - name: deals
    path: /deals
    components:
      - type: table
        dataSource: { table: deals }
        columns: [{ field: name }, { field: stage }]
        rowExpand:
          fields: [name, stage, notes] # any field, column or not
          canEdit: false # a read-only panel
          title: Deal detail
```

## Constraints on `rowExpand`

- `rowExpand: true` opens the row's full record in a panel beside the grid, with every field of the table. An object chooses its `fields`, `canEdit` and `title`.
- `placement: inline` draws the record under its row instead: **Opening a Row Inline**.
- Refused: `rowExpand` with `onRowClick` on the same grid. Keep one; `rowExpand: false` beside `onRowClick` is fine.
- Refused: `rowExpand` on a grid bound to a read endpoint. Open a `sheet` with its own `recordFields` through `onRowClick: { action: openSheet, component: <sheet id> }`.

## Constraints on `onRowClick`

- It takes `{ type: navigate, path: '/deals/$record.id' }`, `{ action: openSheet, component: <sheet id> }` to open a sibling `sheet`, or `{ type: seek, target, time }` to move a video or audio player.
- Refused: any other action (`crud`, `automation`, `toast`, `fetch`…). Open a `sheet` and put the action in its footer.
- A sheet can bind another table or serve two grids.

## Prove it live

Open `/deals` and click a row: a panel titled "Deal detail" shows the name, the stage and the notes, with no edit control.
