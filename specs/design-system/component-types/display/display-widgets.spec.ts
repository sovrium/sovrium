/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, emptyAppTables } from '@/specs/fixtures'
import {
  expectBoxShadowDrawn,
  expectTokenBound,
  expectTokenValue,
} from '@/specs/fixtures/token-contract'
import type { Locator } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Design-System Theming Guarantees — Display Widgets (KPI)
 *
 * Source: src/presentation/islands/kpi/kpi-card.tsx
 *         src/infrastructure/css/theme/default-theme-layer.ts
 *
 * These lock the cross-cutting styling guarantees for the prebuilt KPI, gallery and chart islands:
 *
 *  - ISLAND-DEFAULTS         zero-config renders a styled, non-transparent card
 *  - ISLAND-PARTIAL          a one-token theme never unstyles the card
 *  - ISLAND-BASELINE         baseline: 'replace' keeps a neutral floor; author
 *                            values still win
 *
 * The KPI card surface = [data-component="kpi"] (the card role).
 * The value           = [data-role="kpi-value"]  (the foreground role).
 * The label           = [data-role="kpi-label"]  (the muted-foreground role).
 *
 * Every styling assertion is a TOKEN-CONTRACT read: the element
 * paints the colour role, never a literal pixel or a class string.
 */

/** Colour roles: the `--color-*` theme variable first, the shadcn variable as fallback. */
const CARD = ['--color-card', '--card'] as const
const BORDER = ['--color-border', '--border'] as const
const FOREGROUND = ['--color-foreground', '--foreground'] as const

/**
 * A custom theme's CSS is compiled at REQUEST time (only the default theme is
 * pre-compiled), so under CI contention it can land a few hundred ms after
 * navigation. The token-contract reads poll; this widens their budget for the
 * custom-theme steps so a late (but correct) paint resolves instead of racing.
 */
const CUSTOM_THEME = { timeout: 15_000 } as const

/**
 * The pixels of edge a surface draws above and below its content, read from
 * layout (`offsetHeight - clientHeight`). A border-role read alone cannot tell
 * a bordered card from a borderless one (the base layer colours every element's
 * border with the border role), so the card's edge is also measured.
 */
const edgeOf = (surface: Locator): Promise<number> =>
  surface.evaluate((el) => (el as HTMLElement).offsetHeight - el.clientHeight)

/** Builds a KPI app schema; `design` is spread in when provided. */
function kpiAppSchema(design?: Record<string, unknown>) {
  return {
    name: 'island-theming-kpi',
    ...(design ? { design } : {}),
    tables: [
      {
        // Spec-unique table name to avoid colliding with other specs that
        // define a generic `orders` table in CI shared-container mode (the
        // Postgres database is reused across test apps).
        //
        // Explicit, app-distinct table `id`: the KPI and Gallery apps share one
        // test database across this regression's `startServerWithSchema` boots.
        // Table-rename detection matches tables by `id`; without distinct ids,
        // both apps' first table auto-assigns `id: 1`, so booting the Gallery
        // app after the KPI app is misread as a `kpi_orders → gallery_products`
        // RENAME — which preserves the orders columns and then aborts on a
        // destructive drop. A distinct id per app prevents the false rename.
        id: 1,
        name: 'kpi_orders',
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
        path: '/',
        components: [
          {
            type: 'kpi',
            label: 'Monthly Revenue',
            dataSource: {
              table: 'kpi_orders',
              filter: [{ field: 'status', operator: 'eq', value: 'completed' }],
            },
            kpiAggregate: { function: 'sum', field: 'amount' },
            kpiFormat: { type: 'currency', options: { currency: 'USD' } },
            icon: 'dollar-sign',
          },
        ],
      },
    ],
  } as const
}

const SEED_ORDERS = [
  "INSERT INTO kpi_orders (amount, status, \"order_date\") VALUES (500, 'completed', '2025-06-01 10:00:00')",
  "INSERT INTO kpi_orders (amount, status, \"order_date\") VALUES (300, 'completed', '2025-06-15 14:00:00')",
]

