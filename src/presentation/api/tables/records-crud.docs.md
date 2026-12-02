# Create, Read and Update

> The single-record lifecycle: the three request shapes, the status each answers with, and the one token that protects a write from overwriting a change it never saw.

Create a record with `POST`, read it with `GET`, change it with `PATCH`. Every write body is the `{ "fields": { … } }` envelope, sent as JSON.

```
POST /api/tables/contacts/records
```

```json
{
  "fields": {
    "email": "john@example.com",
    "first_name": "John",
    "last_name": "Doe"
  }
}
```

A create answers `201` with the stored record: its id, its fields and the authorship the server stamped. Ids are strings (`"42"`).

| Status | Meaning                                                                         |
| ------ | ------------------------------------------------------------------------------- |
| `201`  | Created                                                                         |
| `400`  | A required field is missing, a value fails its type, or a field is not declared |
| `401`  | No session                                                                      |
| `404`  | The table does not exist, or the caller may not reach it                        |
| `409`  | A unique constraint already holds that value, on a record the caller may read   |

A record with many-to-many links is stored with them or not at all, so a retried create never duplicates one.

:::details Create surprises

- A body sent as anything but `application/json` answers `415`. Only the HTML-form routes (`…/records/:id/update`, `…/records/:id/delete`, `…/records/bulk-update`, `…/records/bulk-delete`) take a form post.
- The record you get back leaves out any field, lookup, rollup, count or formula you may not read. This holds for every write that returns a record.
- A caller granted `create` on a table she may not read gets `201` with `{ "created": 1 }` only, and `404` where a reader would get `400`, `409` or `422`.
- A `unique` value held by a record you may not read answers `404`, naming no field. The `409` names the field in `field` and `errors`. On a rule holding several fields unique together, a record collides only when it holds every field of the set.
- A link to a row you may not read fails as a missing row: `400`, nothing written. One such id refuses a whole many-to-many list.
- A record may carry only its many-to-many links; its other fields take their defaults. A required field with no default is still refused.
- A request answered `504` writes nothing, files included. Only a cut that lands while the database is committing may keep the write, so read before you send it again. An inline attachment stored for it is removed.

:::

## Read

`GET /api/tables/:tableId/records/:recordId` answers `200`, or `404` when the record is absent or hidden from you. Fields you may not read are left out.

```
GET /api/tables/contacts/records/42?lang=fr
```

`?lang=` picks the language of translatable fields (`*` returns every language as a map). Without it, `Accept-Language` decides, then the default language. `Content-Language` names the language served.

<!-- sovrium:options getRecordResponseSchema -->

:::details Read parameters that surprise

- `format` accepts only `display` here: `?format=raw` answers `400`. Omit it for raw values.
- `?includeDeleted=true` reaches a trashed row; without it, the row answers `404`.
- A read carries an `ETag`: send it back in `If-None-Match` and an unchanged record answers `304`. A tag taken from another caller never turns a `404` into a `304`.

:::

## Batched reads

`POST /api/reads` answers up to 50 reads in one request: records lists, single records, a table's `aggregate` figures and a view's records. Pages batch their widgets' reads this way on their own.

```json
{
  "reads": [
    {
      "key": "deals-count",
      "path": "/api/tables/deals/aggregate",
      "query": { "aggregate": "value:count" }
    }
  ]
}
```

Each answer, in order, carries its `key`, `status` and `body`, exactly what its GET would answer you. Two identical reads are read once.

:::details When a batched read is refused

- Each read counts against your read budget. A batch that does not fit answers `429` with `Retry-After`, whole.
- On a page, each widget of a refused batch says it was rate limited and offers Retry. The page asks once more on its own when `Retry-After` has passed.
- Not 1 to 50 reads with distinct keys: `400`. Not `application/json`: `415`.
- A path that is not one of the four reads, or a table you may not read, answers that read `404`.

:::

## Update

