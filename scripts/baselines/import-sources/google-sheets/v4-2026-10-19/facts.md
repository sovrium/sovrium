# Google Sheets API v4 facts for the table import

Retrieved 2026-10-19.

Each row: `VERIFIED` (the cited vendor page states it), `UNVERIFIED` (searched, not established
from a primary source) or `DISPROVED`.

## a. Endpoints and auth

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| a1 | `spreadsheets.get` is `GET https://sheets.googleapis.com/v4/spreadsheets/{spreadsheetId}` with query params `ranges[]`, `includeGridData`, `excludeTablesInBandedRanges` | VERIFIED | https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/get |
| a2 | `includeGridData` "is ignored if a field mask was set in the request": with `fields=...` the mask alone decides whether `sheets.data` is returned | VERIFIED | https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/get |
| a3 | The `fields` URL parameter is a field mask, e.g. `fields=sheets.properties(sheetId,title,sheetType,gridProperties)` | VERIFIED | https://developers.google.com/workspace/sheets/api/guides/field-masks |
| a4 | `spreadsheets.values.get` is `GET .../v4/spreadsheets/{spreadsheetId}/values/{range}` (A1 or R1C1 range) with `majorDimension`, `valueRenderOption` (default `FORMATTED_VALUE`), `dateTimeRenderOption` (default `SERIAL_NUMBER`, ignored under `FORMATTED_VALUE`) | VERIFIED | https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values/get |
| a5 | `values:batchGet` is `GET .../v4/spreadsheets/{spreadsheetId}/values:batchGet` with repeated `ranges`; response `{ "spreadsheetId", "valueRanges": [ValueRange] }` | VERIFIED | https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values/batchGet , `samples/values-batchget.synthetic.json` |
| a6 | ValueRange is `{ "range", "majorDimension", "values": [[...]] }`; trailing empty rows and columns are omitted on output | VERIFIED | https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values , `samples/values-get.synthetic.json` |
| a7 | OAuth scopes accepted by get, values.get and batchGet: `drive`, `drive.readonly`, `drive.file`, `spreadsheets`, `spreadsheets.readonly`; the import needs only `https://www.googleapis.com/auth/spreadsheets.readonly` | VERIFIED | https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/get |
| a8 | Auth header is `Authorization: Bearer <access token>`; no other required header | VERIFIED | https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/get (OAuth scopes) |
| a9 | The spreadsheet ID is taken from the URL `https://docs.google.com/spreadsheets/d/SPREADSHEET_ID/edit?gid=SHEET_ID`; the sheet ID is an integer; both are stable across renames | VERIFIED | https://developers.google.com/workspace/sheets/api/guides/concepts |
| a10 | A1 notation includes the sheet name (`Sheet1!A1:B2`); single quotes are required around names with spaces or special characters | VERIFIED | https://developers.google.com/workspace/sheets/api/guides/concepts |

## b. Pagination and size

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| b1 | Neither `spreadsheets.get` nor `values.get` paginates: no page token, no page size. A request returns the whole requested range | VERIFIED | https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/get (no paging params) |
| b2 | No hard request size limit; Google recommends payloads of at most 2 MB, so large sheets are read in A1 row-range chunks | VERIFIED | https://developers.google.com/workspace/sheets/api/limits |
| b3 | A request taking longer than 180 seconds returns a timeout error | VERIFIED | https://developers.google.com/workspace/sheets/api/limits |
| b4 | A spreadsheet holds at most 10 million cells (raised from 5 million in March 2022) | VERIFIED | https://workspaceupdates.googleblog.com/2022/03/ten-million-cells-google-sheets.html (2022-03) |

## c. Rate limits and 429

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| c1 | Read requests: 300 per minute per project, 60 per minute per user per project (write requests the same) | VERIFIED | https://developers.google.com/workspace/sheets/api/limits |
| c2 | Over quota the API answers HTTP `429: Too many requests`; quotas refill each minute | VERIFIED | https://developers.google.com/workspace/sheets/api/limits |
| c3 | Recommended retry is truncated exponential backoff `min((2^n) + random_ms, maximum_backoff)`, jitter at most 1000 ms, `maximum_backoff` typically 32 or 64 s | VERIFIED | https://developers.google.com/workspace/sheets/api/limits |
| c4 | The limits page does not mention a `Retry-After` header; the fetcher must not rely on one | VERIFIED | https://developers.google.com/workspace/sheets/api/limits |
| c5 | The 429 body is the Google error envelope `{ "error": { "code": 429, "message", "status": "RESOURCE_EXHAUSTED", "details": [ ErrorInfo ... ] } }` | VERIFIED | https://google.aip.dev/193 (the envelope and a 429 RESOURCE_EXHAUSTED example) |
| c6 | For Sheets that ErrorInfo carries `reason: RATE_LIMIT_EXCEEDED` and metadata `quota_metric: sheets.googleapis.com/read_requests`, `quota_limit` such as `ReadRequestsPerMinutePerProject` | UNVERIFIED | third-party only: https://community.make.com/t/429-quota-exceeded-for-quota-metric-read-requests/72158 ; shape pinned as `samples/error-429.synthetic.json` |
| c7 | Projects can have a raised quota (forum reports show 600, 900, 1500 reads/min), so the 300/60 numbers are defaults, not constants | UNVERIFIED | third-party only: https://community.activepieces.com/t/quota-limit-exceeded-on-google-sheets/3370 |

