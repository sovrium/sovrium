# CSV Import/Export

> **Feature Area**: Data Import & Export
> **E2E Specs**: `specs/pages/data-components/csv-import-export/`

---

## Overview

Sovrium enables end users to move data between tables and external tools via CSV (and JSON) import/export. Export respects the current view (filters, sorts, column visibility) so that what you see is what you get. Import provides a guided wizard with column mapping, validation feedback, duplicate handling, and partial-failure reporting, so bulk data loading is transparent and recoverable.

---

## US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-001: Import Workflow

**As a** end user,
**I want to** upload CSV files to bulk-load records into a table — with auto-mapping of columns to fields, configurable duplicate handling, and visible error reporting on partial failures —
**so that** I can move data from spreadsheets into Sovrium safely and recover from validation problems without losing successful rows.

### API Design

```
POST /api/tables/:tableId/import
Content-Type: multipart/form-data
Body: file (CSV), mapping (JSON: { csvColumn: tableField }), duplicateStrategy ("skip" | "overwrite" | "create"), uniqueField
Response: { "imported": N, "skipped": N, "updated": N, "failed": N, "errors": [{ "row": N, "field": "string", "error": "string" }] }
```

### A chunk answered by a deadline writes nothing

Each chunk of an import is one request and one transaction. A request the API deadline has answered writes nothing afterwards (DEC-1640 A7): the write checks, just before it commits, whether its request was already answered, and rolls back if it was; a file it stored for that write is removed. Only a cut that lands while the database is committing stays unknown: the caller was told the write failed, and it may have been kept. Chunks answered before the cut stay written, as their answers said (`-010`).

A chunk over the API's size limit (`API_BODY_LIMIT_BYTES`, 1 MiB by default) is refused like any chunk the server refuses: the wizard sends its rows again in halves, and a row over the limit on its own is listed in the error report (`-011`, DEC-2057).

### Moving through the dialog

- **A file is chosen or dropped**, and the two are the same (`APP-CSV-IMPORT-012`). Once the import is open, a file dropped on it is never opened by the browser in place of the app.
- **The keyboard stays in the dialog** from its opening to its closing, and goes back to the button that opened it (`-013`). Escape does what Cancel does.
- **Each opening is a new import** (`-014`), whether the last one was done, cancelled or left with Escape. An import still running is the exception: opening the dialog again shows how it is going.
- **Back undoes nothing** (`-015`). The field given to each column, the option given to each value, the choice of the check step and the field that recognises a row all stand. Only another file starts them again. The word is `csvImport.back`: Back, « Retour ».

### A report that can be imported again

The report is the reader's own file, holding only the rows to review (`APP-CSV-ERRORS-008`). Its columns are headed as the file's, its separator is the file's, and each row stands in its own columns. One column is added, the last: why the row is there. The wizard never gives that column a field by itself, whatever the fields are called.

