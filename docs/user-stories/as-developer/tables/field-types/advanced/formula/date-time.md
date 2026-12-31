# Formula Fields — Date & Time Functions

> **Feature Area**: Tables - Field Types - Formula
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-DATE-TIME: Date & Time Functions

**As a** developer,
**I want to** use date and time functions in formula fields,
**so that** I can perform date arithmetic, extraction, and formatting.

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                          | Status |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-FORMULA-058 | Compares date with CURRENT_DATE                                                                                                                                                    | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-059 | Adds interval to date                                                                                                                                                              | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-060 | Computes date difference                                                                                                                                                           | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-061 | Formats date with TO_CHAR                                                                                                                                                          | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-062 | Parses date from text                                                                                                                                                              | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-063 | Extracts year from date                                                                                                                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-064 | Extracts month from date                                                                                                                                                           | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-065 | Extracts day from date                                                                                                                                                             | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-066 | Extracts hour from timestamp                                                                                                                                                       | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-067 | Extracts minute from timestamp                                                                                                                                                     | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-068 | Extracts second from timestamp                                                                                                                                                     | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-069 | Gets day of week                                                                                                                                                                   | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-070 | Gets week number                                                                                                                                                                   | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-071 | Checks if date is weekday                                                                                                                                                          | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-072 | Counts calendar days between dates                                                                                                                                                 | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-073 | Compares dates at same precision                                                                                                                                                   | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-074 | Checks if date is after another                                                                                                                                                    | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-075 | Checks if date is before another                                                                                                                                                   | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-203 | days_between counts calendar days in UTC on both engines, across a leap day, a month end and midnight UTC, negative when the first day is earlier and blank when a day is blank    | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-204 | add_days shifts a UTC calendar day on both engines, across a leap day, a month end and midnight UTC, backwards for a negative count and blank when the day or the count is blank   | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-205 | date_part_utc reads year, month, day, hour, minute, second, the weekday from 0 for Sunday and the ISO 8601 week with its year in UTC on both engines, blank when the date is blank | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-206 | A date_part_utc part outside the documented list refuses the boot, naming the part and the parts offered, on both engines                                                          | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-211 | YEAR, MONTH, DAY, HOUR, MINUTE and SECOND read one part of a date in UTC on both engines, in any letter case and nested in other functions, blank when the date is blank           | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-212 | date_diff and date_sub refuse the boot on both engines, naming the function and pointing to days_between or add_days                                                               | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-213 | date_add refuses the boot on SQLite, naming the function, the engine and add_days; on PostgreSQL it keeps that engine's own meaning                                                | ✅     |

### Portable date functions (`-203` … `-206`)

Most of the functions above are PostgreSQL's own, and SQLite refuses them at boot. Three functions answer the same on both engines, in UTC, whatever time zone the database sessions run in:

- `days_between(a, b)` is the number of calendar days from `b` to `a`: the UTC day of `a` minus the UTC day of `b`. It is negative when `a` is the earlier day, and blank when either is blank. Two instants an hour apart on each side of midnight UTC are one day apart, although less than 24 hours elapsed. A count of weeks is `days_between(a, b) / 7`, which keeps whole weeks.
- `add_days(d, n)` is the UTC calendar day of `d` shifted by `n` days, backwards when `n` is negative. Its result is a day, never an instant, and it is blank when `d` or `n` is blank. A shift by weeks is `add_days(d, n * 7)`.
- `date_part_utc(part, x)` is one part of `x`, read in UTC, as an integer. `part` is one of `'year'`, `'month'`, `'day'`, `'hour'`, `'minute'`, `'second'`, `'dow'` (the weekday, 0 for Sunday to 6 for Saturday), `'week'` (the ISO 8601 week, 1 to 53, whose weeks start on Monday and whose first week holds the year's first Thursday) and `'isoyear'` (the year that ISO week belongs to, which differs from `'year'` for a few days around 1 January). A day reads 0 for its hour, minute and second. Any other part refuses the boot, and the refusal lists the parts offered.

There is no shift or difference by months or years. Adding a month to 31 January has no single answer: PostgreSQL clamps it to the last day of February, SQLite rolls it into March.

### Implementation References

- **Schema**: `src/domain/models/app/tables/`
- **E2E Spec**: `specs/tables/field-types/advanced/formula/`
