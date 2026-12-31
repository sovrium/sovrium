/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for kpi grid layout
 *
 */

/** How many columns the KPI cards are laid out in: the distinct left edges they start at. */
const kpiColumnCount = async (page: Page): Promise<number> => {
  const boxes = await page
    .locator('[data-component="kpi"]')
    .evaluateAll((cards) => cards.map((card) => Math.round(card.getBoundingClientRect().left)))
  return new Set(boxes).size
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-KPI-002: kpi grid layout', () => {
  const gridSchema = {
    name: 'kpi-grid-test-app',
    tables: [
      {
        name: 'orders',
        fields: [
          { name: 'amount', type: 'number' },
          { name: 'status', type: 'single-select', options: ['pending', 'completed'] },
          { name: 'created_at', type: 'datetime' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
      {
        name: 'sessions',
        fields: [
          { name: 'user_id', type: 'single-line-text' },
          { name: 'created_at', type: 'datetime' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
      {
        name: 'visitors',
        fields: [{ name: 'conversion_rate', type: 'number' }],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: '1',
        name: 'executive-dashboard',
        path: '/dashboard/executive',
        components: [
          {
            type: 'grid',
            props: { className: 'gap-4' },
            // A breakpoint override carries `props` / `content` / `visible` /
            // `children` — a bare `columns` is not part of `VariantOverrides`.
            responsive: {
              mobile: { props: { columns: 1 } },
              sm: { props: { columns: 2 } },
              lg: { props: { columns: 4 } },
            },
            children: [
              {
                type: 'kpi',
                label: 'Total Revenue',
                dataSource: { table: 'orders' },
                kpiAggregate: { function: 'sum', field: 'amount' },
                kpiFormat: { type: 'currency', options: { currency: 'USD' } },
                icon: 'dollar-sign',
                trend: {
                  comparisonPeriod: 'previousMonth',
                  direction: 'up',
                  changePercent: 8.3,
                  color: 'green',
                },
                sparkline: { field: 'amount', groupBy: 'created_at', interval: 'day', days: 30 },
              },
              {
                type: 'kpi',
                label: 'Active Users',
                dataSource: { table: 'sessions' },
                kpiAggregate: { function: 'count' },
                kpiFormat: { type: 'compact' },
                icon: 'users',
                thresholds: [
                  { value: 100, color: 'red' },
                  { value: 500, color: 'yellow' },
                  { value: 1000, color: 'green' },
                ],
              },
              {
                type: 'kpi',
                label: 'Conversion Rate',
                dataSource: { table: 'visitors' },
                kpiAggregate: { function: 'avg', field: 'conversion_rate' },
                kpiFormat: { type: 'percentage' },
                icon: 'target',
              },
              {
                type: 'kpi',
                label: 'Total Orders',
                dataSource: { table: 'orders' },
                kpiAggregate: { function: 'count' },
                kpiFormat: { type: 'number' },
                icon: 'shopping-cart',
              },
            ],
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-KPI-007: multiple KPI cards render in responsive grid layout',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A grid with 4 KPI cards, each bound to different tables with seeded data
      await startServerWithSchema(gridSchema)
      await executeQuery([
        "INSERT INTO orders (amount, status, \"created_at\") VALUES (1000, 'completed', '2025-06-01 10:00:00')",
        "INSERT INTO orders (amount, status, \"created_at\") VALUES (2500, 'completed', '2025-06-15 14:00:00')",
        "INSERT INTO orders (amount, status, \"created_at\") VALUES (500, 'pending', '2025-06-20 09:00:00')",
        'INSERT INTO sessions ("user_id", "created_at") VALUES (\'user-1\', \'2025-06-01 10:00:00\')',
        'INSERT INTO sessions ("user_id", "created_at") VALUES (\'user-2\', \'2025-06-02 11:00:00\')',
        'INSERT INTO sessions ("user_id", "created_at") VALUES (\'user-3\', \'2025-06-03 12:00:00\')',
        'INSERT INTO visitors ("conversion_rate") VALUES (3.5)',
        'INSERT INTO visitors ("conversion_rate") VALUES (4.2)',
        'INSERT INTO visitors ("conversion_rate") VALUES (2.8)',
      ])

      // WHEN: User navigates to the executive dashboard
      await page.goto('/dashboard/executive')

      // THEN: All 4 KPI cards are rendered in a grid
      await expect(page.locator('[data-component="kpi"]')).toHaveCount(4)
      // Each KPI label is visible
      await expect(page.getByText('Total Revenue')).toBeVisible()
      await expect(page.getByText('Active Users')).toBeVisible()
      await expect(page.getByText('Conversion Rate')).toBeVisible()
      await expect(page.getByText('Total Orders')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-KPI-008: grid column count adapts per breakpoint',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A KPI grid with responsive config (mobile: 1 col, sm: 2, lg: 4)
      await startServerWithSchema(gridSchema)
      await executeQuery([
        "INSERT INTO orders (amount, status, \"created_at\") VALUES (500, 'completed', '2025-06-01 10:00:00')",
        'INSERT INTO sessions ("user_id", "created_at") VALUES (\'user-1\', \'2025-06-01 10:00:00\')',
        'INSERT INTO visitors ("conversion_rate") VALUES (3.0)',
      ])

      // WHEN: User views the dashboard at mobile viewport (375px)
      await page.setViewportSize({ width: 375, height: 812 })
      await page.goto('/dashboard/executive')

      // THEN: the KPI cards stand in a single column — every card starts at
      // the same left edge, read from where the cards are laid out
      await expect(page.locator('[data-component="kpi"]')).toHaveCount(4)
      expect(await kpiColumnCount(page)).toBe(1)

      // WHEN: Viewport resized to a tablet width (768px), past the sm breakpoint
      await page.setViewportSize({ width: 768, height: 900 })

      // THEN: the cards stand in two columns
      await expect.poll(() => kpiColumnCount(page)).toBe(2)

      // WHEN: Viewport resized to large desktop (1280px)
      await page.setViewportSize({ width: 1280, height: 900 })

      // THEN: Grid shows 4 columns at lg breakpoint
      await expect(page.locator('[data-component="kpi"]')).toHaveCount(4)
      await expect.poll(() => kpiColumnCount(page)).toBe(4)
    }
  )

  test(
    'APP-PAGES-KPI-009: sparkline renders mini line chart showing recent trend',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A KPI card (Total Revenue) with sparkline config and daily order data
      await startServerWithSchema(gridSchema)
      await executeQuery([
        "INSERT INTO orders (amount, status, \"created_at\") VALUES (100, 'completed', '2025-06-01 10:00:00')",
        "INSERT INTO orders (amount, status, \"created_at\") VALUES (200, 'completed', '2025-06-05 10:00:00')",
        "INSERT INTO orders (amount, status, \"created_at\") VALUES (350, 'completed', '2025-06-10 10:00:00')",
        "INSERT INTO orders (amount, status, \"created_at\") VALUES (150, 'completed', '2025-06-15 10:00:00')",
        "INSERT INTO orders (amount, status, \"created_at\") VALUES (400, 'completed', '2025-06-20 10:00:00')",
        'INSERT INTO sessions ("user_id", "created_at") VALUES (\'user-1\', \'2025-06-01 10:00:00\')',
        'INSERT INTO visitors ("conversion_rate") VALUES (3.0)',
      ])

      // WHEN: User navigates to the executive dashboard
      await page.goto('/dashboard/executive')

      // THEN: The Total Revenue KPI card contains a sparkline SVG mini-chart
      const revenueKpi = page.locator('[data-component="kpi"]').filter({ hasText: 'Total Revenue' })
      await expect(revenueKpi).toBeVisible()
      // Sparkline renders as an SVG with path/polyline elements for the line chart
      const sparklineSvg = revenueKpi.locator(
        '[data-role="sparkline"] svg, svg[data-role="sparkline"]'
      )
      await expect(sparklineSvg).toBeVisible()
      await expect(sparklineSvg.locator('path, polyline')).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-KPI-010: thresholds apply conditional color to metric value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: Active Users KPI with thresholds at 100 (red), 500 (yellow) and
      // 1000 (green), and a count that MEETS the first of them.
      //
      // The seed is 100, which lands exactly on the first boundary. A threshold's colour is
      // "applied when the metric value meets or exceeds the boundary" — the field's own description
      // — and a value under all of them takes no colour (`APP-PAGES-KPI-013`).
      await startServerWithSchema(gridSchema)
      const sessionInserts = Array.from(
        { length: 100 },
        (_, i) =>
          `INSERT INTO sessions ("user_id", "created_at") VALUES ('user-${i + 1}', '2025-06-${String((i % 28) + 1).padStart(2, '0')} 10:00:00')`
      )
      await executeQuery([
        "INSERT INTO orders (amount, status, \"created_at\") VALUES (100, 'completed', '2025-06-01 10:00:00')",
        'INSERT INTO visitors ("conversion_rate") VALUES (3.0)',
        ...sessionInserts,
      ])

      // WHEN: User navigates to the executive dashboard
      await page.goto('/dashboard/executive')

      // THEN: Active Users KPI shows the count (100) wearing the colour of the
      // highest boundary it meets — 100, which is red. "Meets OR EXCEEDS", so
      // landing exactly on a boundary is the case worth pinning: an
      // implementation using a strict `>` would fail here and nowhere else.
      const activeUsersKpi = page
        .locator('[data-component="kpi"]')
        .filter({ hasText: 'Active Users' })
      await expect(activeUsersKpi).toBeVisible()
      await expect(activeUsersKpi).toContainText('100')
      await expect(activeUsersKpi.locator('[data-threshold]')).toHaveAttribute(
        'data-threshold',
        'red'
      )
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-KPI-GRID-REGRESSION: full workflow regression',
    { tag: '@regression' },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: consolidated configuration with seeded data for all tables
      await startServerWithSchema(gridSchema)
      const sessionInserts = Array.from(
        { length: 100 },
        (_, i) =>
          `INSERT INTO sessions ("user_id", "created_at") VALUES ('user-${i + 1}', '2025-06-${String((i % 28) + 1).padStart(2, '0')} 10:00:00')`
      )
      await executeQuery([
        "INSERT INTO orders (amount, status, \"created_at\") VALUES (1000, 'completed', '2025-06-01 10:00:00')",
        "INSERT INTO orders (amount, status, \"created_at\") VALUES (2500, 'completed', '2025-06-10 14:00:00')",
        "INSERT INTO orders (amount, status, \"created_at\") VALUES (500, 'completed', '2025-06-20 09:00:00')",
        'INSERT INTO visitors ("conversion_rate") VALUES (3.5)',
        'INSERT INTO visitors ("conversion_rate") VALUES (4.2)',
        'INSERT INTO visitors ("conversion_rate") VALUES (2.8)',
        ...sessionInserts,
      ])
      await page.goto('/dashboard/executive')

      await test.step('APP-PAGES-KPI-007: all 4 KPI cards render with correct labels', async () => {
        await expect(page.locator('[data-component="kpi"]')).toHaveCount(4)
        await expect(page.getByText('Total Revenue')).toBeVisible()
        await expect(page.getByText('Active Users')).toBeVisible()
        await expect(page.getByText('Conversion Rate')).toBeVisible()
        await expect(page.getByText('Total Orders')).toBeVisible()
      })

      await test.step('APP-PAGES-KPI-008: grid column count adapts per breakpoint', async () => {
        await expect(page.locator('[data-component="kpi"]')).toHaveCount(4)
        await page.setViewportSize({ width: 375, height: 812 })
        await expect.poll(() => kpiColumnCount(page)).toBe(1)
        await page.setViewportSize({ width: 768, height: 900 })
        await expect.poll(() => kpiColumnCount(page)).toBe(2)
        await page.setViewportSize({ width: 1280, height: 900 })
        await expect.poll(() => kpiColumnCount(page)).toBe(4)
      })

      await test.step('APP-PAGES-KPI-009: sparkline SVG rendered in Total Revenue KPI', async () => {
        const revenueKpi = page
          .locator('[data-component="kpi"]')
          .filter({ hasText: 'Total Revenue' })
        await expect(revenueKpi).toBeVisible()
        const sparkline = revenueKpi.locator(
          '[data-role="sparkline"] svg, svg[data-role="sparkline"]'
        )
        await expect(sparkline).toBeVisible()
      })

      await test.step('APP-PAGES-KPI-010: Active Users wears the colour of the boundary it meets', async () => {
        // 100 meets the 100 boundary exactly and no other, so red. A value BELOW every boundary
        // takes no colour at all.
        const activeUsersKpi = page
          .locator('[data-component="kpi"]')
          .filter({ hasText: 'Active Users' })
        await expect(activeUsersKpi).toBeVisible()
        await expect(activeUsersKpi).toContainText('100')
        await expect(activeUsersKpi.locator('[data-threshold]')).toHaveAttribute(
          'data-threshold',
          'red'
        )
      })

      await test.step('APP-PAGES-KPI-015: a sparkline on a system binding is refused rather than silently dropped', async () => {
        // LAST, because the assertion is that the boot REJECTS — nothing runs
        // after it on this server. `sparkline` names ROW FIELDS, and a system
        // binding hands the card one scalar and no rows, so the card would
        // render its figure and drop the trend with no error anywhere.
        const invalid = startServerWithSchema({
          name: 'kpi-system-sparkline-app',
          pages: [
            {
              id: '1',
              name: 'overview',
              path: '/',
              meta: { lang: 'en-US', title: 'Overview', description: 'Overview' },
              components: [
                {
                  type: 'kpi',
                  props: { label: 'Tables' },
                  dataSource: {
                    system: { endpoint: '/api/admin/tables/overview', valuePath: 'totals.tables' },
                  },
                  sparkline: { field: 'amount', groupBy: 'created_at', interval: 'day', days: 30 },
                },
              ],
            },
          ],
        } as never)

        await expect(invalid, 'a system-bound sparkline was accepted').rejects.toThrow()
        // AND the message has to TEACH: a refusal an author cannot act on is
        // only marginally better than silence, so it names both arms.
        await expect(invalid).rejects.toThrow(/sparkline/i)
        await expect(invalid).rejects.toThrow(/system/i)
      })
    }
  )

  /**
   * `sparkline` on a SYSTEM binding is refused when the config is read.
   *
   * `KPISparklineSchema` requires `field` and `groupBy`, and both are ROW FIELD NAMES — plot this
   * column, grouped by that date column. A `dataSource.system` binding hands the card ONE SCALAR
   * read through `valuePath` and no rows at all, so neither name refers to anything. Accepted, the
   * card would render its figure and the trend line the author asked for would simply be absent: no
   * error, no empty state, nothing in the log.
   *
   * ─── WHY REFUSE RATHER THAN WIDEN ──────────────────────────────────────────
   *
   * The alternative is publishing a `series[]` on system endpoint rows so a KPI
   * could plot one. That widens the shared system-source contract — a family of
   * a dozen endpoints — for one component's optional decoration, and every
   * endpoint that did not publish a series would land right back here. The
   * narrow, honest fix is to refuse the combination at decode.
   *
   * That is the codebase's stated position: `select-option-source.ts` names the class of config
   * that validates and silently does nothing.
   *
   * `APP-PAGES-KPI-009` covers the sparkline on a TABLE binding, where it works.
   */
  test(
    'APP-PAGES-KPI-015: should refuse a sparkline on a system binding rather than drawing nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a KPI bound to a system endpoint AND asking for a trend line
      const invalid = startServerWithSchema({
        name: 'kpi-system-sparkline-app',
        pages: [
          {
            id: '1',
            name: 'overview',
            path: '/',
            meta: { lang: 'en-US', title: 'Overview', description: 'Overview' },
            components: [
              {
                type: 'kpi',
                props: { label: 'Tables' },
                dataSource: {
                  system: { endpoint: '/api/admin/tables/overview', valuePath: 'totals.tables' },
                },
                sparkline: { field: 'amount', groupBy: 'created_at', interval: 'day', days: 30 },
              },
            ],
          },
        ],
      } as never)

      // WHEN: the app is started
      // THEN: boot refuses it. A card that renders its figure and silently drops
      // the trend is the failure this rules out — the author would have no way to tell a
      // sparkline that is missing from one that is merely flat.
      await expect(invalid, 'a system-bound sparkline was accepted').rejects.toThrow()

      // AND — THE MESSAGE HAS TO TEACH. A refusal an author cannot act on is
      // only marginally better than silence, so it must name the property and
      // the arm that conflict, not just fail.
      await expect(invalid).rejects.toThrow(/sparkline/i)
      await expect(invalid).rejects.toThrow(/system/i)
    }
  )
})
