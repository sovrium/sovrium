# Migrating Tables and Records

> Bring the tables and records of Airtable, Notion, Google Sheets, a CSV, XLSX, XML, OpenDocument or Excel 97 file, Baserow, Retool Database, Supabase, Webflow CMS, Zapier Tables or Zite across, with what each one maps, degrades and reports.

Each table becomes a `tables[]` entry with a `source_id` field, and its records become seed files in `seed/import/`. The two stages are in [Migrating From Another Tool](/en/docs/cli-import).

```bash
sovrium import ./contacts.csv --config app.yaml
sovrium import ./contacts.csv --config app.yaml --write --apply
```

## The sources at a glance

| Source          | How to get it                                                                                     | What maps                                                                                         | What degrades                                                                      | What is reported                                                       |
| --------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Airtable        | `airtable:<baseId>`, a personal access token in `AIRTABLE_TOKEN`                                  | every field type with a row, links, lookups, counts, translatable formulas, collaborators, files  | rollups and untranslated formulas keep their last values                           | non-grid views, AI and synced fields, automations, Interfaces, scripts |
| Notion          | `notion:<databaseId>`, a connection secret in `NOTION_TOKEN`                                      | properties, relations, people, files, translatable formulas and rollups                           | untranslated formulas and rollups keep their last values                           | places, verifications, buttons, views, page content, automations       |
| Google Sheets   | `sheets:<spreadsheetId>`, an OAuth access token in `GOOGLE_TOKEN`; or a downloaded `.xlsx`/`.csv` | one table per sheet or declared table, typed from values and the sheet's own formats              | formulas keep their last values                                                    | sheets holding a chart or a connected data source                      |
| CSV, XLSX       | the file                                                                                          | one table, each column typed from its values                                                      | a column of mixed values is text                                                   | records keyed by row position when no `id` column is unique            |
| XML, ODS, XLS   | the file                                                                                          | one table, each column typed from its values                                                      | a column of mixed values is text                                                   | records keyed by row position when no `id` column is unique            |
| Zapier Tables   | the table's CSV download                                                                          | one table, typed from its values, keyed by Zapier's record id                                     | linked records are kept as their display text                                      | hidden fields and filtered-out records are not in a download           |
| Baserow         | the workspace export ZIP; or `baserow:<URL>#<dbId>` with a database token in `BASEROW_TOKEN`      | every field type with a row, links, lookups, rollups, counts, files, grid views                   | formulas keep their last values (a ZIP holds none, so they stay empty)             | other views; from the API, views and collaborators' emails             |
| Retool Database | `retool-db:$env.RETOOL_DB_URL`, its connection URL in `RETOOL_DB_URL`                             | each PostgreSQL type, primary keys, foreign keys, unique constraints                              | a type it does not list is text                                                    | a table with no primary key is keyed by row position                   |
| Supabase        | `supabase:$env.SUPABASE_DB_URL`, its connection URL in `SUPABASE_DB_URL`                          | the `public` tables, enums, keys to `auth.users` as user fields, foreign keys, row-level security | a policy outside the translation table leaves its operation closed to admins       | Supabase's own schemas, password hashes, storage policies              |
| Webflow CMS     | `webflow:<siteId>`, a site token with `cms:read` in `WEBFLOW_TOKEN`; or a collection's CSV export | each collection, references, options, images and files                                            | colours lose their transparency; from a CSV, every column is typed from its values | User fields                                                            |
| Zite            | `zite:<databaseId>`, an API key in `ZITE_TOKEN`                                                   | every field type with a row, linked records, lookups, attachments                                 | formulas keep their last values                                                    | Zite's system source field, workflows                                  |

Airtable and Notion are in [Migrating From Airtable and Notion](/en/docs/cli-import-airtable-notion). Baserow, Retool Database, Supabase, Webflow CMS and Zite are in [Migrating From Baserow, Retool Database, Supabase, Webflow CMS and Zite](/en/docs/cli-import-databases). This page covers sources with no schema of their own.

:::details Names the import changes

