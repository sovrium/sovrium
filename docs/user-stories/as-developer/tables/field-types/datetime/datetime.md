# DateTime Fields

> **Feature Area**: Tables - Field Types - DateTime
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-DATETIME-DATETIME: DateTime Fields

**As a** developer,
**I want to** define datetime fields for timestamps,
**so that** I can store event times, deadlines, and appointments.

### Configuration

```yaml
tables:
  - id: 1
    name: events
    fields:
      - id: 1
        name: starts_at
        type: datetime
        required: true
      - id: 2
        name: ends_at
        type: datetime
```

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                                                                                                                                                                               | Status |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-DATETIME-001          | Creates PostgreSQL TIMESTAMPTZ column                                                                                                                                                                                                                                                                                                   | ✅     |
| APP-TABLES-FIELD-TYPES-DATETIME-002          | Stores date and time with timezone information (row count only; the offset itself is not asserted)                                                                                                                                                                                                                                      | ✅     |
| APP-TABLES-FIELD-TYPES-DATETIME-003          | Rejects a NULL value when the datetime field is `required`                                                                                                                                                                                                                                                                              | ✅     |
| APP-TABLES-FIELD-TYPES-DATETIME-004          | Applies the DEFAULT value when a row is inserted without providing a value                                                                                                                                                                                                                                                              | ✅     |
| APP-TABLES-FIELD-TYPES-DATETIME-005          | A datetime field a view sorts on gets a btree index for fast queries                                                                                                                                                                                                                                                                    | ✅     |
| APP-TABLES-FIELD-TYPES-DATETIME-REGRESSION   | User can complete full datetime workflow                                                                                                                                                                                                                                                                                                | ✅     |
| APP-TABLES-FIELD-TYPES-DATETIME-006          | A datetime whose default is `now` is stamped with the moment each row is written, on both engines                                                                                                                                                                                                                                       | ✅     |
| APP-TABLES-FIELD-TYPES-DATETIME-007          | A datetime that declares a `weekday` prints it in a list item and on a gallery card, never the stored ISO text                                                                                                                                                                                                                          | ✅     |
| APP-TABLES-FIELD-TYPES-DATETIME-REGRESSION-2 | A guestbook stamps each entry and an index prints its dates with their weekday                                                                                                                                                                                                                                                          | [ ]    |
| APP-TABLES-FIELD-TYPES-DATETIME-008          | An empty string written to a datetime through the records API stores no moment (null), on create and on update, on both engines                                                                                                                                                                                                         | ✅     |
| APP-TABLES-FIELD-TYPES-DATETIME-REGRESSION-3 | A reception desk logs a visit whose departure is not known yet, on either engine                                                                                                                                                                                                                                                        | [ ]    |
| APP-TABLES-FIELD-TYPES-DATETIME-009          | A datetime written with an offset or with no zone reads back as its UTC instant, in ISO form ending in `Z`, and a list sorts by that instant, on both engines                                                                                                                                                                           | ✅     |
| APP-TABLES-FIELD-TYPES-DATETIME-010          | A formula casting a datetime to a date reads the UTC day, `YYYY-MM-DD`, on both engines                                                                                                                                                                                                                                                 | ✅     |
| APP-TABLES-FIELD-TYPES-DATETIME-011          | A datetime whose default is written `$now` is stamped with the moment each row is written, as one written `now` is                                                                                                                                                                                                                      | ✅     |
| APP-TABLES-FIELD-TYPES-DATETIME-REGRESSION-4 | A team books meetings from several time zones and reads one calendar, on either engine                                                                                                                                                                                                                                                  | [ ]    |
| APP-TABLES-FIELD-TYPES-DATETIME-012          | A datetime that names no real moment (a clock past 24:00 or past minute 59, a day its month does not have, the year zero, a word, a number) is refused `400` on create, naming the field and storing nothing; a real one written with an offset, with no zone, at `24:00` or as a day alone is kept as its UTC instant, on both engines | ✅     |
| APP-TABLES-FIELD-TYPES-DATETIME-013          | On update, a datetime that names no real moment is refused `400` naming the field, and the stored moment stays as it was, on both engines                                                                                                                                                                                               | ✅     |
| APP-TABLES-FIELD-TYPES-DATETIME-014          | A CSV import chunk from the grid holding an arrival that names no real moment is refused `400` naming the field, and none of its rows is written; corrected, the chunk is written, on both engines                                                                                                                                      | ✅     |
| APP-TABLES-FIELD-TYPES-DATETIME-015          | An automation's record write whose datetime names no real moment fails its run, naming the field, and stores nothing; a real moment is filed as its UTC instant, on both engines                                                                                                                                                        | ✅     |
| APP-TABLES-FIELD-TYPES-DATETIME-016          | `sovrium seed` stops on a datetime that names no real moment, naming the field and writing nothing; a real moment is seeded as its UTC instant, on both engines                                                                                                                                                                         | ✅     |
| APP-TABLES-FIELD-TYPES-DATETIME-017          | A datetime sent as a boolean, an object or a list is refused `400` naming the field and storing nothing; a moment written to the nanosecond is kept to the millisecond, its extra digits dropped and never rounded, on both engines                                                                                                     | ✅     |
| APP-TABLES-FIELD-TYPES-DATETIME-018          | On SQLite, a datetime an earlier version stored in another form is rewritten at the next start as its UTC instant only when the write rule keeps it, `24:00` as the next day's first moment; a value the rule refuses stays as it was stored                                                                                            | ✅     |