A spreadsheet runs a cell that starts with `=`, `+`, `-` or `@` as a formula, so the report writes `'` before it, which marks it as text. A phone number written `+33 …` is such a cell. On the way in, in any file, a cell that starts with `'` followed by one of these characters loses that `'`, and only that one: the exports of the app write the same mark. A `'` followed by anything else is the reader's (`'s-Hertogenbosch`).

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                                                                                                                                                                                | Status |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-CSV-IMPORT-001                 | GIVEN a table and an Import button placed beside it (`openImport`), WHEN the user clicks it, THEN an import wizard dialog opens with a file upload dropzone                                                                                                                                                                                                                              | ✅     |
| APP-CSV-IMPORT-002                 | GIVEN a CSV file uploaded, WHEN the wizard parses it, THEN a preview shows the first 10 rows with detected columns                                                                                                                                                                                                                                                                       | ✅     |
| APP-CSV-IMPORT-003                 | GIVEN a parsed CSV, WHEN the mapping step renders, THEN each CSV column is auto-mapped to a table field by header name match                                                                                                                                                                                                                                                             | ✅     |
| APP-CSV-IMPORT-004                 | GIVEN unmapped CSV columns, WHEN the user reviews the mapping, THEN they can manually map or skip columns via dropdown                                                                                                                                                                                                                                                                   | ✅     |
| APP-CSV-IMPORT-005                 | GIVEN a valid mapping, WHEN the user clicks "Import", THEN records are created via the batch API (`POST /api/tables/:tableId/records/batch`)                                                                                                                                                                                                                                             | ✅     |
| APP-CSV-IMPORT-006                 | GIVEN import in progress, WHEN records are being created, THEN a progress bar shows completion percentage                                                                                                                                                                                                                                                                                | ✅     |
| APP-CSV-IMPORT-007                 | GIVEN a successful import, WHEN the wizard completes, THEN the result counts the records imported                                                                                                                                                                                                                                                                                        | ✅     |
| APP-CSV-IMPORT-008                 | GIVEN a CSV with headers but no data rows, WHEN the reader chooses it, THEN the wizard says it holds no row and stays on its first step                                                                                                                                                                                                                                                  | ✅     |
| APP-CSV-IMPORT-009                 | GIVEN an English page, WHEN every row of a file of N rows is added and there is nothing else to tell, THEN the result line reads "N records imported", a plain confirmation without "successfully", as the French page reads "N enregistrements importés"                                                                                                                                | ✅     |
| APP-CSV-IMPORT-010                 | GIVEN an import whose chunk is answered `504`, WHEN the database finishes writing it, THEN none of the chunk's rows is kept                                                                                                                                                                                                                                                              | ✅     |
| APP-CSV-IMPORT-011                 | GIVEN a spreadsheet whose rows are too long to travel together in one call and one row over the API limit on its own, WHEN the reader imports it, THEN every row that fits is imported and the other is listed in the error report with the reason                                                                                                                                       | ✅     |
| APP-CSV-IMPORT-012                 | GIVEN the first step of the import, WHEN the reader drops a CSV on it, THEN the file is read as a chosen one is, and after a file that holds no row she can give another                                                                                                                                                                                                                 | ✅     |
| APP-CSV-IMPORT-013                 | GIVEN a reader who works with the keyboard, WHEN she opens the import from its button, THEN the keyboard is in the dialog and never reaches the page behind, from one step to the next, and Escape closes the dialog and gives the keyboard back to the button                                                                                                                           | ✅     |
| APP-CSV-IMPORT-014                 | GIVEN a file imported to the end or given up, WHEN the reader opens the import again, THEN it waits for a file on its first step, with nothing left of the earlier one, and another file can be imported                                                                                                                                                                                 | ✅     |
| APP-CSV-IMPORT-015                 | GIVEN a column the reader gave a field and a choice she made on the check step, WHEN she goes back to the columns, back to her file and forward again, THEN both still stand and the import does what they say, and a finished import offers no way back                                                                                                                                 | ✅     |
| APP-CSV-IMPORT-016                 | GIVEN a file an older spreadsheet saved in Windows-1252, or one saved as Unicode text in UTF-16, WHEN the reader chooses it, THEN the preview and the imported records hold every accent and sign as she wrote it (`é`, `ç`, `œ`, `€`)                                                                                                                                                   | ✅     |
| APP-CSV-IMPORT-019                 | GIVEN a file of 1,250 rows, WHEN it is being imported, THEN the dialog says how many rows of how many are done, in the language of the page (“Importing: 1,100 of 1,250 rows”, « Import en cours : 1 100 lignes sur 1 250 »), the count and the bar move each time the server has answered for a part of the file, and no request is made besides the parts themselves                   | ✅     |
| APP-CSV-MAPPING-001                | GIVEN a CSV with header "Email Address", WHEN the table has field "email", THEN the wizard auto-maps via fuzzy matching                                                                                                                                                                                                                                                                  | ✅     |
| APP-CSV-MAPPING-002                | GIVEN a CSV column that doesn't match any field, WHEN the mapping step renders, THEN the column is left out of the import until the reader gives it a field                                                                                                                                                                                                                              | ✅     |
| APP-CSV-MAPPING-003                | GIVEN a required table field with no CSV column mapped, WHEN the reader reaches the columns, THEN a warning names the field by its label and says that no row can be imported without it                                                                                                                                                                                                 | ✅     |
| APP-CSV-MAPPING-004                | GIVEN a mapping preview, WHEN the user hovers over a mapped pair, THEN a tooltip shows sample values from the CSV for that column                                                                                                                                                                                                                                                        | ✅     |
| APP-CSV-MAPPING-005                | GIVEN the import wizard, WHEN a file is dropped into it, THEN it shows its three steps (File, Columns, Check) and marks the one the reader is on                                                                                                                                                                                                                                         | ✅     |
| APP-CSV-MAPPING-006                | GIVEN a dropped file, WHEN the reader reaches the columns, THEN the mapping is a table of each CSV column, its first row, the field it goes into and how that field reads it (“Currency · EUR”, “Single select”)                                                                                                                                                                         | ✅     |
| APP-CSV-MAPPING-007                | GIVEN a file separated by semicolons, WHEN it is dropped, THEN the wizard names the separator it found, maps it column by column and imports each row with its own values                                                                                                                                                                                                                | ✅     |
| APP-CSV-MAPPING-008                | GIVEN a page in French, WHEN the reader imports a file, THEN the wizard’s steps, mapping headings and buttons read in French                                                                                                                                                                                                                                                             | ✅     |
| APP-CSV-MAPPING-009                | GIVEN a choice column holding values that are not options of its field, WHEN the reader reaches the columns, THEN she maps each such value to an option, and the imported records store the option chosen                                                                                                                                                                                | ✅     |
| APP-CSV-MAPPING-014                | GIVEN a choice column holding values that spell an option’s label in any language the app declares, whatever its case or accents (“Signé”, “envoye”, “SIGNED OFF”), WHEN the reader reaches the columns, THEN each such value is already set to that option, a value matching no label stays on Leave empty, and the imported records store the option’s value                           | ✅     |
| APP-CSV-MAPPING-015                | GIVEN a page in French and a choice field whose options are labelled in French, WHEN the reader matches a value to an option, THEN the options are named by their French labels, and the record stores the option’s value                                                                                                                                                                | ✅     |
| APP-CSV-MAPPING-016                | GIVEN an app declaring several languages, a translatable field `name` and a CSV with a `name` and a `name.fr` column, WHEN the reader reaches the columns, THEN the `name.fr` column is mapped to the field’s French value, labelled with the language, and the imported record stores the French value beside the default-language value the `name` column fills                        | ✅     |
| APP-CSV-MAPPING-017                | A file lacking a column for a required field that has a default imports, each row taking the default, with no warning that the field is unmapped                                                                                                                                                                                                                                         | ✅     |
| APP-CSV-MAPPING-018                | GIVEN a file whose cells hold the separator, quotation marks or a line break between quotation marks, as every spreadsheet writes them, WHEN it is imported, THEN each such cell is one value, stored whole in its own field                                                                                                                                                             | ✅     |
| APP-CSV-MAPPING-019                | GIVEN a file whose numbers have a decimal comma, thousands set apart by a space, or a currency or percent sign, WHEN it is imported, THEN each number is the one the reader sees in her spreadsheet; `1,250` is read as the rest of its column writes numbers, and where nothing settles it the row is refused at the check step, saying that the value can be read in two ways          | ✅     |
| APP-CSV-MAPPING-020                | GIVEN a file of 130 rows whose days and moments are written day first and only the last rows show it, WHEN it is imported, THEN every row holds the day she sees in her spreadsheet; where no row shows the order and the field declares no format, the rows are refused at the check step, saying that the value can be read in two ways                                                | ✅     |
| APP-CSV-MAPPING-023                | GIVEN a field the reader may read and not change, and a file with a column for it, WHEN she reaches the columns, THEN that column stays on Skip, whatever word it shares with another field, no list offers her the field, and the rows are imported with their other columns; a reader who may change the field has it proposed as any other                                            | ✅     |
| APP-CSV-DUPLICATES-001             | GIVEN the check step, WHEN the reader reaches it, THEN she chooses what becomes of a row already in the app: keep what the app has, use what the file has, or add the row anyway, and each choice says what it costs                                                                                                                                                                     | ✅     |
| APP-CSV-DUPLICATES-002             | GIVEN rows recognised by their email and the choice to keep what the app has, WHEN a row has an email the app holds, THEN that record does not change, no record is added for the row, and it is counted apart                                                                                                                                                                           | ✅     |
| APP-CSV-DUPLICATES-003             | GIVEN rows recognised by their email and the choice to use what the file has, WHEN a row has an email the app holds, THEN that record takes the values of the row, and it is counted apart                                                                                                                                                                                               | ✅     |
| APP-CSV-DUPLICATES-004             | GIVEN a file holding a new row, one the app holds and one that cannot be imported, WHEN the import completes, THEN the result counts the row added, the row replaced and the row not imported apart                                                                                                                                                                                      | ✅     |
| APP-CSV-ERRORS-001                 | GIVEN a CSV with invalid data (wrong types, missing required fields), WHEN the import completes, THEN the result counts the rows not imported and offers a report of them to download                                                                                                                                                                                                    | ✅     |
| APP-CSV-ERRORS-002                 | GIVEN the report of an import, WHEN the reader opens it, THEN each row that was not imported is there with its data and the reason                                                                                                                                                                                                                                                       | ✅     |
| APP-CSV-ERRORS-003                 | GIVEN partial import failure (80 of 100 rows succeed), WHEN import completes, THEN the 80 rows are committed and the 20 failures are reported (no all-or-nothing)                                                                                                                                                                                                                        | ✅     |
| APP-CSV-ERRORS-004                 | GIVEN import errors, WHEN the reader fixes the rows and imports them again, THEN only the rows that had failed are added                                                                                                                                                                                                                                                                 | ✅     |
| APP-CSV-ERRORS-005                 | GIVEN a chunk the server refuses whole for a row only the server can judge, WHEN the import completes, THEN every other row in that chunk is written and each refused row is counted as not imported and listed in the report with the server's reason                                                                                                                                   | ✅     |
| APP-CSV-ERRORS-006                 | GIVEN an instance whose write budget runs out while a refused chunk is sent again, WHEN the import completes, THEN every row is counted as added or as not imported, and each row never confirmed is listed in the report as not imported because the server was busy, ready to be imported again as it is                                                                               | ✅     |
| APP-CSV-ERRORS-007                 | GIVEN a row holding a value its field refuses, such as an invalid email, beside a good row, WHEN the file is imported, THEN the good row is added, the other is counted as not imported, and the reader is told what is wrong with the value                                                                                                                                             | ✅     |
| APP-CSV-ERRORS-008                 | GIVEN a report of rows not imported, WHEN the reader opens it, THEN it has the columns of her own file, with the same separator, and a last one for the reason, and once she fixes a row in it and imports it as it is, the row lands in the right fields, the reason in none, and a phone number the report had marked as text is stored without the mark                               | ✅     |
| APP-CSV-ERRORS-009                 | GIVEN six rows, one of them with an invalid email, WHEN the reader reaches the check step, THEN it announces five rows to add and one that will not be imported, with the value and the reason, before anything is written, and the result says the same in the same words                                                                                                               | ✅     |
| APP-CSV-ERRORS-010                 | GIVEN rows to be added all the same, one giving a unique value the app already holds, two giving the same one and one breaking a rule of the app, WHEN the reader reaches the check step, THEN it announces that the first, the second of the two and the last will not be imported, each with its reason and the rule in its author’s words, and the result and the report say the same | ✅     |
| APP-CSV-IMPORT-WORKFLOW-REGRESSION | User can complete full import workflow end-to-end: upload, map, handle duplicates, recover from errors (regression)                                                                                                                                                                                                                                                                      | ✅     |

### A file is read as its author reads it

- **Encoding** (`APP-CSV-IMPORT-016`). A Unicode mark is followed; else the bytes are read as UTF-8 when they are valid UTF-8, and as Windows-1252 otherwise. The reader is asked nothing.
- **Numbers and days** (`APP-CSV-MAPPING-019`, `-020`) are read as their column writes them, the whole file in sight. A value with two readings that nothing settles is refused with its reason, never guessed.

### The other names a column may have

An app may say, in its `import.yaml`, what its fields are called elsewhere. The columns step proposes the matches those words give, a first and a last name put together included: [US-…-008](#us-pages-data-components-csv-import-export-008-columns-known-by-other-names) (DEC-2163).

### A running import says how far it is

A long file is sent in parts, one after the other. The dialog counts the rows the server has answered for and says so in a sentence beside the bar (`APP-CSV-IMPORT-019`): "Importing: 1,200 of 5,000 rows", « Import en cours : 1 200 lignes sur 5 000 ». The figures are written as the page's language writes them. It asks the server nothing to know it: the count comes from the answers the import waits for anyway. Closing the dialog does not stop the import, and opening it again shows the count where it is.

### What the check step foresees

The rows that will be refused, with the reason the result gives (`APP-CSV-ERRORS-009`, `-010`): a value its field cannot take, a unique value repeated in the file or held by a record the reader may read, a rule of the app broken by a row to add. The rest is told by the result alone: a value held by a record out of her sight (`APP-CSV-DUPLICATES-015`), values that must be unique together (`APP-CSV-ERRORS-006`), an unknown option among several choices, a row she may not add, a rule broken by completing or replacing a record.

> **Webhooks and record automations (DEC-396).** The grid's import posts to its own route, `POST /api/tables/:tableId/records/import`, in chunks of the batch cap, and every record it creates or updates fires the table's webhooks and record automations once per record. A table declaring `import: { fireEvents: false }` makes its imports silent. The criteria live with the webhooks: [table-webhooks.md — US-TABLES-TABLE-WEBHOOKS-007](../../../as-developer/tables/table-webhooks.md).

### Implementation References

> **Note**: This feature is built-in native behavior — no configuration required.

- **Decision**: DEC-2139 (moving through the dialog, a report that can be imported again, quoted cells), DEC-2146 (encodings, numbers and days, what the check foresees).
- **Words**: `src/domain/models/app/languages/interpreter-ui-strings-csv-import.ts`, in English and in French.
- **Related**: [Batch Operations](../../../as-developer/records-api/batch-operations.md) — batch create API used by import
- **Related**: [Upsert Records](../../../as-developer/records-api/upsert-records.md) — upsert API used when the reader takes what the file has

---

## US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-002: Export Workflow

**As a** end user,
**I want to** export the current view of a table — all visible rows, a hand-picked selection of rows, or the same data as JSON for developer tooling —
**so that** I can move what I see into spreadsheets, share targeted subsets, and feed downstream APIs without losing filters/columns/format.

### API Design

```
GET  /api/tables/:tableId/export?format=csv&filterField=a&filterValue=x&fields=a,b,c
GET  /api/tables/:tableId/export?format=json
GET  /api/tables/:tableId/export?format=csv&recordIds=1,2,3&fields=a,b,c
Response: Content-Type: text/csv | application/json, Content-Disposition: attachment; filename="<table>-<YYYY-MM-DD>.csv"
```

The filter is the SINGLE field/value pair the grid's own filter bar produces
(`parseExportQuery`, `src/presentation/api/tables/export-handlers.ts`), not the
list grammar and not a saved view.
A selection the filter bar cannot express is addressed
by listing its `recordIds`.

A grid bound to `dataSource.system` reaches NO endpoint for its selection
export. It has no DB table behind it, and a read endpoint is not obliged to own
an export sibling — exactly one of them does today — so routing the selection
through a URL would fix one grid and leave every other system-source grid with a
button that 404s. The island serialises the rows it already holds instead:

```
"Export selected" on dataSource.system → no request; a client-built CSV saved as
<last endpoint segment>-<YYYY-MM-DD>.csv, over the grid's visible columns
```

This costs no wire surface and no schema key, and it is complete by construction:
an operator can only tick a row the grid is already showing, so "the rows it
holds" and "the rows that can be selected" are the same set. The DB-table path
deliberately keeps its server route — see `APP-CSV-EXPORT-SELECTED-005`.

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                                                                                                                                                                                                                                           | Status |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-CSV-EXPORT-001                   | GIVEN a table with records and an Export button placed beside it, WHEN the user clicks Export, THEN a CSV file downloads containing all visible rows                                                                                                                                                                                                                                                                | ✅     |
| APP-CSV-EXPORT-002                   | Should export only filtered records when filters are active                                                                                                                                                                                                                                                                                                                                                         | ✅     |
| APP-CSV-EXPORT-003                   | Should export only the columns the grid declares                                                                                                                                                                                                                                                                                                                                                                    | ✅     |
| APP-CSV-EXPORT-004                   | GIVEN a table with formatted values (currency, dates), WHEN the user exports, THEN values are formatted as displayed (not raw database values)                                                                                                                                                                                                                                                                      | ✅     |
| APP-CSV-EXPORT-005                   | GIVEN a large table (10,000+ records), WHEN the user exports, THEN the export streams the file via `GET /api/tables/:tableId/export?format=csv`                                                                                                                                                                                                                                                                     | ✅     |
| APP-CSV-EXPORT-006                   | GIVEN an export naming `fields=amount,reference`, WHEN the CSV is generated, THEN its columns follow the order named, not the table's order                                                                                                                                                                                                                                                                         | ✅     |
| APP-CSV-EXPORT-007                   | GIVEN a link to several records, WHEN the table is exported as CSV, THEN the cell names the linked records by their display field, as the grid does, rather than printing their ids; the JSON export keeps the ids                                                                                                                                                                                                  | ✅     |
| APP-CSV-EXPORT-SELECTED-001          | GIVEN selected rows in a table, WHEN the user clicks "Export selected", THEN only the selected rows are exported to CSV                                                                                                                                                                                                                                                                                             | ✅     |
| APP-CSV-EXPORT-SELECTED-002          | GIVEN no rows selected, WHEN the grid renders, THEN no "Export selected" is drawn. It appears in the selection bar once a row is checked                                                                                                                                                                                                                                                                            | ✅     |
| APP-CSV-EXPORT-SELECTED-003          | A large selection exports via `GET /api/tables/:tableId/export` with `recordIds` as a query parameter, and the 50 selected records come back as CSV                                                                                                                                                                                                                                                                 | ✅     |
| APP-CSV-EXPORT-SELECTED-004          | GIVEN a grid whose rows come from a system read endpoint, so it is bound to no DB table, WHEN the operator ticks a row and activates "Export selected", THEN a CSV of exactly the ticked rows over the grid's visible columns downloads, named after the endpoint's last segment, and no request carries the empty table segment of `/api/tables//export`                                                           | ✅     |
| APP-CSV-EXPORT-SELECTED-005          | GIVEN a grid bound to a DB table, WHEN the operator activates "Export selected", THEN the request still reaches `GET /api/tables/:tableId/export?format=csv&recordIds=…`. The server route is what lets a selection outrun the page the client holds, so the system-source path must never absorb it                                                                                                                | ✅     |
| APP-CSV-EXPORT-SELECTED-006          | GIVEN an app whose default language is French, WHEN the grid renders, THEN the selection-export control reads `Exporter la sélection` (the engine's own French, with no app catalog entry) as BOTH its visible text and its accessible name, and the English literal is gone rather than shipped beside it                                                                                                          | ✅     |
| APP-CSV-EXPORT-SELECTED-007          | GIVEN checked rows, THEN "Export selected" sits in the selection bar inside the grid's bottom bar, after the count, and nothing is drawn above the grid for the selection                                                                                                                                                                                                                                           | ✅     |
| APP-CSV-EXPORT-SELECTED-008          | GIVEN a reader who may read no field of the table, WHEN they tick rows and press "Export selected", THEN the file opens with a header of the system columns (`id,createdAt,updatedAt`) and holds one line per ticked row, never blank lines                                                                                                                                                                         | ✅     |
| APP-CSV-JSON-EXPORT-001              | GIVEN a table, WHEN the user selects "Export as JSON" from the export menu, THEN a JSON file downloads with an array of record objects                                                                                                                                                                                                                                                                              | ✅     |
| APP-CSV-JSON-EXPORT-002              | GIVEN JSON export, WHEN the file is generated, THEN field names use the table's field IDs (not display labels) for API compatibility                                                                                                                                                                                                                                                                                | ✅     |
| APP-CSV-JSON-EXPORT-003              | GIVEN a JSON export naming `fields=amount,reference`, WHEN the file is generated, THEN each object holds only those fields, in the order named                                                                                                                                                                                                                                                                      | ✅     |
| APP-CSV-EXPORT-FORMULA-001           | GIVEN records whose text cells begin with `=`, `+`, `-`, `@`, a tab or a carriage return, WHEN the table is exported as CSV, THEN the records CSV export neutralises every leading formula character with a leading `'` (inside the usual quotes when the cell needs them, so `=HYPERLINK("a",b)` becomes `"'=HYPERLINK(""a"",b)"`), and leaves ordinary text and every number-field cell (a balance of `-5`) alone | ✅     |
| APP-CSV-EXPORT-FORMULA-002           | GIVEN a ticked row whose text cell begins with `=`, WHEN an Export selected download sends it through `recordIds`, THEN the formula is neutralised: the cell carries the leading `'` and the row's number cells do not                                                                                                                                                                                              | ✅     |
| APP-CSV-EXPORT-FORMULA-003           | GIVEN a system-source grid fed by a read endpoint, WHEN the operator makes a selection export of a ticked row whose text begins with `=`, THEN the CSV built in the browser neutralises the formula with the same leading `'` as the server exports                                                                                                                                                                 | ✅     |
| APP-CSV-EXPORT-FORMULA-004           | GIVEN an account registered with a name that begins with `=`, WHEN an administrator downloads the users directory CSV (`GET /api/admin/users?format=csv`), THEN the name cell carries the leading `'` that neutralises the formula                                                                                                                                                                                  | ✅     |
| APP-CSV-EXPORT-FORMULA-005           | GIVEN an anonymous submission of a public form whose text answers begin with `=`, WHEN an administrator exports the form's submissions as CSV, THEN both text answers carry the leading `'` and the numeric answer `-5` is written as `-5`                                                                                                                                                                          | ✅     |
| APP-CSV-EXPORT-WORKFLOW-REGRESSION   | User can complete full CSV/JSON export workflow end-to-end                                                                                                                                                                                                                                                                                                                                                          | ✅     |
| APP-CSV-EXPORT-WORKFLOW-REGRESSION-2 | A formula planted through a public form, a sign-up name or a record reaches none of the five CSV export roads as a live formula (regression, folded into `APP-CSV-EXPORT-WORKFLOW-REGRESSION`)                                                                                                                                                                                                                      | ✅     |

### Implementation References

> **Note**: This feature is built-in native behavior — no configuration required.

- **`APP-CSV-EXPORT-SELECTED-004`**: a system source has no table name, so its selection export never builds a table URL: the file is made in the browser from the rows the grid holds.
- **No `exportEndpoint` key**: a read endpoint is not obliged to own an export sibling, so the client-side path serves every system-source grid.
- **`-005` is the control**: it fails if held rows were serialised on EVERY grid, which would break `APP-CSV-EXPORT-SELECTED-003`'s 50-row selection.
- **What the client-side CSV carries**: RAW envelope values, not rendered cell
  text. There is no field-type metadata behind a read endpoint to format
  against, and scraping the rendered cell would bake `valueLabels` and
  `format: datetime` presentation into a data file. So the console's submissions
  export carries `submitted` and an ISO timestamp rather than the pill label and
  the localised date — sortable and stable in a spreadsheet, and a deliberate
  difference from `APP-CSV-EXPORT-004`'s DB-table behaviour rather than an
  oversight.
- **Disclosure is unchanged by construction**: the island only ever holds the
  LIST envelope. A form submission's body is served solely by the detail
  endpoint, behind `?reveal=true` + `ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED`, and
  never rides `items[]` — so exporting held rows cannot widen what the grid
  already shows, and needs no new redaction check to say so.

- **Formula neutralisation (`APP-CSV-EXPORT-FORMULA-001`..`-005`)**: a CSV is
  opened in a spreadsheet, which evaluates a cell starting with `=`, `+`, `-` or
  `@` (and a leading tab or carriage return once trimmed) as a formula. Anyone
  who can write a string the operator later exports — an anonymous form
  submission, a self-registered name, a record — could otherwise plant
  `=HYPERLINK(...)` or a DDE call. The rule is the OWASP one: a TEXT cell with
  such a first character gains a leading `'`; a cell held as a NUMBER does not,
  so negative amounts still sum. It binds all five roads — the records export,
  its selected-rows path, the browser-built system-source export, the users
  directory CSV and the form submissions CSV — through one escaper. The users
  directory and submissions exports are console features; their criteria live
  here because the rule is one rule, specified once.

---

## US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-003: Print Workflow

**As a** end user,
**I want to** print a view of a table, every row I may read, as a table or one block per record, after choosing the paper, orientation, margins and text size,
**so that** I get the whole view on paper or as a PDF, with its headers on every page, without copying it into a spreadsheet first.

**Status**: `[x]` Complete

### API Design

```
GET /api/tables/:tableId/print?view=<id or name>&layout=table|records&paper=a4|letter|legal|a3|a5
    &orientation=portrait|landscape&margins=normal|narrow|wide&scale=100|85|70
    &gridlines=true|false&pageNumbers=true|false&onePerPage=true|false&lang=<code>
Response: 200 text/html; charset=utf-8 (the print document), Cache-Control: no-store,
          X-Robots-Tag: noindex, Referrer-Policy: no-referrer, a nonced Content-Security-Policy
          404 for every refusal, the same answer as the export download's
```

A page places the print with a button:

```yaml
- type: button
  content: Print the responses
  action:
    action: openPrint
    table: responses
    view: everyone
    layout: records
    onePerPage: true
```

The button is a link that opens the print document in a new tab. The document holds the reader's
own export of the view (the rows and fields she may read, filtered and sorted by the view), at most
2,000 rows, and a page set-up form she changes before printing. The browser's print dialog shows
the pages and prints them, or saves them as a PDF.

### Acceptance Criteria

| Spec ID                   | Criterion                                                                                                                                                                                                                                                                                                                               | Status |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PRINT-VIEW-001        | GIVEN a page with a print button naming a view, WHEN a reader who may take the table out reaches it by keyboard, THEN it is a link named after its text and the words "(opens in a new tab)", and following it opens the view's print document in a new tab                                                                             | ✅     |
| APP-PRINT-VIEW-002        | GIVEN a view with a filter, a sort and three of its table's fields, WHEN its print document opens in the table layout, THEN it holds every row the view admits, in the view's order, under one header row of the fields' labels, the values read as the page reads them, the title and the date of printing above                       | ✅     |
| APP-PRINT-VIEW-003        | GIVEN the table layout, WHEN the document is printed, THEN the header row repeats at the top of every printed page and no row is split across two pages                                                                                                                                                                                 | ✅     |
| APP-PRINT-VIEW-004        | GIVEN a print button declaring Letter paper in portrait, WHEN the reader changes the paper to A4 and the orientation to landscape in the page set-up and applies, THEN the printed pages are A4 landscape, the set-up shows her choices, and an unknown value in the address falls back to its default, never written into the document | ✅     |
| APP-PRINT-VIEW-005        | GIVEN three form responses in a table, WHEN they are printed in the records layout with one record per page, THEN each response prints as its questions and answers on a page of its own, three pages in all, and without one per page they print one after another                                                                     | ✅     |
| APP-PRINT-VIEW-006        | GIVEN the print document on screen, WHEN the reader presses the Print button by keyboard, THEN the browser's print dialog opens, and on paper the page set-up form and both buttons are left out                                                                                                                                        | ✅     |
| APP-PRINT-VIEW-007        | GIVEN a reader whose role may not read the margin field and sees a masked card number, WHEN she prints the view, THEN the margin has no column and none of its values is in the document, and the card number prints as its mask                                                                                                        | ✅     |
| APP-PRINT-VIEW-008        | GIVEN a reader outside the table's export audience, a reader who may not read the table and a signed-out visitor, WHEN each asks for the print document, THEN the two readers get the same 404 as for an unknown view, the visitor the same answer as the export download, and the print button is not drawn for the first              | ✅     |
| APP-PRINT-VIEW-009        | GIVEN a view of 2,001 rows, WHEN it is printed, THEN the document holds the first 2,000 and says, on screen and on paper, that the first 2,000 of 2,001 rows are printed and the view must be narrowed to print the rest                                                                                                                | ✅     |
| APP-PRINT-VIEW-010        | GIVEN a reader in dark mode on a 375 px screen, WHEN she opens and prints the document, THEN it is dark text on a white page, the screen has no sideways page scroll, and on paper every column of the view is printed                                                                                                                  | ✅     |
| APP-PRINT-VIEW-011        | GIVEN a value holding HTML markup and a rich-text value holding a script, WHEN they are printed in French, THEN the markup prints as text, the script is gone, the words of the document are French, and the answer carries a policy allowing only its own nonced style and script                                                      | ✅     |
| APP-PRINT-VIEW-012        | GIVEN a view whose own read grant admits only admins, WHEN a manager opens the page holding its print button, THEN no button is drawn for her and the document answers her 404, while an admin has the button and the document                                                                                                          | ✅     |
| APP-PRINT-VIEW-013        | GIVEN a view named with accents and brackets, WHEN its print button is followed, THEN the address names the view by its id and the document prints that view, and a view value the address cannot name (too long, a control character, a list, markup, empty, repeated, or an unknown key) answers the same 404 as an unknown view      | ✅     |
| APP-PRINT-VIEW-014        | GIVEN a page drawn in French, WHEN its print button is followed, THEN the address carries the declared language code and the document is in French, as it is for a locale (fr-FR) or a regional variant (fr-CA) of a declared language                                                                                                  | ✅     |
| APP-PRINT-VIEW-015        | GIVEN a link to one record and a created-by field, WHEN they are printed, THEN the linked record prints by its display field and the creator by name, never by an id                                                                                                                                                                    | ✅     |
| APP-PRINT-VIEW-016        | GIVEN an address naming a title no print button of the app declares, WHEN the document opens, THEN it prints the view's name as its heading and the title is written nowhere, its set-up form included                                                                                                                                  | ✅     |
| APP-PRINT-VIEW-017        | GIVEN a print row inside a dropdown menu's sub-menu or a menubar's menu, WHEN the server starts, THEN it refuses the config, naming the print action                                                                                                                                                                                    | ✅     |
| APP-PRINT-VIEW-018        | GIVEN open orders whose notes add up to about 15 MB, WHEN they are printed, THEN the rows stop before 8 MiB, the document stays within that bound, and the notice counts the rows printed                                                                                                                                               | ✅     |
| APP-PRINT-VIEW-019        | GIVEN an app with no sign-in and a table open to all, WHEN a visitor opens the page holding its print button, THEN the button is drawn and following it opens the document                                                                                                                                                              | ✅     |
| APP-PRINT-VIEW-020        | GIVEN an app with no sign-in and a table read by all that leaves export unset, WHEN a visitor opens the page holding its print button, THEN the button is drawn and following it opens the document                                                                                                                                     | ✅     |
| APP-PRINT-VIEW-021        | GIVEN a shared dropdown menu holding a print row in its sub-menu, placed on a page, WHEN the server starts, THEN it refuses the config, naming the print action                                                                                                                                                                         | ✅     |
| APP-PRINT-VIEW-022        | GIVEN answers full of markup characters, WHEN they are printed, THEN their size is counted once escaped, the document stays within 8 MiB and the notice counts the rows printed                                                                                                                                                         | ✅     |
| APP-PRINT-VIEW-023        | GIVEN a first row larger than the bound, WHEN the view is printed, THEN that row prints with its cell cut and the words saying the rest is not printed, the rows after it print, and the document never says no row was printed                                                                                                         | ✅     |
| APP-PRINT-VIEW-024        | GIVEN one view named as another view's id, WHEN a print button names that key, THEN the button and the document pick the same view, the one whose id it is                                                                                                                                                                              | ✅     |
| APP-PRINT-VIEW-025        | GIVEN a print link tagged with utm_*, fbclid or gclid keys, WHEN it is opened, THEN the document opens and the tags are written nowhere, while any other unknown key answers 404                                                                                                                                                        | ✅     |
| APP-PRINT-VIEW-REGRESSION | A reader prints a view as a table and as one response per page, with a page set-up, and a reader outside the export audience prints nothing                                                                                                                                                                                             | ✅     |

### Implementation References

- **Decision**: the shape, the keys, the words, the browsers' limits and the cut are recorded in the product decision log.
- **Read**: `readExportRows` (`src/presentation/api/tables/export-read.ts`) with the view and a bound of 2,000 rows; the route sits beside `/api/tables/:tableId/export` in `src/presentation/api/tables/table-routes.ts`.
- **Action**: `OpenPrintActionSchema` in `src/domain/models/app/pages/components/action-client.ts`.
- **E2E specs**: `specs/pages/data-components/csv-import-export/print-workflow.spec.ts`.

---

## US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-004: Page Print Workflow

**As a** end user,
**I want to** print the page I am reading, a results page of figures and charts included, with one button, and save it as a PDF from the print dialog,
**so that** I can send or file a report exactly as I see it, its charts drawn and the app's navigation and buttons left off the paper.

**Status**: `[x]` Complete

### API Design

A page places the print on a button or a menu item. The action reads nothing on the server:

```yaml
- type: button
  content: Download PDF
  action: { type: print, orientation: landscape }

# A line only the paper carries, a hint only the screen needs
- type: text
  content: Printed from the clinic intake app.
  visibility: { media: print }
- type: text
  content: Press Download PDF, then choose Save as PDF.
  visibility: { media: screen }
```

`paper`, `orientation` and `margins` take the values of a view's print (`a4`, `letter`, `legal`,
`a3`, `a5`; `portrait`, `landscape`; `normal`, `narrow`, `wide`); left out, the print dialog's own
choices apply. A press waits until the page's charts and other data parts have finished drawing,
at most ten seconds, then opens the browser's print dialog; its "Save as PDF" is the PDF. The page
prints what is on screen: a table or a list prints its current page of rows, and printing every row
of a view is the print document of the previous story.

