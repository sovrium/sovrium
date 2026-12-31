/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectBoxShadowDrawn, expectTokenBound } from '@/specs/fixtures/token-contract'
import { holdAggregateReads } from '@/specs/helpers/aggregate-reads'
import type { AppEncoded } from '@/domain/models/app'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for kpi card
 *
 */

/** APP-PAGES-KPI-016 — a French dashboard averaging and summing four orders. */
const FRENCH_KPI_APP = {
  name: 'kpi-test-app',
  tables: [
    {
      name: 'orders',
      permissions: { read: 'all' },
      fields: [{ name: 'amount', type: 'decimal' }],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'tableau-de-bord',
      path: '/tableau-de-bord',
      meta: { lang: 'fr-FR', title: 'Tableau de bord', description: 'Commandes' },
      components: [
        {
          type: 'kpi',
          label: 'Panier moyen',
          dataSource: { table: 'orders' },
          kpiAggregate: { function: 'avg', field: 'amount' },
          kpiFormat: { type: 'number', options: { maximumFractionDigits: '1' } },
        },
        {
          type: 'kpi',
          label: 'Chiffre total',
          dataSource: { table: 'orders' },
          kpiAggregate: { function: 'sum', field: 'amount' },
          kpiFormat: { type: 'number', options: { maximumFractionDigits: '0' } },
        },
      ],
    },
  ],
} as const

/**
 * APP-PAGES-KPI-045 — a shop's statistics page counting its customers and the
 * orders that used no coupon.
 */
const VALUE_COUNT_KPI_APP = {
  name: 'kpi-value-count-app',
  tables: [
    {
      name: 'orders',
      permissions: { read: 'all' },
      fields: [
        { name: 'customer_email', type: 'email' },
        { name: 'coupon', type: 'single-line-text' },
      ],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'statistics',
      path: '/statistics',
      components: [
        {
          type: 'kpi',
          label: 'Customers',
          dataSource: { table: 'orders' },
          kpiAggregate: { function: 'countDistinct', field: 'customer_email' },
        },
        {
          type: 'kpi',
          label: 'Orders without a coupon',
          dataSource: { table: 'orders' },
          kpiAggregate: { function: 'countEmpty', field: 'coupon' },
        },
      ],
    },
  ],
} as const satisfies AppEncoded

const SEVEN_ORDERS_FOUR_CUSTOMERS = [
  `INSERT INTO orders (customer_email, coupon) VALUES
    ('ada@example.com', 'WELCOME'),
    ('ada@example.com', NULL),
    ('ben@example.com', 'WELCOME'),
    ('ben@example.com', 'SPRING'),
    ('cleo@example.com', ''),
    ('dan@example.com', 'SPRING'),
    ('dan@example.com', 'SPRING')`,
]

const FOUR_ORDERS = [
  'INSERT INTO orders (amount) VALUES (1200.5)',
  'INSERT INTO orders (amount) VALUES (410)',
  'INSERT INTO orders (amount) VALUES (250)',
  'INSERT INTO orders (amount) VALUES (115)',
]

/**
 * APP-PAGES-KPI-017 … -020 — a pipeline dashboard read in English and in French.
 *
 * `deals.value` is a whole-euro field (`precision: 0`) and `invoices.amount`
 * keeps its cents (`precision: 2`). The four open deals sum to 667,000; the
 * three annual contracts to 1,200,000; the two open invoices to 1,559.75.
 */
const PIPELINE_KPI_APP = {
  name: 'pipeline-kpi-app',
  tables: [
    {
      name: 'deals',
      permissions: { read: 'all' },
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'value', type: 'currency', currency: 'EUR', precision: 0 },
      ],
    },
    {
      name: 'contracts',
      permissions: { read: 'all' },
      fields: [
        { name: 'customer', type: 'single-line-text' },
        { name: 'annual_value', type: 'currency', currency: 'EUR', precision: 0 },
      ],
    },
    {
      name: 'invoices',
      permissions: { read: 'all' },
      fields: [
        { name: 'reference', type: 'single-line-text' },
        { name: 'amount', type: 'currency', currency: 'EUR', precision: 2 },
      ],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'pipeline',
      path: '/pipeline',
      meta: { lang: 'en-US', title: 'Pipeline', description: 'Open pipeline' },
      components: [
        {
          type: 'kpi',
          label: 'Open pipeline',
          dataSource: { table: 'deals' },
          kpiAggregate: { function: 'sum', field: 'value' },
          kpiFormat: { type: 'currency', options: { currency: 'EUR' } },
        },
      ],
    },
    {
      id: '2',
      name: 'pipeline-fr',
      path: '/fr/pipeline',
      meta: { lang: 'fr-FR', title: 'Pipeline', description: 'Pipeline ouvert' },
      components: [
        {
          type: 'kpi',
          label: 'Pipeline ouvert',
          dataSource: { table: 'deals' },
          kpiAggregate: { function: 'sum', field: 'value' },
          kpiFormat: { type: 'currency', options: { currency: 'EUR' } },
        },
        {
          type: 'kpi',
          label: 'Contrats annuels',
          dataSource: { table: 'contracts' },
          kpiAggregate: { function: 'sum', field: 'annual_value' },
          kpiFormat: { type: 'compact' },
        },
        {
          type: 'kpi',
          label: 'Factures ouvertes',
          dataSource: { table: 'invoices' },
          kpiAggregate: { function: 'sum', field: 'amount' },
          kpiFormat: { type: 'currency', options: { currency: 'EUR' } },
        },
      ],
    },
  ],
} as const

const PIPELINE_KPI_ROWS = [
  "INSERT INTO deals (name, value) VALUES ('Groupe Horizon ERP rollout', 250000)",
  "INSERT INTO deals (name, value) VALUES ('Clinique du Hérisson Poli portal', 185000)",
  "INSERT INTO deals (name, value) VALUES ('Transports Ravel fleet app', 132000)",
  "INSERT INTO deals (name, value) VALUES ('Maison Verdier website', 100000)",
  "INSERT INTO contracts (customer, annual_value) VALUES ('Groupe Horizon', 450000)",
  "INSERT INTO contracts (customer, annual_value) VALUES ('Clinique du Hérisson Poli', 380000)",
  "INSERT INTO contracts (customer, annual_value) VALUES ('Transports Ravel', 370000)",
  "INSERT INTO invoices (reference, amount) VALUES ('F-2026-0412', 1249.5)",
  "INSERT INTO invoices (reference, amount) VALUES ('F-2026-0418', 310.25)",
]

/** The value line of the KPI card carrying `label`. */
const kpiValue = (page: Page, label: string): Locator =>
  page
    .locator('[data-component="kpi"]')
    .filter({ hasText: label })
    .locator('[data-role="kpi-value"]')

/**
 * A coupon desk: 150 orders, 120 of them paid with a coupon, and a page whose
 * two KPIs read the view of the coupon orders. Past 100 rows on purpose: a
 * figure reduced in the browser from one page of the view's records reads 100.
 */
const COUPON_VIEW_KPI_APP = {
  name: 'kpi-coupon-view-app',
  tables: [
    {
      name: 'orders',
      permissions: { read: 'all' },
      fields: [
        { name: 'amount', type: 'decimal' },
        { name: 'coupon', type: 'single-line-text' },
      ],
      views: [
        {
          id: 'with_coupon',
          name: 'With a coupon',
          filters: { and: [{ field: 'coupon', operator: 'isNotEmpty', value: '' }] },
        },
      ],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'coupons',
      path: '/coupons',
      components: [
        {
          type: 'kpi',
          label: 'Coupon orders',
          dataSource: { table: 'orders', view: 'with_coupon' },
          kpiAggregate: { function: 'count' },
        },
        {
          type: 'kpi',
          label: 'Coupon revenue',
          dataSource: { table: 'orders', view: 'with_coupon' },
          kpiAggregate: { function: 'sum', field: 'amount' },
          kpiFormat: { type: 'number' },
        },
      ],
    },
  ],
} as const satisfies AppEncoded

