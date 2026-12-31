# Record Write Refusals

> The refusals every records write route shares, and the header that shows what a request cost the database.

Use when the person asks: "why does my import answer 400", "the API says readonly field", "my script gets 404 on a record I can see", "how many queries does this request make".

## Operation

No operation ships for this yet: these refusals answer every write route (`POST`, `PATCH`, batch, upsert). Read the status and the message, then fix the body.

```bash
curl -b cookies.txt -X POST http://localhost:3000/api/tables/contacts/records \
  -H 'content-type: application/json' -d '{"fields":{"created_at":"2026-01-01"}}'
# 400 Cannot write to readonly field 'created_at'
```

## Constraints

- A value of the wrong type, or a missing required field, answers `400`.
- A field the table does not declare answers `400` naming it, when you may read or write every field. Where the table holds a field you may neither read nor write, it answers `404` instead, so the answer does not reveal which fields exist.
- A write naming an engine column (`id`, `created_at`, `updated_at`, `deleted_at`, `created_by`, `updated_by`, `deleted_by`) the table does not declare answers `400` with `Cannot write to readonly field '<name>'`. Nothing is written.
- A `created-at`, `updated-at` or `deleted-at` field the table declares, whatever its name, is refused the same way, for every caller.
- A request naming an authorship column the table does not declare, or one you may neither read nor write, answers `400`.
- An id that is not a record key answers `404`. In a batch, an update skips it and a delete or restore answers `404`.
- A record enters and leaves the trash only through the delete and restore routes.

## Constraints on measuring cost

- With `SOVRIUM_DB_QUERY_HEADER=on`, every response carries `X-Sovrium-Db-Queries` (SQL statements issued) and `X-Sovrium-Db-Rows` (rows read). Use it in a test environment to pin a request's cost.
- Keep it off in production: the counts let a caller tell a missing record from a hidden one, which the `404` answers exist to hide.

## Prove it live

Start with `SOVRIUM_DB_QUERY_HEADER=on sovrium start app.yaml`, then `curl -i -b cookies.txt http://localhost:3000/api/tables/contacts/records`: the answer carries `X-Sovrium-Db-Queries`.