test.describe('US-THEMING-ISLANDS-DISPLAY-WIDGETS: Display Widgets (KPI) Theming Guarantees', () => {
  // ==========================================================================
  // CONTRACT 1 — ISLAND-DEFAULTS: zero-config renders a styled card.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DISPLAY-003: zero-config KPI renders a non-transparent, styled card surface',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an app with NO design tokens set at all — pure zero-config
      await startServerWithSchema(kpiAppSchema())
      await executeQuery(SEED_ORDERS)

      // WHEN: the dashboard renders the KPI island
      await page.goto('/')
      const card = page.locator('[data-component="kpi"]')
      await expect(card).toBeVisible()
      await expect(card).toContainText('800')

      // THEN: the always-present v1 default token layer binds the card surface
      // to the card role — a real surface, never nothing.
      await expectTokenBound(card, 'background-color', CARD)

      // AND: its edge is a ring, as shadcn/ui's Card draws it, not a border.
      await expectBoxShadowDrawn(card, true)
      expect(await edgeOf(card)).toBe(0)
    }
  )

  // ==========================================================================
  // CONTRACT 4 — ISLAND-PARTIAL: a one-token theme never unstyles the card.
  // A theme that names one token still inherits every other from the floor.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DISPLAY-006: a single-token theme (primary only) keeps the KPI fully styled',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a theme that sets ONLY primary — no background/foreground/border
      await startServerWithSchema(kpiAppSchema({ colors: { primary: '#7c3aed' } }))
      await executeQuery(SEED_ORDERS)

      // WHEN: the dashboard renders the KPI island
      await page.goto('/')
      const card = page.locator('[data-component="kpi"]')
      const value = page.locator('[data-role="kpi-value"]')
      await expect(card).toBeVisible()

      // THEN: the card surface stays bound to the card role (the v1 floor fills
      // the gap the one-token theme leaves).
      await expectTokenBound(card, 'background-color', CARD, CUSTOM_THEME)

      // AND: the value text binds the foreground role (text remains legible).
      await expectTokenBound(value, 'color', FOREGROUND)

      // AND: the card still draws its ring (never collapsed).
      await expectBoxShadowDrawn(card, true, CUSTOM_THEME)
    }
  )

  // ==========================================================================
  // CONTRACT 5 — ISLAND-BASELINE (replace mode).
  //   (a) replace + primary-only  → neutral floor holds (still non-transparent)
  //   (b) replace + bg/fg/primary/border → author values win on the surface
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DISPLAY-001: baseline replace with primary-only keeps a non-transparent neutral floor',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: baseline 'replace' (swaps v1's styled look for a neutral floor)
      // with only a primary token configured.
      await startServerWithSchema(
        kpiAppSchema({ baseline: 'replace', colors: { primary: '#7c3aed' } })
      )
      await executeQuery(SEED_ORDERS)

      // WHEN: the dashboard renders the KPI island
      await page.goto('/')
      const card = page.locator('[data-component="kpi"]')
      const value = page.locator('[data-role="kpi-value"]')
      await expect(card).toBeVisible()

      // THEN: the neutral floor still defines every canonical token — the card
      // surface stays bound to the card role, never unstyled / transparent.
      await expectTokenBound(card, 'background-color', CARD, CUSTOM_THEME)

      // AND: the value text binds the foreground role, legible on that surface.
      await expectTokenBound(value, 'color', FOREGROUND)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DISPLAY-002: baseline replace with explicit author surface tokens — author values win',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: baseline 'replace' with explicit author surface/foreground tokens.
      await startServerWithSchema(
        kpiAppSchema({
          baseline: 'replace',
          colors: {
            background: '#ffffff',
            foreground: '#111111',
            primary: '#7c3aed',
            border: '#cccccc',
          },
        })
      )
      await executeQuery(SEED_ORDERS)

      // WHEN: the dashboard renders the KPI island
      await page.goto('/')
      const card = page.locator('[data-component="kpi"]')
      await expect(card).toBeVisible()

      // THEN: the author border token wins on the card surface (the card uses
      // `border-border`, which bridges to `--color-border`). This is the path
      // where author surface intent flows through to the KPI card.
      // Poll until the runtime-compiled stylesheet paints the author value — a
      // one-shot read can fire before the CSS applies.
      await expectTokenValue(card, BORDER, '#cccccc', CUSTOM_THEME)
      await expectTokenBound(card, 'border-color', BORDER, CUSTOM_THEME)

      // AND: the card surface stays bound to the card role (NOT collapsed).
      // NOTE: the KPI card uses `bg-card`, whose
      // alias bridge resolves to `var(--color-card, …)`, NOT `--color-background`.
      // So the author's `background` token does NOT recolor the *raised* surface;
      // it would recolor `bg-background` (the base surface). The raised surface therefore
      // keeps the bridge default unless the author also sets `card`. The contract
      // we lock here is the real guarantee: the surface never collapses to
      // transparent and the author's `border` intent reaches the card.
      await expectTokenBound(card, 'background-color', CARD)
    }
  )
})

