# Records Import and Export

> Moving bulk data in and out of a table three ways (a CSV wizard in the grid, an export endpoint, and spreadsheet clipboard), all of them ordinary Records writes underneath, and printing a view from a document laid out for paper.

Clipboard paste works in every grid with no configuration. Import and export are buttons you place on the page: `openImport` opens the CSV wizard for a table, for readers allowed to create records.

```yaml
type: button
content: Import
action: { action: openImport, table: orders }
```

The library block `block/data-table-toolbar` places Import and Export CSV above a grid.

## CSV import

The wizard has three steps: File, Columns and Check. It parses the file in the browser, previews it, and sends rows to the import route in chunks of 100. Scripts can call the route directly:

```
POST /api/tables/:tableId/records/import
{ "records": [{ "fields": { "email": "ada@example.com" } }], "strategy": "skip", "mergeOn": "email" }
→ { "created": 0, "updated": 0, "skipped": 1 }
```

| Duplicate mode | Effect                                                                                      |
| -------------- | ------------------------------------------------------------------------------------------- |
| Skip           | Rows whose unique field matches a record you can read are left alone, checked on the server |
| Overwrite      | The matching record is updated, as an upsert                                                |
| Create         | A new record is inserted regardless                                                         |

`strategy` defaults to `create`; `skip` and `overwrite` need `mergeOn`. Columns are matched to fields by name or label, in any declared language, ignoring case and accents (`numero` matches `Numéro`). You can change any match by hand.

The wizard imports the rows it can and reports the rest. Failed rows download as a CSV with an `error` column: fix it and upload it again. A script calling the route gets all or nothing per chunk.

:::details Import rules and refusals

- The wizard sets aside rows missing a required value. A required field with a default may be left out of the file.
- The route writes each chunk in one transaction: one bad value or unique clash refuses the chunk with `400` or `409`. The wizard then retries in halves, down to single rows, so every acceptable row lands.
- A chunk answered `504` writes none of its rows. Only a cut that lands while the database is committing may keep them, so read before you send the chunk again.
- A spent write budget or a server failure stops the import. Unsent rows are reported « Not imported: the server was busy. Import this row again later. »; re-upload the error report.
- A single-select or status column with unknown values asks you to map each one to an option, or leave it empty. Values are matched to an option's value or label in any language first.
- A translatable field takes one key per language: `name` fills the default, `name.fr` French. An undeclared language answers `400`, and nothing in the chunk is written.
- `mergeOn` must be a field you may read, or the import answers `404`. A record you may not read is never a duplicate.
- Imports pass the same validation and field permissions as a batch create, and fire webhooks and automations per row. `import: { fireEvents: false }` on a table makes imports silent.
- The wizard's words follow the page language; rename them under `sovrium.csvImport.<key>`.

:::

## Export

The export endpoint streams the table as a CSV or JSON file named `<table>-<YYYY-MM-DD>`.

```
GET /api/tables/:tableId/export?format=csv&fields=id,name,status
GET /api/tables/:tableId/export?format=json
GET /api/tables/:tableId/export?format=csv&recordIds=1,2,3
```

| Parameter     | Description                                                                              |
| ------------- | ---------------------------------------------------------------------------------------- |
| `format`      | `csv`, the default, or `json`                                                            |
| `filterField` | The field to filter on                                                                   |
| `filterValue` | The value that field must equal                                                          |
| `fields`      | Comma-separated columns, written in the order named; omitted means every readable column |
| `recordIds`   | Export only the named records                                                            |

Values are raw, so a file re-imports cleanly: a currency exports `1250.5`, not `€1,250.50`. Columns are headed by field name, never label. `fields` may also name `id`, `createdAt` and `updatedAt`.

:::details Export details you can act on

- The filter is one field and one value. For anything richer, list the records through the list endpoint and pass their ids as `recordIds`.
- In CSV, a text cell starting with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading `'` so a spreadsheet reads it as text. Numbers never do.
- In CSV, a link to several records with a `displayField` exports their names; JSON keeps the ids.
- In CSV, a translatable field becomes one column per language (`name.en`, `name.fr`); JSON keeps the map.
- An attachment exports its storage key, not a URL.
- A column you may not read is absent, header included, even when `fields` names it. With no readable field, you still get `id,createdAt,updatedAt` per row.
- A table you may not read, or whose list admits you no row, answers `404`.

:::

## Emailing a list as a file

`openEmailExport` opens a dialog that emails the table, or a view, as a CSV or Excel file to one to ten addresses, with a message.

```yaml
type: button
content: Email this list
action: { action: openEmailExport, table: registrations, view: everyone }
```

The file is the sender's own export of the view, with her permissions. It goes from the instance's mail address, with her address as `Reply-To` once verified. A sent mail cannot be recalled.

:::details Email export rules and limits

- The route `POST /api/tables/:tableId/export/email` (`{ to, format, view?, message? }`) answers only when a page the sender may open has an `openEmailExport` for that table, view and format. With no such button, no route sends mail.
- The button shows only to signed-in accounts the table's `export` permission admits.
- `401` without a session. `404` to anyone no page admits, who may not read the table or view, whom `export` leaves out, who is impersonating, or on an instance that sends no mail.
- One to ten addresses of at most 254 characters, no line breaks, else `400`. A repeated address is mailed once. A message holds at most 2,000 characters.
- Per hour: 50 addresses per account, 200 per instance (shared by every sender), 3 mails to one address. Past that, `429` with `Retry-After`. Counts reset on restart and are per instance.
- At most `SOVRIUM_FEED_MAX_ROWS` rows and `SOVRIUM_EMAIL_EXPORT_MAX_BYTES` bytes (10 MiB by default, 64 KiB to 25 MiB); a larger view answers `413`.
- Each send is audited as "Records emailed as a file", without the addresses.

:::

## Clipboard

Copy and paste work like a spreadsheet's, on the same endpoints.

| Action     | Behaviour                                                     | Underlying request |
| ---------- | ------------------------------------------------------------- | ------------------ |
| Paste rows | Tab-separated data from a spreadsheet, with a mapping preview | batch create       |
| Copy rows  | The selected rows' visible columns, as tab-separated values   | the list endpoint  |

A paste is confirmed on a preview, then written in one batch: all or nothing.

## Related reading

- **Printing Records**: a view laid out for paper, and the page as printed.
- **AI Summaries and Drafts**: an agent summarising a view or drafting records.