## d. Cell data vocabulary (what the type inference reads)

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| d1 | Spreadsheet top-level fields: `spreadsheetId`, `properties`, `sheets`, `namedRanges`, `spreadsheetUrl`, `developerMetadata`, `dataSources`, `dataSourceSchedules`; `properties` holds `title`, `locale`, `autoRecalc`, `timeZone` (CLDR, e.g. `America/New_York`), `defaultFormat` | VERIFIED | https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets |
| d2 | SheetType is `GRID`, `OBJECT` (chart or image, no grid, no `gridProperties`) or `DATA_SOURCE`; only `GRID` sheets are importable tables | VERIFIED | https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/sheets |
| d3 | GridData is `{ startRow, startColumn, rowData: [ { values: [CellData] } ], rowMetadata, columnMetadata }`, zero-based; DimensionProperties carries `hiddenByUser`, `hiddenByFilter`, `pixelSize` | VERIFIED | https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/sheets |
| d4 | CellData fields: `userEnteredValue`, `effectiveValue`, `formattedValue`, `userEnteredFormat`, `effectiveFormat`, `hyperlink`, `note`, `textFormatRuns`, `dataValidation`, `pivotTable`, `dataSourceTable`, `dataSourceFormula`, `chipRuns` | VERIFIED | https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/cells |
| d5 | ExtendedValue is a union of `numberValue`, `stringValue`, `boolValue`, `formulaValue`, `errorValue`; the formula text is `userEnteredValue.formulaValue`, its result is `effectiveValue` | VERIFIED | https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/other |
| d6 | ErrorType values: `ERROR`, `NULL_VALUE`, `DIVIDE_BY_ZERO`, `VALUE`, `REF`, `NAME`, `NUM`, `N_A`, `LOADING` | VERIFIED | https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/other |
| d7 | NumberFormatType values: `TEXT`, `NUMBER`, `PERCENT`, `CURRENCY`, `DATE`, `TIME`, `DATE_TIME`, `SCIENTIFIC` (plus `NUMBER_FORMAT_TYPE_UNSPECIFIED`) | VERIFIED | https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/cells |
| d8 | Dates are numbers: the serial number counts days since 1899-12-30, the fraction is the time of day; only the number format makes a number a date | VERIFIED | https://developers.google.com/workspace/sheets/api/reference/rest/v4/DateTimeRenderOption |
| d8b | The live serials confirm the 1899-12-30 epoch: 2024-10-15 reads `45580` and 2024-11-05 12:00 reads `45601.5` with `dateTimeRenderOption=SERIAL_NUMBER` | VERIFIED | `samples/values-get-unformatted.real.json` |
| d8c | Typed input is parsed with the spreadsheet LOCALE: in a `fr_FR` sheet the text `1250.5` became the DATE serial `-237285` (May 1250), so a decimal typed with a dot is a date there; `properties.locale` must be read before trusting a number | VERIFIED | `samples/values-get-unformatted.real.json` (Amount, row 2) and `samples/spreadsheet-get-grid.real.json` (`locale: fr_FR`) |
| d9 | ValueRenderOption is `FORMATTED_VALUE` (formatted in the spreadsheet's locale, not the caller's), `UNFORMATTED_VALUE`, `FORMULA` (formula text, not computed) | VERIFIED | https://developers.google.com/workspace/sheets/api/reference/rest/v4/ValueRenderOption |
| d10 | Smart chips: `chipRuns[]` of `{ startIndex, chip }`; `chip` is `personProperties { email, displayFormat }` or `richLinkProperties { uri, mimeType }`; on read, non-chipped runs have an empty chip; chips sit at `@` placeholders in the text | VERIFIED | https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/cells |
| d11 | A sheet may carry `tables[]` (tableId, name, range, rowsProperties, columnProperties) with ColumnType `DOUBLE`, `CURRENCY`, `PERCENT`, `DATE`, `TIME`, `DATE_TIME`, `TEXT`, `BOOLEAN`, `DROPDOWN`, `FILES_CHIP`, `PEOPLE_CHIP`, `FINANCE_CHIP`, `PLACE_CHIP`, `RATINGS_CHIP`: when present it is an explicit column schema and outranks inference | VERIFIED | https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/sheets |
| d12 | `sheets[].tables[]` items are `{ tableId (numeric string), name, range { startRowIndex, endRowIndex, startColumnIndex, endColumnIndex }, rowsProperties { headerColorStyle, firstBandColorStyle, secondBandColorStyle }, columnProperties[] }`; a column is `{ columnIndex, columnName, columnType?, dataValidationRule? }`, with `columnIndex` OMITTED for column 0 and `columnType` omitted for untyped columns; a dropdown column is `columnType: "DROPDOWN"` with `dataValidationRule.condition { type: "ONE_OF_LIST", values: [{ userEnteredValue }] }`; a percent column `columnType: "PERCENT"` | VERIFIED | `samples/spreadsheet-get-grid.real.json` (captured 2026-10-20) |
| d13 | The exact JSON of a `spreadsheets.get` response with grid data | VERIFIED | `samples/spreadsheet-get-grid.real.json` (captured 2026-10-20; the synthetic sample stays for the shapes the fixture sheet lacks) |

