# Row and Bulk Actions

> Buttons on every row of a grid, and actions on the rows a reader selects: confirmations, conditions, menus and who sees them.

An action column puts buttons on every row of a `table`. Each item runs an action, after an optional `confirm`.

```yaml
- type: table
  dataSource: { table: customers }
  columns:
    - { field: name }
    - type: actions
      actions:
        - label: Call
          action: { type: navigate, path: '/customers/$record.id/call' }
          visibleWhen: { field: phone, isNotEmpty: true } # only on rows with a phone
        - label: Delete
          variant: destructive
          confirm: Delete this customer?
          action: { type: crud, operation: delete, table: customers }
```

The confirm opens a dialog with Cancel first. Its button is red only for a `destructive` action or a delete. `$record.<field>` in a path or a prompt reads from the row that was pressed.

## Showing actions in a menu

`rowActions: { display: menu }` draws one `…` button per row instead of a row of buttons. It is named after its row, such as "Actions for Ada Lovelace".

```yaml
- type: table
  dataSource: { table: customers }
  rowActions: { display: menu }
  columns:
    - { field: name }
    - type: actions
      actions:
        - { label: Open, action: { type: navigate, path: '/customers/$record.id' } }
```

## Showing an action on some rows

`visibleWhen` offers an action only on rows that match, with the operators of `cellStyle`. `disabledWhen` keeps it drawn but disabled, and `disabledReason` says why in its tooltip.

```yaml
- type: table
  dataSource: { table: invoices }
  columns:
    - { field: number }
    - type: actions
      actions:
        - label: Send reminder
          disabledWhen: { field: status, eq: paid }
          disabledReason: Already paid
          action: { type: automation, name: send-reminder }
```

:::details Row actions that surprise

- `variant` is never implied: a `confirm` alone keeps the default button.
- An action whose `visibleWhen` reads a field the reader may not read is not offered to her.
- `disabledWhen` is judged on the whole record, so a reader learns whether an action is available. Write the condition on a field she may read if the outcome must stay private.
- `visibleWhen` and `disabledWhen` cannot name a write-only presence flag (`_writeOnly.<field>`). The config is refused.
- `capability` on an action column hides the whole column, header included, from a reader without that power. A field column takes no `capability`.
- With `display: menu`, several action columns share one menu per row.
- A `crud` action with `confirm: true` asks with its `confirmMessage`, or a default prompt in the page language. An item's own `confirm` wins over it.
- A navigation to an address that is neither a same-site path nor `http(s)` is not followed. `openInNewTab: true` opens a new tab instead.

:::

## Acting on selected rows

`selection: { mode: multiple }` adds checkboxes. Once rows are ticked, the bottom bar reads `3 selected`, then **Export selected**, **Delete** for a reader who may delete, and your `bulkActions`.

```yaml
- type: table
  dataSource: { table: shipments }
  selection: { mode: multiple }
  bulkActions:
    - label: Mark shipped
      confirm: Mark {count} shipments as shipped?
      action: { type: crud, operation: update, table: shipments, data: { status: shipped } }
```

`{count}` in a prompt is replaced by the number of selected rows. A bulk action sends one request for the whole selection.

:::details What selection does at the edges

- Checkboxes appear only when ticked rows can be acted on. `showCheckboxes: true` forces them, `false` hides them.
- `confirm` can be an object `{ message, confirmLabel, cancelLabel }` that names the two buttons.
- A bulk action that deletes replaces the built-in **Delete**.
- A bulk update is checked against each row it writes, as a single update is, and a key that names no field writes nothing.
- When the reader has sent too many writes, a toast says how many seconds to wait. The rows and the selection stay as they were.
- **Export selected** on a grid bound to a read endpoint writes the rows in hand, over the visible columns. A text cell starting with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading `'`, so a spreadsheet reads it as text.

:::

## Actions on account lists

A grid bound to an account list (`dataSource: { auth: apiKeys }`, `sessions`, `passkeys`, `members` or `invitations`) runs account methods on its rows: `revokeApiKey`, `revokeSession`, `removePasskey`, `resendInvitation`, `revokeInvitation`, `setRole` and `renamePasskey`, each on `target: $record.id`. The grid re-reads its rows once the server accepts.

:::details What account lists show

- `apiKeys` lists `name`, `prefix`, `lastUsedAt` and `expiresAt`, never the key itself.
- `sessions`, `passkeys` and `apiKeys` are the reader's own. `members` and `invitations` need a reader allowed to administer accounts, and are left off the page for anyone else.
- A refused account action shows its `onError.toast`, else the server's message.

:::

## Related reading

- **Tables & Filter Bars**: the grid these actions sit in.
- **Actions**: every action type a button can run.
