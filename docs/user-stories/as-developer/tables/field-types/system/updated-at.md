# Updated At Fields

> **Feature Area**: Tables - Field Types - Updated At
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-SYSTEM-UPDATED-AT: Updated At Fields

**As a** developer,
**I want to** automatic updated_at timestamps,
**so that** I can track when records were last modified.

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                                                             | Status |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-UPDATED-AT-001        | Creates PostgreSQL TIMESTAMPTZ column                                                                                                                                                                                 | ✅     |
| APP-TABLES-FIELD-TYPES-UPDATED-AT-002        | Automatically updates the timestamp when a row is modified                                                                                                                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-UPDATED-AT-003        | Set to same value as created_at on creation                                                                                                                                                                           | ✅     |
| APP-TABLES-FIELD-TYPES-UPDATED-AT-004        | Rejects NULL values: the column is always required                                                                                                                                                                    | ✅     |
| APP-TABLES-FIELD-TYPES-UPDATED-AT-005        | The update time a view sorts on gets a btree index for fast queries                                                                                                                                                   | ✅     |
| APP-TABLES-FIELD-TYPES-UPDATED-AT-006        | With `format: "d MMMM yyyy, HH:mm"`, the update time reads in that pattern, in French, on a French page and in its grid                                                                                               | ✅     |
| APP-TABLES-FIELD-TYPES-UPDATED-AT-007        | With a `datetime` field named `updated_at`, the record keeps its own `updatedAt`: set at creation and moved by every change, on both engines                                                                          | ✅     |
| APP-TABLES-FIELD-TYPES-UPDATED-AT-008        | A write naming a field declared as `created_at`, `updated_at` or `deleted_at` with another type is refused on create and on update, like a write naming the engine date itself, and never moves a record to the trash | ✅     |
| APP-TABLES-FIELD-TYPES-UPDATED-AT-009        | Renaming such an `updated_at` field keeps the engine column, on both engines: writes still succeed, `updatedAt` still moves, and the renamed field holds what is written into it                                      | ✅     |
| APP-TABLES-FIELD-TYPES-UPDATED-AT-010        | An automation step that creates a record naming such a `created_at` or `updated_at` field still runs: the record is created and the date the step sent is not written, the engine's stamp is                          | ✅     |
| APP-TABLES-FIELD-TYPES-UPDATED-AT-011        | A database an earlier version built from such fields, whose date columns have no default, is repaired at the next start: a record created after it carries its own `createdAt` and `updatedAt`                        | ✅     |
| APP-TABLES-FIELD-TYPES-UPDATED-AT-012        | The same repair holds for a table stored behind a view (one with a lookup): a record created after the start carries its own `createdAt` and `updatedAt`, on both engines                                             | ✅     |
| APP-TABLES-FIELD-TYPES-UPDATED-AT-013        | When the start repairs a SQLite table, the id of a record deleted for good before the start is not given to the next record                                                                                           | ✅     |
| APP-TABLES-FIELD-TYPES-UPDATED-AT-REGRESSION | User can complete full updated-at workflow                                                                                                                                                                            | ✅     |

### A field named after the engine's own dates (APP-TABLES-FIELD-TYPES-UPDATED-AT-007 to -011)

Every table keeps three dates of its own in columns named `created_at`, `updated_at` and `deleted_at`. A field declared under one of these names with another type, such as `datetime`, is the same column as the engine's date.

Until the name is refused (`sovrium validate`, `start` and `build` warn about it, APP-TABLES-058), such a field is the engine's date: it reads as the record's date, the engine stamps it, no caller writes it, and renaming it leaves the engine's column in place. Declare it as `type: updated-at` (or `created-at`, `deleted-at`) to keep the name, or give a date of your own another name.

Two things keep working while the name is only warned about. An automation step that sends a value for such a field still runs, and the value is not written, as for any date the engine keeps (`sovrium validate` already says so for that step). And a database an earlier version built, where these columns have no default, is repaired at the next start, so the records created after it carry their dates; a record whose date was never kept stays without one rather than receiving an invented date.

### Display options

A `updated-at` field takes the display options a `datetime` field has, with the same meaning (DEC-1700): `timeZone` (an IANA zone, or `local` for each reader's own), `dateFormat`, `timeFormat`, `weekday` and `format`, which wins over the two presets and refuses at start a pattern letter outside the date tokens. They change how the moment reads wherever it is shown; the stored instant and the records API answer are unchanged. Without them it reads as before, in the instance zone.

### Implementation References

---
