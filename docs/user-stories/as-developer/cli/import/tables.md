# `sovrium import` — tables

> **Feature Area**: CLI — migrate an app out of another tool: table definitions
> **Schema**: `src/domain/models/import/canonical-base.ts` (the one intermediate model), `src/domain/models/import/field-type-mappings.ts` (one field-type table per source), `src/domain/models/import/import-report.ts` (the report)
> **E2E Specs**: `specs/cli/import/tables.spec.ts`
> **Decision**: ADR-022 amendment A14, bounds 1 to 5 and 12; DEC-739, DEC-740 (real captures), DEC-744 (Zite), DEC-746 (Zite field types), DEC-1484 (XML, OpenDocument and Excel 97 files), DEC-1792 (a date or a date and time no field accepts is imported as text), DEC-2169 (the other sheets, a name already taken), DEC-2138 (any layout of the app file)
> **Siblings**: [fetch](./fetch.md), [data](./data.md), [automations](./automations.md), [forms](./forms.md)
> **Status**: `[x]` Complete

---

## Overview

The conversion half of `sovrium import` reads a snapshot folder written by [`fetch`](./fetch.md), or an export file the operator already holds (`.csv`, `.xlsx`, `.ods`, `.xls`, `.xml`, `.zip`, `.json`), and turns the source's tables into `tables[]` entries of the operator's config.

```bash
sovrium import ./contacts.csv --config app.yaml                 # dry run (the default): the report, nothing written
sovrium import ./contacts.csv --config app.yaml --write         # add the table to the config
sovrium import .sovrium-imports/airtable-2026-10-19T083000Z --config app.yaml --json
```

### N sources, one mapper

Airtable, Notion, Google Sheets, CSV and XLSX, Baserow, Retool Database, Webflow CMS, Zapier Tables and Zite databases each get a pure adapter into one intermediate model, `CanonicalBase`. One mapper turns it into config, through **one committed field-type table per source** (`field-type-mappings.ts`):

- a source type the table lists becomes that Sovrium type; a lossy mapping says what it loses, and the report prints it as **degraded**;
- a source type the table does not list becomes **`long-text`**, its values kept as text, and the report names the field (`-007`);
- a formula is parsed per dialect and re-emitted as a Sovrium formula; one that does not translate becomes a field of its result type **holding its last computed values**, and the report quotes the original formula as a TODO (`-008`);
- schemaless sources (CSV, XLSX, Google Sheets, Zapier Tables) are typed by inference from their values, through one shared table. Zapier Tables is read from its CSV only; Webflow CMS is read from its Data API, its collection CSV being an untyped fallback. Zite databases are read from the Zite Database API; the Zite table maps the field types Zite's own API documentation lists, a formula keeping its last values with its expression quoted in the report, and a type it does not list (the system `source` field, or a platform-managed type) is kept as text and reported (`-013`). A real capture re-pins the table.

Every imported table gains one field, **`source_id`** — `single-line-text`, `unique` — holding the source record's id. It is what makes a re-import match the rows it wrote instead of duplicating them (see [data](./data.md)).

**Names.** A table or field takes the snake-case of its source name, under one naming rule. A field named after a column the engine writes itself (`id`, `created_at`, `updated_at`, `deleted_at`, `created_by`, `updated_by`, `deleted_by`) is renamed `source_<name>`, its values kept and the rename reported (`-021`); only that column's own authorship field, in an app with accounts, keeps the name. Any other table or field name that is a reserved SQL keyword gains a suffix: `order` becomes `order_table`, `key` becomes `key_field` (`-022`).

### Source coverage

What each table source reads, and the criteria that pin it.

| Source                   | Read from                                               | Types                                                                                                                          | Criteria                                             |
| ------------------------ | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------- |
| CSV, XLSX                | the file                                                | inferred from the values                                                                                                       | `-001` to `-006`, `-010`, `-012`, `-021`, `-022`     |
| XML, ODS, XLS            | the file; an `.xls` converted to `.xlsx` by LibreOffice | inferred from the values; an ODS cell's date and currency types read                                                           | `-026` to `-032`                                     |
| Airtable                 | the Meta and records APIs                               | the Airtable table; formulas translated or kept as last values                                                                 | `-007` to `-009`                                     |
| Notion                   | data sources, API 2025-09-03                            | the Notion table; `prop()` formulas translated; a two-way relation paired; place, verification kept as text; a button reported | `-014`, `-015`                                       |
| Google Sheets            | `spreadsheets.get`, a block of 1,000 rows at a time     | inferred, told the number formats, dropdowns and a declared table's column types; formulas kept as last values                 | `-016`                                               |
| Webflow CMS              | the Data API, or the collection CSV as a fallback       | the Webflow table; references become relationships; the CSV is inferred, its references kept as text                           | `-017` to `-019`                                     |
| Zapier Tables            | its CSV download                                        | inferred; `tables_*` columns are the record id, dates read month first, linked records kept as display text                    | `-020`                                               |
| Baserow, Retool Database | the workspace export or REST API; `information_schema`  | their own tables                                                                                                               | the Baserow and Retool Database adapters' unit tests |
| Zite                     | the Zite Database API                                   | the Zite table                                                                                                                 | `-013`                                               |

