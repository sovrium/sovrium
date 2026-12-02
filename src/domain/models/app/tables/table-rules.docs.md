# Table Rules

> Business rules a record write must keep (locks, transitions and validations), refused with the author's own message, whoever writes.

A table's `rules` say what makes a write valid beyond each field's own check. A write that breaks one is refused with `400` and the rule's message.

```yaml
tables:
  - name: invoices
    fields:
      - { name: number, type: single-line-text }
      - { name: amount, type: decimal }
      - { name: status, type: single-select, options: [draft, validated, paid] }
    rules:
      - name: invoice-frozen-once-validated
        kind: lock
        when: { field: status, operator: in, value: [validated, paid] }
        fields: [number, amount]
        message: "The invoice number can't change after validation."
```

Rules bind every caller: members, admins, automations, the AI chat, the MCP tools and a hosted form's edit. `exemptRoles` frees the roles it lists. `sovrium seed` writes its rows without judging them.

Permissions are judged first, so a caller who may not reach a record gets `404` before any rule is read. See [Table Permissions](/en/docs/table-permissions).

:::details How rules are judged on concurrent and bulk writes

- Each write is judged on the record as it stands when it lands. Of two changes at once, the second is judged on what the first left.
- If another path changes the record between the check and the write, the update answers `409` and nothing is written. Read the record again and retry.
- Each upsert row is judged as the update or the create it becomes when the write lands.
- Restoring from the trash is judged as an update that changes no field. Deleting from the trash for good, or purging, is judged as a delete.

:::

<!-- sovrium:options BusinessRuleSchema depth=1 -->

## Lock

A lock keeps fields from changing while the stored record matches `when`. `fields` names the locked fields; left out, every writable field is locked except those `except` lists. `blocks: [delete]` also refuses deleting the record, and restoring it.

`when` may read a field of the record a many-to-one relationship points to, one level deep, so an invoice's lines freeze with it:

```yaml
tables:
  - name: invoice_lines
    fields:
      - { name: label, type: single-line-text }
      - { name: invoice, type: relationship, relatedTable: invoices, relationType: many-to-one }
    rules:
      - name: lines-frozen-with-invoice
        kind: lock
        when: { field: invoice.status, operator: in, value: [validated, paid] }
        blocks: [update, delete]
        message: This invoice is validated; its lines can no longer change.
```

:::details When a lock passes or is refused

- A write sending a locked field its current value passes, so a form posting every field still saves the free ones.
- A lock never applies to a create.
- `fields` and `except` cannot be combined.
- `$currentUser` is refused in a rule. To keep a record from some people, use row-level permissions.
- Without `message`, the refusal reads « <Label> can no longer be changed. », or « This record can no longer be changed. » for a whole-record lock.

:::

<!-- sovrium:options LockRuleSchema -->

## Transition

A transition lists the moves a `single-select` or `status` field may make. `*` as a `from` stands for any value, an empty field included.

```yaml
rules:
  - name: invoice-status-flow
    kind: transition
    field: status
    initial: [draft] # where a new record may start
    allow:
      - { from: draft, to: [validated] }
      - { from: validated, to: [paid, draft] }
      - { from: '*', to: [cancelled] }
    message: An invoice moves draft, then validated, then paid.
```

A move no entry allows is refused. A write that leaves the field out, or sends its current value, passes. With `initial`, the field's `default` must be one of its values.

<!-- sovrium:options TransitionRuleSchema -->

## Validate

A validation states a condition, `require`, the record must meet after the write. With `if`, it applies only to records matching `if` after the write. `message` is required.

```yaml
rules:
  - name: validated-needs-lines
    kind: validate
    on: [update]
    if: { field: status, operator: eq, value: validated }
    require: { field: line_count, operator: neq, value: 0 }
    message: A validated invoice needs at least one line.
```

To judge a value computed from other records, read it through a `count` or `rollup` field. A rule cannot compare a value with the one it replaces.

<!-- sovrium:options ValidateRuleSchema -->

## What a refused write returns

The records API answers `400` with the first broken rule's message, `rule` and `field`, and every broken rule in `errors`:

```json
{
  "success": false,
  "code": "VALIDATION_ERROR",
  "message": "The invoice number can't change after validation.",
  "field": "number",
  "rule": "invoice-frozen-once-validated",
  "errors": [
    {
      "rule": "invoice-frozen-once-validated",
      "field": "number",
      "message": "The invoice number can't change after validation."
    }
  ]
}
```

:::details Batches, imports and other callers

- `field` is left out when the caller may not read it, and on a refused delete.
- A batch, an upsert and a bulk form are all or nothing. Each `errors` entry carries its row's `index` and, when it exists, its `recordId`.
- A CSV import that overwrites writes nothing of the refused row's chunk.
- The MCP tools answer an invalid-params error with the message. An automation step fails with it and is not retried. The AI chat reports it. A hosted form shows it beside the field.

:::

## What a reader may still change

A record read through the API carries a `_locks` block when something is locked for its reader:

```json
"_locks": {
  "fields": ["number", "amount"],
  "delete": true,
  "deleteReason": "A paid invoice is kept for the accounts; it cannot be deleted.",
  "next": { "status": ["paid", "draft"] },
  "reasons": { "number": "The invoice number can't change after validation." }
}
```

`fields` is `"*"` when everything she can write is locked. `next` lists the values each transition field may move to. Forms, the drawer, the grid, the board and the calendar read it to disable what would be refused.

:::details When `_locks` is missing or out of date

- It is decided for the reader: a rule exempting her role locks nothing, and it never names a field she may not read.
- A list read judges only rules on the record's own columns. A lock depending on a related record shows on the single-record read.
- The record may have changed since it was read, so every save is still judged. A refusal shows beside the field, in the drawer, or as a toast on the board and the calendar.

:::

:::details Migrating from `conditions`

A `single-select` field's `conditions: [{ when: completed, then: { readOnly: true } }]` is refused from 0.46. Declare the lock on the table, which also binds admins unless `exemptRoles` names their role:

```yaml
rules:
  - name: order-frozen-once-completed
    kind: lock
    when: { field: status, operator: eq, value: completed }
```

:::
