# Batch Operations

> Write many records in one request: the five endpoints, their per-request ceilings, and the all-or-nothing rule that makes a partial import impossible.

Use when the person asks: "import 500 contacts at once", "update the status of many records", "delete these 20 rows in one go", "restore everything I deleted by mistake".

## Operation

No operation ships for this yet: call the routes. A batch runs in one transaction: if any record fails, nothing is written. `returnRecords: true` returns the affected rows; otherwise the answer is a summary.

| Method and path                                   | Does        | Max per request |
| ------------------------------------------------- | ----------- | --------------- |
| `POST /api/tables/:tableId/records/batch`         | Create      | 1000            |
| `PATCH /api/tables/:tableId/records/batch`        | Update      | 100             |
| `DELETE /api/tables/:tableId/records/batch`       | Soft delete | 100             |
| `POST /api/tables/:tableId/records/batch/restore` | Restore     | 100             |
| `POST /api/tables/:tableId/records/upsert`        | Upsert      | 100             |

```json
{
  "records": [
    { "fields": { "email": "alice@example.com", "name": "Alice" } },
    { "id": "2", "fields": { "status": "archived" } }
  ],
  "returnRecords": true
}
```

Create sends `fields` only; update adds each record's `id`. Delete sends `{ "ids": ["1", "2"], "permanent": false }`, restore `{ "ids": ["1", "2"] }`. Upsert matches on `fieldsToMergeOn` (**Upsert and Delete**).

## Constraints

- Every batch needs the `fields` envelope and at least one entry. Permissions apply per record; webhooks and record automations fire once per row, after the commit.
- Create answers `201` when every record is created. A many-to-many takes ids as in a single create: `{ "labels": ["1", "2"] }`.
- Update is partial. An `id` that matches no record is skipped; the same `id` twice is written once, the later entry winning where they overlap.
- Delete reads `permanent` from the body: a `?permanent=true` query string has no effect here, the request soft-deletes and reports success.
- Restore skips records not in the trash; each one brought back fires its own `restore` webhooks and automations. An upsert match fires `update` events even when nothing changed.
- `400`: an empty array, more entries than the ceiling, or any record failing validation, a check, a foreign key or a not-null. A link to a row you may not read fails as a missing row: `400`. A missing `id` in an update or a restore rolls the batch back.
- `409`: a value collides with a `unique` field, on create, update and upsert. When you may not read the colliding record, `404` instead, naming no field.
- `404`: a table that does not exist or that you may not read.
- A `permanent` delete needs an admin-equivalent role (**Roles & RBAC**); anyone else gets `404`. It removes the records' comments and their files, and leaves the files of the records' own fields in storage.
- A caller granted `create` on a table she may not read gets `201` with `{ "created": <count> }` only, and `404` where a reader would get `400`, `409` or `422`.

## Prove it live

`POST /api/tables/contacts/records/batch` with two records, one missing a required field, answers `400` and the table still holds neither.

<!-- sovrium:options batchCreateRecordsRequestSchema -->