**Views**: a grid view becomes a table view with its filters, sorts and visible fields; kanban, calendar, gallery, timeline and list views are reported (`-009`). A form view is not imported ([what the import leaves out](./README.md)).

**Pages**: a snapshot holding a site or app export — a Webflow site-export ZIP, a Retool classic ToolScript ZIP, a Notion workspace export ZIP — is routed to the page migration converter (`planMigratedPages`), which owns the pages and writes the report's `pages` section; pages are only ever **new** pages (`-011`). Airtable Interfaces are not read: no export exists.

### XML, OpenDocument and Excel 97 files

Google Sheets imports `.xls` and `.ods` files beside `.xlsx` and `.csv`, and Baserow creates a table from an XML file. The importer reads the three as schemaless tables, typed by inference like a CSV (DEC-1484):

- **XML** (`--from xml`, or a `.xml` file): the root element's children are the rows; each row's attributes and child elements are its columns, in the order first met; a child element holding elements of its own is kept as its text and named in the report. The file is read under the XML rules every other XML reader of the engine follows: a DOCTYPE is refused whatever it declares, entities are never expanded, depth 100 at most, and a file over 100 MiB is refused before it is parsed.
- **OpenDocument spreadsheet** (`--from ods`, or a `.ods` file): read by the importer itself, with no office engine: the first sheet, its first row naming the fields. A cell's value type is read (a `date` cell types a date, a `currency` cell a currency in the cell's currency), and repeated cells and rows are expanded within bounds: trailing empty repeats are dropped, and a sheet that would expand past 10,000,000 cells, or a `content.xml` over 256 MiB once unzipped, is refused naming the file.
- **Excel 97 to 2003 workbook** (`--from xls`, or a `.xls` file): a binary format the importer does not parse. It is converted to `.xlsx` by LibreOffice, named the way the document steps name it (`OFFICE_PROVIDER=soffice`, `OFFICE_SOFFICE_PATH`), in a scratch directory removed afterwards, then read as an `.xlsx`. Without LibreOffice (no `OFFICE_PROVIDER`, or `gotenberg`, which converts to PDF only) the file is refused, naming `OFFICE_PROVIDER=soffice`, and nothing is written.

### Dry run first, and every refusal before a write

- **Dry run is the default.** It prints the report and writes nothing (`-001`). `--write` writes; `--write` together with `--dry-run` is refused (`-003`).
- **Detection**: without `--from`, the source is detected from the input's shape; an input matching no source, or two, is refused, naming the accepted `--from` values (`-004`).
- **Name clashes are refused, never merged**: a table the config already holds is refused, naming it and `--prefix`; `--prefix crm_` imports it as `crm_<name>` (`-005`).
- **The whole migrated app is decoded once before any write**: a config that would fail `sovrium validate` is refused with the finding, and nothing is written (`-012`).
- **A TypeScript config is never edited**: `--write` writes `tables/<name>.table.json` sidecars and prints the import lines to paste (`-006`).
- **Deterministic**: two dry runs over the same input print the same bytes; `--json` prints the report contract, `--report <file>` saves it (`-010`).

### Inspiration

- **Baserow, NocoDB and Teable** import Airtable bases and drop formulas silently; keeping the last values and quoting the formula is the answer to the complaint their users raise most.
- **Airtable's own CSV import** infers field types from the values, which is the inference the schemaless sources share.
- **`sovrium design-system import`** set the shape this command follows: dry run by default, one mapper, a versioned report, sidecars for a TypeScript config.

---

## US-CLI-IMPORT-TABLES: Turn the Tables of the Tool I Am Leaving Into Config

