/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { recordReadQuestions } from '@/specs/helpers/aggregate-reads'
import type { Locator, Page, Request } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the read budget of a data-dense page
 *
 * A signed-in caller may make 100 `GET /api/tables/*` requests a minute. A dashboard whose KPIs and
 * charts each spent one full records read would exhaust that budget within a few pages, and compute
 * its figures from the first 100 records only.
 *
 * The contract these specs hold:
 *
 * - every table-bound KPI and chart gets its figure from ONE aggregate read
 *   (`GET /api/tables/:table/aggregate`), never from a records list;
 * - a page of 12 such widgets costs at most 12 table reads on first load;
 * - two widgets asking the same question share one request.
 *
 * The instrument is the browser itself: `page.on('request')` counts every
 * `GET /api/tables/*` the page sends. The figures are the oracle that keeps the
 * count honest — a page that sends few requests because it renders nothing
 * would otherwise pass.
 *
 * SHARED SEED: 250 deals. Every figure that matters differs between the first
 * 100 and all 250 — the count, the total, and the partner-referral source,
 * which only the last 50 deals carry.
 */

const DEAL_COUNT = 250
const STAGES = ['lead', 'qualified', 'won', 'lost'] as const

/** The SQL values of deal `n`, numbered from 0, and its figures. */
const dealAt = (n: number) => ({
  stage: STAGES[n % 4] ?? 'lead',
  source: n >= 200 ? 'Partner referral' : n % 2 === 0 ? 'Outbound' : 'Inbound',
  value: ((n % 10) + 1) * 1000,
  closedAt: n < 100 ? '2026-01-15' : n < 200 ? '2026-02-15' : '2026-03-15',
})

const DEALS = Array.from({ length: DEAL_COUNT }, (_, n) => dealAt(n))
const PIPELINE_TOTAL = DEALS.reduce((sum, d) => sum + d.value, 0) // 1,375,000
const WON = DEALS.filter((d) => d.stage === 'won')

const SEED_DEALS = `INSERT INTO deals (name, stage, source, value, closed_at) VALUES ${DEALS.map(
  (d, n) => `('Deal ${n + 1}', '${d.stage}', '${d.source}', ${d.value}, '${d.closedAt}')`
).join(', ')}`

const wonFilter = [{ field: 'stage', operator: 'eq', value: 'won' }] as const

/** A KPI over `deals` — the shape every card on the dashboard shares. */
const dealsKpi = (
  label: string,
  kpiAggregate: {
    readonly function: 'count' | 'sum' | 'avg' | 'min' | 'max'
    readonly field?: string
  },
  filter?: typeof wonFilter
) => ({
  type: 'kpi' as const,
  label,
  dataSource: { table: 'deals', ...(filter ? { filter } : {}) },
  kpiAggregate,
  kpiFormat: { type: 'number' as const },
})

/**
 * A sales dashboard: eight KPIs and four charts, every one bound to `deals`.
 * "Won deals" and "Closed won" ask the identical question — the header strip
 * and the summary column each carry it — so the page holds eleven distinct
 * reads for twelve widgets.
 */
const SALES_DASHBOARD_APP = {
  name: 'sales-dashboard',
  tables: [
    {
      name: 'deals',
      permissions: { read: 'all' },
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'stage', type: 'single-line-text' },
        { name: 'source', type: 'single-line-text' },
        { name: 'value', type: 'decimal' },
        { name: 'closed_at', type: 'date' },
      ],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'sales-dashboard',
      path: '/sales',
      meta: { lang: 'en-US', title: 'Sales', description: 'Pipeline at a glance' },
      components: [
        dealsKpi('Deals', { function: 'count' }),
        dealsKpi('Pipeline value', { function: 'sum', field: 'value' }),
        dealsKpi('Average deal', { function: 'avg', field: 'value' }),
        dealsKpi('Largest deal', { function: 'max', field: 'value' }),
        dealsKpi('Smallest deal', { function: 'min', field: 'value' }),
        dealsKpi('Won deals', { function: 'count' }, wonFilter),
        dealsKpi('Won revenue', { function: 'sum', field: 'value' }, wonFilter),
        dealsKpi('Closed won', { function: 'count' }, wonFilter),
        {
          type: 'chart',
          props: { 'data-testid': 'deals-by-stage' },
          dataSource: { table: 'deals' },
          chartType: 'bar',
          xAxis: { field: 'stage' },
          chartAggregate: { function: 'count', groupBy: 'stage' },
        },
        {
          type: 'chart',
          props: { 'data-testid': 'value-by-source' },
          dataSource: { table: 'deals' },
          chartType: 'bar',
          xAxis: { field: 'source' },
          chartAggregate: { function: 'sum', field: 'value', groupBy: 'source' },
        },
        {
          type: 'chart',
          props: { 'data-testid': 'deals-by-source' },
          dataSource: { table: 'deals' },
          chartType: 'pie',
          xAxis: { field: 'source' },
          chartAggregate: { function: 'count', groupBy: 'source' },
        },
        {
          type: 'chart',
          props: { 'data-testid': 'deals-per-month' },
          dataSource: { table: 'deals' },
          chartType: 'line',
          xAxis: { field: 'closed_at', format: 'date' },
          chartAggregate: { function: 'count', groupBy: 'closed_at', interval: 'month' },
        },
      ],
    },
  ],
} as const

