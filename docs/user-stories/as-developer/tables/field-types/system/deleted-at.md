# Deleted At Fields

> **Feature Area**: Tables - Field Types - Deleted At
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-SYSTEM-DELETED-AT: Deleted At Fields

**As a** developer,
**I want to** automatic deleted_at timestamps for soft delete,
**so that** I can implement trash and restore functionality.

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                     | Status |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-DELETED-AT-001        | Creates PostgreSQL TIMESTAMPTZ column                                                                                                                                         | ✅     |
| APP-TABLES-FIELD-TYPES-DELETED-AT-002        | Allows NULL values: nullable by design, NULL meaning the record is active                                                                                                     | ✅     |
| APP-TABLES-FIELD-TYPES-DELETED-AT-003        | Set to current time on soft delete                                                                                                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-DELETED-AT-004        | Cleared on restore                                                                                                                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-DELETED-AT-005        | The deletion time carries the btree index the engine keeps on every table, whatever the app reads, for fast soft-delete filtering                                             | ✅     |
| APP-TABLES-FIELD-TYPES-DELETED-AT-006        | With `dateFormat: ISO`, a trashed record read for display shows its deletion as 2026-11-17 14:20, like a `datetime` with the same option, and the stored instant is unchanged | ✅     |
| APP-TABLES-FIELD-TYPES-DELETED-AT-REGRESSION | User can complete full deleted-at workflow                                                                                                                                    | ✅     |

### Display options

A `deleted-at` field takes the display options a `datetime` field has, with the same meaning (DEC-1700): `timeZone` (an IANA zone, or `local` for each reader's own), `dateFormat`, `timeFormat`, `weekday` and `format`, which wins over the two presets and refuses at start a pattern letter outside the date tokens. They change how the moment reads wherever it is shown; the stored instant and the records API answer are unchanged. Without them it reads as before, in the instance zone.

### Implementation References

---