/** 120 coupon orders of 25 each, then 30 orders paid without one. */
const SEED_COUPON_ORDERS = `INSERT INTO orders (amount, coupon) VALUES ${[
  ...Array.from({ length: 120 }, (_, n) => `(25, 'SPRING${String(n)}')`),
  ...Array.from({ length: 30 }, () => '(40, NULL)'),
].join(', ')}`

/** Colour roles: the `--color-*` theme variable first, the shadcn variable as fallback. */
const KPI_CARD = ['--color-card', '--card'] as const
const KPI_CARD_FOREGROUND = ['--color-card-foreground', '--color-foreground'] as const
const KPI_MUTED_FOREGROUND = ['--color-muted-foreground', '--muted-foreground'] as const
const KPI_BORDER = ['--color-border', '--border'] as const
const CHART_2 = ['--color-chart-2', '--chart-2'] as const

/**
 * The card surface of the KPI carrying `label` — the island host itself when
 * it is the card, or the card right under it.
 */
const kpiCardSurface = (page: Page, label: string): Locator =>
  page
    .locator(
      '[data-component="kpi"][data-slot="card"], [data-component="kpi"] > [data-slot="card"]'
    )
    .filter({ hasText: label })

/**
 * Holds every aggregate read of `bakery_orders`, alone or in a batch, until
 * the returned function is called, so a spec can look at the KPI while its
 * figure is still loading.
 */
const holdAggregateRead = (page: Page) => holdAggregateReads(page, 'bakery_orders')

const PAGE_DATA_BLOCK = /<script\b[^>]*\bid="sovrium-page-data"[^>]*>[\s\S]*?<\/script>/

/**
 * Serve `path` without its data block. A KPI's figure normally arrives with
 * its page (DEC-1670), so it never loads in front of its reader; it loads only
 * when its answer is missing from the page (left out over the block's ceiling,
 * a read that failed or ran out of time) and its island reads it after load.
 * Leaving the whole block out is that case for every KPI of the page. The
 * block must be there to remove.
 */
const serveWithoutPageData = async (page: Page, path: string): Promise<void> => {
  await page.route(
    (url) => url.pathname === path,
    async (route) => {
      if (route.request().resourceType() !== 'document') {
        await route.continue()
        return
      }
      const response = await route.fetch()
      const html = await response.text()
      expect(html, 'the page carries no data block to leave out').toMatch(PAGE_DATA_BLOCK)
      await route.fulfill({ response, body: html.replace(PAGE_DATA_BLOCK, '') })
    }
  )
}

/** APP-PAGES-KPI-032 … -034 — a bakery dashboard drawing every KPI part. */
const KPI_ANATOMY_APP = {
  name: 'kpi-anatomy-app',
  tables: [
    {
      name: 'bakery_orders',
      permissions: { read: 'all' },
      fields: [
        { name: 'customer', type: 'single-line-text' },
        { name: 'amount', type: 'number' },
        { name: 'delivery', type: 'single-line-text' },
        { name: 'ordered_at', type: 'datetime' },
      ],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'bakery',
      path: '/bakery',
      meta: { lang: 'en-US', title: 'Bakery', description: 'This week at the bakery' },
      components: [
        {
          type: 'kpi',
          label: 'Weekly revenue',
          dataSource: { table: 'bakery_orders' },
          kpiAggregate: { function: 'sum', field: 'amount' },
          kpiFormat: { type: 'currency', options: { currency: 'USD' } },
          icon: 'dollar-sign',
          trend: {
            comparisonPeriod: 'previousWeek',
            direction: 'up',
            changePercent: 8.3,
            color: 'green',
          },
          sparkline: { field: 'amount', groupBy: 'ordered_at', interval: 'day', days: 30 },
        },
        {
          type: 'kpi',
          label: 'On-time deliveries',
          dataSource: { table: 'bakery_orders' },
          kpiAggregate: {
            function: 'ratio',
            numerator: { filter: [{ field: 'delivery', operator: 'eq', value: 'on time' }] },
            denominator: { filter: [{ field: 'delivery', operator: 'isNotEmpty' }] },
          },
          kpiFormat: { type: 'percentage' },
        },
      ],
    },
  ],
} as const

const KPI_ANATOMY_ROWS = [
  "INSERT INTO bakery_orders (customer, amount, delivery, \"ordered_at\") VALUES ('Café Lumière', 320, 'on time', '2026-03-02 07:30:00')",
  "INSERT INTO bakery_orders (customer, amount, delivery, \"ordered_at\") VALUES ('Hôtel des Arts Invisibles', 410, 'late', '2026-03-03 06:45:00')",
  "INSERT INTO bakery_orders (customer, amount, delivery, \"ordered_at\") VALUES ('Épicerie Vauban', 150, 'on time', '2026-03-04 08:10:00')",
  "INSERT INTO bakery_orders (customer, amount, delivery, \"ordered_at\") VALUES ('Café Lumière', 290, 'on time', '2026-03-05 07:20:00')",
  "INSERT INTO bakery_orders (customer, amount, delivery, \"ordered_at\") VALUES ('Brasserie du Port', 250, 'late', '2026-03-06 09:05:00')",
]

/**
 * APP-PAGES-KPI-036 — a dashboard tile that nests a KPI inside its own card and
 * zeroes the KPI's card spacing, so the KPI reads as the tile's content rather
 * than as a card within a card. "Total orders" starts with a T, whose crossbar
 * overhangs its advance on the left: the glyph a clipping box cuts first.
 */
const NESTED_KPI_APP = {
  name: 'kpi-nested-app',
  tables: [
    {
      name: 'bakery_orders',
      permissions: { read: 'all' },
      fields: [
        { name: 'customer', type: 'single-line-text' },
        { name: 'amount', type: 'number' },
      ],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'overview',
      path: '/overview',
      meta: { lang: 'en-US', title: 'Overview', description: 'The bakery at a glance' },
      components: [
        {
          type: 'card',
          props: { 'data-testid': 'orders-tile' },
          children: [
            {
              type: 'kpi',
              label: 'Total orders',
              dataSource: { table: 'bakery_orders' },
              kpiAggregate: { function: 'count' },
              kpiFormat: { type: 'number' },
              props: { className: 'border-0 bg-transparent p-0 shadow-none [--card-spacing:0px]!' },
            },
          ],
        },
      ],
    },
  ],
} as const

/**
 * Every element from `label` up to and including the KPI host that would clip
 * a glyph overhanging the label's box — an `overflow` of hidden or clip on
 * either axis — named by its tag and slot.
 */
const clippingBoxesUpToKpi = (label: Locator): Promise<readonly string[]> =>
  label.evaluate((element) => {
    const clipping: string[] = []
    for (let node: Element | null = element; node !== null; node = node.parentElement) {
      const style = getComputedStyle(node)
      if (
        [style.overflowX, style.overflowY].some((value) => value === 'hidden' || value === 'clip')
      ) {
        clipping.push(`${node.tagName.toLowerCase()}[${node.getAttribute('data-slot') ?? ''}]`)
      }
      if (node.getAttribute('data-component') === 'kpi') break
    }
    return clipping
  })

