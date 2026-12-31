/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { measureHeavyPage } from './_load-measure'
import { loadShape } from './_load-run'
import { scalar } from './_load-truth'

/**
 * Load shape `load-console`: the operator console over large system tables:
 * an activity log of as many entries as the size (written straight into the
 * log, as months of edits would), and the console's records page over the
 * large project table. Report-only.
 */

/** The SQL that fills the activity log with `n` synthetic edits. */
const activitySeed = (dialect: 'sqlite' | 'postgres', n: number): string =>
  dialect === 'postgres'
    ? `INSERT INTO system.activity_logs (created_at, action, table_name, record_id, changes)
       SELECT now() - (g || ' minutes')::interval, 'update', 'projects', (1 + g % 1000)::text,
              jsonb_build_object('before', jsonb_build_object('status', 'draft'), 'after', jsonb_build_object('status', 'active'))
       FROM generate_series(1, ${n}) AS g`
    : `WITH RECURSIVE g(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM g WHERE i < ${n})
       INSERT INTO system_activity_logs (id, created_at, action, table_name, record_id, changes)
       SELECT lower(hex(randomblob(16))), (unixepoch() - i * 60) * 1000, 'update', 'projects', CAST(1 + i % 1000 AS TEXT),
              '{"before":{"status":"draft"},"after":{"status":"active"}}'
       FROM g`

/**
 * 1 when the search answer holds `title` in a result, 0 when not. The answer
 * echoes the query back, so a plain `includes` on the body always finds it.
 */
const foundIn = (body: string, title: string): number => {
  try {
    const { query: _echo, ...results } = JSON.parse(body) as Record<string, unknown>
    return JSON.stringify(results).includes(title) ? 1 : 0
  } catch {
    return 0
  }
}

loadShape(
  'load-console',
  { writeAutomations: true },
  async ({ fixtures, record, scale, dialect, api, measure }) => {
    const { page, createAuthenticatedAdmin, executeQuery } = fixtures
    const started = performance.now()
    try {
      await executeQuery(activitySeed(dialect, scale))
      record('boot', 'activity-seed-ms', Math.round(performance.now() - started), 'ms')
    } catch (error) {
      record('boot', 'activity-seed-error', 1)
      console.log(`perf console seed: ${String(error).slice(0, 400)}`)
    }
    await createAuthenticatedAdmin()
    // 100 request writes, so the run history holds 100 runs. A setup that
    // fails or times out is recorded, and the console is measured anyway.
    await measure('setup-batch-100', () =>
      api.post('/api/tables/requests/records/batch', {
        data: {
          records: Array.from({ length: 100 }, (_, i) => ({
            fields: { title: `Console run ${i + 1}`, project: 1, status: 'todo', hours: 1 },
          })),
        },
      })
    )
    await page.waitForTimeout(3000)
    await measureHeavyPage(page, '/_admin', 'console-overview', record)
    await measureHeavyPage(page, '/_admin/audit-log', 'console-audit-log', record)
    await measureHeavyPage(page, '/_admin/runs', 'console-runs', record)
    await measureHeavyPage(page, '/_admin/records/projects', 'console-records-projects', record)
    await measureHeavyPage(page, '/_admin/records/projects/1', 'console-record-projects-1', record)
    await measureHeavyPage(page, '/_admin/records/request_lines', 'console-records-lines', record)
    await measure('api-admin-audit-log', () => api.get('/api/admin/audit-log'))
    // The console's search, for a request near the start of the table and one near its end.
    const nameOf = async (id: number): Promise<string> => {
      const result = (await executeQuery(`SELECT title AS n FROM requests WHERE id = ${id}`)) as {
        n?: unknown
        rows?: { n?: unknown }[]
      }
      return String(result.n ?? result.rows?.[0]?.n ?? '')
    }
    for (const [where, id] of [
      ['early-row', 10],
      ['late-row', Math.max(11, scale - 5)],
    ] as const) {
      const title = await nameOf(id)
      const response = await measure(`api-admin-search-${where}`, () =>
        api.get(`/api/admin/search?q=${encodeURIComponent(title)}`)
      )
      const body = response === undefined ? '' : await response.text().catch(() => '')
      record(`api-admin-search-${where}`, 'found', foundIn(body, title))
      await measure(
        `api-admin-search-${where}`,
        () => api.get(`/api/admin/search?q=${encodeURIComponent(title)}`),
        '-repeat'
      )
    }
    record(
      'console',
      'requests-in-table',
      await scalar(executeQuery, 'SELECT COUNT(*) AS n FROM requests')
    )
  }
)
