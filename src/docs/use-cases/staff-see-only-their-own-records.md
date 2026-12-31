# Staff see only their own records

> Each person reads and changes only the records they created; an admin still sees them all.

Use when the person asks: "each salesperson should only see their own clients", "staff only see what they entered", "keep each person's records private".

## What it means

"Their own" is who created the record, kept by a `created-by` field the engine fills in. `rowLevelPermissions` narrows reads, writes and deletes to rows whose `created_by` is the signed-in person.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
tables:
  - name: clients
    fields:
      - { id: 1, name: name, type: single-line-text, required: true }
      - { id: 2, name: created_by, type: created-by } # stamped on create, never typed
    permissions:
      { read: authenticated, create: authenticated, update: authenticated, delete: authenticated }
    rowLevelPermissions:
      read: { when: { field: created_by, operator: eq, value: $currentUser.id } }
      write: { when: { field: created_by, operator: eq, value: $currentUser.id } }
      delete: { when: { field: created_by, operator: eq, value: $currentUser.id } }
```

## Engine features

- **User & Audit Fields**: `created-by`.
- **Row-Level Permissions**: the `when` rule and `$currentUser.id`.
- **Table Permissions**: the operations the rule narrows.

## Prove it live

`sovrium validate` passes. Two members each create a client: each sees one row, and opening the other's record by its id answers `404`. An admin sees both.

## When they say it's wrong

- "A manager hands clients out": a `user` field `owner` and the same rule on `field: owner`.
- "Managers should see everyone's": an admin-level role is not narrowed; give managers that role.
