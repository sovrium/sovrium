/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { recordTableReads, settleWidgetReads } from '@/specs/helpers/aggregate-reads'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for a percentile KPI and an hourly sparkline.
 *
 * User Story: US-PAGES-DATA-COMPONENTS-DATA-KPI-PERCENTILE
 * Source story: docs/user-stories/as-developer/pages/data-components/data-kpi.md
 * Source: src/domain/models/app/pages/components/component-types/data/kpi/aggregate.ts
 *         → KPIAggregateFunctionSchema (p50 … p99)
 *         src/domain/models/app/pages/components/component-types/data/kpi/sparkline.ts
 *         → SparklineDateIntervalSchema (minute, hour)
 * Decision: DEC-463
 *
 * The figure is read off `[data-role="kpi-value"]`, as the ratio KPI specs
 * read it; the sparkline's vertices off its one `<polyline>`.
 */

/** A latency tile per route over one telemetry table, readable by anyone. */
const latencyApp = (tiles: readonly Readonly<Record<string, unknown>>[]) =>
  ({
    name: 'kpi-percentile',
    tables: [
      {
        id: 1,
        name: 'transactions',
        permissions: { read: 'all' as const },
        fields: [
          { id: 1, name: 'route', type: 'single-line-text' as const },
          { id: 2, name: 'duration_ms', type: 'decimal' as const },
          { id: 3, name: 'received_at', type: 'datetime' as const },
        ],
      },
    ],
    pages: [
      {
        name: 'latency',
        path: '/latency',
        meta: { lang: 'en-US', title: 'Latency', description: 'Request latency' },
        components: tiles.map((tile) => ({ type: 'kpi' as const, ...tile })),
      },
    ],
  }) as never

/** A p95 tile over the requests of one route. */
const p95Tile = (route: string, testId: string, extra: Readonly<Record<string, unknown>> = {}) => ({
  label: `p95 ${route}`,
  props: { 'data-testid': testId },
  dataSource: {
    table: 'transactions',
    filter: [{ field: 'route', operator: 'eq', value: route }],
  },
  kpiAggregate: { function: 'p95', field: 'duration_ms' },
  kpiFormat: { type: 'number' },
  ...extra,
})

/** An ISO instant `minutes` after the start of the UTC hour three hours ago. */
const sinceThreeHoursAgo = (minutes: number): string => {
  const hour = Math.floor(Date.now() / 3_600_000) * 3_600_000
  return new Date(hour - 3 * 3_600_000 + minutes * 60_000).toISOString()
}

/**
 * Eleven order reads taking 10 to 110 ms (interpolated p95 105, nearest-rank
 * 110), spread over three UTC hours of the last day — 0:05, 1:10, 1:40 and
 * 2:20 after the hour three hours ago — and two exports whose duration was
 * never reported.
 */
const LATENCY_ROWS = (): string[] => {
  const minutes = [5, 5, 5, 70, 70, 70, 100, 100, 140, 140, 140]
  const orders = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110].map(
    (ms, index) => `('GET /api/orders', ${ms}, '${sinceThreeHoursAgo(minutes[index] ?? 5)}')`
  )
  const exports = [5, 70].map(
    (minute) => `('GET /api/export', NULL, '${sinceThreeHoursAgo(minute)}')`
  )
  return [
    `INSERT INTO transactions (route, duration_ms, received_at) VALUES ${[...orders, ...exports].join(', ')}`,
  ]
}

