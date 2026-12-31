# Cross-Dialect Catalog Helpers — test-fixture parity for catalog introspection

> **Feature Area**: Infrastructure — test fixtures supporting cross-dialect `@regression` specs
> **Source module**: [`specs/fixtures/catalog-helpers.ts`](../../../../specs/fixtures/catalog-helpers.ts)
> **Companion**: [`specs/fixtures/dialect-parameterize.ts`](../../../../specs/fixtures/dialect-parameterize.ts)
> **Audit**: [`docs/architecture/testing-strategy/sqlite-parameterization-coverage.md`](../../../architecture/testing-strategy/sqlite-parameterization-coverage.md)

## US-INFRASTRUCTURE-CROSS-DIALECT-CATALOG-HELPERS: Cross-dialect catalog-introspection fixture

**As a** developer writing `@regression` E2E specs that need to assert schema-level
behavior (foreign keys, indexes, nullability) on dynamic tables provisioned by
`startServerWithSchema`,
**I want to** introspect the active database's catalog through a single dialect-
agnostic TypeScript surface,
**so that** the same `test.step` body can run unchanged against both Postgres
(`pg_constraint`, `information_schema`) and SQLite (`PRAGMA foreign_key_list`,
`PRAGMA table_info`), so a dialect-specific
bug fails CI on both engines.

### Overview

[`eachDialect`](../../../../specs/fixtures/dialect-parameterize.ts)
spawns two sibling `test.describe` blocks per `@regression` spec, one per
dialect. The fixture threads the `databaseEngine` option into
`startServerWithSchema`, so the same spec body runs against both engines.

That helper unblocks specs whose assertions are pure SQL DDL/DML against
dynamic tables (`INSERT`, `SELECT`, `UPDATE`, `DELETE`). It does **not**
unblock specs whose assertions read the catalog — those use Postgres-only
SQL surfaces that have no direct SQLite analog.

Concretely, [`specs/tables/relationships/foreign-key-constraints-and-schema-init.spec.ts`](../../../../specs/tables/relationships/foreign-key-constraints-and-schema-init.spec.ts)
makes six catalog reads scattered across nine `test.step` blocks:

| Read                               | Postgres source                              | SQLite source                             |
| ---------------------------------- | -------------------------------------------- | ----------------------------------------- |
| FK existence + child→parent wiring | `pg_constraint` + `information_schema.*`     | `pragma_foreign_key_list(t)`              |
| ON DELETE / ON UPDATE action codes | `information_schema.referential_constraints` | `pragma_foreign_key_list(t)` text         |
| Column nullability                 | `information_schema.columns.is_nullable`     | `pragma_table_info(t).notnull`            |
| Index coverage of a column         | `pg_indexes.indexdef LIKE`                   | `pragma_index_list` + `pragma_index_info` |
| Global FK count (sanity check)     | `information_schema.referential_constraints` | sum of `pragma_foreign_key_list` × T      |
| Row count                          | `COUNT(*)` (pg returns string)               | `COUNT(*)` (native number)                |

This user story covers the test-fixture infrastructure that abstracts those
six reads behind five dialect-agnostic helper functions, so any
`@regression` spec asserting on catalog state can drop the
[postgres-only] classification and gain SQLite coverage with no spec-body
changes beyond replacing raw SQL with helper calls.

### Acceptance Criteria

The catalog-helpers fixture is asserted by two `@regression` tests — split into the six core helpers and the two extended helpers. Each runs under both Postgres and SQLite via the `eachDialect` wrapper.

| Spec ID                                 | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Status |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-CATALOG-HELPERS-CORE-REGRESSION     | The core helpers return matching shapes on Postgres and SQLite: (1) `getForeignKeyColumns(table)` returns one row per declared FK with `{ column, referencesTable, referencesColumn, onDelete, onUpdate }`, action keywords normalized to SQL-standard English; (2) `getColumnNullability(table, column)` returns a boolean matching the declared field shape (`required: false` ⇒ `true`); (3) `getColumnNullability` throws `/not found/` on unknown columns, the same error path on both dialects; (4) `getIndexCountForColumn(table, column)` returns a numeric count `>= 0` (strict `>= 1` lives in `relationships/foreign-key-constraints-and-schema-init.spec.ts` FK-008 with a dialect-aware branch); (5) `getForeignKeyCount()` returns the global FK count `>= number of declared FKs`, which sanity-checks that FK introspection sees every constraint the schema layer emitted; (6) `getRowCount(table)` returns a native `number` (not a Postgres string), the dialect-portable `COUNT(*)` coercion. | ✅     |
| CLI-CATALOG-HELPERS-EXTENDED-REGRESSION | The later-added helpers return matching shapes on Postgres and SQLite: (7) `getColumnCount(table)` returns a positive number, normalizing SQLite's `pragma_table_info` row count against Postgres `information_schema.columns`; (8) `getViewExists(viewName)` returns `false` for a non-existent view, normalizing `sqlite_master.type='view'` vs `information_schema.views`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | [ ]    |

### E2E Spec File

- `specs/infrastructure/cross-dialect-catalog-helpers.spec.ts`

### Implementation References

- **Fixture module**: [`specs/fixtures/catalog-helpers.ts`](../../../../specs/fixtures/catalog-helpers.ts)
- **Barrel exports**: [`specs/fixtures/index.ts`](../../../../specs/fixtures/index.ts) + parent [`specs/fixtures.ts`](../../../../specs/fixtures.ts)
- **Action-keyword normalization**: `normalizeFkAction` (single function for both dialects — `information_schema.referential_constraints.delete_rule` and SQLite `pragma_foreign_key_list.on_delete` both return the SQL-standard English keyword)
- **Companion `eachDialect`**: [`specs/fixtures/dialect-parameterize.ts`](../../../../specs/fixtures/dialect-parameterize.ts) (wraps each `@regression` test in two sibling describes)

### Intentionally Out of Scope

- **Deferred constraints** — Postgres `DEFERRABLE INITIALLY DEFERRED` has no SQLite analog; specs asserting deferred FK semantics remain `[postgres-only]`.
- **Composite FK column-pairing semantics** — `information_schema.constraint_column_usage` orders by constraint declaration; `pragma_foreign_key_list` orders by `seq`. The two are equivalent for the common case but diverge for FKs spanning the same column pair in different orders. The helper does not reconcile them; consumers of multi-column FK introspection should write dialect-aware branches.
- **`pg_constraint.confdeltype` single-char codes** — `information_schema.referential_constraints` exposes the full English keyword, eliminating the need to map from `'c' / 'r' / 'n' / 'a' / 'd'`.

---

## Coverage Summary

| User Story                                      | Title                                       | Spec Count                                                                          | Status   |
| ----------------------------------------------- | ------------------------------------------- | ----------------------------------------------------------------------------------- | -------- |
| US-INFRASTRUCTURE-CROSS-DIALECT-CATALOG-HELPERS | Cross-dialect catalog-introspection fixture | 2 @regression siblings (the core and the later-added helpers; satisfy 1 base AC ID) | Complete |
| **Total**                                       |                                             | **2 @regression**                                                                   |          |