/**
 * Gallery
 *
 * The gallery card surface = [data-role="gallery-card"] (class `bg-card`,
 * `border border-border`). The default-body title = `text-foreground`. Mirrors the KPI
 * card contracts above: DEFAULTS proves zero-config renders a styled,
 * non-transparent card surface; RETHEME proves an author `border` token reaches
 * the migrated `border-border` chrome.
 *
 * `gallery` is in ISLAND_COMPONENT_TYPES (it hydrates standalone), so the
 * populated card is the client-rendered React island, not the SSR skeleton.
 */
function galleryAppSchema(design?: Record<string, unknown>) {
  return {
    name: 'island-theming-gallery',
    ...(design ? { design } : {}),
    tables: [
      {
        // Namespaced table name so this fixture never collides with the many
        // other specs that define a generic `products` table. In CI
        // shared-container mode the Postgres database is reused across test
        // apps; a `products` name collision with a divergent schema triggers a
        // destructive-migration abort on boot. A spec-unique name keeps this
        // fixture isolated.
        //
        // Explicit, app-distinct table `id` (2, vs the KPI app's 1): the two
        // apps share one test database across this regression's boots, and
        // table-rename detection matches by `id`. Without a distinct id this
        // table would auto-assign `id: 1` and be misread as a rename of the
        // KPI app's `kpi_orders` table (preserving its columns, then aborting
        // on a destructive drop). See the matching note on the KPI table.
        id: 2,
        name: 'gallery_products',
        fields: [
          { name: 'name', type: 'single-line-text' },
          { name: 'price', type: 'number' },
          { name: 'created_at', type: 'datetime' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: '1',
        name: 'catalog',
        path: '/',
        components: [
          {
            type: 'gallery',
            dataSource: {
              table: 'gallery_products',
              sort: [{ field: 'created_at', direction: 'desc' }],
            },
            gridColumns: { mobile: 1, sm: 2, lg: 3 },
            galleryCard: {
              children: [{ type: 'text', element: 'h3', content: '$record.name' }],
            },
            emptyMessage: 'No products found',
          },
        ],
      },
    ],
  } as const
}

const SEED_PRODUCTS = [
  "INSERT INTO gallery_products (name, price, created_at) VALUES ('Wireless Mouse', 29, '2025-06-01 10:00:00')",
  "INSERT INTO gallery_products (name, price, created_at) VALUES ('Mechanical Keyboard', 89, '2025-06-10 14:00:00')",
]

/**
 * Chart
 *
 * `chart` is in ISLAND_COMPONENT_TYPES (it hydrates standalone), so the rendered
 * `[data-component="chart"]` SVG is the client-rendered React island. The
 * chart's axis lines are drawn with inline `stroke="var(--color-border)"`, so a
 * `design.colors.border` recolor is the canonical author-intent proof for this
 * island (the bar fill is a fixed series color, NOT a role token). DEFAULTS
 * proves the SVG renders with a real axis stroke; RETHEME proves the author
 * `border` token reaches the axis chrome.
 */
function chartAppSchema(design?: Record<string, unknown>) {
  return {
    name: 'island-theming-chart',
    ...(design ? { design } : {}),
    tables: [
      {
        // Distinct id (3) so this app never collides with the KPI (1) / Gallery
        // (2) tables that share the regression's CI database — see the rename
        // note on the KPI table.
        id: 3,
        name: 'chart_sales',
        fields: [
          { name: 'quarter', type: 'single-line-text' },
          { name: 'revenue', type: 'number' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: '1',
        name: 'sales-report',
        path: '/',
        components: [
          {
            type: 'chart',
            dataSource: { table: 'chart_sales' },
            chartType: 'bar',
            xAxis: { field: 'quarter' },
            // Grid rules declared: the chart draws no axis baseline, so the
            // horizontal rules are the chrome that carries the border role.
            yAxis: { field: 'revenue', gridLines: true },
            series: [{ field: 'revenue', label: 'Revenue', color: '#3b82f6' }],
          },
        ],
      },
    ],
  } as const
}

/**
 * The red, green and blue a colour paints, read through a 1×1 canvas so a
 * translucent paint (`color-mix(…)`, `oklab(… / 0.5)`) and an opaque token
 * compare on hue alone. A grid rule paints the border role at half strength,
 * so its alpha is not the token's — its channels are.
 */
const inkOf = (target: Locator, tokens: readonly string[]) =>
  target.evaluate(
    (element, names) => {
      const style = getComputedStyle(element)
      const token = names.find((name) => style.getPropertyValue(name).trim() !== '') ?? null
      const rgb = (paint: string): readonly number[] => {
        const canvas = document.createElement('canvas')
        canvas.width = 1
        canvas.height = 1
        const context = canvas.getContext('2d')!
        context.fillStyle = paint
        context.fillRect(0, 0, 1, 1)
        return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)]
      }
      const scratch = document.createElement('span')
      element.parentElement?.appendChild(scratch)
      scratch.style.color = token === null ? '' : `var(${token})`
      const tokenPaint = getComputedStyle(scratch).color
      scratch.remove()
      return {
        token,
        stroke: style.stroke,
        strokeRgb: rgb(style.stroke),
        tokenRgb: token === null ? [] : rgb(tokenPaint),
      }
    },
    [...tokens]
  )

/** Polls until `rule`'s stroke carries the hue of the first resolving border token. */
async function expectRuleInkedByBorder(rule: Locator, options: { timeout?: number } = {}) {
  await expect
    .poll(
      async () => {
        const ink = await inkOf(rule, BORDER)
        return (
          ink.token !== null &&
          ink.strokeRgb.length === 3 &&
          ink.strokeRgb.every((channel, i) => Math.abs(channel - (ink.tokenRgb[i] ?? -99)) <= 3)
        )
      },
      { message: 'the grid rule is inked in the border role', timeout: options.timeout ?? 5000 }
    )
    .toBe(true)
}

const SEED_CHART = [
  "INSERT INTO chart_sales (quarter, revenue) VALUES ('Q1', 5000)",
  "INSERT INTO chart_sales (quarter, revenue) VALUES ('Q2', 7000)",
]

test.describe('US-THEMING-ISLANDS-DISPLAY-WIDGETS: Display Widgets (Gallery) Theming Guarantees', () => {
  // ==========================================================================
  // CONTRACT — ISLAND-DEFAULTS: zero-config renders a styled card surface.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DISPLAY-004: zero-config gallery renders a non-transparent, styled card surface',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an app with NO design tokens set at all — pure zero-config
      await startServerWithSchema(galleryAppSchema())
      await executeQuery(SEED_PRODUCTS)

      // WHEN: the catalog renders the gallery island
      await page.goto('/')
      const card = page.locator('[data-component="gallery"] [data-role="gallery-card"]').first()
      await expect(card).toBeVisible()
      await expect(card).toContainText('Mechanical Keyboard')

      // THEN: the always-present v1 default token layer binds the card surface
      // to the card role — a real surface, never nothing.
      await expectTokenBound(card, 'background-color', CARD)

      // AND: its edge is a ring, as shadcn/ui's Card draws it, not a border.
      await expectBoxShadowDrawn(card, true)
      expect(await edgeOf(card)).toBe(0)
    }
  )

  // ==========================================================================
  // CONTRACT — ISLAND-RETHEME: an author border token reaches the card chrome.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DISPLAY-007: an author border token recolors the gallery card border',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a theme with an explicit author `border` token.
      await startServerWithSchema(
        galleryAppSchema({ colors: { primary: '#7c3aed', border: '#cccccc' } })
      )
      await executeQuery(SEED_PRODUCTS)

      // WHEN: the catalog renders the gallery island
      await page.goto('/')
      const card = page.locator('[data-component="gallery"] [data-role="gallery-card"]').first()
      await expect(card).toBeVisible()

      // THEN: the author border token wins on the card surface (the card uses
      // `border-border`, which bridges to `--color-border`).
      // Poll until the runtime-compiled stylesheet paints the author value — a
      // one-shot read can fire before the CSS applies.
      await expectTokenValue(card, BORDER, '#cccccc', CUSTOM_THEME)
      await expectTokenBound(card, 'border-color', BORDER, CUSTOM_THEME)

      // AND: the card surface stays bound to the card role (never collapses).
      await expectTokenBound(card, 'background-color', CARD)
    }
  )
})