**As a** developer leaving Airtable, Notion, a spreadsheet or another table tool,
**I want to** convert its tables into my Sovrium config with one command I can preview first,
**so that** the schema I built there is not retyped by hand, and everything that did not convert is listed rather than lost.

### Configuration

```bash
sovrium import ./contacts.csv --config app.yaml                       # preview
sovrium import ./contacts.csv --config app.yaml --write               # write
sovrium import ./snapshot --config app.yaml --write --prefix crm_     # avoid a name clash
sovrium import ./contacts.csv --config app.ts --write                 # sidecar + import lines
sovrium import ./export.txt --from csv --config app.yaml              # settle detection
sovrium import ./snapshot --config app.yaml --json --report import-report.json
```

### Acceptance Criteria

| Spec ID               | Criterion                                                                                                                                                                                                                                                                                          | Status |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-IMPORT-TABLES-001 | A CSV dry run reports the table it would create with inferred field types and writes nothing                                                                                                                                                                                                       | ✅     |
| CLI-IMPORT-TABLES-002 | Writing a CSV into a YAML config adds a valid table with a unique source_id field and keeps the rest of the file                                                                                                                                                                                   | ✅     |
| CLI-IMPORT-TABLES-003 | Passing write and dry-run together is refused, and nothing is written                                                                                                                                                                                                                              | ✅     |
| CLI-IMPORT-TABLES-004 | An input matching no source is refused naming the accepted from values, and the from flag settles it                                                                                                                                                                                               | ✅     |
| CLI-IMPORT-TABLES-005 | A table whose name the config already holds is refused, and a prefix imports it under a new name                                                                                                                                                                                                   | ✅     |
| CLI-IMPORT-TABLES-006 | Writing for a TypeScript config leaves it untouched and writes a table sidecar plus the lines to paste                                                                                                                                                                                             | ✅     |
| CLI-IMPORT-TABLES-007 | An Airtable snapshot maps each field through the Airtable table and keeps an unlisted field type as long text                                                                                                                                                                                      | ✅     |
| CLI-IMPORT-TABLES-008 | An Airtable formula that does not translate becomes a field of its last values and a TODO quoting the formula                                                                                                                                                                                      | ✅     |
| CLI-IMPORT-TABLES-009 | A grid view becomes a table view and every other view kind is reported                                                                                                                                                                                                                             | ✅     |
| CLI-IMPORT-TABLES-010 | The JSON report decodes against the import report contract and two dry runs print identical bytes                                                                                                                                                                                                  | ✅     |
| CLI-IMPORT-TABLES-011 | A Notion workspace export routes its pages to the page converter and lists them in the report pages section                                                                                                                                                                                        | ✅     |
| CLI-IMPORT-TABLES-012 | A config that would fail validation is refused before anything is written                                                                                                                                                                                                                          | ✅     |
| CLI-IMPORT-TABLES-013 | A Zite database snapshot becomes one table per Zite table, and a Zite field type the table does not list is kept as long text                                                                                                                                                                      | ✅     |
| CLI-IMPORT-TABLES-014 | A Notion snapshot maps every property type through the Notion table, translates its formula and reports what it cannot read                                                                                                                                                                        | ✅     |
| CLI-IMPORT-TABLES-015 | A two-way Notion relation becomes one relationship read from both sides, and a rollup through it keeps its aggregation                                                                                                                                                                             | ✅     |
| CLI-IMPORT-TABLES-016 | A Google Sheets snapshot is typed from its number formats and dropdowns, and its formula columns keep their last values                                                                                                                                                                            | ✅     |
| CLI-IMPORT-TABLES-017 | A Webflow CMS snapshot maps each collection field through the Webflow table                                                                                                                                                                                                                        | ✅     |
| CLI-IMPORT-TABLES-018 | A Webflow Reference or MultiReference field becomes a relationship to the collection it names                                                                                                                                                                                                      | ✅     |
| CLI-IMPORT-TABLES-019 | A Webflow collection CSV is typed from its values, and the report says its references are kept as text                                                                                                                                                                                             | ✅     |
| CLI-IMPORT-TABLES-020 | A Zapier Tables download is keyed by its record id, its dates read month first, and its linked records reported as display text                                                                                                                                                                    | ✅     |
| CLI-IMPORT-TABLES-021 | A source field named after a column the engine writes itself is renamed source_ followed by its name, and the report says so                                                                                                                                                                       | ✅     |
| CLI-IMPORT-TABLES-022 | A table or field name that is a reserved SQL keyword gains a _table or _field suffix                                                                                                                                                                                                               | ✅     |
| CLI-IMPORT-TABLES-023 | An Airtable base holding a link loop, a many link with no records, a select with a duplicate or unnamed choice, a select with no choice, a field name over 63 characters, a lookup feeding a formula and a view named like a link table validates in a dry run, and the report names each fallback | ✅     |
| CLI-IMPORT-TABLES-024 | An Airtable formula counting or adding days or weeks between dates, reading a weekday or finding a position translates into the portable date functions, and one counting months, years, Airtable weeks or the time between two instants keeps its values                                          | ✅     |
| CLI-IMPORT-TABLES-025 | An Excel workbook types a column whose cells carry a date-only format as `date`, never `datetime`, and a column whose cells carry a euro amount format as `currency` with the euro as its currency                                                                                                 | ✅     |
| CLI-IMPORT-TABLES-026 | An XML file whose root holds repeated row elements becomes one table, each row's attributes and child elements its columns in the order first met, typed by inference and written into the config                                                                                                  | ✅     |
| CLI-IMPORT-TABLES-027 | An XML file holding a DOCTYPE is refused naming the file, whatever the DOCTYPE declares, and nothing is written                                                                                                                                                                                    | ✅     |
| CLI-IMPORT-TABLES-028 | An OpenDocument spreadsheet is read with no office engine, its first row naming the fields, its repeated cells expanded, a date cell typing a date and a currency cell a currency in the cell's currency                                                                                           | ✅     |
| CLI-IMPORT-TABLES-029 | An OpenDocument sheet whose trailing empty columns and rows are repeated a million times imports its real columns only, and a sheet that would expand past the cell limit is refused naming the file                                                                                               | ✅     |
| CLI-IMPORT-TABLES-030 | An Excel 97 workbook is converted to xlsx by the LibreOffice OFFICE_PROVIDER names, in a scratch directory removed afterwards, and its sheet imported as an xlsx                                                                                                                                   | ✅     |
| CLI-IMPORT-TABLES-031 | An Excel 97 workbook without LibreOffice, or with the gotenberg engine, is refused naming OFFICE_PROVIDER=soffice, and nothing is written                                                                                                                                                          | ✅     |
| CLI-IMPORT-TABLES-032 | The from flag accepts xml, ods and xls, a file ending in .xml, .ods or .xls is detected without it, and a refusal naming the accepted from values lists the three                                                                                                                                  | ✅     |
| CLI-IMPORT-TABLES-033 | An OpenDocument sheet whose rows times its widest row pass 10,000,000 cells is refused before any row is expanded, naming the file and the limit, and nothing is written                                                                                                                           | ✅     |
| CLI-IMPORT-TABLES-034 | An XML file whose rows times its number of columns pass 10,000,000 cells is refused before any row is padded, naming the file and the limit, and nothing is written                                                                                                                                | ✅     |
| CLI-IMPORT-TABLES-035 | An OpenDocument sheet or an XML file wider than 1,000 columns is refused naming the file and the column limit, and nothing is written                                                                                                                                                              | ✅     |
| CLI-IMPORT-TABLES-036 | A CSV column holding a date and time that names no real moment (the year zero, a clock past 24:00) is inferred as text and its values reach the seed exactly as exported, never moved to another moment; a clean column of clocks stays a date and time                                            | ✅     |
| CLI-IMPORT-TABLES-037 | A CSV column holding a day of the year zero (`0000-01-01`, which no date field accepts) is inferred as text and its values reach the seed exactly as exported; a clean column of days stays a date                                                                                                 | ✅     |
| CLI-IMPORT-TABLES-038 | A CSV column of dates and times is inferred as a date and time whenever the field keeps every value: a space before the zone, a lowercase `t` or `z`, and spaces around the value do not make it text                                                                                              | ✅     |
| CLI-IMPORT-TABLES-039 | A CSV column of clock times holding one that names no time of day (`25:00`, `10:61`) is inferred as text and its values reach the seed exactly as exported; a column of real times, `24:00` included, stays a time                                                                                 | ✅     |
| CLI-IMPORT-TABLES-040 | When a date, date-time or time column is imported as text because of a value its field would refuse, the report and the printed summary name the column, the type it would have had, and the first such value with its row                                                                         | ✅     |
| CLI-IMPORT-TABLES-041 | When a column of clock times is imported as text because of a value past 24 hours a duration reads (`36:00`), its note also says that a column of durations takes the type `duration`; a clock no duration reads (`10:61`) gets no such advice                                                     | ✅     |
| CLI-IMPORT-TABLES-042 | Tables are added to an app file in any layout the engine accepts: a list on one line or in brackets over several, the whole file on one line or as JSON, a key in quotes, Windows line endings. Every table the app had is unchanged, and its comments and line endings are kept                   | ✅     |
| CLI-IMPORT-TABLES-043 | Each sheet of an Excel or OpenDocument file after the first that holds something is named in the report and in the printed summary, with how to bring it in; an empty one is not                                                                                                                   | ✅     |
| CLI-IMPORT-TABLES-044 | A file named like a table of the app is refused naming the table and saying that renaming the file is enough; with `--json` the refusal is an answer giving its reason and the names, so a program does not take it for a file nobody can read                                                     | ✅     |

