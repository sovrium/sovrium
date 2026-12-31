# Migrating Spreadsheet Files

> Turn an XML file, an OpenDocument spreadsheet or an Excel 97 workbook into a typed table and seed records.

Use when the person asks: "import this XML export", "I only have an .ods file", "bring this old .xls workbook in".

## Operation

```bash
sovrium import ./inventory.xml --config app.yaml --write --apply
sovrium import ./stock.ods --config app.yaml --write
OFFICE_PROVIDER=soffice sovrium import ./ledger.xls --config app.yaml --write
```

`--from xml`, `--from ods` and `--from xls` name the format when the extension does not. Columns are typed from their values as on [Migrating Tables and Records](/en/docs/cli-import-tables): a column of mixed values is text, and records are keyed by row position when no `id` column is unique.

## What each format reads

- **XML**: the root element's children are the rows, and each row's attributes and child elements are its columns. A child holding elements is kept as text, and the report names it.
- **OpenDocument** (`.ods`): the first row as field names, with each cell's own type.
- **Excel 97** (`.xls`): converted to `.xlsx` by LibreOffice, so set `OFFICE_PROVIDER=soffice` (and `OFFICE_SOFFICE_PATH` if needed). Macros stay off, links are not updated, and stored values are used. The conversion obeys `OFFICE_TIMEOUT_MS`, and interrupting it cleans up.
- **Several sheets** (`.ods`, `.xls`, `.xlsx`): only the first is imported. The report names each other sheet that holds something, up to 60: save it as a file of its own, then import that file.

## Constraints

Each refusal names the file and the limit.

- Refused: XML with a DOCTYPE, nesting past 100 levels, or over 100 MiB. Entities are never expanded.
- Refused: an `.ods` that unzips past 256 MiB.
- Refused: XML or `.ods` past 10,000,000 cells (rows times the widest row), or a row over 1,000 columns.
- Refused: `.xls` with Gotenberg or no office engine. Gotenberg converts to PDF only: set `OFFICE_PROVIDER=soffice`, or save the workbook as `.xlsx`.

## Prove it live

The preview names one table after the file with its field and record counts; after `--apply`, it holds one record per row.
