# Migration System

> **Feature Area**: Migrations - System Infrastructure
> **Schema**: `src/infrastructure/database/schema/schema-initializer-execute.ts` (the runtime schema-evolution engine) + `src/infrastructure/database/drizzle/migrate.ts` (the released-migration runner)
> **E2E Specs**: `specs/migrations/migration-system.spec.ts`

---

## Overview

Sovrium includes a robust migration system that manages schema changes safely. The system provides checksum validation to detect schema drift, rollback capabilities to recover from failed migrations, a comprehensive audit trail for tracking changes, and proper error handling with transaction rollback.

---

## US-MIGRATIONS-MIGRATION-SYSTEM: Runtime Migration System

**As a** developer,
**I want to** have a runtime migration system that validates checksums, supports rollback, records an audit trail, and handles errors safely,
**so that** my database schema evolves predictably without data loss or drift.

### How It Works

#### Checksum Validation

1. When a migration runs for the first time, Sovrium computes a SHA-256 checksum of the schema.
2. On subsequent startups, Sovrium compares the current schema checksum with the stored one.
3. If unchanged, the server skips migration entirely and records no new
   `migration_history` version. What the skip saves is the migration work itself, not
   the process launch, so it pays off in proportion to how much migration work it avoids.
4. If changed, Sovrium executes the necessary migrations and saves the new checksum.

#### Rollback

Rollback is available programmatically (see `MIGRATION-ROLLBACK-001..008`).
CLI commands (`sovrium migrate:rollback`, `--to <version>`, `--force`) do not exist.

#### Audit Trail

The migration system records:

- Migration timestamp
- Schema version number
- Schema checksum (SHA-256)
- Complete schema snapshot
- Rollback operations with reason

#### Error Scenarios

1. **Invalid Schema**: Validation errors before migration starts
2. **Migration Failure**: Errors during SQL execution
3. **Connection Errors**: Database unavailable
4. **Constraint Violations**: Foreign key or unique constraint failures
5. **Removed populated table**: a table deleted from the config that still holds rows

#### Removing a Table From the Config

A table the config no longer declares is dropped by the next migration. An
EMPTY one is dropped silently: removing a table you never used
should not need a ceremony. A table that still HOLDS rows is different — the
migration refuses before it writes anything, naming the table, how many rows it
holds, and the command that would apply the drop.

A foreign key into the table is not the protection: a populated table nothing references is
refused the same way.

