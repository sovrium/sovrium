# Upsert and Delete

> The two writes that are neither a plain create nor a plain update (merging on a key, and removing a row), plus the parameter that decides how values come back on a read.

## Upsert

Upsert creates records or updates the ones matched on unique fields, in one call. Replaying the same payload converges instead of duplicating, which suits a sync from another system. The body always carries a `records` array, even for one row.

```json
{
  "records": [{ "fields": { "email": "john@example.com", "name": "John Doe" } }],
  "fieldsToMergeOn": ["email"],
  "returnRecords": true
}
```

The answer counts what happened. `records` is filled only when `returnRecords` is true.

```json
{ "records": [], "created": 1, "updated": 0 }
```

<!-- sovrium:options upsertRecordsRequestSchema -->

:::details How an upsert matches and refuses

- `fieldsToMergeOn` also answers to `matchFields`.
- A body shaped as a single `{ "fields": … }` with no `records` array is refused with `400`. Wrap it in `records`.
- Rows are written in order. Two rows with the same merge value write one record, which ends with the last row's values; an AI field that row types reads `skipped`.
- A record in the trash is never a match: the upsert creates a new record beside it.
- A `default: $currentUser` fills the rows an upsert creates, never the rows it updates.
- A caller who may not read the table gets `404` and nothing is written. So does a merge on a field her field permissions hide, whether a row holds the value or not.
- A row her row-level rule hides is not a match: the upsert creates a new record instead.
- A link to a row she may not read fails as a missing row would: `400`, and the whole upsert rolls back. A many-to-one value equal to the key the matched row already holds is accepted.

:::

## Delete

`DELETE` moves a row to the trash by default, stamping `deletedAt` and `deletedBy`. Two flags remove it for good.

```
DELETE /api/tables/contacts/records/42                 # to the trash, 204
DELETE /api/tables/contacts/records/42?permanent=true  # gone, 200
DELETE /api/tables/contacts/records/42?purge=true      # gone, with its unshared files, 200
```

`permanent` and `purge` need an admin-equivalent role (see **Roles & RBAC**). Use `purge` when the row owns uploaded files that should not be left behind.

:::details What a delete answers

- Every authorization denial answers `404`: a missing record, a hidden one and one you may not delete look the same. This holds for the bulk routes too (`bulk-delete` needs `delete`, `bulk-update` needs `update`).
- A delete needs read access to the table as well as `delete`. Without `read`, it answers `404`.
- A caller without an admin-equivalent role gets `404` from `permanent` or `purge`, even with `delete`, and nothing is deleted.
- A soft delete answers `204`, except after a `set-null` cascade, which answers `200` with a body. Treat both as success.
- A `restrict` relationship blocking the delete answers `400`.
- `purge` keeps a file another record still names, trashed records included, and a file whose references could not be checked. Files go only after the row's removal commits.
- `permanent` and `purge` also remove a record already in the trash, without firing a second `delete` event.
- With both flags, `permanent` wins.

:::

## Raw values and display values

Reads return stored values. `format=display` wraps each formatted field as `{ value, displayValue, … }`, so the raw value stays there to calculate with.

```
GET /api/tables/orders/records?format=display&timezone=Europe/Paris
```

| Field type                      | Display formatting                                               |
| ------------------------------- | ---------------------------------------------------------------- |
| Currency                        | Symbol, decimal places and locale grouping                       |
| Date, date-time and time        | The configured format; `?timezone=` overrides the rendering zone |
| Duration                        | `h:mm`, `h:mm:ss` or decimal hours, per the field                |
| Single and multiple attachments | The upload constraints the field declares, where it declares any |

Other types come back unchanged, and so does a date with no value or one that does not read as a date: it has no display form, so an empty date reads `null`, never today. Write back the raw value, never the rendered one.

:::details `format` values that are refused

- The single-record read accepts only `display`: `?format=raw` answers `400` there. Omit the parameter for raw values. On the list endpoint `raw` is accepted and changes nothing.
- Signed attachment URLs appear whatever `format` says.

:::
