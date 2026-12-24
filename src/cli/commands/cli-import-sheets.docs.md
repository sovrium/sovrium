# Migrating From Google Sheets and Zapier Tables

> Fetch a Google spreadsheet read-only, or convert a Zapier Tables CSV download, into typed tables and seed records.

Use when the person asks: "import my Google Sheet", "bring our Zapier Tables data across", "where do I get a Google token?".

## Operation

```bash
export GOOGLE_TOKEN=ya29.…
sovrium import fetch sheets:1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789
sovrium import .sovrium-imports/sheets-… --config app.yaml --write
sovrium import ./customers.csv --config app.yaml --write   # a Zapier Tables download
```

## Google Sheets

`sheets:<spreadsheetId>` takes the id from `docs.google.com/spreadsheets/d/<spreadsheetId>/edit`. `GOOGLE_TOKEN` is an OAuth access token with `https://www.googleapis.com/auth/spreadsheets.readonly`: open the [OAuth 2.0 Playground](https://developers.google.com/oauthplayground), pick **Google Sheets API v4 › spreadsheets.readonly**, authorise, exchange the code, and copy the token. It lasts an hour. A downloaded `.xlsx` or `.csv` converts with no token, as on [Migrating Tables and Records](/en/docs/cli-import-tables).

- One table per sheet, or per table a sheet declares.
- Types come from values plus what the sheet states: declared table column types, dropdown options, date, time, percent and currency formats, checkboxes. A person chip becomes its email, a link chip its link.
- Formulas keep their last values, and the report names their columns. A cell in error is empty.
- The fetch reads 1,000 rows at a time and waits a minute when the read quota is spent.
- A sheet holding a chart or a connected data source has no rows and is reported.

## Zapier Tables

Download the table as CSV (its menu, then **Download**). The download is recognised by its first columns, `tables_record_id`, `tables_created_at` and `tables_updated_at`.

- Records are keyed by `tables_record_id` and keep their creation time. Columns are typed from their values.
- `True`/`False` become checkboxes. Dates like `10/01/26` are read month first unless a value shows the day first; the report says which.
- Linked records stay as their display text.
- Hidden fields and filtered-out records are not in a download: show everything before downloading.

## Prove it live

The preview lists one table per sheet, or one for the Zapier download keyed by `tables_record_id`.
