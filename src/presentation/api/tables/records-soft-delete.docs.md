# Soft Delete and Restore

> Deleting is non-destructive by default: what a soft delete stamps, what a permanent delete costs, and how linked rows follow their parent.

Use when the person asks: "delete an order but keep it recoverable", "erase a customer for good", "what happens to the orders when I delete the customer", "stop deleting a client who still has invoices".

## Operation

No operation ships for this yet: call the routes, and set `onDelete` on the link in the config below. A delete moves the row to the trash, stamps the time and `deletedBy`, and hides it from ordinary reads.

| Method and path                                                | Does                                      |
| -------------------------------------------------------------- | ----------------------------------------- |
| `DELETE /api/tables/:tableId/records/:recordId`                | Soft-delete a record                      |
| `DELETE /api/tables/:tableId/records/:recordId?permanent=true` | Permanently delete a record               |
| `DELETE /api/tables/:tableId/records/:recordId?purge=true`     | Permanently delete it and the files below |
| `GET /api/tables/:tableId/trash`                               | Browse soft-deleted records               |
| `POST /api/tables/:tableId/records/:recordId/restore`          | Restore a soft-deleted record             |
| `POST /api/tables/:tableId/records/batch/restore`              | Restore many records                      |

## Config

```yaml
tables:
  - name: customers
    fields: [{ id: 1, name: name, type: single-line-text }]
  - name: orders
    fields:
      - { id: 1, name: customer, type: relationship, relatedTable: customers, onDelete: cascade }
    permissions: { read: [admin, member], delete: [admin, member] }
```

## Constraints on delete

- The `delete` grant covers both delete and restore, and each is written to the record's history.
- `?permanent=true` removes the row with no way back, its comments and their files with it; `?purge=true` also removes every file of its attachment fields, lists included, and the image of each `signature` field, when no other record names it. Keep ledgers and audit data on soft delete.
- Erasing a person's account is done elsewhere: **What Erasure Removes**. So is erasing a customer organisation: **Erasing an Organization**.
- Both need an admin-equivalent role (**Roles & RBAC**). Anyone else gets `404`, even with `delete`, and nothing is deleted.
- A record other rows still link to through a relationship with no `onDelete` refuses a permanent delete with `409` (`code: CONFLICT`), naming the linking table when you may read it. Unlink or delete those rows first.
- `permanent` leaves the files of the record's own fields in storage. With both flags, `permanent` wins. `purge` keeps any file another record still points at.
- A record in the trash keeps its comments and their files; they answer `404` until it is restored.

## Constraints on linked rows

- `onDelete: cascade`: the dependent rows are deleted too, with their comments when the delete is permanent.
- `onDelete: set-null`: the reference on dependents is cleared; the delete answers `200` with a body.
- `onDelete: restrict`: the delete is blocked while dependents exist; it answers `400`.
- A plain soft delete answers `204` with no body. Treat `200` and `204` both as success.

## Prove it live

`DELETE /api/tables/customers/records/3` answers `204`; `GET /api/tables/customers/records/3` now answers `404`, and `?deleted=true` on the list shows it. Restoring is in **Restore and Trash**.
