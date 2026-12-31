# Timezone Handling

> **Feature Area**: Tables - Field Types - Timezone Handling
> **Schema**: `src/domain/models/app/tables/`
> **Decision**: [ADR-025 — Unify Dynamic-Table Timestamp Columns on `TIMESTAMPTZ`](../../../../../architecture/decisions/025-unified-timestamptz-for-dynamic-table-timestamps.md)

---

## US-TABLES-FIELD-TYPES-CROSS-CUTTING-TIMEZONE-HANDLING: Timezone Handling

**As a** developer,
**I want to** handle timezones correctly for datetime fields,
**so that** users see times in their local timezone.

### One timestamp type for one logical concept (ADR-025)

`created_at` / `updated_at` / `deleted_at` record **when something happened** — an instant.
Sovrium emits those columns from three sites: the **intrinsic** columns the generator adds, the
**backfill** path, and a **declared** `created-at` / `updated-at` / `deleted-at` field. All three are
`TIMESTAMPTZ`.

A database an earlier version left with `TIMESTAMP` columns is converted behind an **operator
gate**:

| Env var                                      | Default | Effect                                                                                                                       |
| -------------------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_TIMESTAMPTZ_MIGRATION`             | off     | `on` opts into the one-time `timestamp → timestamptz` conversion. Off: no DDL, one WARN per affected `table.column`.         |
| `DATABASE_TIMESTAMPTZ_MIGRATION_ACK_NON_UTC` | off     | Acknowledges a non-UTC server so the preflight proceeds instead of aborting. Required only when the server `TimeZone` ≠ UTC. |

The conversion is the **default cast with no `USING` clause**
(`ALTER TABLE … ALTER COLUMN … TYPE TIMESTAMPTZ`). PostgreSQL interprets the naive value in the
session `TimeZone` — the exact inverse of the write, since `CURRENT_TIMESTAMP` is a
`timestamptz` implicitly cast down on write — so the instant is preserved on any server whose
`TimeZone` has been constant, UTC or not. `USING col AT TIME ZONE 'UTC'` is **strictly
dominated and never used**: identical on a UTC server, and wrong by the server's offset on
every other one.

### Acceptance Criteria

| Spec ID                 | Criterion                                                                                                | Status |
| ----------------------- | -------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-TIMEZONE-001 | Stores a declared created-at field as TIMESTAMPTZ                                                        | ✅     |
| APP-TABLES-TIMEZONE-002 | Uses TIMESTAMP WITH TIME ZONE for datetime fields unconditionally                                        | ✅     |
| APP-TABLES-TIMEZONE-003 | Generated TIMESTAMPTZ column preserves the instant of an offset-qualified insert (PostgreSQL semantics)  | ✅     |
| APP-TABLES-TIMEZONE-004 | Preserves the instant of a declared created-at across session timezone changes                           | ✅     |
| APP-TABLES-TIMEZONE-005 | Generated TIMESTAMPTZ column is rendered in the session timezone on retrieval (PostgreSQL semantics)     | ✅     |
| APP-TABLES-TIMEZONE-006 | Generated TIMESTAMPTZ column resolves correctly across a DST transition (PostgreSQL semantics)           | ✅     |
| APP-TABLES-TIMEZONE-007 | Generated TIMESTAMPTZ column disambiguates DST fall-back given an explicit offset (PostgreSQL semantics) | ✅     |
| APP-TABLES-TIMEZONE-008 | Generated TIMESTAMPTZ column compares as instants across timezones (PostgreSQL semantics)                | ✅     |
| APP-TABLES-TIMEZONE-009 | Validates Effect DateTime integration for timezone handling                                              | ✅     |
| APP-TABLES-TIMEZONE-010 | Stores declared updated-at and deleted-at as TIMESTAMPTZ matching the intrinsic columns                  | ✅     |
| APP-TABLES-TIMEZONE-011 | Leaves an existing timestamp column untouched when the timestamptz migration gate is off                 | ✅     |
| APP-TABLES-TIMEZONE-012 | Logs exactly one WARN naming the affected column and the opt-in variable when the gate is off            | ✅     |
| APP-TABLES-TIMEZONE-013 | Preserves the exact instant when converting to TIMESTAMPTZ on a UTC server                               | ✅     |
| APP-TABLES-TIMEZONE-014 | Preserves the exact instant when converting to TIMESTAMPTZ on a Europe/Paris server                      | ✅     |
| APP-TABLES-TIMEZONE-015 | Aborts boot with an actionable preflight error when the gate is on and the server timezone is not UTC    | ✅     |
| APP-TABLES-TIMEZONE-016 | Keeps the USING cast when converting a TEXT column to TIMESTAMPTZ                                        | ✅     |

### Regression Tests

| Spec ID                          | Description                                                                              | Status |
| -------------------------------- | ---------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-TIMEZONE-REGRESSION-1 | User can complete the timezone-handling workflow                                         | ✅     |
| APP-TABLES-TIMEZONE-REGRESSION-2 | Operator can unify declared timestamp columns on TIMESTAMPTZ without shifting an instant | ⏳     |

### Why these criteria assert instants, not type names

A criterion satisfied by `data_type = 'timestamp with time zone'` is **worthless as conversion
coverage**: it passes just as happily after a conversion that shifted every row by hours.
TIMEZONE-013 and TIMEZONE-014 therefore compare the converted column against an out-of-band
`TIMESTAMPTZ` witness of the true instant, **in SQL** (`converted = truth`), never as a
rendered string — a rendered string hides the shift.

TIMEZONE-014 exists because a **UTC-only test cannot distinguish** the default cast from
`AT TIME ZONE 'UTC'`: on a UTC server they are the same operation. It runs the identical
conversion on a `Europe/Paris` server, where the two clauses differ by the live Paris offset,
and carries an explicit positive control (the stored naive offset must be non-zero and equal
the live Paris offset) so it can never pass vacuously by silently having run on UTC.

### SQLite is unaffected

Nothing changes on SQLite and nothing is at risk there: `mapPostgresTypeToSqlite` maps
`TIMESTAMPTZ` / `TIMESTAMP` / `DATE` / `TIME` all to `TEXT`, `SQLITE_ISO_NOW` is
UTC-by-construction with an explicit `Z`, and the engine never emits `ALTER COLUMN` on
SQLite — support for it is version-dependent (none at 3.51, nullability only at 3.53), so
recreate-and-copy is the one path that behaves identically on every host; see the
`generateColumnReshapeStatements` comment in
`src/infrastructure/database/schema-migration/migration-statements.ts`.
The SQLite path stores an explicit UTC instant with no dependence on a server setting. There are
therefore no SQLite criteria here.

### Naming note — `timeZone` vs `timezone`

`date` and `datetime` fields declare two near-homonymous properties that are **not**
interchangeable:

- **`timeZone` (capital Z)** is **live** — read by display formatting and response metadata.
- **`timezone` (lowercase)** is **inert** — read by nothing. `datetime` maps to `TIMESTAMPTZ`
  whether or not it is present.

TIMEZONE-002 asserts both shapes (with and without `timezone`), so it fails if the column type ever
depends on it.

### Implementation References

- **E2E Spec**: `specs/tables/field-types/cross-cutting/timezone-handling.spec.ts`
- **Decision**: [ADR-025](../../../../../architecture/decisions/025-unified-timestamptz-for-dynamic-table-timestamps.md)
- **Declared emission**: `src/infrastructure/database/sql/sql-type-mappings.ts`
- **Intrinsic emission**: `src/infrastructure/database/table-operations/column-generators.ts`
- **Backfill emission**: `src/infrastructure/database/schema-migration/migration-statements.ts`
- **Type normalisation + ALTER generation**: `src/infrastructure/database/schema-migration/type-utils.ts`
- **Type-change detection (declared fields only)**: `src/infrastructure/database/schema-migration/column-detection.ts`
- **SQLite mapping**: `src/infrastructure/database/sql/dialect-ddl.ts`
