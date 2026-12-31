# Restore and Trash

> Get a deleted record back, list what is in the trash, and read deleted rows beside live ones.

Use when the person asks: "undo that delete", "restore the invoice I deleted yesterday", "show me what's in the trash", "list every record, deleted ones included".

## Operation

No operation ships for this yet: call the routes. Restore clears `deletedAt`, stamps who restored the row, and fires the table's `restore` webhooks and automations once, never `create`.

```bash
curl -b cookies.txt -X POST http://localhost:3000/api/tables/orders/records/123/restore
curl -b cookies.txt -X POST http://localhost:3000/api/tables/orders/records/batch/restore \
  -H 'content-type: application/json' -d '{"ids":["123","124"]}'
curl -b cookies.txt "http://localhost:3000/api/tables/orders/records?deleted=true"
```

## Constraints on restore

- `200`: restored. `400`: the record is not deleted. `401`: no session. `404`: absent or invisible. `409`: its value of a `unique` field is now held by a live record you may read.
- On that `409`, change one of the two values, then restore. When you may not read the live record, it answers `404` naming no field.
- The `409` names the field, never the value. In an app serving organisations, only a record of the same one collides: a value another organisation uses refuses nothing.
- On a table with row-level rules, the trashed row's `read` and `delete` rules must admit you, counting every role you hold. Otherwise `404`.
- A batch restore skips rows not in the trash. A missing id, a `unique` clash, or one row you may not restore refuses the whole batch.

## Constraints on reading deleted rows

- `?includeDeleted=true` lists active **and** deleted rows; `?deleted=true` lists deleted rows only, like `GET /api/tables/:tableId/trash`.
- `includeDeleted` must be exactly `true`. Any other value excludes deleted rows.
- A trashed row carries `fields.deleted_at`; a live one does not. A single-record read reaches a trashed row only with `?includeDeleted=true`.
- The trash takes the same `filter` as the live list, and the same row-level rules.
- A signed-out visitor gets `401` for deleted rows, even on a table whose `read` is `'all'`.
- A caller whose list of the table admits no row gets `404` from the trash and from `?deleted=true`.
- On a table in `auth.scopeTables`, the trash lists only the rows an assignment of yours names.

## Prove it live

After the first `POST`, `GET /api/tables/orders/records/123` answers `200` again and the row is gone from `?deleted=true`.