test.describe('US-THEMING-ISLANDS-DISPLAY-WIDGETS: Display Widgets (Chart) Theming Guarantees', () => {
  // ==========================================================================
  // CONTRACT — ISLAND-DEFAULTS: zero-config chart chrome is its grid, in the border role.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DISPLAY-005: zero-config chart draws no axis baseline and inks its grid rules in the border role',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an app with NO design tokens set at all — pure zero-config
      await startServerWithSchema(chartAppSchema())
      await executeQuery(SEED_CHART)

      // WHEN: the page renders the chart island
      await page.goto('/')
      const chart = page.locator('[data-component="chart"]')
      await expect(chart).toBeVisible()

      // AND: the bars render (the SVG painted, not an empty/error state).
      const bars = page.locator('[data-component="chart"] rect[data-bar-key]')
      await expect(bars.first()).toBeVisible()

      // THEN: the chart's chrome is its grid — it draws no axis baseline — and
      // a grid rule is inked in the border role, which the always-present v1
      // default token layer defines. (A zero-height SVG `<line>` is reported
      // `hidden` by Playwright's visibility heuristic, so wait for `attached`.)
      await expect(chart.locator('.recharts-cartesian-axis-line')).toHaveCount(0)
      const gridRule = chart.locator('[data-chart-gridline]').first()
      await gridRule.waitFor({ state: 'attached', timeout: 15_000 })
      await expectRuleInkedByBorder(gridRule)
    }
  )

  // ==========================================================================
  // CONTRACT — ISLAND-RETHEME: an author border token recolors the grid rules.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DISPLAY-008: an author border token recolors the chart grid rules',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a theme with an explicit author `border` token.
      await startServerWithSchema(chartAppSchema({ colors: { border: '#dc2626' } }))
      await executeQuery(SEED_CHART)

      // WHEN: the page renders the chart island
      await page.goto('/')
      const chart = page.locator('[data-component="chart"]')
      await expect(chart).toBeVisible()

      // THEN: the grid rule is inked in the configured red — author surface
      // intent flows through to the chart's only chrome lines: the chart draws no axis baseline.
      // (Wait for `attached`: a zero-height SVG
      // `<line>` is reported `hidden` by Playwright's visibility heuristic.)
      const gridRule = chart.locator('[data-chart-gridline]').first()
      await gridRule.waitFor({ state: 'attached', timeout: 15_000 })
      await expectTokenValue(gridRule, BORDER, '#dc2626', CUSTOM_THEME)
      await expectRuleInkedByBorder(gridRule, CUSTOM_THEME)
    }
  )
})

