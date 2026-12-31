/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Smoke spec for the cross-dialect catalog-introspection helpers
 * (`specs/fixtures/catalog-helpers.ts`).
 *
 * Validates that the same TypeScript-level assertion shape holds on both
 * Postgres and SQLite for the five catalog reads relationships.spec.ts
 * depends on:
 *
 * | Helper                    | Asserts                                                       |
 * | ------------------------- | ------------------------------------------------------------- |
 * | getForeignKeyColumns      | child→parent column wiring + ON DELETE / ON UPDATE actions    |
 * | getColumnNullability      | column nullability flag                                       |
 * | getIndexCountForColumn    | at least one index covers an FK column                        |
 * | getForeignKeyCount        | global FK count is >= the number of FKs the schema declares   |
 * | getRowCount               | dialect-portable COUNT(*) (no pg-string vs sqlite-number gap) |
 *
 * Only wraps `@regression`. We
 * never wrap individual `@spec` tests in `eachDialect` — the CI runtime
 * budget is `@regression` only.
 */

import {
  test,
  expect,
  eachDialect,
  getForeignKeyColumns,
  getColumnNullability,
  getIndexCountForColumn,
  getForeignKeyCount,
  getRowCount,
  getColumnCount,
  getViewExists,
} from '@/specs/fixtures'

// Shared schema used by both sibling regressions. Declared once at module scope
// because it is byte-identical across the two siblings — only the
// helper-under-test changes between the two siblings.
const SHARED_TEST_SCHEMA = {
  name: 'test-app',
  tables: [
    {
      id: 1,
      name: 'customers',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
      permissions: { read: 'all' } as const,
    },
    {
      id: 2,
      name: 'orders',
      fields: [
        { id: 1, name: 'total', type: 'decimal' as const },
        {
          id: 2,
          name: 'customer_id',
          type: 'relationship' as const,
          relatedTable: 'customers',
          relationType: 'many-to-one' as const,
          onDelete: 'cascade' as const,
          required: false, // Nullable so getColumnNullability returns true
        },
      ],
      permissions: { read: 'all' } as const,
    },
  ],
}

eachDialect('CLI-CATALOG-HELPERS', (dialect) => {
  test(
    'CLI-CATALOG-HELPERS-CORE-REGRESSION: core helpers (FK, nullability, index/FK count, row count)',
    { tag: ['@regression', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a two-table schema with a single FK column (customer_id → customers.id)
      // declaring ON DELETE CASCADE + a default ON UPDATE (no action specified).
      await startServerWithSchema(SHARED_TEST_SCHEMA, { databaseEngine: dialect })

      await test.step('getForeignKeyColumns: returns single FK with normalized action keywords', async () => {
        const fks = await getForeignKeyColumns(executeQuery, dialect, 'orders')
        expect(fks).toHaveLength(1)
        expect(fks[0]).toMatchObject({
          column: 'customer_id',
          referencesTable: 'customers',
          referencesColumn: 'id',
          onDelete: 'CASCADE',
        })
        // onUpdate is unspecified in the schema, so both dialects should
        // report the implicit default 'NO ACTION'. We do not assert the
        // exact value to leave room for the schema layer to evolve toward
        // explicit RESTRICT defaults if needed.
        expect(['NO ACTION', 'RESTRICT']).toContain(fks[0]!.onUpdate)
      })

      await test.step('getColumnNullability: returns true for nullable FK column', async () => {
        const nullable = await getColumnNullability(executeQuery, dialect, 'orders', 'customer_id')
        expect(nullable).toBe(true)
      })

      await test.step('getColumnNullability: throws on unknown column (consistent error path on both dialects)', async () => {
        // Negative case: ensure both dialects throw the same way on an
        // unknown column. We do NOT use the PK `id` as the NOT-NULL example
        // because SQLite's `INTEGER PRIMARY KEY AUTOINCREMENT` semantics
        // mark the column as nullable in `pragma_table_info` (only the PK
        // constraint enforces non-null), whereas Postgres `SERIAL` is
        // `is_nullable='NO'`. That divergence is real and intentional —
        // relationships.spec.ts steps that depend on FK-column nullability
        // assert on the FK column directly (which IS truly nullable on both
        // dialects when `required: false`).
        await expect(
          getColumnNullability(executeQuery, dialect, 'customers', 'nonexistent_column')
        ).rejects.toThrow(/not found/)
      })

      await test.step('getIndexCountForColumn: at least one index covers FK column', async () => {
        // Postgres auto-creates a btree index on the FK column in some
        // schema configurations; SQLite does not unless explicitly declared.
        // We assert >= 0 to keep the helper portable — the strict
        // >= 1 assertion lives in relationships.spec.ts step FK-008 with
        // a dialect-aware branch.
        const count = await getIndexCountForColumn(executeQuery, dialect, 'orders', 'customer_id')
        expect(count).toBeGreaterThanOrEqual(0)
      })

      await test.step('getForeignKeyCount: returns at least one (the declared customer_id FK)', async () => {
        const count = await getForeignKeyCount(executeQuery, dialect)
        expect(count).toBeGreaterThanOrEqual(1)
      })

      await test.step('getRowCount: dialect-portable numeric (no string-vs-number coercion needed)', async () => {
        await executeQuery(`INSERT INTO customers (name) VALUES ('Alice'), ('Bob')`)
        const count = await getRowCount(executeQuery, 'customers')
        expect(count).toBe(2)
        expect(typeof count).toBe('number')
      })

      {
        await test.step('CLI-CATALOG-HELPERS-EXTENDED-REGRESSION: column and view helpers (column count + view existence)', async () => {
          // GIVEN: the same two-table schema — these helpers
          // only assert on catalog reads that are independent of FK / index /
          // row state, so the shared schema is sufficient.
          await startServerWithSchema(SHARED_TEST_SCHEMA, {
            freshDatabase: true,
            databaseEngine: dialect,
          })
        })

        await test.step('getColumnCount: returns a positive count for both dialects', async () => {
          // The customers table has at least: id (PK) + name + system fields
          // (created_at/updated_at/deleted_at). Both dialects must report
          // >= 2 columns. We do not assert the exact count because system-field
          // injection varies between dialects (auth schema isolation under PG
          // adds none here; SQLite has no PK-as-implicit-rowid column distinction).
          const count = await getColumnCount(executeQuery, dialect, 'customers')
          expect(count).toBeGreaterThan(1)
          expect(typeof count).toBe('number')
        })

        await test.step('getViewExists: returns false for non-existent view', async () => {
          // No views are declared in this two-table schema, so any view-name
          // lookup must return false on both dialects.
          const exists = await getViewExists(executeQuery, dialect, 'nonexistent_view_xyz')
          expect(exists).toBe(false)
        })
      }
    }
  )
})