- **A table or field name over 63 characters** is shortened, ending with a hash of the full name. Formulas use the new name; the report gives the full one.
- **A grid view** becomes a table view named after its table (`deals_open`). If that name is taken, say by the `deals_clients` link table, it becomes `deals_clients_view` (then `_view_2`…), and the report names the rename.

:::

## Typing a column from its values

Each column gets the narrowest type every value fits: checkbox, integer, decimal, percentage, currency, date, date-time, time, email, URL, or text. One value that fits nothing narrower makes the column text. The original header is kept as the field's `label`.

An `.xlsx` workbook also uses each cell's display format: `dd/mm/yyyy` makes a date, and `#,##0.00 €` a currency in euro, dollar or pound. A cell guarded with a leading apostrophe (`'=SUM(A1)`) is read as text without the apostrophe.

A column `id` with a distinct value on every row keys the records and becomes `source_id`. Otherwise records are keyed by row position (`row-1`…), so a re-import matches rows only if their order is unchanged.

## CSV and XLSX

A file is one table, named after the file. Export each table of the tool you are leaving as its own file, and convert them one by one.

## XML, OpenDocument and Excel 97

```bash
sovrium import ./inventory.xml --config app.yaml
```

- **XML**: the root element's children are the rows, and each row's attributes and child elements are its columns. A child holding elements is kept as text, and the report names it.
- **OpenDocument** (`.ods`): the first sheet only, first row as field names, with each cell's own type.
- **Excel 97** (`.xls`): converted to `.xlsx` by LibreOffice, so set `OFFICE_PROVIDER=soffice` (and `OFFICE_SOFFICE_PATH` if needed). Macros stay off, links are not updated, and stored values are used.

`--from xml`, `--from ods` and `--from xls` name the format when the extension does not.

:::details When a file is refused

Each refusal names the file and the limit.

- **XML with a DOCTYPE**, nesting past 100 levels, or over 100 MiB. Entities are never expanded.
- **An `.ods` that unzips past 256 MiB.**
- **XML or `.ods` past 10,000,000 cells** (rows times the widest row), or a row over 1,000 columns.
- **`.xls` with Gotenberg or no office engine.** Gotenberg converts to PDF only. Set `OFFICE_PROVIDER=soffice`, or save the workbook as `.xlsx`. The conversion obeys `OFFICE_TIMEOUT_MS`, and interrupting it cleans up.

:::

## Google Sheets

```bash
export GOOGLE_TOKEN=ya29.…
sovrium import fetch sheets:1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789
sovrium import .sovrium-imports/sheets-… --config app.yaml --write
```

`sheets:<spreadsheetId>` takes the id from `docs.google.com/spreadsheets/d/<spreadsheetId>/edit`. `GOOGLE_TOKEN` is an OAuth access token with `https://www.googleapis.com/auth/spreadsheets.readonly`. To get one, open the [OAuth 2.0 Playground](https://developers.google.com/oauthplayground), pick **Google Sheets API v4 › spreadsheets.readonly**, authorise, exchange the code, and copy the token. It lasts an hour. A downloaded `.xlsx` or `.csv` converts with no token.

- **One table per sheet**, or per table a sheet declares.
- **Types** come from values plus what the sheet states: declared table column types, dropdown options, date, time, percent and currency formats, checkboxes. A person chip becomes its email, a link chip its link.
- **Formulas** keep their last values, and the report names their columns. A cell in error is empty.

The fetch reads 1,000 rows at a time and waits a minute when the read quota is spent. A sheet holding a chart or a connected data source has no rows and is reported.

## Zapier Tables

Download the table as CSV (its menu, then **Download**). The download is recognised by its first columns, `tables_record_id`, `tables_created_at` and `tables_updated_at`.

```bash
sovrium import ./customers.csv --config app.yaml --write
```

- **Records** are keyed by `tables_record_id` and keep their creation time.
- **`True`/`False`** become checkboxes. **Dates** like `10/01/26` are read month first unless a value shows the day first; the report says which.
- **Linked records** stay as their display text.

Hidden fields and filtered-out records are not in a download. Show everything before downloading.