## e. Data validation (the only "field type" signal a sheet has)

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| e1 | DataValidationRule is `{ condition: BooleanCondition, inputMessage, strict, showCustomUi }`; `strict: true` rejects invalid data, so under `strict: false` the stored values may violate the rule | VERIFIED | https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/cells |
| e2 | BooleanCondition is `{ type, values: [ConditionValue] }`; ConditionValue is `userEnteredValue` (string, formulas when starting with `=` or `+`) or `relativeDate` | VERIFIED | https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/other |
| e3 | ConditionType values: `NUMBER_GREATER`, `NUMBER_GREATER_THAN_EQ`, `NUMBER_LESS`, `NUMBER_LESS_THAN_EQ`, `NUMBER_EQ`, `NUMBER_NOT_EQ`, `NUMBER_BETWEEN`, `NUMBER_NOT_BETWEEN`, `TEXT_CONTAINS`, `TEXT_NOT_CONTAINS`, `TEXT_STARTS_WITH`, `TEXT_ENDS_WITH`, `TEXT_EQ`, `TEXT_IS_EMAIL`, `TEXT_IS_URL`, `DATE_EQ`, `DATE_BEFORE`, `DATE_AFTER`, `DATE_ON_OR_BEFORE`, `DATE_ON_OR_AFTER`, `DATE_BETWEEN`, `DATE_NOT_BETWEEN`, `DATE_IS_VALID`, `ONE_OF_RANGE`, `ONE_OF_LIST`, `BLANK`, `NOT_BLANK`, `CUSTOM_FORMULA`, `BOOLEAN`, `TEXT_NOT_EQ`, `DATE_NOT_EQ`, `FILTER_EXPRESSION` | VERIFIED | https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/other |
| e4 | Mapping used by the inference: `ONE_OF_LIST` becomes a single-select with its `values`; `ONE_OF_RANGE` a single-select whose options are read from the referenced range; `BOOLEAN` a checkbox; `TEXT_IS_EMAIL` email; `TEXT_IS_URL` url; `DATE_IS_VALID` date; the rest are constraints, not types | UNVERIFIED | Sovrium design decision, not a vendor fact; recorded here so the adapter tests have one source ; https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/other |

## f. Attachments

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| f1 | Sheets has no attachment cells: files appear only as Drive file chips (`richLinkProperties.uri`) or `=IMAGE()` formulas, both links to content the import does not download | VERIFIED | https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/cells (chip union) |

## g. Plan matrix rows

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| g1 | Matrix: "`spreadsheets.get`, values and formats (300 reads/min)": 300/min is per project; the binding limit for one user's import is 60 reads/min per user | VERIFIED | https://developers.google.com/workspace/sheets/api/limits |
| g2 | Matrix: "No schema: types inferred from `numberFormat` and `dataValidation`": true, except that a sheet with a Sheets table (`tables[]`, d11) carries an explicit column type | VERIFIED | https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/sheets |

## h. What the fake vendor server reproduces

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| h1 | The fake's `spreadsheets.get` honours `ranges` (sheet titles, quoted or bare, and row blocks such as `'Deals'!1001:1500`) and the `fields` mask (nested `a(b,c)` and `a/b` selections); an unknown sheet answers 400 `INVALID_ARGUMENT`, and column-letter ranges are refused | VERIFIED | https://developers.google.com/workspace/sheets/api/guides/concepts (A1 notation) ; https://developers.google.com/workspace/sheets/api/guides/field-masks ; specs/fixtures/import-vendor-behaviours.ts |
| h2 | Before 2026-10-20 the synthetic sample's two formatted dates were one day late (45580 rendered 2024-10-16); they now follow the 1899-12-30 epoch of d8 (2024-10-15 and 2024-11-05 12:00) | VERIFIED | `samples/spreadsheet-get-grid.synthetic.json` ; https://developers.google.com/workspace/sheets/api/reference/rest/v4/DateTimeRenderOption |

## Verdict for the plan

Feasible as planned. One `spreadsheets.get` with a `fields` mask on
`sheets(properties,data.rowData.values(userEnteredValue,effectiveValue,formattedValue,effectiveFormat.numberFormat,dataValidation,chipRuns))`
reads everything the inference needs in a single request per spreadsheet (or per row chunk under
the 2 MB guidance), so the 60 reads/min per-user quota is not a practical constraint. Retry on 429
with the documented truncated exponential backoff; never wait for a `Retry-After`. Prefer
`tables[]` column types when present. Defer: chip types other than person and Drive file links,
`ONE_OF_RANGE` option resolution across sheets, and `DATA_SOURCE` (BigQuery-connected) sheets,
which are reported, not imported.