test.describe('US-PAGES-DATA-COMPONENTS-DATA-KPI-001: kpi card', () => {
  const kpiSchema = {
    name: 'kpi-test-app',
    tables: [
      {
        name: 'orders',
        fields: [
          { name: 'amount', type: 'number' },
          { name: 'status', type: 'single-select', options: ['pending', 'completed'] },
          { name: 'order_date', type: 'datetime' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: '1',
        name: 'dashboard',
        path: '/dashboard',
        components: [
          {
            type: 'kpi',
            label: 'Monthly Revenue',
            dataSource: {
              table: 'orders',
              filter: [{ field: 'status', operator: 'eq', value: 'completed' }],
            },
            kpiAggregate: { function: 'sum', field: 'amount' },
            kpiFormat: { type: 'currency', options: { currency: 'USD' } },
            icon: 'dollar-sign',
            trend: {
              comparisonPeriod: 'previousMonth',
              direction: 'up',
              changePercent: 12.5,
              color: 'green',
            },
          },
        ],
      },
    ],
  } as const

  test(
    "APP-PAGES-KPI-001: type: 'kpi' is a valid component type in page components",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A page with a KPI component bound to orders table with seeded data
      await startServerWithSchema(kpiSchema)
      await executeQuery([
        "INSERT INTO orders (amount, status, \"order_date\") VALUES (500, 'completed', '2025-06-01 10:00:00')",
        "INSERT INTO orders (amount, status, \"order_date\") VALUES (300, 'completed', '2025-06-15 14:00:00')",
      ])

      // WHEN: User navigates to the dashboard
      await page.goto('/dashboard')

      // THEN: The KPI component is rendered as a visible card element
      await expect(page.locator('[data-component="kpi"]')).toBeVisible()
      // The KPI card contains a computed value (sum of completed order amounts = 800)
      await expect(page.locator('[data-component="kpi"]')).toContainText('800')
    }
  )

  test(
    'APP-PAGES-KPI-002: dataSource with aggregate computes metric value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: Orders table with 3 completed orders summing to $1,750
      await startServerWithSchema(kpiSchema)
      await executeQuery([
        "INSERT INTO orders (amount, status, \"order_date\") VALUES (500, 'completed', '2025-06-01 10:00:00')",
        "INSERT INTO orders (amount, status, \"order_date\") VALUES (750, 'completed', '2025-06-10 12:00:00')",
        "INSERT INTO orders (amount, status, \"order_date\") VALUES (500, 'completed', '2025-06-20 15:00:00')",
        "INSERT INTO orders (amount, status, \"order_date\") VALUES (999, 'pending', '2025-06-25 08:00:00')",
      ])

      // WHEN: User navigates to the dashboard
      await page.goto('/dashboard')

      // THEN: KPI card displays the sum of completed orders only ($1,750), not pending
      const kpiCard = page.locator('[data-component="kpi"]')
      await expect(kpiCard).toContainText(/\$[\d,]*1[,.]?750/)
      // Pending order amount ($999) should NOT be included in the sum
      await expect(kpiCard).not.toContainText('999')
    }
  )

  test(
    'APP-PAGES-KPI-003: label displays descriptive text above the metric value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A KPI card with label "Monthly Revenue" and seeded data
      await startServerWithSchema(kpiSchema)
      await executeQuery([
        "INSERT INTO orders (amount, status, \"order_date\") VALUES (400, 'completed', '2025-06-05 10:00:00')",
      ])

      // WHEN: User navigates to the dashboard
      await page.goto('/dashboard')

      // THEN: The KPI label "Monthly Revenue" is displayed prominently
      await expect(page.getByText('Monthly Revenue')).toBeVisible()
      // The label should appear within the KPI card component
      await expect(page.locator('[data-component="kpi"]')).toContainText('Monthly Revenue')
    }
  )

  test(
    'APP-PAGES-KPI-004: format.type controls display format',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A KPI card with currency format (USD) and seeded data
      await startServerWithSchema(kpiSchema)
      await executeQuery([
        "INSERT INTO orders (amount, status, \"order_date\") VALUES (1500, 'completed', '2025-06-01 10:00:00')",
      ])

      // WHEN: User navigates to the dashboard
      await page.goto('/dashboard')

      // THEN: The metric value is formatted as USD currency with dollar sign
      const kpiValue = page
        .locator('[data-component="kpi"] [data-role="kpi-value"], [data-component="kpi"]')
        .first()
      await expect(kpiValue).toContainText('$')
      await expect(kpiValue).toContainText('1,500')
    }
  )

  test(
    'APP-PAGES-KPI-005: icon renders a Lucide icon name alongside the metric',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A KPI card with icon "dollar-sign" configured
      await startServerWithSchema(kpiSchema)
      await executeQuery([
        "INSERT INTO orders (amount, status, \"order_date\") VALUES (200, 'completed', '2025-06-01 10:00:00')",
      ])

      // WHEN: User navigates to the dashboard
      await page.goto('/dashboard')

      // THEN: An SVG icon is rendered within the KPI card
      const kpiCard = page.locator('[data-component="kpi"]')
      await expect(kpiCard).toBeVisible()
      await expect(kpiCard.locator('[data-role="kpi-icon"] svg')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-KPI-006: trend shows comparison arrow and percentage change',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A KPI card with trend configuration (up, 12.5%, green)
      await startServerWithSchema(kpiSchema)
      await executeQuery([
        "INSERT INTO orders (amount, status, \"order_date\") VALUES (600, 'completed', '2025-06-01 10:00:00')",
      ])

      // WHEN: User navigates to the dashboard
      await page.goto('/dashboard')

      // THEN: The trend indicator is visible with percentage and direction
      const kpiCard = page.locator('[data-component="kpi"]')
      await expect(kpiCard).toBeVisible()
      // Trend percentage text should be displayed
      await expect(kpiCard).toContainText('12.5%')
      // The trend row is drawn under the value
      const trendIndicator = kpiCard.locator('[data-role="kpi-trend"]')
      await expect(trendIndicator).toBeVisible()
    }
  )

  // ── The KPI on the shadcn/ui anatomy (APP-PAGES-KPI-032 to -034) ──────────
  //
  // A bakery's dashboard: a revenue card declaring every optional part (icon,
  // rising trend, daily sparkline) and an on-time ratio whose two counts are
  // its caption, so one page draws every slot shadcn/ui's section cards name.

  test(
    "APP-PAGES-KPI-032: should name the KPI's parts as shadcn/ui's dashboard cards do, beside the names they already had",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the bakery dashboard with five completed orders, two of them late
      await startServerWithSchema(KPI_ANATOMY_APP)
      await executeQuery(KPI_ANATOMY_ROWS)

      // WHEN: the owner opens the dashboard
      await page.goto('/bakery')
      const revenue = kpiCardSurface(page, 'Weekly revenue')
      await expect(revenue.locator('[data-role="kpi-value"]')).toHaveText('$1,420.00')

      // THEN: the KPI is a card whose header holds the label as its
      // description and the figure as its title
      await expect(revenue).toHaveAttribute('data-slot', 'card')
      const header = revenue.locator('[data-slot="card-header"]')
      await expect(header.locator('[data-slot="card-description"]')).toContainText('Weekly revenue')
      await expect(header.locator('[data-slot="card-description"] svg')).toBeVisible()
      await expect(header.locator('[data-slot="card-title"]')).toHaveAttribute(
        'data-role',
        'kpi-value'
      )

      // AND: the trend is an outline badge in the header's action slot, its
      // direction carried by an arrow glyph rather than by colour alone
      const trend = header.locator('[data-slot="card-action"] [data-slot="badge"]')
      await expect(trend).toHaveAttribute('data-role', 'kpi-trend')
      await expect(trend).toHaveAttribute('data-variant', 'outline')
      await expect(trend).toContainText('8.3%')
      await expect(trend.locator('svg')).toBeVisible()

      // AND: the sparkline sits in the card content, stroked in the second
      // chart colour
      const sparkline = revenue.locator('[data-slot="card-content"] [data-slot="kpi-sparkline"]')
      await expect(sparkline).toHaveAttribute('data-role', 'sparkline')
      await expectTokenBound(sparkline.locator('path, polyline').first(), 'stroke', CHART_2)

      // AND: a ratio's two counts are the card footer
      const onTime = kpiCardSurface(page, 'On-time deliveries')
      await expect(onTime.locator('[data-slot="card-footer"]')).toContainText('3 / 5')
      await expect(
        onTime.locator('[data-slot="card-footer"] [data-role="kpi-caption"]')
      ).toBeVisible()
    }
  )

  test(
    'APP-PAGES-KPI-033: should draw a KPI on the card surface, edged by a ring, with a muted label',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the bakery dashboard and its orders
      await startServerWithSchema(KPI_ANATOMY_APP)
      await executeQuery(KPI_ANATOMY_ROWS)

      // WHEN: the owner opens the dashboard
      await page.goto('/bakery')
      const revenue = kpiCardSurface(page, 'Weekly revenue')
      await expect(revenue.locator('[data-role="kpi-value"]')).toHaveText('$1,420.00')

      // THEN: the card is painted on the card ground, edged by a ring and no border
      await expectTokenBound(revenue, 'background-color', KPI_CARD)
      await expectBoxShadowDrawn(revenue, true)
      expect(await revenue.evaluate((element) => (element as HTMLElement).clientTop)).toBe(0)

      // AND: the label is written in the muted foreground, the figure in the
      // card's foreground
      await expectTokenBound(
        revenue.locator('[data-slot="card-description"]'),
        'color',
        KPI_MUTED_FOREGROUND
      )
      await expectTokenBound(
        revenue.locator('[data-slot="card-title"]'),
        'color',
        KPI_CARD_FOREGROUND
      )
    }
  )

  test(
    'APP-PAGES-KPI-034: should draw skeletons for the label and the figure while a figure the page did not carry loads, inside the same card',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the bakery dashboard reaching the browser without its answers,
      // and an aggregate read held open so the figure is still on its way
      await startServerWithSchema(KPI_ANATOMY_APP)
      await executeQuery(KPI_ANATOMY_ROWS)
      await serveWithoutPageData(page, '/bakery')
      const release = await holdAggregateRead(page)

      // WHEN: the owner opens the dashboard
      await page.goto('/bakery')

      // THEN: while loading, the revenue card keeps its card and draws two
      // skeletons where the label and the figure will sit
      const loading = page.locator('[data-component="kpi"][data-kpi-state="loading"]').first()
      await expect(loading).toBeVisible()
      const loadingCard = page
        .locator(
          '[data-component="kpi"][data-kpi-state="loading"][data-slot="card"], [data-component="kpi"][data-kpi-state="loading"] [data-slot="card"]'
        )
        .first()
      await expect(loadingCard).toBeVisible()
      await expect(loadingCard.locator('[data-slot="skeleton"]')).toHaveCount(2)

      // AND: once the read answers, the figure replaces the skeletons
      release()
      const revenue = kpiCardSurface(page, 'Weekly revenue')
      await expect(revenue.locator('[data-role="kpi-value"]')).toHaveText('$1,420.00')
      await expect(revenue.locator('[data-slot="skeleton"]')).toHaveCount(0)
      await release.stop()
      await page.unrouteAll()
    }
  )

  test(
    'APP-PAGES-KPI-035: should edge the trend badge in the border colour, as an outline badge is',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the bakery dashboard, whose revenue card declares a rising trend
      await startServerWithSchema(KPI_ANATOMY_APP)
      await executeQuery(KPI_ANATOMY_ROWS)

      // WHEN: the owner opens the dashboard
      await page.goto('/bakery')
      const trend = kpiCardSurface(page, 'Weekly revenue').locator('[data-role="kpi-trend"]')
      await expect(trend).toContainText('8.3%')

      // THEN: the badge is edged by a one-pixel line in the border colour — an
      // outline badge the reader can see, not a transparent edge that leaves the
      // percentage floating in the card
      expect(await trend.evaluate((element) => getComputedStyle(element).borderTopWidth)).toBe(
        '1px'
      )
      await expectTokenBound(trend, 'border-top-color', KPI_BORDER)
    }
  )

  test(
    'APP-PAGES-KPI-036: should not clip the first letter of the label of a KPI nested in a card with its card spacing zeroed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: an overview tile that nests the order count in its own card,
      // the KPI's own spacing zeroed so its label sits on the KPI's edge
      await startServerWithSchema(NESTED_KPI_APP)
      await executeQuery([
        "INSERT INTO bakery_orders (customer, amount) VALUES ('Café Lumière', 320)",
        "INSERT INTO bakery_orders (customer, amount) VALUES ('Hôtel des Arts Invisibles', 410)",
      ])

      // WHEN: the owner opens the overview
      await page.goto('/overview')
      const kpi = page.getByTestId('orders-tile').locator('[data-component="kpi"]')
      await expect(kpi.locator('[data-role="kpi-value"]')).toHaveText('2')
      const label = kpi.locator('[data-slot="card-description"]')
      await expect(label).toHaveText('Total orders')

      // THEN: nothing between the label and the KPI's own edge clips — the T's
      // overhang is drawn, not cut
      expect(await clippingBoxesUpToKpi(label), 'a box clips the KPI label').toEqual([])
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-KPI-016: a number format applies its declared options and the page language to the metric',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a French dashboard whose KPI averages order amounts and asks for
      // one fraction digit — the average of the four orders is 493.875
      await startServerWithSchema(FRENCH_KPI_APP)
      await executeQuery([...FOUR_ORDERS])

      // WHEN: the operator opens the dashboard
      await page.goto('/tableau-de-bord')
      const average = page.locator('[data-component="kpi"]').filter({ hasText: 'Panier moyen' })
      const total = page.locator('[data-component="kpi"]').filter({ hasText: 'Chiffre total' })

      // THEN: the average keeps one fraction digit, written the French way
      await expect(average).toContainText('493,9')
      await expect(average).not.toContainText('493.875')

      // AND: the total drops its decimals and groups thousands the French way
      // (a narrow no-break space, so any whitespace is accepted)
      await expect(total).toContainText(/1\s976/)
      await expect(total).not.toContainText('1,976')
    }
  )

  test(
    "APP-PAGES-KPI-048: a KPI bound to a view shows its figure over every record of the view, past the 100th, from an aggregate read of the view, never from the view's records",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: 150 orders, 120 paid with a coupon, and a page whose two KPIs
      // read the view of the coupon orders
      await startServerWithSchema(COUPON_VIEW_KPI_APP)
      await executeQuery(SEED_COUPON_ORDERS)
      const recordsOfView: string[] = []
      page.on('request', (request) => {
        const url = new URL(request.url())
        if (url.pathname === '/api/tables/orders/views/with_coupon/records') {
          recordsOfView.push(url.search)
        }
      })

      // WHEN: the shop manager opens the coupon page
      await page.goto('/coupons')

      // THEN: both figures cover all 120 coupon orders, not the first 100
      await expect(kpiValue(page, 'Coupon orders')).toHaveText('120')
      await expect(kpiValue(page, 'Coupon revenue')).toHaveText('3,000')

      // AND: no figure was reduced from the view's records in the browser
      await page.waitForLoadState('load')
      expect(recordsOfView, 'records of the view read for a figure').toEqual([])
    }
  )

  test(
    'APP-PAGES-KPI-CARD-REGRESSION: full workflow regression',
    { tag: '@regression' },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: consolidated configuration with seeded order data
      await startServerWithSchema(kpiSchema)
      await executeQuery([
        "INSERT INTO orders (amount, status, \"order_date\") VALUES (500, 'completed', '2025-06-01 10:00:00')",
        "INSERT INTO orders (amount, status, \"order_date\") VALUES (750, 'completed', '2025-06-10 12:00:00')",
        "INSERT INTO orders (amount, status, \"order_date\") VALUES (250, 'completed', '2025-06-20 15:00:00')",
        "INSERT INTO orders (amount, status, \"order_date\") VALUES (999, 'pending', '2025-06-25 08:00:00')",
      ])
      await page.goto('/dashboard')

      await test.step('APP-PAGES-KPI-001: KPI component renders as valid card element', async () => {
        await expect(page.locator('[data-component="kpi"]')).toBeVisible()
        // Sum of completed orders: 500 + 750 + 250 = 1500
        await expect(page.locator('[data-component="kpi"]')).toContainText('1,500')
      })

      await test.step('APP-PAGES-KPI-002: aggregate computes sum of completed orders only', async () => {
        const kpiCard = page.locator('[data-component="kpi"]')
        await expect(kpiCard).toContainText(/\$[\d,]*1[,.]?500/)
        // Pending order ($999) should not be included
        await expect(kpiCard).not.toContainText('999')
      })

      await test.step('APP-PAGES-KPI-003: label displays "Monthly Revenue"', async () => {
        await expect(page.getByText('Monthly Revenue')).toBeVisible()
        await expect(page.locator('[data-component="kpi"]')).toContainText('Monthly Revenue')
      })

      await test.step('APP-PAGES-KPI-004: currency format shows dollar sign and comma-separated value', async () => {
        const kpiCard = page.locator('[data-component="kpi"]')
        await expect(kpiCard).toContainText('$')
        await expect(kpiCard).toContainText('1,500')
      })

      await test.step('APP-PAGES-KPI-005: SVG icon rendered within KPI card', async () => {
        await expect(
          page.locator('[data-component="kpi"] [data-role="kpi-icon"] svg')
        ).toBeVisible()
      })

      await test.step('APP-PAGES-KPI-006: trend shows 12.5% with green upward indicator', async () => {
        const kpiCard = page.locator('[data-component="kpi"]')
        await expect(kpiCard).toContainText('12.5%')
        const trendIndicator = kpiCard.locator('[data-role="kpi-trend"]')
        await expect(trendIndicator).toBeVisible()
      })

      await test.step('APP-PAGES-KPI-013: a metric is coloured only once it meets a boundary', async () => {
        // Reboots onto three KPIs over one table — under the first boundary,
        // between the two, and above the second. Three bands, so "takes the
        // lowest colour" and "takes the right colour" cannot agree.
        await startServerWithSchema({
          name: 'kpi-threshold-app',
          // `orders` is carried forward VERBATIM, and that is load-bearing:
          // table ids are assigned BY ARRAY POSITION, so declaring `metrics`
          // alone would land it at id 1 and read as a RENAME of `orders` —
          // a column drop the migration refuses, and the server never binds.
          tables: [
            ...kpiSchema.tables,
            {
              name: 'metrics',
              fields: [
                { name: 'label', type: 'single-line-text' },
                { name: 'score', type: 'number' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            {
              id: '1',
              name: 'board',
              path: '/',
              meta: { lang: 'en-US', title: 'Board', description: 'Board' },
              components: (['low', 'mid', 'high'] as const).map((band) => ({
                type: 'kpi' as const,
                props: { 'data-testid': `kpi-${band}` },
                dataSource: {
                  table: 'metrics',
                  filter: [{ field: 'label', operator: 'eq' as const, value: band }],
                },
                kpiAggregate: { function: 'sum' as const, field: 'score' },
                thresholds: [
                  { value: 50, color: 'yellow' },
                  { value: 100, color: 'green' },
                ],
              })),
            },
          ],
        })
        await executeQuery(`INSERT INTO metrics (label, score) VALUES ('low', 10)`)
        await executeQuery(`INSERT INTO metrics (label, score) VALUES ('mid', 75)`)
        await executeQuery(`INSERT INTO metrics (label, score) VALUES ('high', 150)`)
        await page.goto('/')

        // THE TWO POSITIVE CASES FIRST, AND THE ORDER IS THE CRITERION: `data-threshold` is emitted
        // by the HYDRATED island only, and `toHaveCount(0)` resolves on its first poll rather than
        // retrying — so asserting the absence first would measure the loading state.
        await expect(page.getByTestId('kpi-mid').locator('[data-threshold]')).toHaveAttribute(
          'data-threshold',
          'yellow'
        )
        await expect(page.getByTestId('kpi-high').locator('[data-threshold]')).toHaveAttribute(
          'data-threshold',
          'green'
        )

        // AND a value BELOW every boundary takes no threshold colour at all.
        await expect(page.getByTestId('kpi-low')).toBeVisible()
        await expect(
          page.getByTestId('kpi-low').locator('[data-threshold]'),
          'a metric under every boundary was coloured anyway'
        ).toHaveCount(0)
      })

      await test.step('APP-PAGES-KPI-014: a threshold colour outside the drawable vocabulary is refused at boot', async () => {
        // LAST, because the assertion is that the boot REJECTS. An author who
        // wrote a colour that renders as the default has no way to tell that
        // from a threshold that simply was not met, so it is refused at decode
        // rather than widened in the renderer.
        const invalid = startServerWithSchema({
          name: 'kpi-bad-colour-app',
          tables: [
            ...kpiSchema.tables,
            {
              name: 'metrics',
              fields: [{ name: 'score', type: 'number' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            {
              id: '1',
              name: 'board',
              path: '/',
              meta: { lang: 'en-US', title: 'Board', description: 'Board' },
              components: [
                {
                  type: 'kpi',
                  dataSource: { table: 'metrics' },
                  kpiAggregate: { function: 'sum', field: 'score' },
                  thresholds: [{ value: 50, color: 'chartreuse' }],
                },
              ],
            },
          ],
        } as never)
        await expect(invalid, 'a colour the renderer cannot draw was accepted').rejects.toThrow(
          /color/i
        )
      })

      {
        await test.step('APP-PAGES-KPI-CARD-REGRESSION-2: a French operator reads KPI figures formatted as declared', async () => {
          await startServerWithSchema(FRENCH_KPI_APP, { freshDatabase: true })
        })

        await test.step('APP-PAGES-KPI-044: an avg KPI over no row shows the neutral dash, a sum of nothing 0', async () => {
          await page.goto('/tableau-de-bord')
          const kpiOf = (label: string) =>
            page.locator('[data-component="kpi"]').filter({ hasText: label })
          await expect(kpiOf('Chiffre total').locator('[data-role="kpi-value"]')).toHaveText('0')
          await expect(kpiOf('Panier moyen').locator('[data-role="kpi-value"]')).toHaveText('—')
        })

        await test.step('APP-PAGES-KPI-016: a number format applies its declared options and the page language to the metric', async () => {
          await executeQuery([...FOUR_ORDERS])
          await page.goto('/tableau-de-bord')
          await expect(
            page.locator('[data-component="kpi"]').filter({ hasText: 'Panier moyen' })
          ).toContainText('493,9')
        })
      }

      {
        await test.step('APP-PAGES-KPI-LOCALE-REGRESSION: a sales lead reads pipeline KPIs in the field precision and the page language', async () => {
          await startServerWithSchema(PIPELINE_KPI_APP, { freshDatabase: true })
          await executeQuery(PIPELINE_KPI_ROWS)
        })

        await test.step('APP-PAGES-KPI-017: a currency KPI over a whole-euro field reads grouped euros with no cents', async () => {
          await page.goto('/pipeline')
          await expect(kpiValue(page, 'Open pipeline')).toHaveText('€667,000')
        })

        await test.step('APP-PAGES-KPI-018: a currency KPI on a French page groups and places the euro the French way', async () => {
          await page.goto('/fr/pipeline')
          const expected = await page.evaluate(() =>
            new Intl.NumberFormat('fr-FR', {
              style: 'currency',
              currency: 'EUR',
              minimumFractionDigits: 0,
              maximumFractionDigits: 0,
            }).format(667_000)
          )
          await expect(kpiValue(page, 'Pipeline ouvert')).toHaveText(expected)
        })

        await test.step('APP-PAGES-KPI-019: a compact KPI on a French page reads the French compact form', async () => {
          const expected = await page.evaluate(() =>
            new Intl.NumberFormat('fr-FR', { notation: 'compact' }).format(1_200_000)
          )
          await expect(kpiValue(page, 'Contrats annuels')).toHaveText(expected)
        })

        await test.step('APP-PAGES-KPI-020: a currency KPI over a field with two decimals keeps its cents in the page language', async () => {
          const expected = await page.evaluate(() =>
            new Intl.NumberFormat('fr-FR', {
              style: 'currency',
              currency: 'EUR',
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            }).format(1559.75)
          )
          await expect(kpiValue(page, 'Factures ouvertes')).toHaveText(expected)
        })
      }

      {
        await test.step('APP-PAGES-KPI-PERMISSION-REGRESSION: a KPI holds nothing of a table its visitor may not read', async () => {
          await startServerWithSchema(hrKpisApp, { freshDatabase: true })
          await createAuthenticatedMember({ email: 'omar@hr-kpis.example' })
        })

        await test.step('APP-PAGES-KPI-021: a KPI over a table the visitor may not read holds nothing of that table', async () => {
          const html = await (await page.request.get('/dashboard')).text()
          expect(html.match(/data-island="kpi"/g) ?? []).toHaveLength(1)
          expect(html).not.toContain('settlement_amount')
        })
      }

      {
        await test.step('APP-PAGES-KPI-032: the KPI parts carry the shadcn/ui names', async () => {
          await startServerWithSchema(KPI_ANATOMY_APP, { freshDatabase: true })
          await executeQuery(KPI_ANATOMY_ROWS)
          await page.goto('/bakery')
          const revenue = kpiCardSurface(page, 'Weekly revenue')
          await expect(revenue.locator('[data-slot="card-title"]')).toHaveText('$1,420.00')
          await expect(revenue.locator('[data-slot="card-description"]')).toContainText(
            'Weekly revenue'
          )
          await expect(
            revenue.locator('[data-slot="card-action"] [data-slot="badge"]')
          ).toContainText('8.3%')
          await expect(
            revenue.locator('[data-slot="card-content"] [data-slot="kpi-sparkline"]')
          ).toBeVisible()
          await expect(
            kpiCardSurface(page, 'On-time deliveries').locator('[data-slot="card-footer"]')
          ).toContainText('3 / 5')
        })

        await test.step('APP-PAGES-KPI-033: the card ground and ring, the muted label', async () => {
          const revenue = kpiCardSurface(page, 'Weekly revenue')
          await expectTokenBound(revenue, 'background-color', KPI_CARD)
          await expectBoxShadowDrawn(revenue, true)
          await expectTokenBound(
            revenue.locator('[data-slot="card-description"]'),
            'color',
            KPI_MUTED_FOREGROUND
          )
        })

        await test.step('APP-PAGES-KPI-034: skeletons hold the label and the figure while a figure the page did not carry loads', async () => {
          await serveWithoutPageData(page, '/bakery')
          const release = await holdAggregateRead(page)
          await page.goto('/bakery')
          const loadingCard = page
            .locator(
              '[data-component="kpi"][data-kpi-state="loading"][data-slot="card"], [data-component="kpi"][data-kpi-state="loading"] [data-slot="card"]'
            )
            .first()
          await expect(loadingCard.locator('[data-slot="skeleton"]')).toHaveCount(2)
          release()
          await expect(
            kpiCardSurface(page, 'Weekly revenue').locator('[data-role="kpi-value"]')
          ).toHaveText('$1,420.00')
          await release.stop()
          await page.unrouteAll()
        })

        await test.step('APP-PAGES-KPI-035: the trend badge is edged in the border colour', async () => {
          const trend = kpiCardSurface(page, 'Weekly revenue').locator('[data-role="kpi-trend"]')
          await expect(trend).toContainText('8.3%')
          await expectTokenBound(trend, 'border-top-color', KPI_BORDER)
        })

        await test.step('APP-PAGES-KPI-036: a KPI nested in a card with zero spacing does not clip its label', async () => {
          await startServerWithSchema(NESTED_KPI_APP, { freshDatabase: true })
          await page.goto('/overview')
          const label = page
            .getByTestId('orders-tile')
            .locator('[data-component="kpi"] [data-slot="card-description"]')
          await expect(label).toHaveText('Total orders')
          expect(await clippingBoxesUpToKpi(label)).toEqual([])
        })

        await test.step('APP-PAGES-KPI-043: a KPI description is drawn under the value as the tile legend', async () => {
          await startServerWithSchema(describedKpiApp, { freshDatabase: true })
          await executeQuery('INSERT INTO orders (amount) VALUES (120)')
          await page.goto('/')
          const tile = page.locator('[data-component-type="kpi"]')
          await expect(tile).toContainText('Response grade')
          const legend = tile.getByText('Share of pages answered under 200 ms')
          const figure = tile.getByText('1', { exact: true })
          await expect(legend).toBeVisible()
          await expect(figure).toBeVisible()
          const [figureBox, legendBox] = [await figure.boundingBox(), await legend.boundingBox()]
          expect(legendBox?.y ?? 0).toBeGreaterThan(figureBox?.y ?? Number.POSITIVE_INFINITY)
        })

        await test.step('APP-PAGES-KPI-045: countDistinct and countEmpty KPIs count over every record', async () => {
          await startServerWithSchema(VALUE_COUNT_KPI_APP, { freshDatabase: true })
          await page.goto('/statistics')
          await expect(kpiValue(page, 'Customers')).toHaveText('0')
          await executeQuery([...SEVEN_ORDERS_FOUR_CUSTOMERS])
          await page.goto('/statistics')
          await expect(kpiValue(page, 'Customers')).toHaveText('4')
          await expect(kpiValue(page, 'Orders without a coupon')).toHaveText('2')
        })

        await test.step('APP-PAGES-KPI-046: a value count on a view is refused when the config is read', async () => {
          const onView = {
            ...VALUE_COUNT_KPI_APP,
            tables: VALUE_COUNT_KPI_APP.tables.map((table) => ({
              ...table,
              views: [
                {
                  id: 'with_coupon',
                  name: 'With a coupon',
                  filters: { and: [{ field: 'coupon', operator: 'isNotEmpty', value: '' }] },
                  fields: ['customer_email', 'coupon'],
                },
              ],
            })),
            pages: [
              {
                id: '1',
                name: 'statistics',
                path: '/statistics',
                components: [
                  {
                    type: 'kpi',
                    label: 'Customers',
                    dataSource: { table: 'orders', view: 'with_coupon' },
                    kpiAggregate: { function: 'countEmpty', field: 'coupon' },
                  },
                ],
              },
            ],
          } as AppEncoded
          await expect(startServerWithSchema(onView, { freshDatabase: true })).rejects.toThrow(
            /countEmpty[\s\S]*with_coupon[\s\S]*table/
          )
        })

        await test.step('APP-PAGES-KPI-048: a KPI bound to a view counts the whole view from an aggregate read', async () => {
          await startServerWithSchema(COUPON_VIEW_KPI_APP, { freshDatabase: true })
          await executeQuery(SEED_COUPON_ORDERS)
          const recordsOfView: string[] = []
          page.on('request', (request) => {
            const url = new URL(request.url())
            if (url.pathname === '/api/tables/orders/views/with_coupon/records') {
              recordsOfView.push(url.search)
            }
          })
          await page.goto('/coupons')
          await expect(kpiValue(page, 'Coupon orders')).toHaveText('120')
          await expect(kpiValue(page, 'Coupon revenue')).toHaveText('3,000')
          await page.waitForLoadState('load')
          expect(recordsOfView).toEqual([])
        })
      }
    }
  )

  /**
   * `thresholds[]` colours a value only once it meets a boundary, and accepts only the colour names
   * the renderer can draw.
   *
   * The field's own description states the first: *"applied when the metric value meets or exceeds
   * the boundary"*. A value below every boundary takes no threshold colour, so a metric under
   * target never wears the tone of one that just cleared the first bar.
   *
   * The second is one vocabulary on both sides: the renderer's map holds exactly five names, and
   * `color` refuses any other when the config is read. An open string would let a config be valid,
   * be applied, and be invisible.
   */
  test(
    'APP-PAGES-KPI-013: should colour a metric only once it meets a boundary, and refuse a colour it cannot draw',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: three KPIs over one table — under the first boundary, between the
      // two, and above the second. Three bands, so "takes the lowest colour" and
      // "takes the right colour" cannot produce the same answer twice.
      await startServerWithSchema({
        name: 'kpi-threshold-app',
        tables: [
          {
            name: 'metrics',
            fields: [
              { name: 'label', type: 'single-line-text' },
              { name: 'score', type: 'number' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            id: '1',
            name: 'board',
            path: '/',
            meta: { lang: 'en-US', title: 'Board', description: 'Board' },
            components: (['low', 'mid', 'high'] as const).map((band) => ({
              type: 'kpi' as const,
              props: { 'data-testid': `kpi-${band}` },
              dataSource: {
                table: 'metrics',
                filter: [{ field: 'label', operator: 'eq' as const, value: band }],
              },
              kpiAggregate: { function: 'sum' as const, field: 'score' },
              thresholds: [
                { value: 50, color: 'yellow' },
                { value: 100, color: 'green' },
              ],
            })),
          },
        ],
      })
      await executeQuery(`INSERT INTO metrics (label, score) VALUES ('low', 10)`)
      await executeQuery(`INSERT INTO metrics (label, score) VALUES ('mid', 75)`)
      await executeQuery(`INSERT INTO metrics (label, score) VALUES ('high', 150)`)
      // WHEN: the page renders the three thresholded metrics
      await page.goto('/')

      // THEN — THE TWO POSITIVE CASES FIRST, AND THE ORDER IS THE CRITERION.
      //
      // `data-threshold` is emitted by the HYDRATED island and by nothing in the SSR skeleton, and
      // `toHaveCount(0)` does not retry until stable — it resolves on the first poll. Asserting the
      // absence first would therefore measure the loading state, where no card has the attribute
      // yet.
      //
      // So the two cards that MUST carry the attribute are awaited first. Each
      // is a retrying assertion, so reaching them means the island has
      // hydrated, and only then is an absence on the third card evidence of
      // anything.
      await expect(page.getByTestId('kpi-mid').locator('[data-threshold]')).toHaveAttribute(
        'data-threshold',
        'yellow'
      )
      await expect(page.getByTestId('kpi-high').locator('[data-threshold]')).toHaveAttribute(
        'data-threshold',
        'green'
      )

      // AND: a value BELOW every boundary takes no threshold colour at all. The lowest threshold's
      // colour (`yellow`) is what the field's own description explicitly excludes.
      await expect(page.getByTestId('kpi-low')).toBeVisible()
      await expect(
        page.getByTestId('kpi-low').locator('[data-threshold]'),
        'a metric under every boundary was coloured anyway'
      ).toHaveCount(0)
    }
  )

  /**
   * The colour vocabulary is closed in the schema, as it is in the renderer.
   *
   * `THRESHOLD_COLOR_CLASS` knows five names. A name outside them, accepted at decode, would be
   * resolved at runtime, stamped on the element, and then drawn in the default foreground — valid,
   * applied, and invisible.
   *
   * Refused at decode rather than widened in the renderer: the five are role tokens with theme
   * meanings, and an open string cannot be given one. The KPI trend line follows the same rule.
   */
  test(
    'APP-PAGES-KPI-014: should refuse a threshold colour outside the vocabulary it can draw',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a threshold naming a colour the renderer has never known
      const invalid = startServerWithSchema({
        name: 'kpi-bad-colour-app',
        tables: [
          {
            name: 'metrics',
            fields: [{ name: 'score', type: 'number' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            id: '1',
            name: 'board',
            path: '/',
            meta: { lang: 'en-US', title: 'Board', description: 'Board' },
            components: [
              {
                type: 'kpi',
                dataSource: { table: 'metrics' },
                kpiAggregate: { function: 'sum', field: 'score' },
                thresholds: [{ value: 50, color: 'chartreuse' }],
              },
            ],
          },
        ],
      } as never)

      // WHEN: the app is started
      // THEN: boot refuses it, naming the property — an author who wrote a
      // colour that renders as the default has no way to tell that from a
      // threshold that simply was not met.
      await expect(invalid, 'a colour the renderer cannot draw was accepted').rejects.toThrow(
        /color/i
      )
    }
  )

  test(
    'APP-PAGES-KPI-017: a currency KPI over a whole-euro field reads grouped euros with no cents',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: an English pipeline dashboard summing four open deals held in a
      // whole-euro field — 250,000 + 185,000 + 132,000 + 100,000
      await startServerWithSchema(PIPELINE_KPI_APP)
      await executeQuery(PIPELINE_KPI_ROWS)

      // WHEN: the sales lead opens the dashboard
      await page.goto('/pipeline')

      // THEN: the open pipeline reads in whole euros, grouped by thousands —
      // the field's precision, not two decimals nobody entered
      await expect(kpiValue(page, 'Open pipeline')).toHaveText('€667,000')
    }
  )

  test(
    'APP-PAGES-KPI-018: a currency KPI on a French page groups and places the euro the French way',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the same whole-euro pipeline on a French page
      await startServerWithSchema(PIPELINE_KPI_APP)
      await executeQuery(PIPELINE_KPI_ROWS)

      // WHEN: the sales lead opens the French dashboard
      await page.goto('/fr/pipeline')
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr-FR')

      // THEN: the figure reads exactly as the browser writes whole euros in
      // French — grouped with a narrow space, the symbol after, no cents
      const expected = await page.evaluate(() =>
        new Intl.NumberFormat('fr-FR', {
          style: 'currency',
          currency: 'EUR',
          minimumFractionDigits: 0,
          maximumFractionDigits: 0,
        }).format(667_000)
      )
      await expect(kpiValue(page, 'Pipeline ouvert')).toHaveText(expected)
    }
  )

  test(
    'APP-PAGES-KPI-019: a compact KPI on a French page reads the French compact form',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a French page summing three annual contracts to 1,200,000 in
      // compact notation
      await startServerWithSchema(PIPELINE_KPI_APP)
      await executeQuery(PIPELINE_KPI_ROWS)

      // WHEN: the sales lead opens the French dashboard
      await page.goto('/fr/pipeline')

      // THEN: the figure is the French compact form, a decimal comma and
      // « M » — not the English `1.2M`
      const expected = await page.evaluate(() =>
        new Intl.NumberFormat('fr-FR', { notation: 'compact' }).format(1_200_000)
      )
      await expect(kpiValue(page, 'Contrats annuels')).toHaveText(expected)
    }
  )

  test(
    'APP-PAGES-KPI-020: a currency KPI over a field with two decimals keeps its cents in the page language',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: two open invoices held in a field with two decimals, on a
      // French page — 1,249.50 + 310.25
      await startServerWithSchema(PIPELINE_KPI_APP)
      await executeQuery(PIPELINE_KPI_ROWS)

      // WHEN: the accountant opens the French dashboard
      await page.goto('/fr/pipeline')

      // THEN: the total keeps its cents, written the French way — the control
      // that whole-euro rounding comes from the field and not from the KPI
      const expected = await page.evaluate(() =>
        new Intl.NumberFormat('fr-FR', {
          style: 'currency',
          currency: 'EUR',
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        }).format(1559.75)
      )
      await expect(kpiValue(page, 'Factures ouvertes')).toHaveText(expected)
    }
  )

  // ── A KPI over a table its visitor may not read ───────────────────────────
  //
  // A KPI mounts an island whose props are written into the page, and the
  // island then reads the records API itself. Over a table that API refuses
  // its visitor, the tile must hold nothing of that table — no island, no
  // field name — as a grid already does. Its label is the author's words, not
  // the table's, and may stay (APP-PAGES-KPI-011, -012 keep a label for a
  // visitor who cannot read the records). A KPI over a readable table on the
  // same page is the control that the island would otherwise be there.

  test(
    'APP-PAGES-KPI-021: a KPI over a table the visitor may not read holds nothing of that table',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: a revenue tile every signed-in person may read, and a tile of
      // disciplinary settlements only an admin may read, on one page
      await startServerWithSchema(hrKpisApp)
      await createAuthenticatedMember({ email: 'omar@hr-kpis.example' })

      // AND: the records API lists the sales to Omar, a member, and refuses him
      // the settlements
      expect((await page.request.get('/api/tables/sales/records')).status()).toBe(200)
      expect((await page.request.get('/api/tables/settlements/records')).status()).toBe(404)

      // WHEN: Omar opens the dashboard
      const html = await (await page.request.get('/dashboard')).text()

      // THEN: the revenue tile mounts, its field in its props
      expect(html.match(/data-island="kpi"/g) ?? []).toHaveLength(1)
      expect(html).toContain('quarter_revenue')

      // AND: no field of the settlements table is named anywhere in the page
      expect(html).not.toContain('settlement_amount')
    }
  )
})

