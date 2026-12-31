# Upgrade-Path Idempotency

> **Feature Area**: Migrations - Cross-Version Re-Initialization Safety
> **Schema**: `src/infrastructure/database/schema/schema-initializer-execute.ts` (the runtime schema-evolution engine) + `src/infrastructure/database/drizzle/migrate.ts` (the released-migration runner)
> **E2E Specs**: `specs/migrations/upgrade-path-idempotency.spec.ts`

---

## Overview

When a self-hosted operator upgrades the Sovrium binary, the
new binary boots against a database that a **prior** version already provisioned. The
runtime schema initializer must be able to re-run its DDL over that existing database
without failing — the same durability guarantee the migration-immutability contract gives
the baked Drizzle migrations (see `docs/infrastructure/database/drizzle.md` §"Migration
Immutability"), applied to the **dynamic-table** DDL path.

---

## US-MIGRATIONS-UPGRADE-PATH-IDEMPOTENCY: Idempotent schema re-initialization across version upgrades

**As a** self-hosted operator,
**I want to** upgrade the Sovrium binary to a new version over my existing production database,
**so that** the app boots cleanly and keeps serving — the schema initializer must never crash
re-creating an object (unique constraint, index, or table) that a prior version already created.

### Why an Upgrade Matters

The checksum fast-path (`MIGRATION-CHECKSUM-002`) skips the full migration when the stored schema
checksum matches, so a reboot of the same config never runs the migrate path. A boot whose config
changed runs a full migration over the **existing** tables, unique constraints included.

**Dialect note.** On PostgreSQL a named UNIQUE constraint owns a same-named index, so creating it twice
is an error; on SQLite a table-level UNIQUE constraint creates an unnamed `sqlite_autoindex_*`. The
rule is the same for both dialects; the specs assert the PostgreSQL contract.

### How It Should Work

- A structurally-unchanged existing table MUST be left as-is on re-initialization (no
  full recreate). The migration distinguishes
  "nothing to do" from "incompatible change → recreate".
- When a table genuinely does need recreation, the temp-table DDL MUST NOT reuse the live
  table's constraint names (so the recreate itself is idempotent against the live catalog).
- Re-initialization MUST preserve existing row data and keep the unique constraint enforced.

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                                                                                                                 | Status |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| MIGRATION-UPGRADE-PATH-001 | An upgrade boot (checksum forced to differ) over a table with a pre-existing single-field unique constraint starts without crashing                                                                       | ✅     |
| MIGRATION-UPGRADE-PATH-002 | Rows written under the prior version survive the upgrade boot, and the pre-existing unique constraint stays enforced (duplicate rejected)                                                                 | ✅     |
| MIGRATION-UPGRADE-PATH-003 | The upgrade boot is catalog-idempotent: exactly one `<table>_<field>_key` unique index over live records remains afterward (not dropped, not duplicated), with no table-level unique constraint beside it | ✅     |

### Implementation References

- Alter statements: `src/infrastructure/database/schema-migration/migration-statements.ts` (`generateAlterTableStatements`)
- Recreate decision: `src/infrastructure/database/table-operations/table-effects.ts` (`migrateExistingTableEffect`)
- Temp-table DDL: `src/infrastructure/database/table-operations/migration-utils.ts` (`recreateTableWithDataEffect`)
- Unique-constraint naming (`{table}_{field}_key`): `src/infrastructure/database/sql/sql-key-constraints.ts` (`generateUniqueConstraints`)
- Constraint sync: `syncUniqueConstraints`
- Checksum fast-path: `src/infrastructure/database/schema/schema-initializer-execute.ts` (`resolveSkip` / `checkShouldSkipMigration`)
- Contract decision: `docs/user-stories/decisions.md` — DEC-063

### Related

- Migration immutability — `docs/infrastructure/database/drizzle.md` §"Migration Immutability (Released Migrations Are Frozen)".
- Cross-version re-init sibling of `US-MIGRATIONS-MIGRATION-SYSTEM` (`MIGRATION-CHECKSUM-002/004` — the checksum fast-path).

---

## Regression Tests

| Spec ID                             | Workflow                                                                                         | Status |
| ----------------------------------- | ------------------------------------------------------------------------------------------------ | ------ |
| `MIGRATION-UPGRADE-PATH-REGRESSION` | Operator upgrades over a live database and the unchanged unique-constraint table survives intact | `[ ]`  |

---

## Coverage Summary

| User Story                             | Title                                                       | Spec Count           | Status   |
| -------------------------------------- | ----------------------------------------------------------- | -------------------- | -------- |
| US-MIGRATIONS-UPGRADE-PATH-IDEMPOTENCY | Idempotent schema re-initialization across version upgrades | 3                    | Complete |
| **Total**                              |                                                             | **3 + 1 regression** |          |
