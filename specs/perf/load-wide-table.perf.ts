/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  analyzeTables,
  catchActiveStatements,
  explainTargets,
  type ExplainTarget,
} from './_load-explain'
import { LOAD_SERVER_ENV, measureHeavyPage, waitForQuietServer } from './_load-measure'
import { loadShape } from './_load-run'
import { workspaceApp } from './shapes/load-workspace'

/**
 * Load shape `load-wide-table`: a 59-field project table (links, lookups two
 * hops deep, rollups, counts, formulas) listed in a 14-column grid, plain,
 * through a filtered-and-sorted view, and through a grouped view with totals;
 * plus the same reads through the records API. Report-only. It runs at 1,000,
 * 10,000 and 100,000 rows unless `SOVRIUM_PERF_LOAD_SCALES` names the sizes:
 * the list read on stored rows is what the largest size shows.
 *
 * Diagnosis, after the measured reads: the one-row list read with a stored
 * field only, a lookup only, a rollup only and a formula only (which computed
 * field costs), a restart on a quiet server with the first reads after it
 * timed, and the plans of the list and count statements, before and (on
 * PostgreSQL) after `ANALYZE`. Since `loadShape` analyses PostgreSQL after the
 * seed (`settleStatistics`), the two passes compare a fresh `ANALYZE` with the
 * one taken before measuring: equal plans are the expected result, and a
 * difference means the measured reads moved the statistics.
 */
/** 100,000 rows: the size at which the cost of a list read over the view shows. */
const WIDE_TABLE_SCALES: readonly number[] = [1000, 10_000, 100_000]

