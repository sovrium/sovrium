# Created At Fields

> **Feature Area**: Tables - Field Types - Created At
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-SYSTEM-CREATED-AT: Created At Fields

**As a** developer,
**I want to** automatic created_at timestamps,
**so that** I can track when records were created.

### Configuration

```yaml
tables:
  - id: 1
    name: posts
    fields:
      # created_at is automatically added to all tables
      # Can be configured with custom name:
      - id: 99
        name: published_at
        type: created-at
```

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                                                                                                | Status |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-CREATED-AT-001        | Creates PostgreSQL TIMESTAMPTZ column                                                                                                                                                                                                                    | ✅     |
| APP-TABLES-FIELD-TYPES-CREATED-AT-002        | Automatically sets the timestamp when a row is created                                                                                                                                                                                                   | ✅     |
| APP-TABLES-FIELD-TYPES-CREATED-AT-003        | Cannot be updated after creation                                                                                                                                                                                                                         | ✅     |
| APP-TABLES-FIELD-TYPES-CREATED-AT-004        | Rejects NULL values: the column is always required                                                                                                                                                                                                       | ✅     |
| APP-TABLES-FIELD-TYPES-CREATED-AT-005        | The creation time a view sorts on gets a btree index for fast queries                                                                                                                                                                                    | ✅     |
| APP-TABLES-FIELD-TYPES-CREATED-AT-006        | Declaring `timeZone: Europe/Paris` and European dates, a record created at 14:20 UTC reads 17/11/2026 15:20 on a page, in the grid and on the record page, a stamp declaring no option still reads 14:20, and the records API answers the stored instant | ✅     |
| APP-TABLES-FIELD-TYPES-CREATED-AT-007        | A `format` naming a letter outside the date tokens is refused when the app starts, naming the table and the field                                                                                                                                        | ✅     |
| APP-TABLES-FIELD-TYPES-CREATED-AT-REGRESSION | User can complete full created-at workflow                                                                                                                                                                                                               | ✅     |

### Display options

A `created-at` field takes the display options a `datetime` field has, with the same meaning (DEC-1700): `timeZone` (an IANA zone, or `local` for each reader's own), `dateFormat`, `timeFormat`, `weekday` and `format`, which wins over the two presets and refuses at start a pattern letter outside the date tokens. They change how the moment reads wherever it is shown; the stored instant and the records API answer are unchanged. Without them it reads as before, in the instance zone.

### Implementation References

---
