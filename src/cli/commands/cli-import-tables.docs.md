# Migrating Tables and Records

> Turn a CSV or XLSX file into a typed table and seed records, each column typed from its values.

Use when the person asks: "import my contacts spreadsheet", "turn this CSV into a table", "why did my date column come in as text?", "the seed refuses a date".

## Operation

```bash
sovrium import ./contacts.csv --config app.yaml                  # preview the types
sovrium import ./contacts.csv --config app.yaml --write --apply  # write the table, seed the rows
```

A file is one table, named after the file. Of a workbook, only the first sheet comes in; the report names each other one that holds something: save it as its own file and import that. Export each table of the tool you are leaving as its own file and convert them one by one. Other table sources: XML, ODS and XLS on [Migrating Spreadsheet Files](/en/docs/cli-import-files); Google Sheets and Zapier Tables on [Migrating From Google Sheets and Zapier Tables](/en/docs/cli-import-sheets).

## Typing a column from its values

- Each column gets the narrowest type every value fits: checkbox, integer, decimal, percentage, currency, date, date-time, time, email, URL, or text. One value that fits nothing narrower makes the column text. The original header is kept as the field's `label`.
- An `.xlsx` workbook also uses each cell's display format: `dd/mm/yyyy` makes a date, and `#,##0.00 €` a currency in euro, dollar or pound.
- A cell guarded with a leading apostrophe (`'=SUM(A1)`) is read as text without the apostrophe.
- A column `id` with a distinct value on every row keys the records and becomes `source_id`. Otherwise records are keyed by row position (`row-1`…), so a re-import matches rows only if their order is unchanged.

## Constraints on names

- A table or field name over 63 characters is shortened, ending with a hash of the full name. Formulas use the new name; the report gives the full one.
- A grid view becomes a table view named after its table (`deals_open`). If that name is taken, say by the `deals_clients` link table, it becomes `deals_clients_view` (then `_view_2`…), and the report names the rename.

## Constraints on dates and times

- A date or date-time that does not exist (`2026-02-30`, `0000-01-01`, `2026-03-01 25:00`, `2026-03-01 10:61`) fits neither type, so its whole column imports as text and no value moves. Fix the value in the file and convert again.
- A clock time that does not exist (`25:00`, `10:61`) fits no time, so its whole column imports as text. A column of clock times holding a value past 24 hours, such as `36:00`, is text too: if it holds durations, give it the type `duration`.
- The report names each column typed as text this way, the type it would have had, and the first value at fault with its row, under **Simplified or left out**.
- A value refused once you retype its column (a text column changed to `date` with `0000-01-01` still in it) stops the seed, with `--apply` or a later `sovrium seed`, and no record is written. Each refused value is listed by file, record key and field: `orders.yaml (key "row-12"): field "due": Field 'due' must be a calendar day, such as 2026-09-25`. The key is the `id` value, or `row-<n>` counted from the first row under the header. Fix the value in the seed file or the source, then seed again.

## Prove it live

The preview prints `+ contacts (4 fields, from contacts)` and `seed/import/contacts.yaml: 2 records, keyed by source id` for a two-row file, and names under **Simplified or left out** any column kept as text. After `--apply`, the table holds one record per row.
