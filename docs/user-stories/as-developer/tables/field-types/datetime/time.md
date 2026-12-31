# Time Fields

> **Feature Area**: Tables - Field Types - Time
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-DATETIME-TIME: Time Fields

**As a** developer,
**I want to** define time-only fields,
**so that** I can store opening hours, schedules, and time slots.

### Configuration

```yaml
tables:
  - id: 1
    name: schedules
    fields:
      - id: 1
        name: start_time
        type: time
        required: true
      - id: 2
        name: end_time
        type: time
        required: true
```

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                                                                                                                                                                                             | Status |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-TIME-001          | Creates PostgreSQL TIME column                                                                                                                                                                                                                                                                                        | ✅     |
| APP-TABLES-FIELD-TYPES-TIME-002          | Stores time without date component                                                                                                                                                                                                                                                                                    | ✅     |
| APP-TABLES-FIELD-TYPES-TIME-003          | Rejects a NULL value when the time field is `required`                                                                                                                                                                                                                                                                | ✅     |
| APP-TABLES-FIELD-TYPES-TIME-004          | Applies the DEFAULT value when a row is inserted without providing a value                                                                                                                                                                                                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-TIME-005          | A time field a view sorts on gets a btree index for fast queries                                                                                                                                                                                                                                                      | ✅     |
| APP-TABLES-FIELD-TYPES-TIME-REGRESSION   | User can complete full time workflow                                                                                                                                                                                                                                                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-TIME-006          | A time typed as `HH:MM` or `H:MM` reads back as `HH:MM:SS`, is found by a filter spelled that way, and sorts by the clock, on both engines                                                                                                                                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-TIME-007          | A time that names no time of day (an hour past 23, a minute or second past 59, a word, a zone or offset, digits alone, a number, a boolean) is refused `400` naming the field and storing nothing; a real one is kept as `HH:MM:SS`, `24:00` as the end of the day and a fraction to the millisecond, on both engines | ✅     |
| APP-TABLES-FIELD-TYPES-TIME-008          | On SQLite, a time an earlier version stored as typed is rewritten at the next start into exactly what the time rule stores (`8:05` as `08:05:00`, a fraction cut to the millisecond); a value the rule refuses (`24:30`, a zone or an offset) is left as stored                                                       | ✅     |
| APP-TABLES-FIELD-TYPES-TIME-REGRESSION-2 | A shop directory lists opening times the same way on either engine                                                                                                                                                                                                                                                    | [ ]    |

### `HH:MM:SS` on both engines (`-006`)

A time is normalised to `HH:MM:SS` when it is written, on both engines: `09:30` and `9:30` both read
`09:30:00`, so a filter for `09:30:00` finds them and a sort follows the clock.

### What a time accepts on write (`-007`, `-008`)

A time is judged on every road, as a date and a date and time are. Kept: `H:MM`, `HH:MM`, `HH:MM:SS` with an optional fraction, spaces around it trimmed, stored as `HH:MM:SS` with the fraction cut to the millisecond; `24:00` as the end of the day, `24:00:00`. Refused `400` with `Field '<name>' must be a time of day, such as 14:30`, storing nothing: an hour past 23 (save `24:00` exactly), a minute or second past 59, a word, a zone or an offset (a time of day has no zone, and dropping one moves the time), digits alone, any number, a boolean, an object or a list. `sovrium import` types a column of clocks holding one such value as text (CLI-IMPORT-TABLES-039, in US-CLI-IMPORT-TABLES).

The start rewrite of SQLite times an earlier version stored as typed applies the same rule (`-008`, DEC-1792 point 19): a value the rule keeps becomes exactly what a write stores (`8:05` as `08:05:00`, `24:00` as `24:00:00`, `8:05:30.123456` as `08:05:30.123`), and a value the rule refuses stays as stored.

### Implementation References

---
