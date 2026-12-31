# Upsert and Delete

> Merge records on a unique key so a replayed sync never duplicates, and remove one record to the trash or for good.

Use when the person asks: "sync contacts from my CRM without duplicates", "create or update by email", "delete this record", "erase this record for good".

## Operation

`POST /api/tables/:tableId/records/upsert` creates the records with no match on `fieldsToMergeOn` and updates the others; the body always carries a `records` array, even for one row. It answers `{ "records": [], "created": 1, "updated": 0 }`, `records` filled only with `returnRecords: true`.

```json
{
  "records": [{ "fields": { "email": "john@example.com", "name": "John Doe" } }],
  "fieldsToMergeOn": ["email"],
  "returnRecords": true
}
```

`DELETE` moves a row to the trash, stamping `deletedAt` and `deletedBy`; two flags remove it for good:

```bash
curl -b cookies.txt -X DELETE http://localhost:3000/api/tables/contacts/records/42                  # trash, 204
curl -b cookies.txt -X DELETE "http://localhost:3000/api/tables/contacts/records/42?permanent=true" # gone, 200
curl -b cookies.txt -X DELETE "http://localhost:3000/api/tables/contacts/records/42?purge=true"     # gone with the files named below, 200
```

## Constraints on upsert

- `fieldsToMergeOn` also answers to `matchFields`. A single `{ "fields": … }` with no `records` array is refused with `400`: wrap it in `records`.
- Rows are written in order. Two rows with the same merge value write one record, which ends with the last row's values; an AI field that row types reads `skipped`.
- A record in the trash is never a match: the upsert creates a new record beside it.
- A `default: $currentUser` fills the rows an upsert creates, never the rows it updates.
- A caller who may not read the table gets `404` and nothing is written; so does a merge on a field her field permissions hide, whether a row holds the value or not.
- A row her row-level rule hides is not a match: the upsert creates a new record instead.
- A link to a row she may not read fails as a missing row: `400`, the whole upsert rolls back. A many-to-one value equal to the key the matched row already holds is accepted.

## Constraints on delete

- Every denial answers `404`: missing, hidden and not deletable look the same, on the bulk routes too (`bulk-delete` needs `delete`, `bulk-update` needs `update`). A delete also needs `read`.
- `permanent` and `purge` need an admin-equivalent role (**Roles & RBAC**); anyone else gets `404`, even with `delete`, and nothing is deleted. With both flags, `permanent` wins.
- A soft delete answers `204`, except after a `set-null` cascade: `200` with a body. Treat both as success. A blocking `restrict` relationship answers `400`.
- `purge` also removes every file of the record's attachment fields, lists included, and the image of each `signature` field. One that another record still names, trashed records included, is kept, and so is one whose references could not be checked. Files go only after the removal commits.
- `permanent` and `purge` remove the record's comments and their files too, and a record already in the trash, without a second `delete` event.

## Prove it live

Send the upsert twice: the first answers `created: 1`, the second `updated: 1`, and the table holds one John Doe.

<!-- sovrium:options upsertRecordsRequestSchema -->
