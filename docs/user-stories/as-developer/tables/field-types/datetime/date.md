# Date Fields

> **Feature Area**: Tables - Field Types - Date
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-DATETIME-DATE: Date Fields

**As a** developer,
**I want to** define date-only fields,
**so that** I can store birthdays, due dates, and calendar dates.

### Configuration

```yaml
tables:
  - id: 1
    name: employees
    fields:
      - id: 1
        name: birth_date
        type: date
      - id: 2
        name: hire_date
        type: date
        required: true
```

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                                                                                                             | Status |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-DATE-001          | Creates PostgreSQL DATE column                                                                                                                                                                                                        | ✅     |
| APP-TABLES-FIELD-TYPES-DATE-002          | Stores date without time component                                                                                                                                                                                                    | ✅     |
| APP-TABLES-FIELD-TYPES-DATE-003          | Rejects a NULL value when the date field is `required`                                                                                                                                                                                | ✅     |
| APP-TABLES-FIELD-TYPES-DATE-004          | Applies the DEFAULT value when a row is inserted without providing a value                                                                                                                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-DATE-005          | A date field a view sorts on gets a btree index for fast date range queries                                                                                                                                                           | ✅     |
| APP-TABLES-FIELD-TYPES-DATE-REGRESSION   | User can complete full date workflow                                                                                                                                                                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-DATE-006          | A date declaring `weekday: short` or `long` prints the day of the week before the date ("Thu", "Friday") in the grid and in a drawer, and a date without it prints none                                                               | ✅     |
| APP-TABLES-FIELD-TYPES-DATE-REGRESSION-2 | An organiser reads each event day by its weekday                                                                                                                                                                                      | [ ]    |
| APP-TABLES-FIELD-TYPES-DATE-007          | An empty string written to a date through the records API stores no date (null), on create and on update, on both engines                                                                                                             | ✅     |
| APP-TABLES-FIELD-TYPES-DATE-008          | A date whose default is an empty string boots on both engines and gives a new record no date                                                                                                                                          | ✅     |
| APP-TABLES-FIELD-TYPES-DATE-009          | A date default written the way the field is formatted boots and gives a new record that day, stored as an ISO date on both engines                                                                                                    | ✅     |
| APP-TABLES-FIELD-TYPES-DATE-REGRESSION-3 | An HR team files leave with the return date not known yet, on either engine                                                                                                                                                           | [ ]    |
| APP-TABLES-FIELD-TYPES-DATE-010          | On an instance in Auckland, a record created through the records API, alone or in a batch, without a date defaulting to `today` or to `now` gets the Auckland day in both, stored as that day                                         | ✅     |
| APP-TABLES-FIELD-TYPES-DATE-011          | On an instance in Auckland, an instant written to a date through the records API, on create and on update, is stored and read back as its Auckland day, and a text that names no day is refused 400 naming the field, storing nothing | ✅     |
| APP-TABLES-FIELD-TYPES-DATE-012          | On SQLite, a date an earlier version stored as an instant is the day it reads as once the instance restarts: stored as that day and found by a filter on it                                                                           | ✅     |
| APP-TABLES-FIELD-TYPES-DATE-013          | On an instance in New York, an instant at exactly midnight UTC written to a date, on create, in a batch and on update, is stored as its UTC day, while an instant with a time of day is its New York day                              | ✅     |
| APP-TABLES-FIELD-TYPES-DATE-014          | A date is stored as its day when written in the field's own format (one or two digits for day and month), with an English month name, or as `yyyymmdd` text; an undeclared numeric day and month, a word or a number is refused 400   | ✅     |
| APP-TABLES-FIELD-TYPES-DATE-015          | On an instance in Auckland, a record created without a `datetime` defaulting to `today` gets the instant the Auckland day starts, on both engines                                                                                     | ✅     |
| APP-TABLES-FIELD-TYPES-DATE-016          | A date seeded with `sovrium seed` on an instance in Auckland obeys the same rule: an instant is stored as its Auckland day, and a value naming no day stops the seed, naming the field and writing nothing, on both engines           | ✅     |
| APP-TABLES-FIELD-TYPES-DATE-017          | A date sent as a boolean, an object or a list is refused `400` naming the field and storing nothing, on both engines                                                                                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-DATE-018          | On SQLite, a date an earlier version stored with a time is rewritten at the next start only when the date rule keeps it, as its UTC day on an instance in any zone; a value the rule refuses is left as stored                        | ✅     |

### A date holds a day (`-010` to `-012`, `-018`)

A `date` field holds a calendar day, never an instant, on every road a value takes into it. The day the engine gives it on its own (a `today` or `now` default, an instant handed to it) is the day in the field's own `timeZone` when it names one, else in the operator timezone (`SOVRIUM_TIMEZONE`, UTC unset), read from the engine's clock: the same rule a form's prefill already follows. A text that names no day is refused with the field named. A date an earlier version stored on SQLite as instant text is rewritten, at the next start, to the day every reader already shows for it (its UTC day), so a filter on that day finds it; nothing else is rewritten.

