# Record Formatting

> **Feature Area**: Records API - Display Formatting
> **Schema**: `src/domain/models/app/tables/`
> **API Routes**: `GET /api/tables/:tableId/records`
> **E2E Specs**: `specs/records-api/record-formatting.spec.ts`

---

### Overview

Sovrium provides flexible record formatting options for API responses. Records can be formatted based on field display settings, locale preferences, timezone configurations, and custom format strings. Formatting is applied at the API level to ensure consistent data presentation across clients. Coverage spans currency, date/time, duration, attachment, and data serialization scenarios — each driven by the relevant field type (`currency`, `datetime`, `duration`, `attachment`/`multiple-attachments`, `json`).

---

## US-RECORDS-API-RECORD-FORMATTING: Record Display Formatting

**As a** developer,
**I want to** format record fields (currency, date/time, duration, attachments, JSON) with locale, timezone, decimal, and serialization controls,
**so that** API responses present consistent, human-readable values across clients while preserving raw values for programmatic use.

### Configuration

> **Note**: Formatting is driven per field type. Currency uses the `currency` field type (symbol, decimals, locale). Date/time uses the `datetime` field type (formats, timezone overrides). Duration uses the `duration` field type (h:mm, h:mm:ss, decimal). Attachments use the `attachment`/`multiple-attachments` field types (URL, metadata, display names). Data serialization is driven by the `json` field type and the request `format` query parameter.

```yaml
tables:
  - id: 1
    name: invoices
    fields:
      - id: 1
        name: amount
        type: currency
        currency: USD
  - id: 2
    name: events
    fields:
      - id: 1
        name: start_date
        type: datetime
  - id: 3
    name: tasks
    fields:
      - id: 1
        name: time_spent
        type: duration
        displayFormat: h:mm
  - id: 4
    name: documents
    fields:
      - id: 1
        name: file
        type: attachment
  - id: 5
    name: configs
    fields:
      - id: 1
        name: settings
        type: json
```

### Acceptance Criteria

| Spec ID                                             | Criterion                                                                                                                                                                | Status |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| API-TABLES-RECORDS-FORMAT-001                       | Formats currency with USD symbol                                                                                                                                         | ✅     |
| API-TABLES-RECORDS-FORMAT-002                       | Formats currency with EUR symbol                                                                                                                                         | ✅     |
| API-TABLES-RECORDS-FORMAT-003                       | Formats currency with custom decimal places                                                                                                                              | ✅     |
| API-TABLES-RECORDS-FORMAT-004                       | Formats negative currency values                                                                                                                                         | ✅     |
| API-TABLES-RECORDS-FORMAT-005                       | Formats currency with thousand separators (US locale)                                                                                                                    | ✅     |
| API-TABLES-RECORDS-FORMAT-006                       | Formats currency with thousand separators and the configured symbol                                                                                                      | ✅     |
| API-TABLES-RECORDS-FORMAT-007                       | Formats date in ISO format                                                                                                                                               | ✅     |
| API-TABLES-RECORDS-FORMAT-008                       | Formats date in US locale (MM/DD/YYYY)                                                                                                                                   | ✅     |
| API-TABLES-RECORDS-FORMAT-009                       | Formats date in EU locale (DD/MM/YYYY)                                                                                                                                   | ✅     |
| API-TABLES-RECORDS-FORMAT-010                       | Includes timezone offset in response                                                                                                                                     | ✅     |
| API-TABLES-RECORDS-FORMAT-011                       | Converts datetime to specified timezone                                                                                                                                  | ✅     |
| API-TABLES-RECORDS-FORMAT-012                       | Displays time in 12-hour format with AM/PM                                                                                                                               | ✅     |
| API-TABLES-RECORDS-FORMAT-013                       | Displays time in 24-hour format                                                                                                                                          | ✅     |
| API-TABLES-RECORDS-FORMAT-014                       | Displays datetime in specified timezone                                                                                                                                  | ✅     |
| API-TABLES-RECORDS-FORMAT-015                       | Uses local timezone when timeZone is local                                                                                                                               | ✅     |
| API-TABLES-RECORDS-FORMAT-016                       | Formats duration in h:mm format                                                                                                                                          | ✅     |
| API-TABLES-RECORDS-FORMAT-017                       | Formats duration in h:mm:ss format                                                                                                                                       | ✅     |
| API-TABLES-RECORDS-FORMAT-018                       | Formats duration in decimal format                                                                                                                                       | ✅     |
| API-TABLES-RECORDS-FORMAT-019                       | Returns attachment with URL and metadata                                                                                                                                 | ✅     |
| API-TABLES-RECORDS-FORMAT-020                       | Returns attachment array for multiple files                                                                                                                              | ✅     |
| API-TABLES-RECORDS-FORMAT-021                       | Overrides attachment filename in response                                                                                                                                | ✅     |
| API-TABLES-RECORDS-FORMAT-022                       | Serializes JSON fields as nested objects                                                                                                                                 | ✅     |
| API-TABLES-RECORDS-FORMAT-023                       | Rejects invalid format parameter value                                                                                                                                   | ✅     |
| API-TABLES-RECORDS-FORMAT-024                       | Applies query parameter format to response                                                                                                                               | ✅     |
| API-TABLES-RECORDS-FORMAT-REGRESSION                | Record display formatting works end-to-end                                                                                                                               | ✅     |
| API-TABLES-RECORDS-FORMAT-025                       | Groups thousands in a whole-number currency amount (`precision: 0`) when no separator is declared: `48500` euros reads `€48,500`                                         | ✅     |
| API-TABLES-RECORDS-FORMAT-026                       | Leaves a whole-number currency amount ungrouped when the field declares `thousandsSeparator: none`: `€48500`                                                             | ✅     |
| API-TABLES-RECORDS-FORMAT-GROUPING-REGRESSION       | A whole-number currency amount is grouped unless its field declares no grouping                                                                                          | [ ]    |
| API-TABLES-RECORDS-FORMAT-027                       | A live record read by list or get carries no deletion timestamp key in its fields, while a record listed with `includeDeleted=true` from the trash carries its timestamp | ✅     |
| API-TABLES-RECORDS-FORMAT-028                       | A record returned by create or update carries no deletion timestamp key in its fields                                                                                    | ✅     |
| API-TABLES-RECORDS-FORMAT-029                       | The trash lists each deleted record with its deletion timestamp, and a restored record comes back without one                                                            | ✅     |
| API-TABLES-RECORDS-FORMAT-030                       | A CSV export names the record a link to one record points at, as the page does, and keeps the key for a reader who may not read that name; the JSON export keeps the id  | ✅     |
| API-TABLES-RECORDS-FORMAT-031                       | A CSV export writes a link to a record named in several languages as one name, in the app's default language, for a link to one record as for a link to several          | ✅     |
| API-TABLES-RECORDS-FORMAT-DELETION-STAMP-REGRESSION | Only a trashed record carries a deletion timestamp on the wire                                                                                                           | [ ]    |

