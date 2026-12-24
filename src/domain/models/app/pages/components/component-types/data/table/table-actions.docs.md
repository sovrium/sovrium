# Row and Bulk Actions

> Buttons on every row of a `table`: confirmations, conditions on the row, a menu, and who sees them.

Use when the person asks: "add a delete button on each client", "ask before deleting", "only show Call when there is a phone number", "put the row actions in a menu".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: customers
    fields:
      - { id: 1, name: name, type: single-line-text }
      - { id: 2, name: phone, type: phone-number }
pages:
  - name: customers
    path: /customers
    components:
      - type: table
        dataSource: { table: customers }
        rowActions: { display: menu } # one … button per row
        columns:
          - { field: name }
          - type: actions
            actions:
              - label: Call
                action: { type: navigate, path: '/customers/$record.id/call' }
                visibleWhen: { field: phone, isNotEmpty: true } # only rows with a phone
              - label: Delete
                variant: destructive
                confirm: Delete this customer?
                action: { type: crud, operation: delete, table: customers }
```

## Constraints on row actions

- `$record.<field>` in a path or a prompt reads from the row that was pressed.
- The confirm opens a dialog with Cancel first. Its button is red only for a `destructive` action or a delete. `variant` is never implied: a `confirm` alone keeps the default button.
- A `crud` action with `confirm: true` asks with its `confirmMessage`, or a default prompt in the page language. An item's own `confirm` wins over it.
- `rowActions: { display: menu }` draws one `…` button per row, named after its row ("Actions for Ada Lovelace"). Several action columns share one menu per row.
- A navigation to an address that is neither a same-site path nor `http(s)` is not followed. `openInNewTab: true` opens a new tab instead.
- `capability` on an action column hides the whole column, header included, from a reader without that power. A field column takes no `capability`.
- Acting on the rows a reader ticks: **Bulk Actions on Selected Rows**.

## Constraints on conditions

- `visibleWhen` offers an action only on rows that match, with the operators of `cellStyle` (`eq`, `neq`, `in`, `isEmpty`…).
- `disabledWhen` keeps it drawn but disabled, and `disabledReason` (`Already paid`) says why in its tooltip.
- An action whose `visibleWhen` reads a field the reader may not read is not offered to her.
- `disabledWhen` is judged on the whole record, so a reader learns whether an action is available. Write it on a field she may read if the outcome must stay private.
- Refused: `visibleWhen` or `disabledWhen` naming a write-only presence flag (`_writeOnly.<field>`).

## Constraints on account lists

- A grid bound to an account list (`dataSource: { auth: apiKeys }`, `sessions`, `passkeys`, `members` or `invitations`) runs `revokeApiKey`, `revokeSession`, `removePasskey`, `resendInvitation`, `revokeInvitation`, `setRole` and `renamePasskey`, each on `target: $record.id`, and re-reads its rows once the server accepts.
- `apiKeys` lists `name`, `prefix`, `lastUsedAt` and `expiresAt`, never the key itself.
- `sessions`, `passkeys` and `apiKeys` are the reader's own. `members` and `invitations` need a reader allowed to administer accounts, and are left off the page for anyone else.
- A refused account action shows its `onError.toast`, else the server's message.

## Prove it live

Open `/customers`, open a row's `…` menu and pick **Delete**: a dialog asks "Delete this customer?", and confirming removes the row.