// ============================================================================
// @regression — combined display-widget theming workflow.
// Consolidates every @spec contract in this file as a test.step() section so a
// single optimized run validates the full KPI + Gallery theming surface.
// ============================================================================

test.describe('US-THEMING-ISLANDS-DISPLAY-WIDGETS: Display Widgets Theming Regression', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DISPLAY-REGRESSION: zero-config, partial, baseline-replace, and author retheme all keep display-widget surfaces styled',
    { tag: ['@regression', '@domain:theme'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DISPLAY-003: zero-config KPI renders a styled, non-transparent card', async () => {
        await startServerWithSchema(kpiAppSchema())
        await executeQuery(SEED_ORDERS)
        await page.goto('/')
        const card = page.locator('[data-component="kpi"]')
        await expect(card).toBeVisible()
        await expect(card).toContainText('800')
        await expectTokenBound(card, 'background-color', CARD)
        await expectBoxShadowDrawn(card, true)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DISPLAY-006: a single-token (primary-only) theme keeps the KPI fully styled', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema(kpiAppSchema({ colors: { primary: '#7c3aed' } }))
        await executeQuery(SEED_ORDERS)
        await page.goto('/')
        const card = page.locator('[data-component="kpi"]')
        const value = page.locator('[data-role="kpi-value"]')
        await expect(card).toBeVisible()
        await expectTokenBound(card, 'background-color', CARD, CUSTOM_THEME)
        await expectTokenBound(value, 'color', FOREGROUND)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DISPLAY-001: baseline replace with primary-only keeps a non-transparent neutral floor', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema(
          kpiAppSchema({ baseline: 'replace', colors: { primary: '#7c3aed' } })
        )
        await executeQuery(SEED_ORDERS)
        await page.goto('/')
        const card = page.locator('[data-component="kpi"]')
        await expect(card).toBeVisible()
        await expectTokenBound(card, 'background-color', CARD, CUSTOM_THEME)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DISPLAY-002: baseline replace with explicit author surface tokens — author border wins', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema(
          kpiAppSchema({
            baseline: 'replace',
            colors: {
              background: '#ffffff',
              foreground: '#111111',
              primary: '#7c3aed',
              border: '#cccccc',
            },
          })
        )
        await executeQuery(SEED_ORDERS)
        await page.goto('/')
        const card = page.locator('[data-component="kpi"]')
        await expect(card).toBeVisible()
        await expectTokenValue(card, BORDER, '#cccccc', CUSTOM_THEME)
        await expectTokenBound(card, 'border-color', BORDER, CUSTOM_THEME)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DISPLAY-004: zero-config gallery renders a styled, non-transparent card', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema(galleryAppSchema())
        await executeQuery(SEED_PRODUCTS)
        await page.goto('/')
        const card = page.locator('[data-component="gallery"] [data-role="gallery-card"]').first()
        await expect(card).toBeVisible()
        await expect(card).toContainText('Mechanical Keyboard')
        await expectTokenBound(card, 'background-color', CARD)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DISPLAY-007: an author border token recolors the gallery card border', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema(
          galleryAppSchema({ colors: { primary: '#7c3aed', border: '#cccccc' } })
        )
        await executeQuery(SEED_PRODUCTS)
        await page.goto('/')
        const card = page.locator('[data-component="gallery"] [data-role="gallery-card"]').first()
        await expect(card).toBeVisible()
        await expectTokenValue(card, BORDER, '#cccccc', CUSTOM_THEME)
        await expectTokenBound(card, 'border-color', BORDER, CUSTOM_THEME)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DISPLAY-005: zero-config chart draws no axis baseline and inks its grid rules in the border role', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema(chartAppSchema())
        await executeQuery(SEED_CHART)
        await page.goto('/')
        const chart = page.locator('[data-component="chart"]')
        await expect(chart).toBeVisible()
        const bars = page.locator('[data-component="chart"] rect[data-bar-key]')
        await expect(bars.first()).toBeVisible()
        await expect(chart.locator('.recharts-cartesian-axis-line')).toHaveCount(0)
        const gridRule = chart.locator('[data-chart-gridline]').first()
        await gridRule.waitFor({ state: 'attached', timeout: 15_000 })
        await expectRuleInkedByBorder(gridRule)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DISPLAY-008: an author border token recolors the chart grid rules', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema(chartAppSchema({ colors: { border: '#dc2626' } }))
        await executeQuery(SEED_CHART)
        await page.goto('/')
        const chart = page.locator('[data-component="chart"]')
        await expect(chart).toBeVisible()
        const gridRule = chart.locator('[data-chart-gridline]').first()
        await gridRule.waitFor({ state: 'attached', timeout: 15_000 })
        await expectTokenValue(gridRule, BORDER, '#dc2626', CUSTOM_THEME)
        await expectRuleInkedByBorder(gridRule, CUSTOM_THEME)
      })
    }
  )
})
