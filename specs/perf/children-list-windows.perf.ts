/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { startNetworkLog, waitForQuiet, type RequestEntry } from './_perf-measure'
import { perfDialects, perfRecorder } from './_perf-record'
import {
  CLW_PAGE_SIZE,
  CLW_PATH,
  CLW_TITLE,
  childrenListWindowsApp,
  childrenListWindowsSeed,
} from './shapes/children-list-windows'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * Performance check, shape `children-list-windows`: a list drawn from
 * `children`, paged by Load more, each row holding a nested list (DEC-1821
 * Amendment 2).
 *
 * | Scenario | Metric | What it counts |
 * |---|---|---|
 * | `first-window` | `sql-statements-document-warm` | statements of the page's SECOND load, first window |
 * | `window-change` | `requests-after-load` | requests the page sends for one Load more, static files left out |
 * | `window-change` | `document-loads` | document loads for it: none, the region is redrawn in place |
 * | `window-change` | `sql-statements-region` | statements of the region's answer, the next window, warm |
 * | `second-window` | `sql-statements-document-warm` | statements of the page's SECOND load on its second window |
 *
 * The visitor is anonymous and the tables are public, so no statement is
 * identity: the list's rows and its one count, plus one batched read for the
 * nested list. A window change runs what a warm first window runs, which the
 * spec asserts as well as recording (APP-PAGES-DATA-100 holds the same budget).
 *
 * Driven by `bun run perf:check` (`docs/infrastructure/testing/performance-check.md`);
 * tagged `@perf`, outside `@regression` and outside the full suite. Counts
 * only: a window change's time is not budgeted, and timed mode records the
 * same counts.
 */

/** The statements a warm load of `address` runs: loaded once to warm, then again. */
const warmStatements = async (request: APIRequestContext, address: string): Promise<number> => {
  await request.get(address)
  const warm = await request.get(address)
  expect(warm.status()).toBe(200)
  return Number(warm.headers()['x-sovrium-db-queries'])
}

/** Every request a page sends after load that is not a static file or a document. */
const sentByThePage = (entry: RequestEntry): boolean =>
  entry.kind !== 'document' &&
  (entry.kind !== 'asset' || entry.resourceType === 'fetch' || entry.resourceType === 'xhr')

const projectRows = (page: Page) => page.getByTestId('project-row')

for (const dialect of perfDialects()) {
  test.describe(`PERF children-list-windows [${dialect}]`, () => {
    test(
      `PERF-CHILDREN-LIST-WINDOWS-${dialect.toUpperCase()}: one window change of a paged list drawn from children`,
      { tag: ['@perf'] },
      async ({ page, request, startServerWithSchema, executeQuery }, testInfo) => {
        test.setTimeout(180_000)
        const record = perfRecorder(testInfo, 'children-list-windows', dialect)
        await startServerWithSchema(childrenListWindowsApp, {
          databaseEngine: dialect,
          env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
        })
        for (const statement of childrenListWindowsSeed()) await executeQuery(statement)

        const firstWindow = await warmStatements(request, CLW_PATH)
        record('first-window', 'sql-statements-document-warm', firstWindow)

        // Warm, like the first window: the same window change once unmeasured, the
        // page opened again on its first window, then the change measured.
        const openFirstWindow = async (): Promise<void> => {
          await page.goto(CLW_PATH, { waitUntil: 'load' })
          await expect(page.getByRole('heading', { level: 1, name: CLW_TITLE })).toBeVisible()
          await expect(projectRows(page)).toHaveCount(CLW_PAGE_SIZE)
          const warmup = startNetworkLog(page)
          await waitForQuiet(page, warmup)
          warmup.stop()
        }
        const loadMore = async (): Promise<void> => {
          await page
            .getByRole('link', { name: /load more/i })
            .or(page.getByRole('button', { name: /load more/i }))
            .click()
          await expect(projectRows(page)).toHaveCount(CLW_PAGE_SIZE * 2)
        }
        await openFirstWindow()
        const cold = startNetworkLog(page)
        await loadMore()
        await waitForQuiet(page, cold)
        cold.stop()
        await openFirstWindow()

        const log = startNetworkLog(page)
        await loadMore()
        // The appended rows drew their own nested list (positive control).
        await expect(projectRows(page).last().getByTestId('task-title')).toHaveCount(2)
        await waitForQuiet(page, log)
        log.stop()

        record.requests('window-change', log)
        const sent = log.entries.filter(sentByThePage)
        record('window-change', 'requests-after-load', sent.length)
        record(
          'window-change',
          'document-loads',
          log.entries.filter((entry) => entry.kind === 'document').length
        )
        const regionStatements = sent.reduce((sum, entry) => sum + (entry.dbQueries ?? 0), 0)
        record('window-change', 'sql-statements-region', regionStatements)

        record(
          'second-window',
          'sql-statements-document-warm',
          await warmStatements(request, `${CLW_PATH}?projects.page=2`)
        )

        expect(firstWindow).toBeGreaterThan(0)
        expect(regionStatements, `first window ran ${firstWindow} statements`).toBe(firstWindow)
      }
    )
  })
}