#### Whole-number currency amounts are grouped (API-TABLES-RECORDS-FORMAT-025 / -026)

A `currency` field declaring `precision: 0` and no `thousandsSeparator` groups its thousands like any
other amount.

The records API is **locale-neutral**: it has no page and no reader language, so it writes a comma
whatever the caller asks (`-006`). The page-language half belongs to the grid
(`APP-PAGES-DATATABLE-086`). An author who declares `thousandsSeparator: none` keeps an ungrouped
amount (`-026`).

#### A live record carries no deletion stamp (API-TABLES-RECORDS-FORMAT-027 / -028 / -029)

Every table is soft-delete capable, so the deletion timestamp column exists on all of them, including a table that declares no `deleted-at` field. A live record has nothing to say about deletion: the key is left off its `fields`, in every list, read, create, update and restore response. A record read out of the trash (`GET /api/tables/:tableId/trash`, or a list with `includeDeleted=true`) keeps the key, carrying the moment it was deleted.

#### A file names the company, not its key (API-TABLES-RECORDS-FORMAT-030)

A CSV export writes a link as a name, for a link to one record as for a link to several
(`APP-CSV-EXPORT-007`), because a person reads it, and because an import reads a link as a name.

The name follows the rule every label follows: it is read from the related
table's `displayField`, so a reader who may not read that column gets the key,
exactly as on the page. A link that points at nothing leaves its cell empty, and
a link with no `displayField` keeps its key. The JSON export is for a program
and keeps the id.

### Implementation References

- Schema: `src/domain/models/app/tables/` (field type definitions for `currency`, `datetime`, `duration`, `attachment`, `multiple-attachments`, `json`)
- API route: `GET /api/tables/:tableId/records` and `GET /api/tables/:tableId/records/:recordId` (supports `?format=display`, `?locale=...`, `?timezone=...` query parameters)
- E2E specs: `specs/records-api/record-formatting.spec.ts`
- Deletion stamp: `src/domain/models/app/tables/record-transformer-service.ts` (`transformRecord`) and the soft-delete projection in `src/application/use-cases/tables/field-projection.ts`

---

### Regression Tests

| Spec ID                                               | Workflow                                | Status |
| ----------------------------------------------------- | --------------------------------------- | ------ |
| `API-TABLES-RECORDS-FORMAT-REGRESSION`                | Record display formatting workflow      | `[x]`  |
| `API-TABLES-RECORDS-FORMAT-GROUPING-REGRESSION`       | Whole-number currency grouping workflow | `[x]`  |
| `API-TABLES-RECORDS-FORMAT-DELETION-STAMP-REGRESSION` | Deletion stamp on the wire workflow     | `[x]`  |

---

### Coverage Summary

| User Story                       | Title                     | Spec Count             | Status   |
| -------------------------------- | ------------------------- | ---------------------- | -------- |
| US-RECORDS-API-RECORD-FORMATTING | Record Display Formatting | 30                     | Complete |
| **Total**                        |                           | **30 + 3 regressions** |          |