### `default: now`, and a weekday wherever the value is printed (`-006`, `-007`)

A datetime declaring `default: now` is stamped with the moment each row is written, on both engines (`-006`).

`weekday` prints the day of the week wherever the value is shown: the grid, the drawer, a list item's `metadata` and a card's `$record.<field>` all print a date or datetime field the way the field declares, its weekday in the page language, never its stored text (`-007`).

### One instant, read the same way on both engines (`-009`, `-010`)

A datetime is normalised when it is written, and reads back as its UTC instant on both engines
(`2026-09-30T16:00:00+02:00` reads `2026-09-30T14:00:00.000Z`); a value that names no zone is taken
as UTC (`-009`).

`CAST(starts_at AS DATE)` in a formula with `resultType: date` reads the UTC day, as a date field
does (`-010`).

### What a date and time accepts on write (`-012` to `-016`)

One write rule, on every road (the records API, batches and upserts, the grid's CSV import, forms, automations, MCP, seeding). A value that names no real moment is refused `400` with `Field '<name>' must be a date and time, such as 2026-09-25T14:30:00Z`, storing nothing: an hour past 23 (`24:00` exactly is the next day's first moment, as ISO 8601 writes it), a minute or second past 59, a day its month does not have, a year outside 0001 to 9999, a word (`now`, `today`, `next tuesday`), and any JSON number. An offset is converted to UTC; a clock with no zone is UTC (`-009`), so a clock a daylight-saving day skips in some zone is still a real moment; a day alone is its first moment in UTC. The field's display zone never changes what is stored. `sovrium import` infers a column holding such a value as text, so nothing is moved to another moment (CLI-IMPORT-TABLES-036, in US-CLI-IMPORT-TABLES).

A value sent as a boolean, an object or a list is refused like any value that names no moment (`-017`). A fraction past the millisecond is cut, never rounded, so a value never moves into the next second. Rows an earlier version stored on SQLite are rewritten at the next start into their UTC instant, but only when the rule keeps the value (`-018`). A value the rule refuses stays as it was stored until a write sends that field again.

### Where its display options are printed

`timeFormat`, `dateFormat` and `format` decide how the value reads on every page surface that names no format of its own: a list template, a text writing `$record.<field>`, a record field and a grid cell (APP-PAGES-DATATABLE-TYPEDEFAULT-009 to -011, in US-PAGES-DATA-COMPONENTS-DATA-TABLE-TYPE-DEFAULTS). A time-only reading (`format: time` on the component) uses the field's `timeFormat`, and `timeZone: local` reads in the reader's own zone (APP-I18N-UI-STRINGS-113, -115, in US-I18N-INTERPRETER-UI-STRINGS-REMAINING-WORDS).

### Implementation References
