# Duration Fields

> **Feature Area**: Tables - Field Types - Duration
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-DATETIME-DURATION: Duration Fields

**As a** developer,
**I want to** define duration fields for time intervals,
**so that** I can store task durations and time spans.

### Configuration

```yaml
tables:
  - id: 1
    name: recipes
    fields:
      - id: 1
        name: prep_time
        type: duration
        displayFormat: h:mm # or 'h:mm:ss', 'decimal'
        default: 600 # seconds
```

### Contract

A duration is a whole number of **seconds** on every road and on both database engines: the records API takes and returns a JSON number, filters and sorts compare seconds, aggregates, rollups and formulas compute in seconds, and exports print seconds. The display format only changes how a value is printed. PostgreSQL stores the same `INTEGER` seconds SQLite does; a column an earlier version created as an interval is converted at boot, keeping every value.

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                                                                                  | Status |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TABLES-FIELD-TYPES-DURATION-001        | Creates a nullable integer column holding a number of seconds, on PostgreSQL as on SQLite                                                                                                                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-DURATION-002        | A duration of a day, of hours or of minutes reads back as its exact number of seconds                                                                                                                                                      | ✅     |
| APP-TABLES-FIELD-TYPES-DURATION-003        | Rejects a NULL value when the duration field is `required`                                                                                                                                                                                 | ✅     |
| APP-TABLES-FIELD-TYPES-DURATION-004        | A row inserted without a value takes the `default` number of seconds, in the database and through the records API                                                                                                                          | ✅     |
| APP-TABLES-FIELD-TYPES-DURATION-005        | A duration field a view sorts on gets a btree index for fast queries                                                                                                                                                                       | ✅     |
| APP-TABLES-FIELD-TYPES-DURATION-006        | Creating a record from a number of seconds answers 201, and the record reads back that number                                                                                                                                              | ✅     |
| APP-TABLES-FIELD-TYPES-DURATION-007        | Updating a duration from a number of seconds answers 200, and the record reads back the new number                                                                                                                                         | ✅     |
| APP-TABLES-FIELD-TYPES-DURATION-008        | Batch create, upsert and import write seconds, and each record reads back the seconds its last write carried                                                                                                                               | ✅     |
| APP-TABLES-FIELD-TYPES-DURATION-009        | A filter (`greaterThan`, `equals`) and a sort on a duration compare seconds                                                                                                                                                                | ✅     |
| APP-TABLES-FIELD-TYPES-DURATION-010        | An aggregate read answers the sum, average, minimum and maximum of a duration in seconds, leaving none out                                                                                                                                 | ✅     |
| APP-TABLES-FIELD-TYPES-DURATION-011        | A rollup summing a duration and formulas reading one boot, and compute in seconds                                                                                                                                                          | ✅     |
| APP-TABLES-FIELD-TYPES-DURATION-012        | An automation record step writes seconds, and an automation update filtered on a duration compares seconds                                                                                                                                 | ✅     |
| APP-TABLES-FIELD-TYPES-DURATION-013        | A CSV or JSON export prints a duration as its number of seconds                                                                                                                                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-DURATION-014        | A duration column an earlier version stored as an interval is converted to seconds at boot, keeping every value                                                                                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-DURATION-015        | On SQLite, a duration is written, read, filtered and aggregated in seconds                                                                                                                                                                 | ✅     |
| APP-TABLES-FIELD-TYPES-DURATION-016        | A word written to a duration is refused with 400 naming the field, on create as on update, and nothing is stored, on SQLite and PostgreSQL                                                                                                 | ✅     |
| APP-TABLES-FIELD-TYPES-DURATION-017        | Clock text written as `h:mm` or `h:mm:ss` through a create, an update, a batch create, an upsert or an import is stored and answered as its number of seconds, on SQLite and PostgreSQL                                                    | ✅     |
| APP-TABLES-FIELD-TYPES-DURATION-018        | A fraction of a second written to a duration is refused with 400 naming the field, and nothing is stored, on SQLite and PostgreSQL                                                                                                         | ✅     |
| APP-TABLES-FIELD-TYPES-DURATION-019        | An automation record step writing clock text to a duration stores its seconds, and one writing a word fails its run with the field named, creating nothing                                                                                 | ✅     |
| APP-TABLES-FIELD-TYPES-DURATION-020        | A seed file's clock text for a duration is stored as its seconds, and a word is refused before anything is written, naming the file, the row, the field and the value                                                                      | ✅     |
| APP-TABLES-FIELD-TYPES-DURATION-021        | On SQLite, a duration an earlier version stored as clock text reads as its seconds after the next start, its `updatedAt` unchanged, while one stored as a word reads back as stored and its record stays editable through its other fields | ✅     |
| APP-TABLES-FIELD-TYPES-DURATION-REGRESSION | User can complete full duration workflow                                                                                                                                                                                                   | ✅     |

### Implementation References

---