The start rewrite applies the date rule (`-018`, DEC-1792 point 18): only a value the rule keeps is rewritten, still as its UTC day, the day every reader showed before the upgrade, whatever the operator zone; a value the rule refuses (`2026-02-30 10:00`, `2027-02-29 10:00`, `2026-03-01 24:00`, the year zero, written or reached through an offset) stays exactly as stored, for a person to fix.

### What a date accepts on write (`-013` to `-016`)

One rule, applied where every write passes (the records API, a batch, an import, a form, an automation's record action, and `sovrium seed`, `-016`), so a value is accepted or refused the same way whatever road it takes and whatever engine stores it. Nothing is guessed: a value either names one day for certain or is refused `400` naming the field.

An instant at exactly midnight UTC (`T00:00`, `T00:00:00`, any number of zero fraction digits, `Z` or an offset of zero) is a day written the only way some clients can: `new Date('2026-09-24').toISOString()`, a spreadsheet exported to JSON, an Excel date cell read by the `file` parse action. It is stored as its UTC day everywhere. Any other instant is converted as before: its day in the field's own `timeZone`, else the operator timezone (`-013`).

| Field declares       | Written                                                                      | Stored                             |
| -------------------- | ---------------------------------------------------------------------------- | ---------------------------------- |
| anything             | `2026-09-24`                                                                 | 2026-09-24                         |
| anything             | `2026-09-24T00:00:00.000Z`, `2026-09-25T00:00:00+00:00`, `2026-09-26T00:00Z` | its UTC day                        |
| anything             | `2026-09-24T02:30:00Z`, on a New York instance                               | 2026-09-23                         |
| anything             | `2026-09-24 14:00` (no zone)                                                 | 2026-09-24                         |
| `dateFormat: US`     | `9/24/2026`, `09/24/2026`, `10/2/2026`                                       | 2026-09-24, 2026-09-24, 2026-10-02 |
| `format: DD/MM/YYYY` | `24/9/2026`, `2/10/2026`                                                     | 2026-09-24, 2026-10-02             |
| anything             | `Sep 24 2026`, `September 24, 2026`, `24 September 2026`, `2 Oct 2026`       | the day it names                   |
| anything             | `20260924` (text)                                                            | 2026-09-24                         |
| no format            | `03/04/2026`, `9/24/2026`                                                    | refused: no declared order         |
| `dateFormat: US`     | `24/9/2026`                                                                  | refused: not the field's order     |
| anything             | `today`, `tomorrow`, `next Tuesday`                                          | refused: a word is no day          |
| anything             | `20260924`, `1790208000000` (JSON numbers)                                   | refused: a number is no day        |
| anything             | `2026/09/24`, `24.09.2026`, `24 septembre 2026`                              | refused: not a listed form         |
| anything             | `2026-09-24T24:00`, `2026-09-24T99:99`, `2026-09-24 10:00:60`                | refused: no such clock time        |
| anything             | `0000-01-01`, `00000101` (text), `Jan 1 0000`                                | refused: there is no year zero     |

Month names are English, full or three letters, any case, day first or month first, an optional comma. A day in the field's own format reads its day and month with one digit or two. A numeric day and month outside the field's declared format is refused even when its values could only mean one day (`9/24/2026` on a field with no format): guessing per value would file `9/12/2026` and `9/13/2026` under two conventions in the same import. A JSON number is refused: a timestamp in seconds or milliseconds, a spreadsheet serial and `yyyymmdd` digits are all numbers, and the API cannot tell which. `today` is a `default`, not a value to write.

A `datetime` defaulting to `today` is filled by the engine with the instant its day starts, in the field's own zone, else the operator timezone, on the engine clock (`-015`).

A clock time names a moment of the day or the value is refused: `T24:00` (which, with a zone, named the next day in one zone and the written day in another), an hour past 23, a sixtieth minute or second. A year runs from 1 to 9999: `0000` is refused, since PostgreSQL stores no year zero; a year below 100 is read as written in every form (`Jan 1 0026`, `00260101`).

`sovrium seed` judges every literal value by these record write rules, not only dates: an `email` or `url` that is not one, a fraction in an `integer`, `rating` or `progress` field, a `duration` neither whole seconds nor clock text, a `date` naming no day (an unquoted YAML number such as `20260924` included) stop the seed naming the field, and a `rich-text` value is stored cleaned. A table's `block` data-protection rules hold on the seed too (`API-SECURITY-DATA-LOSS-PREVENTION-017`); only permissions and automations are skipped (DEC-1779 A1 point 8).

### The day of the week (`-006`)

`weekday: short|long` on a `date` (and a `datetime`) field puts the day of the week before the date ("Thu 24 Sep") on every surface that prints the value, in the page language; a field without it prints the date alone (DEC-201). Pointers: `formatCalendarDate` in `src/domain/kernel/format/calendar-date.ts` and the grid's date cell in `src/presentation/islands/data-table/scalar-cell-renderers.tsx`; the drawer reads it through the same formatter.

### Implementation References