### Regression Tests

| Spec ID                      | Workflow                                                                        | Status |
| ---------------------------- | ------------------------------------------------------------------------------- | ------ |
| CLI-IMPORT-TABLES-REGRESSION | A developer previews, then writes, the tables of a CSV export into their config | ✅     |

### Implementation References

- **Adapters**: one pure `CanonicalBase` adapter per table source, beside the mapper, each with a co-located unit test against its pinned fixture.
- **Mapper**: `lookupFieldType(tool, sourceType)` from `field-type-mappings.ts`; formulas through a per-dialect parser and the formula validation.
- **Writers**: reuse the library writers (`planYamlWire`, `renderYamlFragment`, `judgeConfig`) for YAML and JSON configs, and the design-system sidecar writer and `writeAtomically` for TypeScript configs.
- **Pages**: `planMigratedPages(snapshot)`, called once, before the single AppSchema decode.
- **Report**: `importReportSchema`, the `tables` section.
- **Fixtures**: the Airtable criteria read the pinned capture of a sandbox base (`scripts/baselines/import-sources/airtable/2026-10-19/samples/*.real.json`): Cost = `{Budget} * 1.2` is the formula that translates, Broken = `ERROR()` the one that does not, Attachment Summary (`aiText`) the unlisted field type, and Projects holds a grid, a form and a kanban view. The synthetic samples are not a contract.