/**
 * Two KPI tiles on one page (APP-PAGES-KPI-021): `sales` is readable by every
 * signed-in person, `settlements` by an admin alone.
 */
const hrKpisApp = {
  name: 'hr-kpis',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'sales',
      fields: [{ name: 'quarter_revenue', type: 'integer' }],
      permissions: { read: 'authenticated' },
    },
    {
      name: 'settlements',
      fields: [{ name: 'settlement_amount', type: 'integer' }],
      permissions: { read: ['admin'] },
    },
  ],
  pages: [
    {
      name: 'dashboard',
      path: '/dashboard',
      meta: { lang: 'en-US', title: 'Dashboard', description: 'Team figures' },
      components: [
        {
          type: 'kpi',
          label: 'Revenue',
          dataSource: { table: 'sales' },
          kpiAggregate: { function: 'sum', field: 'quarter_revenue' },
        },
        {
          type: 'kpi',
          label: 'Settlements paid',
          dataSource: { table: 'settlements' },
          kpiAggregate: { function: 'sum', field: 'settlement_amount' },
        },
      ],
    },
  ],
} as const

/**
 * A figure that needs a word of context: the tile's `description`.
 */
const describedKpiApp = {
  name: 'described-kpi-app',
  tables: [
    {
      name: 'orders',
      permissions: { read: 'all' },
      fields: [{ name: 'amount', type: 'number' }],
    },
  ],
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Sales', description: 'Sales' },
      components: [
        {
          type: 'kpi',
          label: 'Response grade',
          description: 'Share of pages answered under 200 ms',
          dataSource: { table: 'orders' },
          kpiAggregate: { function: 'count' },
        },
      ],
    },
  ],
} as unknown as AppEncoded

