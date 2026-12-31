# Rule Refusals and Locks

> What a write that breaks a table rule returns on each road, and the `_locks` block that tells a reader what she may still change.

Use when the person asks: "why was my change refused", "grey out the fields that can't change any more", "show which statuses this invoice can move to", "the import failed on a locked row".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: invoices
    fields:
      - { id: 1, name: number, type: single-line-text }
      - { id: 2, name: status, type: single-select, options: [draft, validated, paid] }
    rules:
      - name: paid-invoices-kept
        kind: lock
        when: { field: status, operator: eq, value: paid }
        blocks: [update, delete]
        message: A paid invoice is kept for the accounts; it cannot be deleted.
```

## Constraints on a refused write

- The records API answers `400` with `"code": "VALIDATION_ERROR"`, the first broken rule's `message`, `rule` and `field`, and every broken rule in `errors`, each with its `rule`, `field` and `message`.
- `field` is left out when the caller may not read it, and on a refused delete.
- A batch, an upsert and a bulk form are all or nothing. Each `errors` entry carries its row's `index` and, when it exists, its `recordId`.
- A CSV import that overwrites writes nothing of the refused row's chunk.
- The MCP tools answer an invalid-params error with the message. An automation step fails with it and is not retried. The AI chat reports it. A hosted form shows it beside the field.

## Constraints on `_locks`

- A record read through the API carries a `_locks` block when something is locked for its reader: `fields` (the locked fields, or `"*"` when everything she can write is locked), `delete` and `deleteReason`, `next` (the values each transition field may move to, such as `{ "status": ["paid", "draft"] }`), and `reasons` (each locked field's message).
- Forms, the drawer, the grid, the board and the calendar read it to disable what would be refused.
- It is decided for the reader: a rule exempting her role locks nothing, and it never names a field she may not read.
- A list read judges only rules on the record's own columns. A lock depending on a related record shows on the single-record read.
- The record may have changed since it was read, so every save is still judged. A refusal shows beside the field, in the drawer, or as a toast on the board and the calendar.

## Constraints on the old `conditions`

- A `single-select` field's `conditions: [{ when: completed, then: { readOnly: true } }]` is refused since 0.46.
- Declare the lock on the table instead, which also binds admins unless `exemptRoles` names their role: `{ name: order-frozen-once-completed, kind: lock, when: { field: status, operator: eq, value: completed } }`.

## Prove it live

`GET /api/tables/invoices/records/<id>` on a paid invoice carries `_locks` with `"fields": "*"` and `"delete": true`; `DELETE` on it answers `400` with the rule's message and no `field`.
