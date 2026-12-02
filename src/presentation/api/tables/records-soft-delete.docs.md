# Soft Delete and Restore

> Deleting is non-destructive by default: what a soft delete stamps, what a permanent delete costs, how related rows follow, and how to get a row back.

A delete moves the row to the trash: it stamps the time and `deletedBy`, hides the row from ordinary reads, and keeps it recoverable. Erasing for good is a separate, admin-only operation.

```
DELETE /api/tables/orders/records/123
POST   /api/tables/orders/records/123/restore
```

| Method and path                                                | Description                                        |
| -------------------------------------------------------------- | -------------------------------------------------- |
| `DELETE /api/tables/:tableId/records/:recordId`                | Soft-delete a record                               |
| `DELETE /api/tables/:tableId/records/:recordId?permanent=true` | Permanently delete a record                        |
| `DELETE /api/tables/:tableId/records/:recordId?purge=true`     | Permanently delete a record and its attached files |
| `GET /api/tables/:tableId/trash`                               | Browse soft-deleted records                        |
| `POST /api/tables/:tableId/records/:recordId/restore`          | Restore a soft-deleted record                      |
| `POST /api/tables/:tableId/records/batch/restore`              | Restore many records                               |

The `delete` grant covers both delete and restore, and each operation is written to the record's history.

## Permanent delete and purge

`?permanent=true` removes the row with no way back. `?purge=true` also removes the attached files no other record names. Both need an admin-equivalent role (see **Roles & RBAC**).

```
DELETE /api/tables/orders/records/123?purge=true
```

Use them for genuine erasure, such as a right-to-erasure request. Keep ledgers and audit data on soft delete.

:::details When a permanent delete is refused

- Any caller without an admin-equivalent role gets `404`, even with `delete`, and nothing is deleted.
- A record other rows still link to through a relationship with no `onDelete` answers `409` (`code: CONFLICT`), naming the linking table when you may read it. Unlink or delete those rows first.
- `permanent` leaves files in storage. With both flags, `permanent` wins.
- `purge` keeps any file another record still points at.

:::

## What happens to related rows

The relationship field's `onDelete` decides what happens to the rows that link to a deleted record.

```yaml
tables:
  - id: 1
    name: orders
    permissions:
      delete: ['admin', 'member']
    fields:
      - id: 1
        name: customer_id
        type: relationship
        relatedTable: customers
        onDelete: cascade
```

| `onDelete` | Effect when the parent is deleted                                 |
| ---------- | ----------------------------------------------------------------- |
| `cascade`  | The dependent rows are deleted too                                |
| `set-null` | The foreign-key reference on dependents is cleared; answers `200` |
| `restrict` | The delete is blocked while dependents exist; answers `400`       |

A plain soft delete answers `204` with no body, and a `set-null` cascade `200` with one. Treat both as success.

## Restore

Restore clears `deletedAt`, stamps who restored the row, and fires the table's `restore` webhooks and automations once, never `create`.

| Status | Meaning                                                                        |
| ------ | ------------------------------------------------------------------------------ |
| `200`  | Restored                                                                       |
| `400`  | The record is not deleted                                                      |
| `401`  | No session                                                                     |
| `404`  | Absent or invisible                                                            |
| `409`  | Its value of a `unique` field is now held by a live record the caller may read |

:::details When a restore is refused

- A `unique` value may be taken by a live record while the old one sits in the trash. The restore answers `409` naming the field; change one of the two values, then restore. When you may not read the live record, it answers `404` naming no field.
- On a table with row-level rules, the trashed row's `read` and `delete` rules must admit you, counting every role you hold. Otherwise `404`.
- A batch restore skips rows not in the trash. A missing id, a `unique` clash, or one row you may not restore refuses the whole batch.

:::

## Reading deleted rows

| Parameter              | Result                                     |
| ---------------------- | ------------------------------------------ |
| `?includeDeleted=true` | Active **and** deleted rows in one listing |
| `?deleted=true`        | Deleted rows only: a trash listing         |

A trashed row carries `fields.deleted_at`; a live one does not. The trash takes the same `filter` as the live list, and the same row-level rules. A single-record read reaches a trashed row only with `?includeDeleted=true`.

:::details Trash surprises

- `includeDeleted` must be exactly `true`. Any other value excludes deleted rows.
- A signed-out visitor gets `401` for deleted rows, even on a table whose `read` is `'all'`.
- A caller whose list of the table admits no row gets `404` from the trash and from `?deleted=true`.
- On a table in `auth.scopeTables`, the trash lists only the rows an assignment of yours names.

:::