test.describe('US-PAGES-DATA-COMPONENTS-DATA-KPI-001: a figure with a legend', () => {
  test(
    'APP-PAGES-KPI-043: a KPI description is drawn under the value as the tile legend',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a tile declaring a legend, over one order
      await startServerWithSchema(describedKpiApp)
      await executeQuery('INSERT INTO orders (amount) VALUES (120)')

      // WHEN: the page renders
      await page.goto('/')
      const tile = page.locator('[data-component-type="kpi"]')
      await expect(tile).toContainText('Response grade')

      // THEN: the figure is drawn, and the legend sits under it
      const legend = tile.getByText('Share of pages answered under 200 ms')
      const figure = tile.getByText('1', { exact: true })
      await expect(legend).toBeVisible()
      await expect(figure).toBeVisible()
      const [figureBox, legendBox] = [await figure.boundingBox(), await legend.boundingBox()]
      expect(legendBox?.y ?? 0).toBeGreaterThan(figureBox?.y ?? Number.POSITIVE_INFINITY)
    }
  )
})

test.describe('US-PAGES-DATA-COMPONENTS-DATA-KPI-001: an average of nothing', () => {
  test(
    'APP-PAGES-KPI-044: an avg KPI over a table holding no row shows the neutral dash, never 0, while a sum of nothing still reads 0',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the French dashboard, before any order is recorded
      await startServerWithSchema(FRENCH_KPI_APP)

      // WHEN: the dashboard opens
      await page.goto('/tableau-de-bord')
      const average = page.locator('[data-component="kpi"]').filter({ hasText: 'Panier moyen' })
      const total = page.locator('[data-component="kpi"]').filter({ hasText: 'Chiffre total' })

      // THEN (control): the total of no order is 0
      await expect(total.locator('[data-role="kpi-value"]')).toHaveText('0')

      // AND: the average of no order is the KPI's neutral dash, not a computed 0
      await expect(average.locator('[data-role="kpi-value"]')).toHaveText('—')
      await expect(average).not.toContainText('NaN')
    }
  )

  test(
    'APP-PAGES-KPI-045: a countDistinct KPI shows how many different values a field holds and a countEmpty KPI how many records leave it empty, over every record of its data source',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a shop's statistics page with two counts over its orders
      await startServerWithSchema(VALUE_COUNT_KPI_APP)

      // WHEN: the page opens before any order is recorded
      await page.goto('/statistics')

      // THEN: both counts read 0, never the neutral dash: there are no
      // customers and no order without a coupon
      await expect(kpiValue(page, 'Customers')).toHaveText('0')
      await expect(kpiValue(page, 'Orders without a coupon')).toHaveText('0')

      // WHEN: seven orders from four customers are recorded, two of them
      // without a coupon (one NULL, one empty text)
      await executeQuery([...SEVEN_ORDERS_FOUR_CUSTOMERS])
      await page.goto('/statistics')

      // THEN: the shop has four different customers, not seven
      await expect(kpiValue(page, 'Customers')).toHaveText('4')

      // AND: two orders leave the coupon empty, the empty text counted like a NULL
      await expect(kpiValue(page, 'Orders without a coupon')).toHaveText('2')
    }
  )

  test(
    'APP-PAGES-KPI-046: a KPI bound to a view asking countDistinct or countEmpty is refused when the config is read, naming the view and saying to bind the table instead',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the orders table declares a view of the orders paid with a
      // coupon, and a statistics page whose one KPI reads that view or the table
      type KpiAggregate = Extract<
        NonNullable<NonNullable<AppEncoded['pages']>[number]['components']>[number],
        { type: 'kpi' }
      >['kpiAggregate']
      const couponApp = (
        dataSource: { readonly table: string; readonly view?: string },
        kpiAggregate: KpiAggregate
      ): AppEncoded => ({
        ...VALUE_COUNT_KPI_APP,
        tables: VALUE_COUNT_KPI_APP.tables.map((table) => ({
          ...table,
          views: [
            {
              id: 'with_coupon',
              name: 'With a coupon',
              filters: { and: [{ field: 'coupon', operator: 'isNotEmpty', value: '' }] },
              fields: ['customer_email', 'coupon'],
            },
          ],
        })),
        pages: [
          {
            id: '1',
            name: 'statistics',
            path: '/statistics',
            components: [{ type: 'kpi', label: 'Customers', dataSource, kpiAggregate }],
          },
        ],
      })
      const onView = { table: 'orders', view: 'with_coupon' }

      // WHEN: the app starts with a distinct count over the view
      // THEN: it is refused before the server answers, naming the function,
      // the view and the table to bind instead: a view-bound KPI reads the
      // view's records, and a distinct count of a page of them is a wrong figure
      await expect(
        startServerWithSchema(
          couponApp(onView, { function: 'countDistinct', field: 'customer_email' }),
          { mode: 'spawn' }
        )
      ).rejects.toThrow(/countDistinct[\s\S]*with_coupon[\s\S]*table/)

      // AND: an empty count over the view is refused the same way
      await expect(
        startServerWithSchema(couponApp(onView, { function: 'countEmpty', field: 'coupon' }), {
          mode: 'spawn',
        })
      ).rejects.toThrow(/countEmpty[\s\S]*with_coupon[\s\S]*table/)

      // AND (control): the same distinct count bound to the table starts
      await startServerWithSchema(
        couponApp({ table: 'orders' }, { function: 'countDistinct', field: 'customer_email' }),
        { mode: 'spawn' }
      )

      // AND (control): a count bound to the view starts, so the refusal is
      // about the two functions and not about a KPI reading a view
      await startServerWithSchema(couponApp(onView, { function: 'count' }), { mode: 'spawn' })
    }
  )
})