`PATCH` writes only the fields in the body. It answers `200` with `updatedBy` and `updatedAt` re-stamped.

```json
{ "fields": { "status": "active" } }
```

A many-to-many value **adds** links: `["2"]` on a record linked to `["1", "3"]` leaves all three. An empty list or `null` removes every link you may read. To send the whole set to keep, add `"linkLists": "replace"`:

```json
{ "fields": { "tags": ["1", "3"] }, "linkLists": "replace" }
```

An update is applied whole: if any part fails, the record keeps its previous values and links.

:::details Update refusals

- `404` covers absent, hidden, and visible but not writable. A `404` on `PATCH` does not prove the record is gone.
- A computed field (`formula`, `rollup`, `count`, `lookup`, `autonumber`), `null` included, answers `400` with `Cannot write to readonly field '<name>'`. If your role may not write it at all, it is treated as any field you may not write.
- A link to a row you may not read answers `400`. A many-to-one value equal to the key the record already holds is accepted. A many-to-many list naming any hidden row is refused whole; leave the field out to keep those links.
- `linkLists: replace` never removes a link you may not read. A many-to-many field left out of the body keeps its links.

:::

:::details Writing translatable text

- A plain string fills the writer's language: `?lang=`, else `Accept-Language`, else the default.
- An object such as `{ "fr": "Chemise", "de": null }` sets or removes each language it names and keeps the others. An undeclared language or a non-text value answers `400`.
- A write from one of the app's pages fills that page's language: the `/{lang}/` address, the switcher, `meta.lang`, the browser's language when detected, then the default. An explicit `?lang=` wins.

:::

## Guarding against a lost update

Send the `updatedAt` you read beside `fields`. A write made on an older version answers `409`: reload and retry.

```json
{
  "fields": { "status": "active" },
  "updatedAt": "2025-01-15T10:30:00Z"
}
```

The check is opt-in: without the token, the last write wins. Any write bumps `updatedAt`, from the console and automations too.

:::details When the token is ignored or `409` appears anyway

- The check is skipped when the token is absent, the row has no timestamp, or either value does not parse. It compares to the millisecond.
- On PostgreSQL, a write aborted by a deadlock with another transaction answers `409`, stores nothing, and can be sent again.

:::

## Writing a sheet field

A `sheet` field's document is written by batches of operations, not by `POST` or `PATCH`. See **Writing a Sheet Field**.

## Duplicate

`POST /api/tables/{table}/records/{id}/duplicate` copies a record and answers `201` with the copy, plus `duplicatedFrom` and `children`. `fields` replaces copied values; `children` copies linked child records too.

```json
{
  "fields": { "code": "HBS-2" },
  "children": [{ "table": "tasks", "field": "project" }]
}
```

The copy gets a new id, autonumber and timestamps, and its formulas, rollups, lookups, counts and AI fields recompute. From a page, a row action duplicates its row:

```yaml
action:
  type: fetch
  method: POST
  url: /api/tables/projects/records/$record.id/duplicate
  onSuccess: { type: toast, message: Duplicated } # the grid shows the copy on its own
```

:::details What a duplicate leaves out or refuses

- Attachments, signatures, buttons, sheets, write-only fields and colours set by hand are never copied. A field you may not read takes its default. A link is copied only to records you may read.
- A copied `unique` value collides with `409`; send a new value in `fields`.
- `children` names up to five many-to-one links pointing at the duplicated table. A child's unique fields take their defaults, and grandchildren are not copied. Over 500 children answers `422` ("A record can be duplicated with at most 500 child records"). An entry that is not such a link answers `400`.
- The copy and its children are stored together or not at all. A child's unique clash answers `409` only when you may read every record holding the value, else `404`.
- A record you may not read, a deleted record, or a table or child table you may not create in answers `404`.
- With sign-in, you must be signed in. Without it, a visitor may duplicate on a table open to everyone, within the create limits (10 per address and 1,000 per table every 60 seconds), then `429`.

:::
