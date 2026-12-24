# Bulk Actions on Selected Rows

> Checkboxes on a `table`, and the actions a reader runs on every row she ticks: export, delete, and your own `bulkActions`.

Use when the person asks: "let me tick several orders and mark them shipped", "delete many records at once", "export only the rows I select", "ask before changing them all".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: shipments
    fields:
      - { id: 1, name: reference, type: single-line-text }
      - { id: 2, name: status, type: single-select, options: [pending, shipped] }
pages:
  - name: shipments
    path: /shipments
    components:
      - type: table
        dataSource: { table: shipments }
        selection: { mode: multiple }
        bulkActions:
          - label: Mark shipped
            icon: truck # a Lucide icon before the label
            confirm: Mark {count} shipments as shipped? # {count} is the number ticked
            action: { type: crud, operation: update, table: shipments, data: { status: shipped } }
```

## Constraints on selection

- Once rows are ticked, the bottom bar reads `3 selected`, then **Export selected**, **Delete** for a reader who may delete, and your `bulkActions`.
- Checkboxes appear only when ticked rows can be acted on. `showCheckboxes: true` forces them, `false` hides them.
- **Export selected** on a grid bound to a read endpoint writes the rows in hand, over the visible columns. A text cell starting with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading `'`, so a spreadsheet reads it as text.

## Constraints on bulk actions

- A bulk action sends one request for the whole selection.
- A bulk action takes at most 100 rows. A larger selection is refused whole: the rows stay as they were and the action's `onError` toast shows.
- A bulk update is checked against each row it writes, as a single update is. A key that names no field writes nothing.
- A bulk action that deletes replaces the built-in **Delete**.
- A bulk action that deletes or is `destructive` always asks, with its `confirm` or a question in the page language; `destructive` also asks in the danger tone.
- `confirm` can be an object `{ message, confirmLabel, cancelLabel }` that names the two buttons. An empty `confirm` asks that question and is warned: write the question or remove the key.
- `variant` takes a row action's values. Refused: `variant: outline`, `link` and `fab`.
- When the reader has sent too many writes, a toast says how many seconds to wait. The rows and the selection stay as they were.

## Prove it live

Tick three rows on `/shipments` and press **Mark shipped**: the dialog asks "Mark 3 shipments as shipped?", and confirming sets all three to shipped.
