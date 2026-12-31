/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'

/**
 * E2E Tests for the read-only guard on config-declared SQL views.
 *
 * Source story: docs/user-stories/as-developer/tables/views.md
 */

// ==========================================================================
// Read-only view guard — a declared view exists and rejects writes on BOTH engines, not just
// PostgreSQL.
// The guard is a trigger, and the two engines write triggers differently: PL/pgSQL on PostgreSQL,
// which SQLite cannot parse. `@spec` tests default to PostgreSQL while SQLite is the ZERO-CONFIG
// DEFAULT, so this spec is parameterised by dialect.
// STRING ids only, deliberately. A NUMERIC view id creates no SQL view at all —
// `generateTableViewStatements` emits `CREATE VIEW` only when `view.query || typeof view.id !==
// 'number'`. That is by design: numeric-id views are served by the records API through `?view=`, so
// they never reach this trigger.
// Asserting on effects, not on boot. A view that boots is not a view that exists. Each arm
// therefore checks the engine's own catalog, reads rows THROUGH the view to prove the definition is
// live and its filter applied, and then attempts all three writes to prove the guard actually
// guards. An engine that emitted no trigger at all would boot cleanly and read correctly, passing
// every assertion except the last three.
// ==========================================================================

const readOnlyViewApp = {
  name: 'read-only-view-app',
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const },
        { id: 2, name: 'status', type: 'single-line-text' as const },
      ],
      views: [
        {
          id: 'active-orders',
          name: 'Active orders',
          filters: { field: 'status', operator: 'equals', value: 'active' },
        },
      ],
      permissions: { read: 'all' } as const,
    },
  ],
}

/** The engine's own catalog — the only witness that a view really exists. */
const catalogQuery = (dialect: 'postgres' | 'sqlite'): string =>
  dialect === 'sqlite'
    ? "SELECT name FROM sqlite_master WHERE type = 'view' AND name = 'active-orders'"
    : "SELECT table_name AS name FROM information_schema.views WHERE table_name = 'active-orders'"

eachDialect('A config-declared view is read-only', (dialect) => {
  test(
    'APP-TABLES-VIEWS-013: a declared view exists, filters, and refuses writes on either engine',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN/WHEN: a table declaring a STRING-id view
      // THEN: the app starts at all.
      await startServerWithSchema(readOnlyViewApp, { databaseEngine: dialect })

      // AND: the view is really in the engine's catalog. Booting proves the DDL
      // did not throw; only the catalog proves the view was created.
      const catalog = await executeQuery(catalogQuery(dialect))
      expect(catalog.name).toBe('active-orders')

      await executeQuery(`
        INSERT INTO orders (reference, status) VALUES
        ('A', 'active'),
        ('B', 'archived')
      `)

      // AND: reading THROUGH the view applies the declared filter. This is the
      // assertion that distinguishes a live view definition from an empty shell
      // that merely exists under the right name.
      const visible = await executeQuery(`SELECT reference FROM "active-orders"`)
      expect(visible.reference).toBe('A')

      // AND: the view refuses all three writes. Without these the guard could be
      // omitted entirely and everything above would still pass — a view that is
      // silently writable is the failure this trigger exists to prevent.
      await expect(
        executeQuery(`INSERT INTO "active-orders" (reference, status) VALUES ('C', 'active')`)
      ).rejects.toThrow()
      await expect(executeQuery(`UPDATE "active-orders" SET reference = 'X'`)).rejects.toThrow()
      await expect(executeQuery(`DELETE FROM "active-orders"`)).rejects.toThrow()
    }
  )

  test(
    'APP-TABLES-VIEWS-READ-ONLY-REGRESSION: an operator relies on a declared view as a read-only window onto a table',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      await test.step('APP-TABLES-VIEWS-013: the app starts with a declared view on this engine', async () => {
        await startServerWithSchema(readOnlyViewApp, { databaseEngine: dialect })
        const catalog = await executeQuery(catalogQuery(dialect))
        expect(catalog.name).toBe('active-orders')
      })

      await test.step('APP-TABLES-VIEWS-013: the view shows the matching rows and hides the rest', async () => {
        await executeQuery(`
          INSERT INTO orders (reference, status) VALUES
          ('A', 'active'),
          ('B', 'archived')
        `)
        const visible = await executeQuery(`SELECT reference FROM "active-orders"`)
        expect(visible.reference).toBe('A')
      })

      await test.step('APP-TABLES-VIEWS-013: writing through the view is refused', async () => {
        await expect(
          executeQuery(`INSERT INTO "active-orders" (reference, status) VALUES ('C', 'active')`)
        ).rejects.toThrow()
        await expect(executeQuery(`UPDATE "active-orders" SET reference = 'X'`)).rejects.toThrow()
        await expect(executeQuery(`DELETE FROM "active-orders"`)).rejects.toThrow()
      })
    }
  )
})
