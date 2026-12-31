/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { LOAD_TIMEOUT_MS, measureApiCall } from './_load-measure'
import { loadShape } from './_load-run'
import { scalar } from './_load-truth'
import { startNetworkLog, waitForQuiet, countRequests } from './_perf-measure'
import type { PerfRecord } from './_perf-record'
import type { APIResponse, Page } from '@playwright/test'

/**
 * Load shape `load-writes`: writes on the request table while a reader has
 * the dashboard open. Each request write is followed by a record automation
 * that writes a change-log row, the activity log, and every figure on the
 * open page that reads the table. Measured: the write's statements, rows and
 * receipt size, and what the open page read again afterwards. Report-only.
 */

/** Run `write` while the dashboard is open; record the write and the page's refresh. */
const writeWithOpenPage = async (
  page: Page,
  scenario: string,
  write: () => Promise<APIResponse>,
  record: PerfRecord
): Promise<void> => {
  const log = startNetworkLog(page)
  // From a quiet server, with the server's own time and a health probe while it runs.
  await measureApiCall(scenario, write, record, { page })
  await waitForQuiet(page, log, 0, LOAD_TIMEOUT_MS).catch(() => undefined)
  // Wait a little longer: a refresh arrives over the page connection, after the write.
  await page.waitForTimeout(1500)
  await waitForQuiet(page, log, 0, LOAD_TIMEOUT_MS).catch(() => undefined)
  const counts = countRequests(
    log.entries.filter((entry) => entry.method === 'GET' || entry.path === '/api/reads')
  )
  record(scenario, 'open-page-document-loads', counts.documents)
  record(
    scenario,
    'open-page-reads-after-write',
    log.entries.filter(
      (e) => e.path === '/api/reads' || e.kind === 'records' || e.kind === 'aggregate'
    ).length
  )
  record(
    scenario,
    'open-page-sql-after-write',
    log.entries
      .filter((e) => e.method === 'GET' || e.path === '/api/reads')
      .reduce((sum, e) => sum + (e.dbQueries ?? 0), 0)
  )
  record.requests(scenario, log)
  log.stop()
}

loadShape(
  'load-writes',
  { writeAutomations: true },
  async ({ fixtures, record, scale, dialect, api }) => {
    const { page, createAuthenticatedAdmin, executeQuery } = fixtures
    await createAuthenticatedAdmin()
    await page.goto('/dashboard', { waitUntil: 'load', timeout: LOAD_TIMEOUT_MS })
    const fields = (i: number) => ({
      title: `Load write ${i}`,
      project: 1 + (i % scale),
      status: 'todo',
      hours: 3,
    })

    await writeWithOpenPage(
      page,
      'create-one',
      () => api.post('/api/tables/requests/records', { data: { fields: fields(0) } }),
      record
    )
    await writeWithOpenPage(
      page,
      'update-one',
      () =>
        api.patch('/api/tables/requests/records/1', {
          data: { fields: { hours: 7, status: 'doing' } },
        }),
      record
    )
    await writeWithOpenPage(
      page,
      'create-batch-100',
      () =>
        api.post('/api/tables/requests/records/batch', {
          data: { records: Array.from({ length: 100 }, (_, i) => ({ fields: fields(i + 1) })) },
        }),
      record
    )
    await writeWithOpenPage(
      page,
      'update-batch-100',
      () =>
        api.patch('/api/tables/requests/records/batch', {
          data: {
            records: Array.from({ length: 100 }, (_, i) => ({
              id: String(i + 2),
              fields: { hours: 9 },
            })),
          },
        }),
      record
    )
    // A write on the table the dashboard's rollups read through (time entries feed project totals).
    await writeWithOpenPage(
      page,
      'create-entry-under-rollup',
      () =>
        api.post('/api/tables/time_entries/records', {
          data: { fields: { project: 1, hours: 2, cost: 180, billable: 'yes' } },
        }),
      record
    )

    // The same single create on a table no automation watches and no view computes.
    await writeWithOpenPage(
      page,
      'create-one-plain-table',
      () => api.post('/api/tables/regions/records', { data: { fields: { name: 'New region' } } }),
      record
    )
    // An update of one field on the 59-field table, and what the activity log kept of it.
    await writeWithOpenPage(
      page,
      'update-one-wide-row',
      () => api.patch('/api/tables/projects/records/2', { data: { fields: { status: 'paused' } } }),
      record
    )
    const logTable = dialect === 'postgres' ? 'system.activity_logs' : 'system_activity_logs'
    const changes = dialect === 'postgres' ? 'changes::text' : 'changes'
    for (const table of ['projects', 'requests', 'regions']) {
      record(
        'activity-log',
        `${table}-entries`,
        await scalar(
          executeQuery,
          `SELECT COUNT(*) AS n FROM ${logTable} WHERE table_name = '${table}'`
        )
      )
      record(
        'activity-log',
        `${table}-avg-bytes-per-entry`,
        Math.round(
          await scalar(
            executeQuery,
            `SELECT COALESCE(AVG(LENGTH(${changes})), 0) AS n FROM ${logTable} WHERE table_name = '${table}'`
          )
        ),
        'bytes'
      )
    }

    // 202 request writes should give 202 automation runs and change-log rows.
    const started = Date.now()
    let logged = 0
    while (Date.now() - started < 120_000) {
      const row = (await executeQuery('SELECT COUNT(*) AS n FROM change_log')) as {
        n?: number | string
      }
      logged = Number(row.n ?? 0)
      if (logged >= 202) break
      await page.waitForTimeout(500)
    }
    record('automations', 'change-log-rows', logged)
    record('automations', 'drain-ms', Date.now() - started, 'ms')
  }
)