const WIDGET_COUNT = 12
const DISTINCT_READS = 11

/** The value line of the KPI card carrying exactly `label`. */
const kpiValue = (page: Page, label: string): Locator =>
  page
    .locator('[data-component="kpi"]')
    .filter({ has: page.getByText(label, { exact: true }) })
    .locator('[data-role="kpi-value"]')

/** Start recording every table read the page sends, before it navigates. */
const recordTableReads = (page: Page): readonly Request[] => {
  const reads: Request[] = []
  page.on('request', (request) => {
    if (request.method() === 'GET' && new URL(request.url()).pathname.startsWith('/api/tables/')) {
      reads.push(request)
    }
  })
  return reads
}

/** Start recording every batch of reads the page sends, before it navigates. */
const recordBatches = (page: Page): readonly Request[] => {
  const batches: Request[] = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/reads') {
      batches.push(request)
    }
  })
  return batches
}

/**
 * Wait until every widget on the dashboard shows its figure. A widget draws
 * only once its read has answered, so by then every first-load read has been
 * sent and counted. A chart below the fold mounts only once it is seen, so the
 * reader's scroll to it is made first, through the harness helper; bringing a
 * chart into view sends no read of its own beyond the one it is waited for.
 */
const waitForDashboard = async (page: Page): Promise<void> => {
  await expect(kpiValue(page, 'Deals')).toContainText(/\d/)
  await expect(kpiValue(page, 'Closed won')).toContainText(/\d/)
  for (const chart of ['deals-by-stage', 'value-by-source', 'deals-by-source', 'deals-per-month']) {
    await waitForIslandReady(
      page,
      `:is([data-testid="${chart}"], [data-testid="${chart}"] *)[data-island]`
    )
    await expect(page.getByTestId(chart).locator('svg').first()).toBeVisible()
  }
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-KPI-READ-BUDGET: Data dense page read budget', () => {
  test(
    'APP-PAGES-KPI-022: a dashboard of 12 table-bound KPIs and charts costs at most 12 table reads on first load, every one an aggregate read',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a sales dashboard of eight KPIs and four charts over 250 deals
      await startServerWithSchema(SALES_DASHBOARD_APP)
      await executeQuery(SEED_DEALS)
      const reads = recordTableReads(page)

      // WHEN: a sales manager opens it
      await page.goto('/sales')
      await waitForDashboard(page)

      // THEN: the page spent at most one table read per widget …
      const paths = reads.map((r) => new URL(r.url()).pathname)
      expect(
        reads.length,
        `12 widgets sent ${reads.length} table reads: ${paths.join(', ')}`
      ).toBeLessThanOrEqual(WIDGET_COUNT)

      // … and every one of them was an aggregate read. A records list read for
      // a KPI or a chart is a full page of rows spent on one number.
      expect(paths.filter((path) => path !== '/api/tables/deals/aggregate')).toEqual([])
    }
  )

  test(
    'APP-PAGES-KPI-023: every KPI and chart on the dashboard shows its figure over all 250 deals, not over the first 100',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the sales dashboard over 250 deals, the last 50 of them partner
      // referrals
      await startServerWithSchema(SALES_DASHBOARD_APP)
      await executeQuery(SEED_DEALS)

      // WHEN: the sales manager opens it
      await page.goto('/sales')
      await waitForDashboard(page)

      // THEN: the count and the total cover every deal — over the first 100
      // they would read 100 and 550,000
      await expect(kpiValue(page, 'Deals')).toHaveText('250')
      await expect(kpiValue(page, 'Pipeline value')).toHaveText(
        PIPELINE_TOTAL.toLocaleString('en-US')
      )
      await expect(kpiValue(page, 'Won deals')).toHaveText(String(WON.length))
      await expect(kpiValue(page, 'Won revenue')).toHaveText(
        WON.reduce((sum, d) => sum + d.value, 0).toLocaleString('en-US')
      )

      // AND: both charts over the source draw the partner-referral category,
      // which no deal in the first 100 carries
      await expect(
        page.getByTestId('value-by-source').locator('[data-bar-key="Partner referral"]')
      ).toBeVisible()
      await expect(
        page.getByTestId('deals-by-source').locator('[data-arc-key="Partner referral"]')
      ).toBeVisible()

      // AND: the monthly chart draws March, whose 50 deals are the last ones
      await expect(page.getByTestId('deals-per-month').locator('[data-point-key]')).toHaveCount(3)
    }
  )

  test(
    'APP-PAGES-KPI-024: two widgets asking the same question of the same table share one request',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the sales dashboard, where "Won deals" in the header strip and
      // "Closed won" in the summary column count the same won deals
      await startServerWithSchema(SALES_DASHBOARD_APP)
      await executeQuery(SEED_DEALS)
      const reads = recordTableReads(page)

      // WHEN: the sales manager opens it
      await page.goto('/sales')
      await waitForDashboard(page)

      // THEN: both cards show the same figure …
      await expect(kpiValue(page, 'Won deals')).toHaveText(String(WON.length))
      await expect(kpiValue(page, 'Closed won')).toHaveText(String(WON.length))

      // … from reads that never repeat one another: no two requests ask the
      // same question, so twelve widgets cost at most eleven reads
      const urls = reads.map((r) => r.url())
      expect(urls.length - new Set(urls).size, `repeated reads: ${urls.join('\n')}`).toBe(0)
      expect(urls.length).toBeLessThanOrEqual(DISTINCT_READS)
      expect(reads.every((r) => new URL(r.url()).pathname === '/api/tables/deals/aggregate')).toBe(
        true
      )
    }
  )

  test(
    "APP-PAGES-KPI-049: on first load a dashboard reads again none of the figures its server drew: its only table reads are its four charts', and every KPI shows its figure over all 250 deals",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the sales dashboard over 250 deals: the server draws its eight
      // KPIs' figures, its four charts are drawn in the browser
      await startServerWithSchema(SALES_DASHBOARD_APP)
      await executeQuery(SEED_DEALS)
      const questions = recordReadQuestions(page)

      // WHEN: the sales manager opens it
      await page.goto('/sales')
      await waitForDashboard(page)

      // THEN: every KPI shows the figure the server drew, over all 250 deals
      await expect(kpiValue(page, 'Deals')).toHaveText('250')
      await expect(kpiValue(page, 'Pipeline value')).toHaveText(
        PIPELINE_TOTAL.toLocaleString('en-US')
      )
      await expect(kpiValue(page, 'Closed won')).toHaveText(String(WON.length))

      // AND: no read asked a KPI's question again: every table read the page
      // sent, alone or in a batch, is a chart's grouped question, at most one
      // per chart
      expect(
        questions.filter((q) => q.groupBy === undefined),
        'KPI figures read again after the server drew them'
      ).toEqual([])
      expect(questions.length).toBeLessThanOrEqual(4)
    }
  )

  test(
    'APP-PAGES-KPI-047: a dashboard of 12 KPIs and charts all in view sends no single table read on first load: its figures come in at most 2 batched requests, and stay exact',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the sales dashboard over 250 deals, on a screen tall enough
      // for all twelve widgets to be in view at once
      await startServerWithSchema(SALES_DASHBOARD_APP)
      await executeQuery(SEED_DEALS)
      await page.setViewportSize({ width: 1280, height: 4000 })
      const singles = recordTableReads(page)
      const batches = recordBatches(page)

      // WHEN: the sales manager opens it
      await page.goto('/sales')
      await waitForDashboard(page)

      // THEN: no widget sent a table read of its own …
      expect(
        singles.map((r) => new URL(r.url()).pathname),
        'single table reads sent on first load'
      ).toEqual([])

      // … the figures came in at most two batches, one per moment the KPI
      // and the chart widgets started, every read an aggregate asked once
      expect(batches.length).toBeLessThanOrEqual(2)
      const reads = batches.flatMap(
        (b) =>
          (b.postDataJSON() as { reads: ReadonlyArray<{ path: string; query?: unknown }> }).reads
      )
      expect(reads.length).toBeLessThanOrEqual(DISTINCT_READS)
      expect(reads.filter((r) => r.path !== '/api/tables/deals/aggregate')).toEqual([])
      const questions = reads.map((r) => JSON.stringify(r.query ?? {}))
      expect(questions.length - new Set(questions).size).toBe(0)

      // AND: every figure is still over all 250 deals
      await expect(kpiValue(page, 'Deals')).toHaveText('250')
      await expect(kpiValue(page, 'Pipeline value')).toHaveText(
        PIPELINE_TOTAL.toLocaleString('en-US')
      )
      await expect(kpiValue(page, 'Closed won')).toHaveText(String(WON.length))
      await expect(
        page.getByTestId('value-by-source').locator('[data-bar-key="Partner referral"]')
      ).toBeVisible()
    }
  )

  test(
    'APP-PAGES-KPI-050: a dashboard of 12 KPIs and charts all in view sends no data request at all once it has arrived: every figure and every chart starts from the answers in the page, and stays exact',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the sales dashboard over 250 deals, on a screen tall enough
      // for all twelve widgets to be in view at once
      await startServerWithSchema(SALES_DASHBOARD_APP)
      await executeQuery(SEED_DEALS)
      await page.setViewportSize({ width: 1280, height: 4000 })
      const singles = recordTableReads(page)
      const batches = recordBatches(page)

      // WHEN: the sales manager opens it and every widget has drawn
      await page.goto('/sales')
      await waitForDashboard(page)

      // THEN: the page sent no table read and no batch: the twelve answers
      // came with the page, in its data block
      expect(
        [...singles, ...batches].map((r) => `${r.method()} ${new URL(r.url()).pathname}`),
        'data requests sent after the page arrived'
      ).toEqual([])

      // AND (control): the figures and the charts are still over all 250 deals,
      // so the count of zero is not a page that drew nothing
      await expect(kpiValue(page, 'Deals')).toHaveText('250')
      await expect(kpiValue(page, 'Pipeline value')).toHaveText(
        PIPELINE_TOTAL.toLocaleString('en-US')
      )
      await expect(
        page.getByTestId('value-by-source').locator('[data-bar-key="Partner referral"]')
      ).toBeVisible()
      await expect(page.getByTestId('deals-per-month').locator('[data-point-key]')).toHaveCount(3)
    }
  )

  test(
    'APP-PAGES-KPI-READ-BUDGET-REGRESSION: a sales dashboard draws true figures from at most one aggregate read per distinct question',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      await startServerWithSchema(SALES_DASHBOARD_APP)
      await executeQuery(SEED_DEALS)
      const reads = recordTableReads(page)
      await page.goto('/sales')
      await waitForDashboard(page)

      await test.step('APP-PAGES-KPI-022: at most 12 table reads, every one an aggregate read', async () => {
        expect(reads.length).toBeLessThanOrEqual(WIDGET_COUNT)
        expect(
          reads
            .map((r) => new URL(r.url()).pathname)
            .filter((p) => p !== '/api/tables/deals/aggregate')
        ).toEqual([])
      })

      await test.step('APP-PAGES-KPI-023: figures over all 250 deals', async () => {
        await expect(kpiValue(page, 'Deals')).toHaveText('250')
        await expect(kpiValue(page, 'Pipeline value')).toHaveText(
          PIPELINE_TOTAL.toLocaleString('en-US')
        )
        await expect(
          page.getByTestId('value-by-source').locator('[data-bar-key="Partner referral"]')
        ).toBeVisible()
      })

      await test.step('APP-PAGES-KPI-024: identical questions share one request', async () => {
        await expect(kpiValue(page, 'Closed won')).toHaveText(String(WON.length))
        const urls = reads.map((r) => r.url())
        expect(urls.length - new Set(urls).size).toBe(0)
        expect(urls.length).toBeLessThanOrEqual(DISTINCT_READS)
      })

      await test.step('APP-PAGES-KPI-047: every widget in view, no single table read, at most 2 batches', async () => {
        await page.setViewportSize({ width: 1280, height: 4000 })
        const singles = recordTableReads(page)
        const batches = recordBatches(page)
        await page.goto('/sales')
        await waitForDashboard(page)
        expect(singles.map((r) => new URL(r.url()).pathname)).toEqual([])
        expect(batches.length).toBeLessThanOrEqual(2)
        const batched = batches.flatMap(
          (b) =>
            (b.postDataJSON() as { reads: ReadonlyArray<{ path: string; query?: unknown }> }).reads
        )
        expect(batched.filter((r) => r.path !== '/api/tables/deals/aggregate')).toEqual([])
        const questions = batched.map((r) => JSON.stringify(r.query ?? {}))
        expect(questions.length - new Set(questions).size).toBe(0)
        await expect(kpiValue(page, 'Deals')).toHaveText('250')
      })

      await test.step("APP-PAGES-KPI-049: no figure the server drew is read again: only the charts' grouped questions", async () => {
        const questions = recordReadQuestions(page)
        await page.goto('/sales')
        await waitForDashboard(page)
        expect(questions.filter((q) => q.groupBy === undefined)).toEqual([])
      })

      await test.step('APP-PAGES-KPI-050: every widget starts from the page, no data request at all', async () => {
        const singles = recordTableReads(page)
        const batches = recordBatches(page)
        await page.goto('/sales')
        await waitForDashboard(page)
        expect(
          [...singles, ...batches].map((r) => `${r.method()} ${new URL(r.url()).pathname}`)
        ).toEqual([])
        await expect(kpiValue(page, 'Deals')).toHaveText('250')
        await expect(page.getByTestId('deals-per-month').locator('[data-point-key]')).toHaveCount(3)
      })
    }
  )
})
