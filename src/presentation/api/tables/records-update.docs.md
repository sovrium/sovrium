# Updating a Record

> Change some fields of one record, replace its links, write translatable text, and stop a write from overwriting a change it never saw.

Use when the person asks: "mark this deal as won from my script", "change a contact's status through the API", "replace the tags on a record", "two people edited the same record and one change was lost".

## Operation

`PATCH /api/tables/:tableId/records/:recordId` writes only the fields in the body and answers `200` with `updatedBy` and `updatedAt` re-stamped; on MCP, `{app}_{table}_update`. Send the `updatedAt` you read to refuse a stale write with `409`:

```json
{ "fields": { "status": "active" }, "updatedAt": "2025-01-15T10:30:00Z" }
```

A many-to-many value **adds** links. To send the whole set to keep, add `"linkLists": "replace"`:

```json
{ "fields": { "tags": ["1", "3"] }, "linkLists": "replace" }
```

## Constraints on links and refusals

- `["2"]` on a record linked to `["1", "3"]` leaves all three. An empty list or `null` removes every link you may read.
- An update is applied whole: if any part fails, the record keeps its previous values and links.
- `404` covers absent, hidden, and visible but not writable. A `404` on `PATCH` does not prove the record is gone.
- A computed field (`formula`, `rollup`, `count`, `lookup`, `autonumber`), `null` included, answers `400` with `Cannot write to readonly field '<name>'`. If your role may not write it at all, it is treated as any field you may not write.
- A link to a row you may not read answers `400`. A many-to-one value equal to the key the record already holds is accepted. A many-to-many list naming any hidden row is refused whole; leave the field out to keep those links.
- `linkLists: replace` never removes a link you may not read. A many-to-many field left out of the body keeps its links.
- A `sheet` field's document is written by batches of operations, not by `PATCH` (**Writing a Sheet Field**).

## Constraints on translatable text

- A plain string fills the writer's language: `?lang=`, else `Accept-Language`, else the default.
- An object such as `{ "fr": "Chemise", "de": null }` sets or removes each language it names and keeps the others. An undeclared language or a non-text value answers `400`.
- A write from one of the app's pages fills that page's language: the `/{lang}/` address, the switcher, `meta.lang`, the browser's language when detected, then the default. An explicit `?lang=` wins.

## Constraints on the lost-update token

- The check is opt-in: without `updatedAt`, the last write wins. Any write bumps `updatedAt`, from the console and automations too. On `409`, reload and retry.
- The check is skipped when the token is absent, the row has no timestamp, or either value does not parse. It compares to the millisecond.
- On PostgreSQL, a write aborted by a deadlock with another transaction answers `409`, stores nothing, and can be sent again.

## Prove it live

`PATCH` with an `updatedAt` older than the record's answers `409` and the record is unchanged; with the current one it answers `200` and a new `updatedAt`.
