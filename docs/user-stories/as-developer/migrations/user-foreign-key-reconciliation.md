# User Foreign-Key Reconciliation

> **Feature Area**: Migrations - Boot-Time Schema Repair
> **Schema**: `src/domain/models/app/tables/fields/` (`type: 'user'`)
> **E2E Specs**: `specs/migrations/user-foreign-key-reconciliation.spec.ts`

---

## Overview

A table column of `type: 'user'` generates a foreign key to the Better Auth user table, with
`ON DELETE SET NULL`: when the account is erased, a record that names it keeps its other values.
A boot step brings every existing `type: 'user'` key onto that action, whatever version created it.

---

## US-MIGRATIONS-USER-FOREIGN-KEY-RECONCILIATION: An upgrade repairs user-field foreign keys

**As a** self-hosted operator who upgrades the Sovrium binary,
**I want to** have my existing `type: 'user'` foreign keys brought onto `ON DELETE SET NULL`
at boot,
**so that** a person named on a colleague's record can exercise their right to erasure.

### Why the step runs on every boot

The checksum that lets a boot skip its migrations covers `app.tables` only, so a new binary over an
unchanged config runs none. App tables are created at runtime from `app.tables[]`, so no
`drizzle/000N_*.sql` file can name them. The key's action is a property of the LIVE constraint, so it
is probed on every boot.

### How it should work

- A post-schema startup step probes every declared `type: 'user'` column for a live foreign
  key whose `ON DELETE` action is not `SET NULL`, and corrects it. It
  runs **outside** `executeMigrationSteps`, so the checksum fast path cannot skip it — the
  same placement and the same reasoning as the timestamptz reconciler and the attachment-URL
  repair that share that phase.
- A key that is **absent** is left alone: that is the shape an app without `auth` produces.
- The repair is **not** behind an operator gate. On PostgreSQL a single
  `ALTER TABLE … DROP CONSTRAINT …, ADD CONSTRAINT … NOT VALID` is catalog-only and
  size-independent, and `NOT VALID` skips only the initial verification: the referential
  action still fires. On SQLite the repair is a recreate-and-copy.
- The repair is idempotent and **probe-first**: a deployment whose keys are already correct
  emits no DDL and rebuilds nothing, so the boot cost stays `O(catalog)` rather than
  `O(rows)` for every install after the first repaired boot.
- A repair that cannot be applied does **not** abort the boot. It is reported as a WARN naming
  the affected relations and the consequence.

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                 | Status |
| ------------------------------- | --------------------------------------------------------------------------------------------------------- | ------ |
| MIGRATION-USER-FK-RECONCILE-001 | A boot with unchanged config corrects a user key whose delete action is not `SET NULL` (postgres)         | ✅     |
| MIGRATION-USER-FK-RECONCILE-002 | An account assigned on another author's record can be erased once a boot has corrected its key (postgres) | ✅     |
| MIGRATION-USER-FK-RECONCILE-003 | A boot with unchanged config corrects a user key whose delete action is not `SET NULL` (sqlite)           | ✅     |
| MIGRATION-USER-FK-RECONCILE-004 | Correcting a user key preserves the rows it holds (sqlite)                                                | ✅     |
| MIGRATION-USER-FK-RECONCILE-005 | A boot whose keys are already correct rebuilds nothing (sqlite)                                           | ✅     |

### Implementation References

- Reconciler: `src/infrastructure/database/schema/user-foreign-key-reconciler.ts`
- Startup wiring (post-schema, outside the checksum fast path): `src/infrastructure/server/server.ts` (`runDatabaseStartup`)
- The single emitter of the corrected key: `src/infrastructure/database/sql/sql-key-constraints.ts` (`generateForeignKeyConstraints`, `USER_FIELD_ON_DELETE`)
- Checksum fast path the step runs outside of: `src/infrastructure/database/schema/schema-initializer.ts` (`generateSchemaChecksum`) and `src/infrastructure/database/schema/schema-initializer-execute.ts` (`resolveSkip`)
- Postgres-only constraint sync: `src/infrastructure/database/schema-migration/constraint-sync.ts` (`syncForeignKeyConstraints`)
- SQLite recreate-and-copy the repair reuses: `src/infrastructure/database/table-operations/migration-utils.ts` (`recreateTableWithDataEffect`)
- Account purge: `src/infrastructure/database/account-purge.ts`

### Related

- `US-ACCOUNT-DELETION` (`API-ACCOUNT-DELETE-015`) — the erasure itself.
- `US-MIGRATIONS-UPGRADE-PATH-IDEMPOTENCY` — the sibling story for cross-version re-initialization safety.
- `US-MIGRATIONS-ATTACHMENT-URL-BUCKET-BACKFILL` — the other boot-time repair sharing this startup phase, for the same fast-path reason.

---

## Regression Tests

| Spec ID                                  | Workflow                                                                                             | Status |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------ |
| `MIGRATION-USER-FK-RECONCILE-REGRESSION` | Operator upgrades a live database and an account assigned on somebody else's record becomes erasable | `[ ]`  |

---

## Coverage Summary

| User Story                                    | Title                                      | Spec Count           | Status   |
| --------------------------------------------- | ------------------------------------------ | -------------------- | -------- |
| US-MIGRATIONS-USER-FOREIGN-KEY-RECONCILIATION | An upgrade repairs user-field foreign keys | 5                    | Complete |
| **Total**                                     |                                            | **5 + 1 regression** |          |
