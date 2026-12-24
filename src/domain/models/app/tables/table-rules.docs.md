# Table Rules

> Business rules a record write must keep (locks, transitions and validations), refused with the author's own message, whoever writes.

Use when the person asks: "an invoice can't be changed once it's validated", "lock the lines of a paid invoice", "nobody may delete a paid invoice, not even admins", "freeze the amount after approval".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: invoices
    fields:
      - { id: 1, name: number, type: single-line-text }
      - { id: 2, name: amount, type: decimal }
      - { id: 3, name: status, type: single-select, options: [draft, validated, paid] }
    rules:
      - name: invoice-frozen-once-validated
        kind: lock
        when: { field: status, operator: in, value: [validated, paid] }
        fields: [number, amount] # left out: every writable field, minus except
        message: "The invoice number can't change after validation."
  - name: invoice_lines
    fields:
      - { id: 1, name: label, type: single-line-text }
      - {
          id: 2,
          name: invoice,
          type: relationship,
          relatedTable: invoices,
          relationType: many-to-one,
        }
    rules:
      - name: lines-frozen-with-invoice
        kind: lock
        when: { field: invoice.status, operator: in, value: [validated, paid] } # one link deep
        blocks: [update, delete]
        message: This invoice is validated; its lines can no longer change.
```

## Constraints on every rule

- A write that breaks a rule is refused with `400` and the rule's message: **Rule Refusals and Locks**.
- Rules bind every caller: members, admins, automations, the AI chat, the MCP tools and a hosted form's edit. `exemptRoles` frees the roles it lists. `sovrium seed` writes its rows without judging them.
- Permissions are judged first, so a caller who may not reach a record gets `404` before any rule is read.
- `$currentUser` is refused in a rule. To keep a record from some people, use row-level permissions.
- Each write is judged on the record as it stands when it lands. Of two changes at once, the second is judged on what the first left.
- If another path changes the record between the check and the write, the update answers `409` and nothing is written. Read the record again and retry.
- Each upsert row is judged as the update or the create it becomes when the write lands.
- Restoring from the trash is judged as an update that changes no field. Deleting from the trash for good, or purging, is judged as a delete.

## Constraints on a lock

- A lock keeps fields from changing while the stored record matches `when`. `fields` and `except` cannot be combined.
- `blocks: [delete]` also refuses deleting the record, and restoring it.
- `when` may read a field of the record a many-to-one relationship points to, one level deep.
- A write sending a locked field its current value passes, so a form posting every field still saves the free ones.
- A lock never applies to a create.
- Without `message`, the refusal reads « <Label> can no longer be changed. », or « This record can no longer be changed. » for a whole-record lock.
- Allowed status moves and conditions a record must meet: **Transition and Validation Rules**.

## Prove it live

With an invoice `validated`, `PATCH /api/tables/invoices/records/<id>` changing `amount` answers `400` with `"rule": "invoice-frozen-once-validated"`; the same write on a `draft` invoice passes.

<!-- sovrium:options BusinessRuleSchema depth=1 -->

<!-- sovrium:options LockRuleSchema -->
