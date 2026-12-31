# Records Import and Export

> Import a CSV file into a table, from a wizard on a page or from a script, with repeats recognised, overwritten or created.

Use when the person asks: "import my clients from a spreadsheet", "upload a CSV of orders", "import the same file again without doubles", "fix the rows that failed and import them again".

## Operation

No operation ships for this yet: put the `openImport` button below on a page; it opens the CSV wizard (File, Columns, Check) for readers allowed to create records. Back keeps the choices made. The block `block/data-table-toolbar` has one. A script calls the route the wizard uses:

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

- Before anything is saved, the Check step counts the rows added, already in the app, left out or not imported, and lists the names that link to nothing; the result says it again. When replacing with the file, the added and replaced counts come only in the result.
- Check gives the reason of a row that will be refused: a value its field cannot take, a unique value repeated in the file or held by a record the reader can read, a table rule a new row breaks. Only the result tells of a unique value held by a hidden record ("may already be used"), values unique together, an unknown multi-select option, and a row the reader may not add.
- By default a row the app holds is not added again: it fills empty fields when nothing differs, else the app's values stay and the report lists the row.
- The wizard recognises a row by the unique field the file fills, else by its name; the reader may pick another field the file fills. Replacing with the file also empties a field whose cell is empty, unless the field has a default. A row that could be several records is left out and listed.
- A script's `strategy` defaults to `create` (always insert). `match` does as the wizard; `skip` leaves out rows whose `mergeOn` value a record you can read holds; `overwrite` updates that record. The last two need `mergeOn`.
- `POST …/records/import/check` takes up to 50,000 rows in a body no larger than `API_BODY_LIMIT_BYTES` (`413` over it: check the file in parts), writes nothing, and answers `outcomes`, `notes`, the `parts` to send, and `readings` to send back with each part.
- `mergeOn` must be a field you may read, or `404`. A record you may not read is never a match.
- Columns match fields by name or label, in any declared language, then by the `words` of `import.yaml` beside the config (**Importing Into the App's Own Tables**), ignoring case and accents. `prénom + nom` puts two columns together in one text field. The file is read at each import, no restart; one that cannot be read is ignored and logged. Change any match by hand.
- Two columns given to one text field are joined with a space; any other field takes one column.
- `POST …/records/import/columns` with `{"columns":["Prénom","Nom"]}` answers the field of each, only fields the caller may fill, and writes nothing.
- The Import button is drawn only for someone who may read the table and add to it. The dialog names only the fields and linked tables she may read; a field she may not change is not offered, its column stays on Skip. A write-only field is offered to whoever may set it.
- Computed fields (`formula`, `rollup`, `count`, `lookup`, `autonumber`), dates and people the app records (`created-at`, `updated-by`…), buttons, sheets and one-to-many links are not offered, and a column named after one stays on Skip. A script naming one, even empty, gets `400` naming it, at the check too: leave it out.
- Single-select and status values match an option's value, its label in any language, or its `words`; map each unknown one to an option, or leave it empty.
- A translatable field takes one key per language: `name` fills the default, `name.fr` French. An undeclared language answers `400`.

## Constraints on reading the file

- Separators: comma, semicolon or tab. Encodings: UTF-8, UTF-16 with its mark, else Windows-1252 (older Excel). Neither is a setting.
- A number may have a decimal comma, spaced thousands, a currency sign or `%`: `1 250,50 €` is 1250.5. `1,250` is read as the rest of its column writes numbers; when nothing settles it, the row is refused: write `1250` or `1.25`.
- `24/09/2026` anywhere in a column makes it day first, `09/24/2026` month first. When every day is like `03/04/2026`, the field's `format` decides; without one the row is refused: write `2026-04-03`, or set `format`. A two-digit year is refused.
- A checkbox is ticked by `true`, `yes`, `y`, `oui`, `vrai`, `x`, `1` or `checked`, and left unticked by `false`, `no`, `n`, `non`, `faux`, `0` or `unchecked`, in any case. Any other word is refused, never read as a no: write `yes` or `no`.
- An empty cell is no value, for every field: a new record gets the field's default, or nothing. Any number of rows may leave a unique field empty. From a script, an empty text is an empty cell, so a required field without a default answers `400`.
- A cell in quotation marks is one value, whatever separator or line break it holds. A leading `'` before `=`, `+`, `-` or `@` marks text and is not stored.

## Constraints on names

- A column mapped to a link is read as a name, ignoring case, accents, spaces and punctuation, except a sign between two digits (`1.5` is `1,5`, not `15`), a closing `+` (`Canal+`) and `#` after one letter (`C#`). A name found nowhere is added once if the reader may; a name two records share ties neither, and the report lists it.
- For a link to several records, separate several names with a comma, or a semicolon: `Nordic Timber, Moreau`. A name a record already has is never cut (`Durand, Petit & Fils`), nor is one in quotation marks. A cell for a link to one record is one name.
- A new record gets its name alone: it is not added when another field is required, or in a table shared by every organisation.
- A text is a name first, then an id. Written as an id (`90817`, or a UUID where ids are UUIDs), it adds nothing when no record the reader may read has it: the row lands without the link, and is listed.
- In a script, a number is an id only; `links` and `notes` in the answer say what each name or id tied to.

## Constraints on failures

- While it runs, the wizard says how many rows are done.
- The wizard parses in the browser and sends chunks of 100. Each chunk is one transaction: a bad value or unique clash refuses it with `400`, `409` or `422`; the wizard retries in halves, down to single rows, so only the bad row is not imported. A script gets all or none per chunk.
- The wizard sets aside rows missing a required value; a required field with a default may be left out of the file. Rows not imported or listed download as a CSV with the file's own columns and a last one for the reason: fix it, upload it as it is.
- A date that names no real day (`2026-02-30`, a bare number) fails its row alone.
- JSON cells listing together about two thousand objects or more keyed by high whole numbers alone (`{"999":0}`) refuse the chunk with `400`, naming the field.
- A chunk over `API_BODY_LIMIT_BYTES` answers `413`: the wizard sends it again in halves, and a row over the limit on its own is listed as not imported. A script sends fewer records per call.
- A chunk answered `504` wrote nothing, unless cut during the commit: read before resending.
- A spent write budget or a server failure stops the import; unsent rows are listed as not imported.
- Imports are validated as a batch create and fire webhooks and automations per row, unless `import: { fireEvents: false }`.
- The wizard's words follow the page language; rename them under `sovrium.csvImport.<key>`.

## Prove it live

Run the `curl` twice with `"strategy":"create"`: the second answers `409` on the unique `email`; with `"skip"` it answers `skipped: 1`.