### Acceptance Criteria

| Spec ID                   | Criterion                                                                                                                                                                                                                                                                           | Status |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PRINT-PAGE-001        | GIVEN a print button and a top-level dropdown row declaring print, WHEN the reader presses the button by keyboard, presses it twice while the page is still drawing, then chooses the menu row, THEN the browser's print dialog opens once for each print, never twice for one      | ✅     |
| APP-PRINT-PAGE-002        | GIVEN a page with a sidebar, four buttons, a figure and two charts, WHEN it is printed, THEN the sidebar and every button are left off paper, and the heading, the figure and the charts stay                                                                                       | ✅     |
| APP-PRINT-PAGE-003        | GIVEN a page whose charts are still loading, one far below the fold, WHEN the reader presses the print button, THEN nothing prints until they have loaded, the print starts with each chart's slices or bars drawn, and on paper no chart is split or wider than the page           | ✅     |
| APP-PRINT-PAGE-004        | GIVEN a part of the page still loading ten seconds after the press, WHEN the reader presses the print button, THEN nothing is printed and she is told the page is still loading and to try again, and once it has loaded the next press prints                                      | ✅     |
| APP-PRINT-PAGE-005        | GIVEN a component shown on print only and one shown on screen only, WHEN the page is read then printed, THEN the first appears on paper only and the second on screen only, and both are in the page                                                                                | ✅     |
| APP-PRINT-PAGE-006        | GIVEN a component a role gate hides from a clerk, WHEN the clerk and then a manager read and print the page, THEN the clerk's page and paper hold neither the component nor its words, and the manager has it on both                                                               | ✅     |
| APP-PRINT-PAGE-007        | GIVEN a print button declaring A5 landscape with narrow margins and another declaring A3, WHEN each is pressed in turn, THEN while each print is open the page holds that button's paper (A5 landscape with 0.25 inch margins, then A3), and the rule leaves when its dialog closes | ✅     |
| APP-PRINT-PAGE-008        | GIVEN a reader in dark mode, WHEN she prints the page, THEN it is dark text on white paper, and the chart's bars keep their colour                                                                                                                                                  | ✅     |
| APP-PRINT-PAGE-009        | GIVEN a public page of survey results on an app with no sign-in, WHEN a visitor presses its print button, THEN the print starts with its chart drawn                                                                                                                                | ✅     |
| APP-PRINT-PAGE-010        | GIVEN a print action in a table's action column, on a badge, in a dropdown's sub-menu or in a menubar, WHEN the server starts, THEN it refuses the config, saying a print action runs from a button or a menu item                                                                  | ✅     |
| APP-PRINT-PAGE-REGRESSION | A manager prints the intake summary with its charts drawn and its chrome left off, a clerk prints only what she sees, and a visitor prints public results                                                                                                                           | ✅     |

