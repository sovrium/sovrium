/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { quantile } from './_perf-measure'
import { perfDialects, perfMode, perfRecorder } from './_perf-record'
import {
  measurePageLoad,
  measureReturnVisits,
  measureTtfb,
  timeReturnVisits,
  type ReturnVisit,
} from './_perf-scenarios'
import {
  CRM_CARRIED_PAGES,
  CRM_NAV_PAGES,
  NOOP_CODE_AUTOMATION,
  READ_MODEL_AUTOMATION,
  crmReadModelApp,
  crmReadModelSeed,
} from './shapes/crm-readmodel'

/**
 * Performance check, shape `crm-readmodel`: KPI-heavy dashboards and a page
 * whose rows come from an automation making 40 sequential record calls.
 *
 * Counts mode records what each page costs on the wire and in SQL, and what a
 * reader going back to a dashboard she has seen waits for (`revisit`,
 * `back-forward`, on the two pages a sidebar joins), then four pages the
 * server carries whole, measured last so no earlier figure moved
 * (`board-load`, `view-list-load`, `sparkline-load`, `system-figures-load`). Timed mode
 * records time to first byte per page, how many of 100 read-model runs fail,
 * and the p95 start-up of a code step that does nothing (its whole duration
 * is the worker's start-up).
 *
 * Driven by `bun run perf:check` (`docs/infrastructure/testing/performance-check.md`);
 * tagged `@perf`, outside `@regression` and outside the full suite.
 */

const PAGES = [
  { scenario: 'dashboard-load', path: '/' },
  { scenario: 'pipeline-load', path: '/pipeline' },
  { scenario: 'readmodel-load', path: '/account-health' },
] as const

/** Back to the overview, from the deals page, by link and by the browser's Back. */
const RETURN_VISIT: ReturnVisit = {
  home: { path: CRM_NAV_PAGES[0].path, title: CRM_NAV_PAGES[0].title },
  away: { link: CRM_NAV_PAGES[1].title, title: CRM_NAV_PAGES[1].title },
  homeLink: CRM_NAV_PAGES[0].title,
}

/** Rounds the timed return visits are taken over. */
const RETURN_VISIT_RUNS = 10

/** Read-model runs the failure rate is taken over. */
const READ_MODEL_RUNS = 100

/** Runs of the empty code step its start-up percentile is taken over. */
const CODE_STEP_RUNS = 40

for (const dialect of perfDialects()) {
  test.describe(`PERF crm-readmodel [${dialect}]`, () => {
    test(
      `PERF-CRM-READMODEL-${dialect.toUpperCase()}: KPI dashboards and an automation-backed page`,
      { tag: ['@perf'] },
      async ({ startServerWithSchema, createAuthenticatedUser, executeQuery, page }, testInfo) => {
        test.setTimeout(900_000)
        const record = perfRecorder(testInfo, 'crm-readmodel', dialect)
        await startServerWithSchema(crmReadModelApp, {
          databaseEngine: dialect,
          env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
        })
        for (const statement of crmReadModelSeed()) await executeQuery(statement)
        await createAuthenticatedUser()

        if (perfMode() === 'counts') {
          for (const { scenario, path } of PAGES) {
            await measurePageLoad(page, path, scenario, record)
          }
          await measureReturnVisits(page, RETURN_VISIT, record)
          // The pages the server carries whole (a board, a view-bound list, a
          // sparkline, figures from the app's own records endpoint): held at 0
          // requests after load and 0 planned keys refetched, like the two above.
          for (const { scenario, path } of CRM_CARRIED_PAGES) {
            await measurePageLoad(page, path, scenario, record)
          }
        } else {
          for (const { scenario, path } of PAGES) {
            await measureTtfb(page, path, scenario, record)
          }
          await timeReturnVisits(page, RETURN_VISIT, record, RETURN_VISIT_RUNS)

          // Read-model failures per 100 runs, read as the signed-in caller. The page
          // reads its model from the browser after load, so the model's own time is not
          // in the page's first byte: time the call.
          let failures = 0
          const callTimes: number[] = []
          for (let run = 0; run < READ_MODEL_RUNS; run++) {
            const started = performance.now()
            const response = await page.request
              .get(`/api/automations/${READ_MODEL_AUTOMATION}/webhook`)
              .catch(() => undefined)
            if (response === undefined || !response.ok()) failures++
            else callTimes.push(performance.now() - started)
          }
          record('readmodel-runs', 'call-p50', quantile(callTimes, 0.5), 'ms')
          record('readmodel-runs', 'call-p75', quantile(callTimes, 0.75), 'ms')
          record(
            'readmodel-runs',
            'failures-per-100',
            (failures * 100) / READ_MODEL_RUNS,
            'per-100'
          )

          // Code-step worker start-up: the duration of a step that does nothing.
          const durations: number[] = []
          for (let run = 0; run < CODE_STEP_RUNS; run++) {
            const response = await page.request.post(
              `/api/automations/${NOOP_CODE_AUTOMATION}/webhook`,
              { data: {} }
            )
            const body = (await response.json().catch(() => ({}))) as { tookMs?: unknown }
            const took = Number(body.tookMs)
            if (response.ok() && Number.isFinite(took)) durations.push(took)
          }
          record('code-step', 'worker-startup-p50', quantile(durations, 0.5), 'ms')
          record('code-step', 'worker-startup-p95', quantile(durations, 0.95), 'ms')
          record('code-step', 'samples', durations.length)
        }

        // The control that the shape rendered at all: the dashboard's first KPI.
        await page.goto('/')
        await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible()
      }
    )
  })
}
