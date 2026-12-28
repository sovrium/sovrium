# Records Import and Export

> Import a CSV file into a table, from a wizard on a page or from a script, with duplicates skipped, overwritten or created.

Use when the person asks: "import my clients from a spreadsheet", "upload a CSV of orders", "skip rows whose email already exists", "fix the rows that failed and import them again".

## Operation

No operation ships for this yet: put the `openImport` button below on a page; it opens the CSV wizard (File, Columns, Check) for readers allowed to create records. The library block `block/data-table-toolbar` places Import and Export CSV above a grid. A script calls the route the wizard uses:

```bash
curl -b cookies.txt -X POST http://localhost:3000/api/tables/orders/records/import -H 'content-type: application/json' \
  -d '{"records":[{"fields":{"email":"ada@example.com"}}],"strategy":"skip","mergeOn":"email"}'
# {"created":0,"updated":0,"skipped":1}
```

## Config

```yaml
tables:
  - name: orders
    fields: [{ id: 1, name: email, type: email, unique: true }]
    import: { fireEvents: false } # imports fire no webhook or automation
pages:
  - name: orders
    path: /orders
    components:
      - { type: button, content: Import, action: { action: openImport, table: orders } }
```

## Constraints on matching

- `strategy` defaults to `create` (always insert). `skip` leaves alone rows whose unique field matches a record you can read, checked on the server; `overwrite` updates the match, as an upsert. Both need `mergeOn`.
- `mergeOn` must be a field you may read, or `404`. A record you may not read is never a duplicate.
- Columns match fields by name or label, in any declared language, ignoring case and accents (`numero` matches `Numéro`); any match can be changed by hand.
- A single-select or status column with unknown values asks you to map each one to an option, or leave it empty; values match an option's value or label in any language first.
- A translatable field takes one key per language: `name` fills the default, `name.fr` French. An undeclared language answers `400`, and nothing in the chunk is written.

## Constraints on failures

- The wizard parses in the browser and sends chunks of 100. Each chunk is one transaction: one bad value or unique clash refuses it with `400` or `409`; the wizard retries in halves, down to single rows, so every acceptable row lands. A script gets all or nothing per chunk.
- The wizard sets aside rows missing a required value; a required field with a default may be left out of the file. Failed rows download as a CSV with an `error` column: fix it, upload it again.
- A date that names no real day (`2026-02-30`, year `0000`, a bare number) fails its row alone; its `error` cell names the field.
- JSON cells listing together about two thousand objects or more keyed by high whole numbers alone (`{"999":0}`) refuse the chunk with `400`, naming the field.
- A chunk over `API_BODY_LIMIT_BYTES` answers `413`: the wizard sends it again in halves, and a row over the limit on its own lands in the error CSV. A script sends fewer records per call.
- A chunk answered `504` writes none of its rows; only a cut during the commit may keep them, so read before resending.
- A spent write budget or a server failure stops the import; unsent rows read « Not imported: the server was busy. Import this row again later. ».
- Imports pass the validation and field permissions of a batch create and fire webhooks and automations per row, unless `import: { fireEvents: false }`.
- The wizard's words follow the page language; rename them under `sovrium.csvImport.<key>`.

## Prove it live

Run the `curl` twice with `"strategy":"create"`: the second answers `409` on the unique `email`; with `"skip"` it answers `skipped: 1`.