### Implementation References

- **Decision**: the action, the wait, what paper leaves off, the media key and the cut are recorded in the product decision log.
- **Action**: `PrintActionSchema` in `src/domain/models/app/pages/components/action-client.ts`; the medium in `VisibilitySchema` (`src/domain/models/app/pages/components/visibility.ts`).
- **Print sheet**: the print-only rules in `src/infrastructure/css/theme/print-only-styles.ts`; the paper tables in `src/presentation/render/page/print-stylesheet.ts`.
- **E2E specs**: `specs/pages/data-components/csv-import-export/page-print-workflow.spec.ts`.

---

## US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-005: Names and repeats in an import

**As a** person who keeps an address book,
**I want to** import a spreadsheet that names each contact's company, and import it again when it has changed,
**so that** every contact is tied to the right company and nobody is there twice, without preparing the file or choosing a setting.

It goes through the wizard of [the import workflow](#us-pages-data-components-csv-import-export-001-import-workflow), and adds to it.

### A name ties a row to its record (`APP-CSV-LINKS`)

A spreadsheet of contacts writes the company's name, never its number. A column mapped to a link is therefore read as a name.

- **What is compared.** The cell and the linked record's name, the field the link shows (`displayField`), else the record's title. Case, accents, spaces and punctuation are ignored, except a sign that is part of the name: one written tight between two digits (`1.5` is `1,5`, not `15`), a `+` closing a word, a `#` after a single letter (`-012`). The cell of a link to one record is one name: a comma does not cut it.
- **Several names in one cell** (`-013`). A link to several records takes several. A cell that is, whole, the name of a record it may be tied to is that one name; any other is cut at its commas and semicolons, and each part is read as a name. The export already writes such a cell (`APP-CSV-EXPORT-007`), so a file the app wrote comes back as it left.
- **Where it is looked for.** Among the records the reader may read and, for a link from a table to itself, among the file's own rows, wherever they stand.
- **Found nowhere**, the record is added once, by its name alone, if the reader may add one there and the table asks for nothing more. Its details come with its own file (`APP-CSV-DUPLICATES-008`).
- **Never guessed.** Two records of that name tie nothing. The row still lands, and the report keeps the name with the reason.
- **An id still works.** On the import route a number is a record's id. A text is a name first, then the id of a record the caller may read, so a script that sends ids goes on working. An id that is neither adds no record called by it (`-014`): the row lands untied and the report keeps the id, in the same words whether nobody holds it or somebody she may not read does.
- **No new key.** The app already says what the link points at and by what name it is shown.

### What makes a row the same record (`APP-CSV-DUPLICATES-005` on)

Nothing has to be unique in the table, and the reader has nothing to choose.

1. **An identical row is already here.** Every value the row gives is held by a record the reader may read. An empty cell gives no value, a field holding an empty text is an empty field, and values are compared as the app stores them. Each record answers for one row, so a line the file holds twice is two records (`-014`) and a second import adds neither.
2. **Otherwise it is recognised by one field**: the one the app keeps unique when the file fills it, else the record's name. The reader may choose another. The row is the same record when exactly one record holds that value and only one row of the file gives it.
3. **Recognised, and nothing differs**: the fields the app left empty are filled from the file.
4. **Recognised, and a value differs**: nothing of the record changes, not even its empty fields, since it may be somebody else of the same name. The report lists the row, the field and the file's value.
5. **It could be several**: the row is left out and listed.
6. **Not recognised**: the row is added.

Two other choices stay, for a reader who wants the file to win (`csvImport.overwriteDuplicates`) or every row added (`csvImport.createNew`). The verdict is one for the whole file, whatever parts it is sent in.

Two limits, both told rather than hidden. A person renamed in the app since is not recognised by name: the reader chooses the email instead. A new person who shares the name of somebody in the app is listed as already here with other values: the third choice adds her.

### What the check step and the result expose

Both show the same counts in the same words, so that a reader compares what was announced with what was done. A count of zero is not drawn. An import that takes what the file has is the exception: how many rows are added and how many replaced is known only once it is done, and the check step says so.

| Handle                               | What it holds                                                                                                   |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `data-import-outcome="added"`        | How many rows are new                                                                                           |
| `data-import-outcome="already-here"` | How many rows the app already holds                                                                             |
| `data-import-outcome="completed"`    | How many records receive values they lacked                                                                     |
| `data-import-outcome="kept"`         | How many records keep values the file gives differently                                                         |
| `data-import-outcome="left-out"`     | How many rows could be several records                                                                          |
| `data-import-outcome="updated"`      | How many records take the file's values, once the import is done                                                |
| `data-import-outcome="failed"`       | How many rows are not imported, with the reasons under the count                                                |
| `data-import-link="<field>"`         | For a link: how many rows are tied, how many records are added, and their names                                 |
| `data-import-untied="<why>"`         | Inside a link: the names that tie to nothing, by reason (`several`, `not-allowed`, `missing-field`, `not-tied`) |

The words are the interface's. The report is the one that lists the rows not imported, with the reason beside each. Pressing Import on the columns step applies the same rules, and the result says them.

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                                                                                                                                                                 | Status |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-CSV-LINKS-001                    | GIVEN companies in the app and a contacts file naming them in another case, without their accents or with other spaces and punctuation, WHEN the reader maps that column to the company link and imports, THEN each contact is tied to its company and the grid behind shows it without loading the page again                            | ✅     |
| APP-CSV-LINKS-002                    | GIVEN a company named on several rows, in several spellings, that the app does not hold, WHEN the file is imported, THEN that company is added once, with its name only as first written, each of those contacts is tied to it, a row with an empty cell is tied to none, and the result counts the contacts tied and the companies added | ✅     |
| APP-CSV-LINKS-003                    | GIVEN two companies of the same name, WHEN a contact naming it is imported, THEN the contact lands tied to neither, no company is added, and the downloadable report lists its row with the name and says that two companies share it                                                                                                     | ✅     |
| APP-CSV-LINKS-004                    | GIVEN a link from a table to itself, such as a manager among the contacts, WHEN a file names people who stand on its other rows, before or after, THEN each is tied to the person of that row and nobody is added twice                                                                                                                   | ✅     |
| APP-CSV-LINKS-005                    | GIVEN a file naming companies the app holds and others it does not, WHEN the reader reaches the check step, THEN it counts the contacts that will be tied and names the companies that will be added, and leaving there writes nothing                                                                                                    | ✅     |
| APP-CSV-LINKS-006                    | GIVEN a reader who may add contacts and not companies, WHEN her file names a company the app does not hold, THEN the contact lands untied, no company is added, and the report gives the name and says she may not add one                                                                                                                | ✅     |
| APP-CSV-LINKS-007                    | GIVEN a company the reader may not read, WHEN her file names it, THEN the check and the result say of it what they say of a name no company has, and no contact is tied to it                                                                                                                                                             | ✅     |
| APP-CSV-LINKS-008                    | GIVEN companies that require another field than their name, WHEN a file names one the app does not hold, THEN no company is added, the contact lands untied, and the report gives the name and the field that is missing                                                                                                                  | ✅     |
| APP-CSV-LINKS-009                    | GIVEN an app where several organisations work apart, WHEN a member's file names a company only another organisation holds and an entry a shared table lacks, THEN the company is added to her own organisation, the other one's stays out of sight, and nothing is added to the shared table                                              | ✅     |
| APP-CSV-LINKS-010                    | GIVEN two parts of a file of the same length, one naming two companies and the other forty, WHEN each is imported, THEN the second costs the database no more statements than the first                                                                                                                                                   | ✅     |
| APP-CSV-LINKS-011                    | GIVEN a link to a table that has a label of its own, WHEN the check step, the result or the report speaks of a record added there or of a field that is missing, THEN it names the table by its plural label, else its label, and the field by its label, in the language of the page                                                     | ✅     |
| APP-CSV-LINKS-012                    | GIVEN companies called Branch 15, Branch 1.5, Durand & Fils and Canal, WHEN a file names “BRANCH 1,5”, “branch 15”, “Durand & Fils.” and “Canal+”, THEN the first three are tied to the company of that very name and Canal+ is added: a sign inside a number or closing a word counts, any other does not                                | ✅     |
| APP-CSV-LINKS-013                    | GIVEN companies called Nordic Timber, Moreau and Durand, Petit & Fils, and a contact’s link to several of them, WHEN a file names two in one cell, cut by a comma as the app’s own export cuts them or by a semicolon, THEN each is tied, the one nobody holds is added under its own name, and a name that holds a comma stays one name  | ✅     |
| APP-CSV-LINKS-014                    | GIVEN a company called 365, WHEN a file names 365, 90817 and 3 Sisters, THEN the first contact is tied, 3 Sisters is added, and the contact of 90817, which is neither a name nor an id the app holds, lands untied with the number in the report and no company added                                                                    | ✅     |
| APP-CSV-DUPLICATES-005               | GIVEN a table where no field is unique, WHEN the reader imports the same file twice without choosing anything, THEN the second import adds nobody and changes nobody                                                                                                                                                                      | ✅     |
| APP-CSV-DUPLICATES-006               | GIVEN a file holding a new contact, one already in the app, one the file completes and one whose values differ, WHEN the reader reaches the check step, THEN each of the four is counted apart before anything is written, and leaving there writes nothing                                                                               | ✅     |
| APP-CSV-DUPLICATES-007               | GIVEN a contact whose email was changed in the app since the first import, WHEN the same file is imported again, THEN the app's email stays, nobody is added, and the report lists the contact with the field and the file's value                                                                                                        | ✅     |
| APP-CSV-DUPLICATES-008               | GIVEN a company known by its name alone, as a contacts file adds it, WHEN the companies file arrives, THEN that company receives the file's city and website, and it is still one company                                                                                                                                                 | ✅     |
| APP-CSV-DUPLICATES-009               | GIVEN a file of 130 contacts in which two different people share a name, far apart, WHEN it is imported twice, THEN the first import adds both of them and the second adds nobody                                                                                                                                                         | ✅     |
| APP-CSV-DUPLICATES-010               | GIVEN two contacts of the same name in the app, WHEN a file gives that name with a value neither holds, THEN the row is left out, neither contact changes, the report says two contacts could be it, and the other rows land                                                                                                              | ✅     |
| APP-CSV-DUPLICATES-011               | GIVEN the check step, WHEN it opens, THEN rows are recognised by the field the app keeps unique, or by the record's name where there is none, and choosing another field counts the rows again before anything is written                                                                                                                 | ✅     |
| APP-CSV-DUPLICATES-012               | GIVEN a contact the reader may not read, WHEN her file holds the same person, THEN the check counts the row as new, exactly as for somebody the app has never held, and the hidden contact does not change                                                                                                                                | ✅     |
| APP-CSV-DUPLICATES-013               | GIVEN a reader who may add contacts and not change them, WHEN her file would complete one, THEN that contact does not change, the report lists it, and the new contacts land                                                                                                                                                              | ✅     |
| APP-CSV-DUPLICATES-014               | GIVEN a list of expenses holding the same line twice, WHEN it is imported twice, THEN the first import keeps both lines, as the file has them, and the second adds none                                                                                                                                                                   | ✅     |
| APP-CSV-DUPLICATES-015               | GIVEN a unique value held by a contact the reader may not read, WHEN her file gives it to somebody else, THEN the check counts that row as new, the import leaves out that row alone and adds the others, and the result and the report say that one of its values may already be used, naming neither the value’s field nor the contact  | ✅     |
| APP-CSV-NAMES-AND-REPEATS-REGRESSION | A spreadsheet of contacts is tied to its companies and imported twice without doubles                                                                                                                                                                                                                                                     | ✅     |

### Implementation References

> **Note**: This feature is built-in native behavior — no configuration required.

- **Decision**: DEC-2124 (a name ties a row to its record, and a row already here is not added again), DEC-2139 (the dialog itself, and its report), DEC-2146 (the signs that count in a name, a value taken out of sight).
- **Who reads what**: the names, the rows already here and the counts are worked out on the server, as the reader (DL1.2, DL3.8). The browser never downloads the table to compare it.
- **Cost**: names and rows are looked up by set, one statement for a part of the file, never one per row (SC6.4, `APP-CSV-LINKS-010`).
- **Writes**: through the announcing primitive, applied by the grid from its receipt (DL5.3, DL5.5).
- **Wire**: `strategy: skip` keeps its meaning for callers that send it. The default above is a strategy of its own, and the check asks for the verdict without writing.
- **E2E specs**: `specs/pages/data-components/csv-import-export/names-and-repeats-in-an-import.spec.ts`; the wizard's own criteria are in `import-workflow.spec.ts` beside it.

---

## US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-006: What a file may fill

**As a** person who keeps a list in a spreadsheet,
**I want to** have each cell read as I meant it, and be offered only the fields a file can fill,
**so that** nobody I marked is brought in unmarked, and nobody is left out for a cell I left empty.

**Status**: `[x]` Complete

It goes through the wizard of [the import workflow](#us-pages-data-components-csv-import-export-001-import-workflow), and changes none of its steps.

- **Tick boxes** (`APP-CSV-MAPPING-021`). The words are the ones `sovrium import` reads: `true`, `yes`, `y`, `oui`, `vrai`, `x`, `1` and `checked` tick the box, `false`, `no`, `n`, `non`, `faux`, `0` and `unchecked` do not. Any other word is refused with its reason, never read as a no.
- **An empty cell gives no value** (`APP-CSV-IMPORT-017`), whatever the field and however many rows leave it empty. A new record takes the field's default, or nothing. A record the file replaces has the field emptied, unless the field has a default.
- **Only a field a file can fill is offered** (`APP-CSV-MAPPING-022`). A spreadsheet kept in a field is not one: it is changed in place, cell by cell. A column named after one the app fills by itself is left on Skip, and is not guessed into another field for a word the two share.

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                                                                                                                                                                              | Status |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-CSV-MAPPING-021                     | GIVEN a tick box and a file that marks it `yes`, `oui`, `x`, `true`, `vrai` or `1`, in any case, WHEN it is imported on either database, THEN each of those rows is ticked, a `no`, `non`, `false`, `faux`, `0` or empty cell is not, and any other word is refused for its own row at the check step and by the import, naming it, never read as a no | ✅     |
| APP-CSV-MAPPING-022                     | GIVEN a table holding a field the app works out, the day a record was added, a button and a link read from the other side, WHEN a file with a column for each reaches the columns, THEN each of them stays on Skip, whatever word it shares with another field, no list offers them, and the row is imported with its other columns                    | ✅     |
| APP-CSV-ERRORS-011                      | GIVEN a row giving a value to a field nobody can fill (worked out by the app, a creation day, a button, a link read from the other side), WHEN a script sends it to the check, then to the import, THEN both answer `400` in the same words, naming the field, and nothing is written; the same row without it is announced and added                  | ✅     |
| APP-CSV-IMPORT-017                      | GIVEN a field whose values must be unique and a file where several rows leave it empty, WHEN it is imported in any of the three ways, THEN every one of those rows is added with nothing in the field, as the check announced, and none is taken for another; a row that replaces a record empties the field                                           | ✅     |
| APP-CSV-WHAT-A-FILE-MAY-FILL-REGRESSION | A list kept in a spreadsheet fills only what a file can fill, and each cell as its author meant it                                                                                                                                                                                                                                                     | ✅     |

### Implementation References

> **Note**: This feature is built-in native behavior — no configuration required.

- **Decision**: DEC-2155 (tick boxes, empty cells, fields nobody can fill). An address written in capitals still counts as another one: that decision records it as a limit.
- **Words read in a tick box**: `src/domain/models/import/match-values-service.ts`, which `sovrium import` already uses.
- **E2E specs**: `specs/pages/data-components/csv-import-export/what-a-file-may-fill.spec.ts`

---

## US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-007: What an Import button names

**As a** person who keeps a table where not everyone reads everything,
**I want to** have an Import button name only the fields its reader may read,
**so that** a page never tells her about a field, or a table, that is not hers to read.

**Status**: `[x]` Complete

An Import button hands its dialog the fields a file may fill, so the page carries their names, their labels and their choices. That list is the reader's own:

- **A field she may not read is not in it, in any language** (`APP-CSV-MAPPING-029`). A translated field is offered once for itself and once per language of the app; all of them follow the field.
- **A table she may not read has no Import button** (`APP-CSV-MAPPING-030`), even when she may add to it. The check and the import already answer her as for a table that does not exist, so the button would lead nowhere. Another way in stays hers: a form, or a New button.
- **A field nobody reads back is offered to whoever may set it** (`APP-CSV-MAPPING-031`). A write-only field keeps its value from everyone, an administrator included, and its name from nobody who fills it: a form asks for it by name. Loading keys from a file is one of the ways they are filled.
- **A linked table is named to its readers** (`APP-CSV-MAPPING-032`). A link says what its table is called and what a new record there needs; whoever may not read that table is told the link's own label.
- **The server that matches the columns says no more than the button** (`APP-CSV-MAPPING-033`), so asking it by hand teaches nothing.

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                                                                                                                                                                    | Status |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-CSV-MAPPING-029                     | GIVEN an app of several languages and a translated field only admins read, WHEN a member who may import opens the page of an Import button, THEN the page names the other translated fields in each language, and nothing on it names that field or its label, in any language                                                               | ✅     |
| APP-CSV-MAPPING-030                     | GIVEN a table a member may add to and not read, WHEN she opens a page holding an Import button for it, THEN no Import button is drawn and nothing on the page names its fields or their choices, while an admin has the button                                                                                                               | ✅     |
| APP-CSV-MAPPING-031                     | GIVEN a field nobody reads back, WHEN someone who may set it imports a file with a column for it, THEN the column goes to that field, each value is kept with its record and no list of records says it, while for someone who may not set it the column stays on Skip and no list offers it                                                 | ✅     |
| APP-CSV-MAPPING-032                     | GIVEN a field that links to another table, WHEN a reader who may import opens the page of an Import button, THEN it names the table the link goes to, and what a new record of it needs, only to a reader of that table; anyone else is told the link's own label                                                                            | ✅     |
| APP-CSV-MAPPING-033                     | GIVEN the same readers, WHEN each asks the server what the columns of a file are, THEN its answer names no more than her button: a field nobody reads back to whoever may set it alone, no field she may not read in any language, nothing of a linked table, and a table she may add to and not read is answered as one that does not exist | ✅     |
| APP-CSV-IMPORT-BUTTON-FIELDS-REGRESSION | An Import button names its reader only what she may read                                                                                                                                                                                                                                                                                     | ✅     |

### Implementation References

> **Note**: This feature is built-in native behavior — no configuration required.

- **The list**: `src/presentation/render/resolve/open-import-gate.ts`, by the rule the server's answer follows too (`src/domain/models/app/tables/import-reader-fields-service.ts`)
- **E2E specs**: `specs/pages/data-components/csv-import-export/what-an-import-button-names.spec.ts`

---

## US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-008: Columns known by other names

**As a** person who brings her list from another tool,
**I want to** have its columns recognised by the names that tool gave them,
**so that** nobody is filed under half a name because I did not notice a column was left behind.

**Status**: `[x]` Complete

It is the columns step of [the import workflow](#us-pages-data-components-csv-import-export-001-import-workflow). The person sees every match and may change each one before anything is written.

- **The labels of its fields come first**, in every language the app declares, whatever their capitals and accents (`APP-CSV-MAPPING-010` to `-013`).
- **The words are the app's own.** `import.yaml`, beside the config, lists the ordinary words for its fields and choices. The button proposes what `sovrium import` would do with them ([US-CLI-IMPORT-INTO-TEMPLATE](../../../as-developer/cli/import/into-template.md)): the field's own name and labels first, then the listed words, whole names only, whatever the case, the accents, the spaces and the punctuation.
- **A first and a last name are put together** when the app has one name and says so (`prénom + nom`), in the order it gives, with one space between them. A cell left empty adds nothing. When the file also has the whole name, the whole name is taken and the halves stay on Skip.
- **What the words do not settle** keeps the match a shared word gives ("Email Address" and Email), only onto a field no other column fills.
- **A choice's words count**: a value the app lists under an option is set to that option.
- **By hand**: two columns given to one text field are joined, in the order of the file. A field of another kind takes one column, so the column that had it goes back to Skip.
- **The server answers, and names only fields this person may fill.** When it cannot be asked, every column starts on Skip and she places them herself.

### What the columns step exposes

| Element                                            | What it carries                                                                                                                                             |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The reading of a column put together with others   | "Put together: Prénom + Nom", « Réunis : Prénom + Nom », on each of the columns                                                                             |
| `POST /api/tables/:tableId/records/import/columns` | Asked with the names of the columns, answers with the field of each, its place among the columns put together, and the words of each option; writes nothing |

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Status |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-CSV-MAPPING-010            | GIVEN an app declaring several languages and a CSV whose headers are the fields’ labels in one of them, WHEN the reader reaches the columns on a page in another language, THEN each column is mapped to the field its label names, and the imported record stores each value there                                                                                                                                                                         | ✅     |
| APP-CSV-MAPPING-011            | GIVEN a CSV header spelling a field’s label without its accents (“Numero” for “Numéro”), WHEN the reader reaches the columns, THEN the column is mapped to that field                                                                                                                                                                                                                                                                                       | ✅     |
| APP-CSV-MAPPING-012            | GIVEN a CSV header spelling a field’s label in another case (“MONTANT HT”, “date ENVOI”), WHEN the reader reaches the columns, THEN the column is mapped to that field                                                                                                                                                                                                                                                                                      | ✅     |
| APP-CSV-MAPPING-013            | GIVEN a CSV header matching no field name and no field label in any declared language, WHEN the reader reaches the columns, THEN that column stays on Skip and its values are stored nowhere                                                                                                                                                                                                                                                                | ✅     |
| APP-CSV-MAPPING-024            | GIVEN an app that says in its `import.yaml` what its fields and choices are called elsewhere, and a file headed with those words, WHEN the reader reaches the columns, THEN each column is proposed for its field and each value of a choice for its option, a column nothing names stays on Skip, and she may change any of them before she imports                                                                                                        | ✅     |
| APP-CSV-MAPPING-025            | GIVEN an app whose people have one name, made of `first name + last name`, and a file with the last name first, WHEN the reader reaches the columns, THEN both columns are proposed for the name, which says in what order they are put together, and each person is imported under her first then her last name; a row with only one of the two takes it alone, and a file that also has the whole name takes the whole name and leaves the halves on Skip | ✅     |
| APP-CSV-MAPPING-026            | GIVEN the columns step, WHEN the reader gives two columns to one text field, THEN each record holds the two values with a space between; WHEN she gives a second column to a field that is not a text, THEN the first one goes back to Skip and only the second is imported                                                                                                                                                                                 | ✅     |
| APP-CSV-MAPPING-027            | GIVEN a member who may not read one field of the table and may only read another, and words naming both, WHEN she asks what the columns of a file are, THEN neither field is in the answer, under any name, and a member who may not add to the table is answered as her import would be                                                                                                                                                                    | ✅     |
| APP-CSV-MAPPING-028            | GIVEN a running app, WHEN a word is added to its `import.yaml`, THEN the next import proposes it with no restart; WHEN the file can no longer be read as words, THEN the dialog matches by names and labels as it does without the file                                                                                                                                                                                                                     | ✅     |
| APP-CSV-OTHER-NAMES-REGRESSION | A list headed in another tool's words is brought in with everyone's whole name                                                                                                                                                                                                                                                                                                                                                                              | ✅     |

### Implementation References

> **Note**: This feature is built-in native behavior — no configuration required beyond the app's `import.yaml`.

- **Decision**: DEC-2163, which amends DEC-2078 (a running app reads the words of `import.yaml`, never its `decisions`).
- **One set of rules**: `src/domain/models/import/match-fields-service.ts`, which `sovrium import` already uses; the shared-word guess comes after it.
- **Wire**: `importColumnsRequestSchema`, `importColumnsResponseSchema` in `src/domain/models/api/tables/record-import.ts`.
- **E2E specs**: `specs/pages/data-components/csv-import-export/columns-known-by-other-names.spec.ts`

---

## Regression Tests

| Spec ID                                   | Workflow                                                                                           | Status |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------- | ------ |
| `APP-CSV-IMPORT-WORKFLOW-REGRESSION`      | User completes full CSV import workflow (records + mapping + duplicates + errors)                  | `[x]`  |
| `APP-CSV-NAMES-AND-REPEATS-REGRESSION`    | A spreadsheet of contacts is tied to its companies and imported twice without doubles              | `[x]`  |
| `APP-CSV-WHAT-A-FILE-MAY-FILL-REGRESSION` | A list kept in a spreadsheet fills only what a file can fill, and each cell as its author meant it | `[x]`  |
| `APP-CSV-IMPORT-BUTTON-FIELDS-REGRESSION` | An Import button names its reader only what she may read                                           | `[x]`  |
| `APP-CSV-OTHER-NAMES-REGRESSION`          | A list headed in another tool's words is brought in with everyone's whole name                     | `[x]`  |
| `APP-CSV-EXPORT-WORKFLOW-REGRESSION`      | User completes full export workflow (CSV + selected rows + JSON)                                   | `[x]`  |
| `APP-CSV-EXPORT-WORKFLOW-REGRESSION-2`    | No CSV export road writes a planted formula as a live formula                                      | `[x]`  |
| `APP-CSV-EXPORT-WORKFLOW-REGRESSION-3`    | A reader exports the rows they checked from the selection bar in the grid's bottom bar             | `[ ]`  |
| `APP-PRINT-VIEW-REGRESSION`               | A reader prints a view as a table and one response per page, with a page set-up                    | `[x]`  |
| `APP-PRINT-PAGE-REGRESSION`               | A manager prints a page of charts as shown, its chrome left off paper                              | `[x]`  |

---

## Coverage Summary

| User Story                                     | Title                          | Spec Count              | Status |
| ---------------------------------------------- | ------------------------------ | ----------------------- | ------ |
| US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-001 | Import Workflow                | 47 + 1 regression       | [x]    |
| US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-002 | Export Workflow                | 16 + 3 regression       | [x]    |
| US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-003 | Print Workflow                 | 25 + 1 regression       | [x]    |
| US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-004 | Page Print Workflow            | 10 + 1 regression       | [x]    |
| US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-005 | Names and repeats in an import | 25 + 1 regression       | [x]    |
| US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-006 | What a file may fill           | 4 + 1 regression        | [x]    |
| US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-007 | What an Import button names    | 5 + 1 regression        | [x]    |
| US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-008 | Columns known by other names   | 9 + 1 regression        | [x]    |
| **Total**                                      |                                | **142 + 10 regression** |        |
