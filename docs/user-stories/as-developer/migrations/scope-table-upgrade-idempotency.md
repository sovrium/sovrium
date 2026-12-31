# Scope-Table Upgrade Idempotency

> **Feature Area**: Migrations - Re-Initialization of Scope Tables Carrying Relationships
> **Schema**: `src/infrastructure/database/schema/schema-initializer-execute.ts` (the runtime schema-evolution engine) + `src/infrastructure/database/drizzle/migrate.ts` (the released-migration runner)
> **E2E Specs**: `specs/migrations/scope-table-upgrade-idempotency.spec.ts`

---

## Overview

A table named in `auth.scopeTables` is granted an implicit **TEXT** primary key so multi-tenant
apps can store portable string ids in `user_access.record_ids`. That default is applied silently
at boot by `applySchemaDefaults` — the config never says `primaryKey`, so nothing in the author's
file hints that `id` is TEXT rather than the usual `SERIAL`.

Every path that emits a `relationship` column (fresh create, full recreate and incremental add)
resolves its foreign-key type against the referenced table's primary key, so the app starts on
every boot after the first, whatever changed in the config.

---

## US-MIGRATIONS-SCOPE-TABLE-UPGRADE-IDEMPOTENCY: Idempotent re-initialization of scope tables carrying relationship foreign keys

**As a** self-hosted operator running a multi-tenant app on `auth.scopeTables`,
**I want to** change my configuration and re-boot over my existing database,
**so that** the app keeps starting — schema re-initialization must never rebuild a relationship
column at a type incompatible with the parent primary key it references.

### Why a Second Boot Matters

The checksum fast-path skips migration when the stored schema checksum matches, so a same-config
restart never runs the migrate path. Any config edit changes the checksum and runs a full
migration over the **existing** tables: that is the boot this story guards.

`applySchemaDefaults` assigns `{ type: 'text', field: 'id' }` to every table in `auth.scopeTables`
that declares no `primaryKey`, so the live `id` column is TEXT and a foreign key to it is TEXT too.

**Dialect note.** PostgreSQL refuses a foreign key whose two columns have different types; SQLite's
dynamic typing accepts it. The rule is the same on both dialects; the specs assert the PostgreSQL
contract.

`MIGRATION-SCOPE-TABLE-UPGRADE-003` asserts on the table's **catalog identity** rather than on residue
or constraint counts: a DROP-and-recreate cleans up its temp table and restores the foreign key, but
mints a new OID.

### How It Should Work

- A `relationship` foreign-key column MUST be typed against the referenced table's primary key on
  **every** path that emits it — fresh create, full recreate, and incremental add — not only on
  the fresh-create path.
- A re-initialization over TEXT-keyed scope tables MUST preserve existing rows and keep the
  foreign key enforced.
- A migrating boot MUST NOT rebuild a table it has no changes to make to. A declared TEXT primary
  key is the configuration being honoured, not a mismatch to reconcile.
- The re-initialization MUST leave no residue: no orphaned `<table>_migration_temp` table, and
  exactly the foreign-key constraints the configuration declares.

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                                | Status |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| MIGRATION-SCOPE-TABLE-UPGRADE-001 | A re-boot (checksum forced to differ) over two `auth.scopeTables` joined by a `many-to-one` relationship starts without crashing                                                         | ✅     |
| MIGRATION-SCOPE-TABLE-UPGRADE-002 | Rows written before the re-boot survive it; the relationship column is still `text` and the foreign key still rejects a non-existent parent                                              | ✅     |
| MIGRATION-SCOPE-TABLE-UPGRADE-003 | A third boot whose unrelated config change forces a migration does not rebuild the untouched scope table (`regclass::oid` unchanged), leaves no residue, and keeps the foreign-key count | ✅     |

### Implementation References

- **E2E Spec**: `specs/migrations/scope-table-upgrade-idempotency.spec.ts`
- **Regression**: `MIGRATION-SCOPE-TABLE-UPGRADE-REGRESSION`
- Implicit TEXT primary key for scope tables: `src/infrastructure/database/schema/schema-initializer.ts` (`applySchemaDefaults`)
- Recreate classification: `src/infrastructure/database/schema-migration/column-detection.ts` (`needsIdColumnRecreation`)
- Type map on the recreate path: `src/infrastructure/database/table-operations/migration-utils.ts` (`recreateTableWithDataEffect` → `generateCreateTableSQL`)
- The map the create path threads: `src/infrastructure/database/table-operations/create-table-sql.ts` (`generateCreateTableSQL`, `tablePrimaryKeyTypes`)
- INTEGER fallback: `src/infrastructure/database/sql/sql-type-mappings.ts` (`relationship: 'INTEGER'`)
- Checksum fast-path: `src/infrastructure/database/schema/schema-initializer-execute.ts`
- Contract decision: `docs/user-stories/decisions.md` — DEC-076

### Related

- Fresh-create sibling: `specs/tables/relationship-typed-primary-key-fk.spec.ts` (`APP-TABLES-FK-015/016`) — the create path resolves the type.
- The incremental path: `US-MIGRATIONS-SCHEMA-EVOLUTION-ADD-RELATIONSHIP` (`specs/migrations/schema-evolution/add-relationship-field-fk-type.spec.ts`).
- The same recreate path, for unique constraints: `US-MIGRATIONS-UPGRADE-PATH-IDEMPOTENCY` (DEC-063).
- Table identity is `id`-keyed and positional when omitted: `US-MIGRATIONS-SCHEMA-EVOLUTION-TABLE-IDENTITY`.

---

## Regression Tests

| Spec ID                                    | Workflow                                                                                | Status |
| ------------------------------------------ | --------------------------------------------------------------------------------------- | ------ |
| `MIGRATION-SCOPE-TABLE-UPGRADE-REGRESSION` | Operator upgrades over a live scope-table database and the relationship survives intact | `[ ]`  |

---

## Coverage Summary

| User Story                                    | Title                                                                           | Spec Count           | Status   |
| --------------------------------------------- | ------------------------------------------------------------------------------- | -------------------- | -------- |
| US-MIGRATIONS-SCOPE-TABLE-UPGRADE-IDEMPOTENCY | Idempotent re-initialization of scope tables carrying relationship foreign keys | 3                    | Complete |
| **Total**                                     |                                                                                 | **3 + 1 regression** |          |