/** The vertices of a tile's sparkline. */
const sparklineVertices = async (page: Page, testId: string): Promise<number> => {
  const polyline = page.getByTestId(testId).locator('[data-role="sparkline"] polyline')
  await expect(polyline).toHaveCount(1)
  const points = (await polyline.getAttribute('points')) ?? ''
  return points.split(' ').filter((point) => point.length > 0).length
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-KPI-PERCENTILE: Percentile and hourly sparkline', () => {
  test(
    'APP-PAGES-KPI-028: a p95 KPI shows the interpolated 95th percentile of the field over its data source, from one aggregate read',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a p95 tile over eleven order reads from 10 to 110 ms
      await startServerWithSchema(latencyApp([p95Tile('GET /api/orders', 'orders-p95')]))
      await executeQuery(LATENCY_ROWS())

      // AND: every table read the page makes is recorded, alone or in a batch
      const tableReads = recordTableReads(page, 'transactions')

      // WHEN: the operator opens the latency page
      await page.goto('/latency')
      const tile = page.getByTestId('orders-p95')

      // THEN: the figure is 105 — interpolated between 100 and 110, where
      // nearest-rank would say 110 and the average 60
      await expect(tile.locator('[data-role="kpi-value"]')).toHaveText('105')

      // AND: it came from the aggregate read, never a page of records: once the
      // tile has mounted, the browser read the table at most once, and only
      // that way (the server draws the figure at first paint and the browser
      // reads it again only when the drawn figure is not fresh)
      await waitForIslandReady(page)
      await settleWidgetReads(page)
      expect(tableReads.filter((path) => path !== '/api/tables/transactions/aggregate')).toEqual([])
      expect(tableReads.length).toBeLessThanOrEqual(1)
    }
  )

  test(
    'APP-PAGES-KPI-029: a percentile KPI over records with no value shows the neutral dash, never a computed 0',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a p95 tile over two exports whose duration was never reported,
      // beside the order reads' tile (positive control: the read answers)
      await startServerWithSchema(
        latencyApp([
          p95Tile('GET /api/export', 'export-p95'),
          p95Tile('GET /api/orders', 'orders-p95'),
        ])
      )
      await executeQuery(LATENCY_ROWS())

      // WHEN: the operator opens the latency page
      await page.goto('/latency')

      // THEN: the order reads show their p95
      await expect(page.getByTestId('orders-p95').locator('[data-role="kpi-value"]')).toHaveText(
        '105'
      )

      // AND: the exports show the neutral dash — a 0 would read as instant
      const exportTile = page.getByTestId('export-p95')
      await expect(exportTile.locator('[data-role="kpi-value"]')).toHaveText('—')
      await expect(exportTile).not.toContainText('NaN')
    }
  )

  test(
    'APP-PAGES-KPI-030: an hourly sparkline draws one vertex per UTC hour holding records',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the p95 tile with a sparkline of the duration per hour over
      // the last day, and order reads in three different UTC hours
      await startServerWithSchema(
        latencyApp([
          p95Tile('GET /api/orders', 'orders-p95', {
            sparkline: { field: 'duration_ms', groupBy: 'received_at', interval: 'hour', days: 1 },
          }),
        ])
      )
      await executeQuery(LATENCY_ROWS())

      // WHEN: the operator opens the latency page
      await page.goto('/latency')

      // THEN: the line has three vertices, one per hour — where bucketing by
      // day draws a flat two-point line
      expect(await sparklineVertices(page, 'orders-p95')).toBe(3)
    }
  )

  test(
    'APP-PAGES-KPI-PERCENTILE-REGRESSION: an operator reads the p95 latency of the day and how it moved hour by hour',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the order reads tile with its hourly sparkline, and the exports tile
      await startServerWithSchema(
        latencyApp([
          p95Tile('GET /api/orders', 'orders-p95', {
            sparkline: { field: 'duration_ms', groupBy: 'received_at', interval: 'hour', days: 1 },
          }),
          p95Tile('GET /api/export', 'export-p95'),
        ])
      )
      await executeQuery(LATENCY_ROWS())
      await page.goto('/latency')

      await test.step('APP-PAGES-KPI-028: the interpolated p95', async () => {
        await expect(page.getByTestId('orders-p95').locator('[data-role="kpi-value"]')).toHaveText(
          '105'
        )
      })

      await test.step('APP-PAGES-KPI-029: no value reads as the neutral dash', async () => {
        await expect(page.getByTestId('export-p95').locator('[data-role="kpi-value"]')).toHaveText(
          '—'
        )
      })

      await test.step('APP-PAGES-KPI-030: one sparkline vertex per hour', async () => {
        expect(await sparklineVertices(page, 'orders-p95')).toBe(3)
      })
    }
  )
})