**Boot always refuses.** There is no config setting that consents to it, and
deliberately so: a removed table has no config entry left to carry a flag, and
an app-wide setting would be standing consent that survives every later edit.
The consent is one-shot and explicit — `sovrium migrate --allow-destructive`,
run by the operator after reading the plan `sovrium migrate --dry-run` prints
(see [Migrate Command](../cli/migrate-command.md)). The engine's own base and
junction tables are never "removed tables": see
[View-Backed Table Data Preservation](./schema-evolution.md#us-migrations-schema-evolution-view-backed-data-view-backed-table-data-preservation).

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                          | Status |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| MIGRATION-CHECKSUM-001            | Saves SHA-256 checksum to system.schema_checksum table                                                                                                                             | ✅     |
| MIGRATION-CHECKSUM-002            | Skips migration when schema unchanged: records no new migration_history version, and boots under a 6s liveness ceiling                                                             | ✅     |
| MIGRATION-CHECKSUM-003            | Executes migration and saves new checksum when modified                                                                                                                            | ✅     |
| MIGRATION-CHECKSUM-004            | Minor schema changes trigger re-migration                                                                                                                                          | ✅     |
| MIGRATION-CHECKSUM-VIEW-DRIFT-001 | Refuses fast-path skip when auto-generated lookup/rollup/count views are missing from the catalog                                                                                  | ✅     |
| MIGRATION-ROLLBACK-001            | Detects checksum mismatch and prevents migration                                                                                                                                   | ✅     |
| MIGRATION-ROLLBACK-002            | Keeps the last known good state when the next config fails validation, refused with `sovrium validate`'s sentence before any table is migrated                                     | ✅     |
| MIGRATION-ROLLBACK-003            | Provides manual rollback command to restore previous version                                                                                                                       | ✅     |
| MIGRATION-ROLLBACK-004            | Restores data integrity after failed migration rollback                                                                                                                            | ✅     |
| MIGRATION-ROLLBACK-005            | Rolls back the parent table's change with the dependent table's when the dependent table's migration fails                                                                         | ✅     |
| MIGRATION-ROLLBACK-006            | Logs a rolled-back migration for the audit trail, with the failure as its reason                                                                                                   | ✅     |
| MIGRATION-ROLLBACK-007            | Supports schema downgrade from version N to N-1                                                                                                                                    | ✅     |
| MIGRATION-ROLLBACK-008            | Prevents rollback if it would cause data loss without --force                                                                                                                      | ✅     |
| MIGRATION-AUDIT-001               | Records migration history with timestamp and checksum                                                                                                                              | ✅     |
| MIGRATION-AUDIT-002               | Stores complete schema snapshot in migration history                                                                                                                               | ✅     |
| MIGRATION-AUDIT-003               | Tracks incremental version numbers for each migration                                                                                                                              | ✅     |
| MIGRATION-AUDIT-004               | Logs rollback operations with reason and timestamp                                                                                                                                 | ✅     |
| MIGRATION-AUDIT-005               | Provides query interface for migration history                                                                                                                                     | ✅     |
| MIGRATION-AUDIT-006               | Detects and reports schema drift from audit history                                                                                                                                | ✅     |
| MIGRATION-ERROR-001               | Rolls back the whole transaction when a migration statement fails on the stored data (a type change the values cannot take): no table created, no column added, checksum unchanged | ✅     |
| MIGRATION-ERROR-002               | Rollbacks all changes when migration fails mid-execution                                                                                                                           | ✅     |
| MIGRATION-ERROR-003               | Refuses a required field without a default on a populated table and leaves the table unchanged                                                                                     | ✅     |
| MIGRATION-ERROR-004               | Fails and rollbacks when foreign key references non-existent table                                                                                                                 | ✅     |
| MIGRATION-ERROR-005               | Holds application startup at 503, without migrating, on database connection error                                                                                                  | ✅     |
| MIGRATION-ERROR-006               | Rejects a schema whose unique rule names a field the table does not have                                                                                                           | ✅     |
| MIGRATION-ERROR-007               | Rejects schema with duplicate table IDs                                                                                                                                            | ✅     |
| MIGRATION-ERROR-008               | Rejects migration with invalid dependency order                                                                                                                                    | ✅     |
| MIGRATION-ERROR-009               | Rejects destructive operations without confirmation flag                                                                                                                           | ✅     |
| MIGRATION-ERROR-010               | Rejects empty migration with no schema changes                                                                                                                                     | ✅     |
| MIGRATION-ERROR-011               | Refuses to boot rather than drop a populated table removed from config, naming the table and its row count, even when no foreign key points at it                                  | ✅     |
| MIGRATION-ERROR-012               | Still drops an empty table removed from config without any opt-in                                                                                                                  | ✅     |

#### A Missing Computed-Field View

Given the schema checksum matches the stored checksum AND every base table exists, when one or more auto-generated lookup/rollup/count views are missing from the database catalog, the fast-path skip MUST be refused and a full migration MUST run to recreate the missing views. Lookup-view drift between runs must never leave the database in a state where API reads against the user-facing table name fail.

### Implementation References

- Runtime migration orchestration: `src/infrastructure/database/drizzle/migrate.ts`
- Schema diff & migration statements: `src/infrastructure/database/schema-migration/migration-statements.ts`
- Migration audit trail: `src/infrastructure/database/schema/migration-audit-trail.ts`

---

## Regression Tests

The migration-system workflow is split into four @regression specs to keep
individual run-times manageable. Each spec covers a related slice of the
acceptance criteria above.

| Spec ID                         | Workflow                                                                              | Status |
| ------------------------------- | ------------------------------------------------------------------------------------- | ------ |
| `MIGRATION-SYSTEM-REGRESSION-1` | Developer completes checksum + rollback migration workflow                            | `[x]`  |
| `MIGRATION-SYSTEM-REGRESSION-2` | Developer completes rollback + audit + error-handling workflow                        | `[x]`  |
| `MIGRATION-SYSTEM-REGRESSION-3` | Developer completes error-handling + audit-corruption workflow                        | `[x]`  |
| `MIGRATION-SYSTEM-REGRESSION-4` | Developer removes tables from config and only an empty one is dropped without consent | `[ ]`  |

---

## Coverage Summary

| User Story                     | Title                    | Spec Count            | Status   |
| ------------------------------ | ------------------------ | --------------------- | -------- |
| US-MIGRATIONS-MIGRATION-SYSTEM | Runtime Migration System | 30                    | Complete |
| **Total**                      |                          | **30 + 4 regression** |          |
