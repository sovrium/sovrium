/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'

/**
 * E2E Tests for the dialect gate on `views[].materialized`.
 *
 * Source story: docs/user-stories/as-developer/tables/views.md
 */

// ==========================================================================
// `materialized: true` boots on the default engine
//
// `materialized` is a documented option (`domain/models/app/tables/views/
// index.ts`), and SQLite has no MATERIALIZED VIEW, so the engine creates a
// plain view there.
//
// ## Why this spec is parameterised by dialect
//
// The E2E default is Postgres, where `MATERIALIZED VIEW` is valid. SQLite is
// the ZERO-CONFIG DEFAULT (the engine a self-hoster gets when they set no
// DATABASE_URL), so the SQLite arm is the one under test and the Postgres arm
// is the positive control: an engine that stopped emitting MATERIALIZED
// everywhere would pass the SQLite arm and fail the Postgres one.
//
// ## The contract being pinned
//
// SQLite degrades to a plain `CREATE VIEW` — the same defensive posture the
// DROP path already takes, and the only option that keeps a documented config
// key working on the default engine.
//
// A config that validates also boots: `sovrium validate` accepting it and the
// start refusing it is what this spec forbids.
//
// ## Asserting on effects, not on boot
//
// Booting is necessary but nowhere near sufficient — an implementation that
// silently skipped the view entirely would boot cleanly and pass a boot-only
// assertion while leaving the operator with no view at all. Each arm therefore
// interrogates the ENGINE'S OWN CATALOG for the object, and then reads through
// it to prove the definition is live.
//
// Row CONTENT is deliberately not compared across dialects. A Postgres
// materialized view is populated at CREATE time and does not track later
// writes until `REFRESH`, while a SQLite plain view does — so an equal-rows
// assertion would fail on Postgres for a reason that has nothing to do with
// this contract. The catalog + readability pair is the part that is genuinely
// common to both engines.
// ==========================================================================

const MATVIEW_ID = 'active-orders-mv'

const materializedViewApp = {
  name: 'materialized-view-app',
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
          id: MATVIEW_ID,
          name: 'Active orders (materialized)',
          materialized: true,
          filters: { field: 'status', operator: 'equals', value: 'active' },
        },
      ],
      permissions: { read: 'all' } as const,
    },
  ],
}

/**
 * The engine's own catalog — the only witness that the view really exists.
 *
 * Postgres looks in `pg_matviews`, NOT `information_schema.views`: a
 * materialized view is absent from the latter, so querying it would make the
 * Postgres arm fail even on a correct implementation. SQLite looks for a
 * plain view, which is the degraded form this spec pins.
 */
const catalogQuery = (dialect: 'postgres' | 'sqlite'): string =>
  dialect === 'sqlite'
    ? `SELECT name FROM sqlite_master WHERE type = 'view' AND name = '${MATVIEW_ID}'`
    : `SELECT matviewname AS name FROM pg_matviews WHERE matviewname = '${MATVIEW_ID}'`

eachDialect('A materialized view declaration is honoured on every engine', (dialect) => {
  test(
    'APP-TABLES-VIEWS-016: a table declaring `materialized: true` starts and serves its view on either engine',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN/WHEN: a table declaring a materialized view.
      //
      // THEN: the app starts at all. SQLite cannot parse `CREATE MATERIALIZED VIEW`, so an engine
      // emitting it there would abort schema init and never bind a port.
      await startServerWithSchema(materializedViewApp, { databaseEngine: dialect })

      // THEN: a write against the base table succeeds — the schema really
      // initialised rather than half-applying and leaving the table missing.
      await executeQuery(
        `INSERT INTO orders (reference, status) VALUES ('ORD-1', 'active'), ('ORD-2', 'cancelled')`
      )

      // THEN: the engine's own catalog holds the view object. This is the
      // assertion that a "just stop emitting the view on SQLite" non-fix
      // fails: that implementation boots fine and returns zero rows here.
      const catalog = await executeQuery(catalogQuery(dialect))
      expect(catalog.rowCount).toBe(1)
      expect(catalog.rows[0]?.['name']).toBe(MATVIEW_ID)

      // THEN: the view is READABLE — the definition is live, not a catalog
      // entry pointing at an unparseable body. The SELECT is itself that
      // oracle: a view whose body the engine cannot parse rejects here rather
      // than returning a row count, so no assertion on this line could add
      // anything. The real count is pinned exactly, per-dialect, immediately below.
      //
      // Row content is asserted per-dialect rather than here, because Postgres
      // populates a materialized view at CREATE time (before the INSERT above)
      // while SQLite's plain view tracks the base table live.
      const readBack = await executeQuery(`SELECT reference FROM "${MATVIEW_ID}"`)

      if (dialect === 'sqlite') {
        // SQLite: a plain view over the base table, so the filter applies to
        // rows written after boot. Exactly one of the two rows is 'active' —
        // proving the FILTER survived the degradation and the view is not a
        // bare `SELECT *`.
        expect(readBack.rowCount).toBe(1)
        expect(readBack.rows[0]?.['reference']).toBe('ORD-1')
      } else {
        // Postgres: materialization is real, so the view still holds its
        // CREATE-time snapshot (empty — the INSERT came after boot) until it
        // is refreshed. Refreshing must then surface exactly the filtered row.
        expect(readBack.rowCount).toBe(0)
        await executeQuery(`REFRESH MATERIALIZED VIEW "${MATVIEW_ID}"`)
        const refreshed = await executeQuery(`SELECT reference FROM "${MATVIEW_ID}"`)
        expect(refreshed.rowCount).toBe(1)
        expect(refreshed.rows[0]?.['reference']).toBe('ORD-1')
      }
    }
  )

  test(
    'APP-TABLES-VIEWS-MATERIALIZED-REGRESSION: an operator declares a materialized view and the app serves it on the engine they actually run',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      await test.step('APP-TABLES-VIEWS-016: the declared materialized view boots, exists in the catalog and filters', async () => {
        await startServerWithSchema(materializedViewApp, { databaseEngine: dialect })

        await executeQuery(
          `INSERT INTO orders (reference, status) VALUES ('ORD-1', 'active'), ('ORD-2', 'cancelled')`
        )

        const catalog = await executeQuery(catalogQuery(dialect))
        expect(catalog.rowCount).toBe(1)
        expect(catalog.rows[0]?.['name']).toBe(MATVIEW_ID)

        if (dialect === 'postgres') {
          await executeQuery(`REFRESH MATERIALIZED VIEW "${MATVIEW_ID}"`)
        }
        const rows = await executeQuery(`SELECT reference FROM "${MATVIEW_ID}"`)
        expect(rows.rowCount).toBe(1)
        expect(rows.rows[0]?.['reference']).toBe('ORD-1')
      })
    }
  )
})
