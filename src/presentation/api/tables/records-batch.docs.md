# Batch Operations

> Writing many records in one request: the five endpoints, their per-request ceilings, and the all-or-nothing rule that makes a partial import impossible.

A batch runs in one transaction: if any record fails, nothing is written. Pass `returnRecords: true` to get the affected rows back; otherwise the answer is a summary.

```json
{
  "records": [
    { "fields": { "email": "alice@example.com", "name": "Alice" } },
    { "fields": { "email": "bob@example.com", "name": "Bob" } }
  ],
  "returnRecords": true
}
```

| Method and path                                   | Operation   | Maximum per request |
| ------------------------------------------------- | ----------- | ------------------- |
| `POST /api/tables/:tableId/records/batch`         | Create      | 1000                |
| `PATCH /api/tables/:tableId/records/batch`        | Update      | 100                 |
| `DELETE /api/tables/:tableId/records/batch`       | Soft delete | 100                 |
| `POST /api/tables/:tableId/records/batch/restore` | Restore     | 100                 |
| `POST /api/tables/:tableId/records/upsert`        | Upsert      | 100                 |

Every batch needs the `fields` envelope and at least one entry. Table and field permissions apply per record, and webhooks and record automations fire once per row, after the commit.

## Create

`POST …/records/batch` answers `201` when every record is created. A many-to-many field takes the related ids, as in a single create: `{ "title": "Release notes", "labels": ["1", "2"] }`.

<!-- sovrium:options batchCreateRecordsRequestSchema -->

## Update

Each entry names the record `id` and the fields to change. Updates are partial.

```json
{
  "records": [
    { "id": "1", "fields": { "status": "active" } },
    { "id": "2", "fields": { "status": "archived" } }
  ]
}
```

An `id` that matches no record is skipped. The same `id` twice is written once, the later entry winning where they overlap.

## Delete

```json
{ "ids": ["1", "2", "3"], "permanent": false }
```

`permanent` goes in the body. A `?permanent=true` query string has no effect here: the request soft-deletes and reports success.

## Restore

```json
{ "ids": ["1", "2", "3"] }
```

Records not in the trash are skipped. Each record brought back fires its own `restore` webhooks and automations.

## Upsert

Upsert matches on `fieldsToMergeOn` (alias `matchFields`), patches a match and inserts the rest. A match fires `update` events even when nothing changed. See **Upsert and Delete**.

:::details Why a whole batch is refused

- `400`: an empty array, more entries than the ceiling, or any record failing validation, a check, a foreign key or a not-null.
- `409`: a value collides with a `unique` field, on create, update and upsert. When the colliding record is one you may not read, the batch answers `404` instead, naming no field.
- `404`: a table that does not exist or that you may not read.
- A link to a row you may not read fails as a missing row: `400`.
- A missing `id` in an update or a restore rolls the batch back.
- A `permanent` delete needs an admin-equivalent role (see **Roles & RBAC**); anyone else gets `404`. It leaves attached files in storage.
- A caller granted `create` on a table she may not read gets `201` with `{ "created": <count> }` only, and `404` where a reader would get `400`, `409` or `422`.

:::
