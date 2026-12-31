# Google Sheets API v4 (import source, tables)

Pins the read surface `sovrium import fetch` uses for a Google spreadsheet: Sheets API v4
`spreadsheets.get` with grid data (values, formats, data validation, smart chips) and
`spreadsheets.values.get` / `values:batchGet`, plus the quota and 429 contract.

- **Kind**: tables. A sheet has no schema: column types are inferred from each cell's
  `effectiveFormat.numberFormat.type` and `dataValidation.condition.type` (see `facts.md` d, e).
- **Fetch surface**: `GET https://sheets.googleapis.com/v4/spreadsheets/{spreadsheetId}?includeGridData=true`
  (or a `fields` mask on `sheets.data.rowData.values`), `GET .../values/{range}`,
  `GET .../values:batchGet?ranges=...`. Auth: `Authorization: Bearer <OAuth access token>` with the
  read-only scope `https://www.googleapis.com/auth/spreadsheets.readonly`. No pagination: a range is
  returned whole; large sheets are split by the caller into A1 ranges.
- **Offline fallback**: an XLSX or CSV download of the sheet goes through `../../csv-xlsx/2026-10-19/`.
- **Samples**: `values-get.synthetic.json` and `values-batchget.synthetic.json` are two value reads;
  `spreadsheet-get-grid.synthetic.json` (no official example exists) covers DATE, DATE_TIME,
  CURRENCY, PERCENT, ONE_OF_LIST and BOOLEAN validation, a formula, a formula error, person and
  Drive-file chips, a blank cell and an OBJECT sheet; `error-429.synthetic.json` is the quota error.
- **Fake server**: `manifest.json` `fake` serves the three GET routes under `/google-sheets/...`.

Page contracts: None: this vendor has no page contract.