loadShape(
  'load-wide-table',
  {},
  async ({ fixtures, record, dialect, scale, api, measure }) => {
    const { page, createAuthenticatedAdmin, startServerWithSchema, executeQuery } = fixtures
    await createAuthenticatedAdmin()
    await measureHeavyPage(page, '/projects', 'projects-list', record)
    await measureHeavyPage(page, '/projects-late', 'projects-view-filtered-sorted', record)
    await measureHeavyPage(page, '/projects-grouped', 'projects-view-grouped', record)
    await measure('api-list-100', () => api.get('/api/tables/projects/records?limit=100'))
    await measure('api-sorted-on-rollup', () =>
      api.get('/api/tables/projects/records?limit=100&sort=total_hours:desc')
    )
    await measure('api-filtered-on-lookup', () =>
      api.get(
        `/api/tables/projects/records?limit=100&filter=${encodeURIComponent(
          JSON.stringify({ and: [{ field: 'company_tier', operator: 'equals', value: 'gold' }] })
        )}`
      )
    )
    await measure('api-sorted-on-formula', () =>
      api.get('/api/tables/projects/records?limit=100&sort=burn_percent:desc')
    )
    // A list read of one row, and of one row of a table with no computed field:
    // what a list costs beyond its rows (the total it counts). On PostgreSQL the
    // statements it sends are caught in flight.
    const label = `load-wide-table-${dialect}-${scale}`
    await measure('api-list-1', () => {
      const call = api.get('/api/tables/projects/records?limit=1')
      if (dialect === 'postgres')
        void catchActiveStatements(executeQuery, label, 'api-list-1', call)
      return call
    })
    await measure('api-list-1-plain-table', () => api.get('/api/tables/regions/records?limit=1'))
    // Which computed field a one-row list pays for: one field of each kind.
    for (const [kind, field] of [
      ['stored', 'name'],
      ['lookup', 'company_name'],
      ['rollup', 'total_hours'],
      ['formula', 'burn_percent'],
    ] as const) {
      await measure(`api-list-1-only-${kind}`, () =>
        api.get(`/api/tables/projects/records?limit=1&fields=${field}`)
      )
    }
    // One record, from a table read through its computed view and from one without.
    await measure('api-record-wide', () => api.get('/api/tables/projects/records/1'))
    await measure('api-record-plain-table', () => api.get('/api/tables/regions/records/1'))

    // A restart on the database it already holds, rows included, from a quiet
    // server: the time is the outgoing server's stop plus the new one's boot.
    await waitForQuietServer(page, record, 'restart-with-data')
    const started = performance.now()
    try {
      await startServerWithSchema(workspaceApp({}), {
        databaseEngine: dialect,
        stopPreviousFirst: true,
        env: LOAD_SERVER_ENV,
        serverStartMaxAttempts: 3000,
      })
      record('restart-with-data', 'boot-ms', Math.round(performance.now() - started), 'ms')
      // The first answers after it: a trivial one, then a one-row read of each kind of table.
      const firstHealth = performance.now()
      await api.get('/api/health')
      record(
        'restart-with-data',
        'first-health-ms',
        Math.round(performance.now() - firstHealth),
        'ms'
      )
      await measure('after-restart-list-1-plain-table', () =>
        api.get('/api/tables/regions/records?limit=1')
      )
      await measure('after-restart-list-1', () => api.get('/api/tables/projects/records?limit=1'))
    } catch (error) {
      record('restart-with-data', 'boot-error', 1)
      record('restart-with-data', 'boot-ms', Math.round(performance.now() - started), 'ms')
      console.log(`perf restart: ${String(error).slice(0, 400)}`)
    }

    // The plans, on the shape's own database, after everything above.
    const live = 'WHERE deleted_at IS NULL'
    const targets: readonly ExplainTarget[] = [
      { name: 'projects-list-1', sql: `SELECT * FROM projects ${live} ORDER BY id LIMIT 1` },
      { name: 'projects-list-100', sql: `SELECT * FROM projects ${live} ORDER BY id LIMIT 100` },
      { name: 'projects-count-view', sql: `SELECT COUNT(*) AS n FROM projects ${live}` },
      { name: 'projects-count-base', sql: `SELECT COUNT(*) AS n FROM projects_base ${live}` },
      {
        name: 'projects-group-status',
        sql: `SELECT status, COUNT(*) AS n, SUM(budget) AS b FROM projects ${live} GROUP BY status`,
      },
      {
        name: 'projects-sorted-rollup-100',
        sql: `SELECT * FROM projects ${live} ORDER BY total_hours DESC LIMIT 100`,
      },
      { name: 'projects-by-id', sql: 'SELECT * FROM projects WHERE id = 1' },
      // Experiments: the same answers, written so the computed columns are
      // evaluated only for the rows returned (or not at all).
      {
        name: 'exp-list-100-ids-first',
        sql: `SELECT * FROM projects WHERE id IN (SELECT id FROM projects_base ${live} ORDER BY id LIMIT 100) ORDER BY id`,
      },
      {
        name: 'exp-list-100-jit-off',
        sql: `SELECT * FROM projects ${live} ORDER BY id LIMIT 100`,
        setup: 'SET LOCAL jit = off',
        dialects: ['postgres'],
      },
      {
        name: 'exp-grouped-first-seen-view',
        sql: `SELECT status, COUNT(*) AS n, SUM(budget) AS b, MIN(rn) AS f FROM (SELECT *, ROW_NUMBER() OVER (ORDER BY id) AS rn FROM projects ${live}) g GROUP BY status ORDER BY f`,
      },
      {
        name: 'exp-grouped-first-seen-narrow',
        sql: `SELECT status, COUNT(*) AS n, SUM(budget) AS b, MIN(rn) AS f FROM (SELECT status, budget, ROW_NUMBER() OVER (ORDER BY id) AS rn FROM projects ${live}) g GROUP BY status ORDER BY f`,
      },
      {
        name: 'exp-sorted-rollup-preaggregated',
        sql: `SELECT b.id, t.h FROM projects_base b LEFT JOIN (SELECT project, SUM(hours) AS h FROM time_entries ${live} GROUP BY project) t ON t.project = b.id WHERE b.deleted_at IS NULL ORDER BY t.h DESC LIMIT 100`,
      },
    ]
    await explainTargets({ query: executeQuery, dialect, label, targets, record })
    if (dialect === 'postgres') {
      await analyzeTables(
        executeQuery,
        [
          'projects_base',
          'companies_base',
          'companies',
          'regions',
          'time_entries',
          'requests_base',
        ],
        record
      )
      await explainTargets({
        query: executeQuery,
        dialect,
        label,
        targets,
        record,
        phase: 'after-analyze',
      })
    }
  },
  { scales: WIDE_TABLE_SCALES }
)
