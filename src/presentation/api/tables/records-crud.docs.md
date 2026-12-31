# Create, Read and Update

> Create one record and read it back: the request shape, the status each answers with, and the read parameters that surprise.

Use when the person asks: "add a contact from my website", "create a record through the API", "get one record by its id", "read the French version of this product".

## Operation

`POST /api/tables/:tableId/records` creates, `GET /api/tables/:tableId/records/:recordId` reads; on MCP, `{app}_{table}_create` and `{app}_{table}_read`. To change a record, see **Updating a Record**.

```bash
curl -b cookies.txt -X POST http://localhost:3000/api/tables/contacts/records \
  -H 'content-type: application/json' \
  -d '{"fields":{"email":"john@example.com","first_name":"John","last_name":"Doe"}}'
curl -b cookies.txt "http://localhost:3000/api/tables/contacts/records/42?lang=fr"
```

## Constraints on create

- `201` with the stored record: its id (a string, `"42"`), its fields and the stamped authorship. `400`: a required field missing, a value failing its type, or an undeclared field. `401`: no session. `404`: no such table, or you may not reach it. `409`: a unique value already held by a record you may read.
- A body sent as anything but `application/json` answers `415`. Only the HTML-form routes (`…/records/:id/update`, `…/records/:id/delete`, `…/records/bulk-update`, `…/records/bulk-delete`) take a form post.
- The record returned leaves out any field, lookup, rollup, count or formula you may not read, on every write that returns a record.
- A caller granted `create` on a table she may not read gets `201` with `{ "created": 1 }` only, and `404` where a reader would get `400`, `409` or `422`.
- A `unique` value held by a record you may not read answers `404`, naming no field. The `409` names the field in `field` and `errors`. On a rule holding several fields unique together, a record collides only when it holds every field of the set.
- A link to a row you may not read fails as a missing row: `400`, nothing written. One such id refuses a whole many-to-many list.
- A record with many-to-many links is stored with them or not at all, so a retried create never duplicates one. It may carry only its links; its other fields take their defaults, and a required field with no default is still refused.
- A `504` writes nothing, files included. Only a cut that lands while the database commits may keep the write: read before you send it again. An inline attachment stored for it is removed.

## Constraints on read

- `200`, or `404` when the record is absent or hidden from you. Fields you may not read are left out.
- `?lang=` picks the language of translatable fields (`*` returns every language as a map). Without it, `Accept-Language` decides, then the default language. `Content-Language` names the language served.
- `format` accepts only `display` here: `?format=raw` answers `400`. Omit it for raw values.
- `?includeDeleted=true` reaches a trashed row; without it, the row answers `404`.
- A read carries an `ETag`: send it in `If-None-Match` and an unchanged record answers `304`. A tag taken from another caller never turns a `404` into a `304`.

## Prove it live

The `POST` above answers `201` with `"id"`; `GET` on that id answers the same `fields`. Sending it again with the same unique `email` answers `409`.

<!-- sovrium:options getRecordResponseSchema -->