### Unit contracts (XML, OpenDocument and Excel 97, DEC-1484)

- **The XML reader is the engine's one XML reader**, `fast-xml-parser` with `processEntities: false`, the input size checked before parsing; the row and column rules are a pure adapter into `CanonicalBase` with a co-located unit test (attributes, repeated child names, mixed content).
- **The ODS reader** reads `content.xml` through the existing zip reader, the unzipped size counted as it inflates; `table:number-columns-repeated` and `table:number-rows-repeated` are expanded only up to the last non-empty cell of the row and the last non-empty row of the sheet, and the count of expanded cells is checked before any row is allocated. `office:value-type` `float`, `percentage`, `currency`, `date`, `time`, `boolean` and `string` are read; a `currency` cell's `office:currency` names the currency.
- **The XLS conversion** runs `soffice --headless --convert-to xlsx --outdir <scratch>` with a profile directory of its own under the scratch directory, under `OFFICE_TIMEOUT_MS`, and the scratch directory is removed whether the conversion succeeds or fails.
- **The sheet's size is counted before it grows (DEC-1485)**: for XML and OpenDocument, rows times the widest row (the header included) is counted from the runs as read, before any repeat is expanded or any row padded, against 10,000,000; a widest row over 1,000 columns refuses the file. The counting is a pure function with a co-located unit test: a 3,000-wide header over 3,000 one-cell rows counts 9,003,000 cells, and 1,001 one-cell rows under a 10,000-wide header is refused for its width.
- **The OpenDocument row scanner** runs in time linear in `content.xml`'s length: a `table:table-row` opened and never closed, repeated 50,000 times, is scanned in under a second (no pattern that rescans the rest of the file from every row).
- **LibreOffice runs hardened**: macros disabled and no recalculation on load (its profile set to that), and an interrupted import (`SIGINT`, `SIGTERM`) stops the LibreOffice process group and removes the scratch directory before the command exits.

---

## Coverage Summary

| User Story           | Title                                                | Spec Count        | Status   |
| -------------------- | ---------------------------------------------------- | ----------------- | -------- |
| US-CLI-IMPORT-TABLES | Turn the Tables of the Tool I Am Leaving Into Config | 44 + 1 regression | Complete |
