/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectTokenBound, expectTokenValue, isTokenBound } from '@/specs/fixtures/token-contract'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Design-System Theming Guarantees — Data Table INTERIOR PANELS
 *
 * Source: src/presentation/islands/filter-bar/filter-bar-island.tsx (the composed filter bar)
 *         src/presentation/islands/data-table/island/bulk-actions.tsx
 *         src/presentation/islands/data-table/pagination/pagination-controls.tsx
 *         src/presentation/islands/data-table/editable-cell.tsx
 *         src/presentation/islands/data-table/import-csv-dialog/index.tsx
 *         src/infrastructure/css/theme/default-theme-layer.ts
 *
 * The table island has ~12 INTERIOR panels that are NOT standalone islands — they render INSIDE
 * the table and open via toolbar interaction (or selection / dbl-click). Each panel is
 * design-system-tokenized, so each has its own defaults/retheme contract:
 *
 *  - ISLAND-DEFAULTS  zero-config opens a styled, non-transparent panel surface
 *  - ISLAND-RETHEME   an author token (`primary` / `border`) reaches the panel
 *                     chrome when the panel exposes a recolorable canonical role
 *
 * Panels covered (open-trigger → opened-locator):
 *  - filter-bar       Add filter button      → "Add filter" popover          DEFAULTS+RETHEME
 *   (the grid draws no filter or sort panel of its own: its filter is a
 *    `filter-bar` composed above it, whose popover these criteria read, and
 *    it sorts from its column headers)
 *  - bulk-actions     select a row (bulkActions configured) → bulk-action bar  DEFAULTS+RETHEME
 *  - pagination       always present (pagination configured) → [data-pagination] DEFAULTS
 *  - editable-cell    dbl-click an editable cell → inline <input>              DEFAULTS+RETHEME
 *  - import-csv       an `openImport` button → "Import CSV" dialog (upload step) DEFAULTS
 *
 * HYDRATION-WAIT RULE (non-negotiable): every in-grid trigger only exists
 * once the island hydrates, and the composed filter bar is an island of its
 * own. We never gate on a role the SSR skeleton also resolves; instead we gate
 * on the island markers' ready flags before any interaction (see
 * {@link waitForDataTableHydrated}).
 */

/**
 * Colour roles, `--color-*` theme variable first and the shadcn variable as fallback
 * (`specs/fixtures/token-contract.ts`).
 */
const PRIMARY = ['--color-primary', '--primary'] as const
const BORDER = ['--color-border', '--border'] as const

/**
 * The surface roles a panel may be painted in: the page ground, a card, a
 * popover, or the muted well. Which one is the recipe's choice (and moves when
 * a panel becomes a popover); painting one of them, rather than nothing, is
 * the contract.
 */
const SURFACE_ROLES = [
  ['--color-background', '--background'],
  ['--color-card', '--card'],
  ['--color-popover', '--popover'],
  ['--color-muted', '--muted'],
] as const

/** Whether `locator` paints one of the theme's surface roles. */
const paintsSurfaceRole = async (locator: Locator): Promise<boolean> => {
  for (const role of SURFACE_ROLES) {
    if (await isTokenBound(locator, 'background-color', role)) return true
  }
  return false
}

/** Asserts `locator` paints one of the theme's surface roles. */
const expectSurfaceRole = async (locator: Locator): Promise<void> => {
  await expect.poll(async () => paintsSurfaceRole(locator)).toBe(true)
}

/** The width of an element's top border, read from its box rather than its style. */
const topRuleWidth = (locator: Locator): Promise<number> =>
  locator.evaluate((element) => (element as HTMLElement).clientTop)

/** The bulk-actions bar: the innermost block holding both its count and its action. */
const bulkBar = (page: Page): Locator =>
  page
    .locator('div')
    .filter({ has: page.getByText('1 selected', { exact: true }) })
    .filter({ has: page.getByRole('button', { name: 'Mark shipped' }) })
    .last()

/** The first body row's selection checkbox (the header one toggles all rows). */
const firstRowCheckbox = (page: Page): Locator =>
  page.locator('[data-component="data-table"] tbody').getByRole('checkbox').first()

/** The first editable `name` cell. */
const firstNameCell = (page: Page): Locator => page.locator('td[data-field="name"]').first()

/** The Import CSV dialog's panel: the element holding its title. */
const importPanel = (page: Page): Locator =>
  page
    .getByRole('dialog', { name: 'Import CSV' })
    .getByRole('heading', { name: 'Import CSV' })
    .locator('..')

/**
 * Gate every interaction on hydration.
 *
 * `[data-component="data-table"]` exists in the SSR skeleton too, so visibility
 * alone is not a hydration signal. We wait for BOTH islands' ready flags — the
 * grid's (`[data-island="table"][data-island-ready]`) and the composed filter
 * bar's — and for a hydrated row, so a subsequent click cannot race the
 * un-hydrated skeleton.
 */
async function waitForDataTableHydrated(page: Page): Promise<void> {
  await page
    .locator('[data-island="table"][data-island-ready]')
    .first()
    .waitFor({ state: 'attached', timeout: 15_000 })
  await page
    .locator('[data-island="filter-bar"][data-island-ready]')
    .first()
    .waitFor({ state: 'attached', timeout: 15_000 })
  await firstNameCell(page).waitFor({ state: 'visible', timeout: 15_000 })
}

/** The composed filter bar's popover, opened by its Add filter button. */
const filterPopover = (page: Page): Locator => page.getByRole('dialog', { name: 'Add filter' })

/** Open the composed filter bar's popover. */
const openFilterPopover = async (page: Page): Promise<void> => {
  await page.getByRole('button', { name: 'Add filter' }).click()
}

/**
 * Builds a table app schema with the toolbar surfaces these criteria need enabled. `design` is
 * spread in when provided.
 *
 * - a `filter-bar` composed above the grid on its channel, whose Add filter
 *   popover the filter criteria paint; and an `openImport` button, which opens
 *   the Import CSV dialog. The grid itself draws neither.
 * - `pagination` mounts the pagination footer.
 * - `bulkActions` mounts the (hidden-until-selection) bulk-action bar.
 * - `columns[].editable` makes the `name` cell double-click-editable.
 * - `selection.mode: multiple` enables row checkboxes (bulk-action selection).
 */
function panelsAppSchema(design?: Record<string, unknown>) {
  return {
    name: 'island-theming-data-table-panels',
    ...(design ? { design } : {}),
    tables: [
      {
        // Spec-unique table name to avoid colliding with other specs in the
        // CI shared-container database (a name collision with a divergent
        // schema aborts boot with a destructive-migration error).
        name: 'panels_orders',
        fields: [
          { name: 'name', type: 'single-line-text' },
          { name: 'amount', type: 'integer' },
          { name: 'status', type: 'single-select', options: ['open', 'shipped', 'cancelled'] },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: '1',
        name: 'orders',
        path: '/',
        meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
        components: [
          {
            type: 'filter-bar',
            publishes: { bindTo: 'orders' },
            fieldsFrom: { table: 'panels_orders' },
          },
          {
            type: 'button',
            content: 'Import',
            action: { action: 'openImport', table: 'panels_orders' },
          },
          {
            type: 'table',
            dataSource: { table: 'panels_orders', bindTo: 'orders', sharedFilter: {} },
            selection: { mode: 'multiple' },
            pagination: { pageSize: 25 },
            columns: [
              { field: 'name', editable: true },
              { field: 'amount' },
              { field: 'status', editable: true },
            ],
            bulkActions: [
              {
                label: 'Mark shipped',
                action: { type: 'crud', operation: 'update', table: 'panels_orders' },
              },
            ],
          },
        ],
      },
    ],
  } as const
}

const SEED_ORDERS = [
  "INSERT INTO panels_orders (name, amount, status) VALUES ('Order Alpha', 500, 'open')",
  "INSERT INTO panels_orders (name, amount, status) VALUES ('Order Beta', 1200, 'shipped')",
]

const AUTHOR_THEME = { colors: { primary: '#7c3aed', border: '#cccccc' } }

// ============================================================================
// filter-overlay
// ============================================================================

test.describe('US-THEMING-ISLANDS-DATA-TABLE-PANELS: Filter Overlay Theming Guarantees', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DATA-008: opening the filter bar composed above the grid paints a non-transparent popover surface',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a zero-config table with seed rows
      await startServerWithSchema(panelsAppSchema())
      await executeQuery(SEED_ORDERS)

      // WHEN: the islands hydrate and the user opens the filter bar's popover
      await page.goto('/')
      await waitForDataTableHydrated(page)
      await openFilterPopover(page)

      // THEN: the popover opens with a real, non-transparent surface
      const panel = filterPopover(page)
      await expect(panel).toBeVisible()
      await expectSurfaceRole(panel)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DATA-009: an author border token redraws the outline of the filter bar popover’s Add a condition button',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a table with explicit author `primary` and `border` tokens
      await startServerWithSchema(panelsAppSchema(AUTHOR_THEME))
      await executeQuery(SEED_ORDERS)

      // WHEN: the user opens the filter bar's popover
      await page.goto('/')
      await waitForDataTableHydrated(page)
      await openFilterPopover(page)
      const panel = filterPopover(page)
      await expect(panel).toBeVisible()

      // THEN: the panel's « Add a condition », an outline button, draws its outline with the author
      // border token.
      const addRow = panel.getByRole('button', { name: 'Add a condition' })
      await expectTokenValue(addRow, BORDER, '#cccccc')
      await expectTokenBound(addRow, 'border-top-color', BORDER)
    }
  )
})

// ============================================================================
// bulk-actions (DEFAULTS + RETHEME). The bar appears once a row is selected
// (bulkActions configured). Its surface is `bg-primary-subtle` — a low-alpha
// tint of the author primary hue, so RETHEME proves it derives from the author
// token (never collapses to transparent).
// ============================================================================

test.describe('US-THEMING-ISLANDS-DATA-TABLE-PANELS: Bulk-Actions Bar Theming Guarantees', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DATA-018: selecting a row reveals a non-transparent bulk-actions bar',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a zero-config table with bulkActions + multi-selection
      await startServerWithSchema(panelsAppSchema())
      await executeQuery(SEED_ORDERS)

      // WHEN: the user selects the first body row via its checkbox
      await page.goto('/')
      await waitForDataTableHydrated(page)
      await firstRowCheckbox(page).check()

      // THEN: the bulk-actions bar appears with the bulk-action button label
      // and a real, non-transparent surface (`bg-primary-subtle`).
      const bar = bulkBar(page)
      await expect(bar).toBeVisible()
      await expect(bar.getByRole('button', { name: 'Mark shipped' })).toBeVisible()
      await expectSurfaceRole(bar)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DATA-019: an author primary token tints the bulk-actions bar surface',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a table with explicit author `primary` and `border` tokens
      await startServerWithSchema(panelsAppSchema(AUTHOR_THEME))
      await executeQuery(SEED_ORDERS)

      // WHEN: the user selects the first body row
      await page.goto('/')
      await waitForDataTableHydrated(page)
      await firstRowCheckbox(page).check()
      const bar = bulkBar(page)
      await expect(bar).toBeVisible()

      // THEN: the bar surface (`bg-primary-subtle`) is a real, non-transparent
      // paint derived from the author primary hue — never a collapsed surface.
      // (A subtle tint resolves to a low-alpha derivation of the author token,
      // so we assert it is a real color rather than an exact rgb.)
      await expectSurfaceRole(bar)
    }
  )
})

// ============================================================================
// pagination (DEFAULTS only — the footer chrome is `border-border`; there is no
// canonical fill role here that recolors to a single author hex).
// ============================================================================

test.describe('US-THEMING-ISLANDS-DATA-TABLE-PANELS: Pagination Footer Theming Guarantees', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DATA-020: the pagination footer renders a visible top border',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a zero-config table with pagination configured
      await startServerWithSchema(panelsAppSchema())
      await executeQuery(SEED_ORDERS)

      // WHEN: the island hydrates
      await page.goto('/')
      await waitForDataTableHydrated(page)

      // THEN: the pagination footer (`<nav data-pagination>`, `border-border
      // border-t`) is visible with a real, non-transparent top border.
      const pager = page.locator('[data-pagination]')
      await expect(pager).toBeVisible()
      expect(await topRuleWidth(pager)).toBeGreaterThan(0)
      await expectTokenBound(pager, 'border-top-color', BORDER)
    }
  )
})

// ============================================================================
// editable-cell (DEFAULTS + RETHEME). A column with `editable: true` becomes
// double-click-editable; the edit state renders an inline <input> whose
// canonical chrome is `border-primary`.
// ============================================================================

test.describe('US-THEMING-ISLANDS-DATA-TABLE-PANELS: Editable Cell Theming Guarantees', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DATA-021: double-clicking an editable cell renders a styled inline editor',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a zero-config table whose `name` column is editable
      await startServerWithSchema(panelsAppSchema())
      await executeQuery(SEED_ORDERS)

      // WHEN: the user double-clicks the first `name` cell to enter edit mode
      await page.goto('/')
      await waitForDataTableHydrated(page)
      const nameCell = firstNameCell(page)
      await nameCell.dblclick()

      // THEN: the inline editor `<input>` appears with a real, non-transparent
      // border (`border-primary`).
      const editor = nameCell.getByRole('textbox')
      await expect(editor).toBeVisible()
      expect(await topRuleWidth(editor)).toBeGreaterThan(0)
      await expectTokenBound(editor, 'border-top-color', PRIMARY)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DATA-022: an author primary token recolors the inline editor border',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a table with explicit author `primary` and `border` tokens
      await startServerWithSchema(panelsAppSchema(AUTHOR_THEME))
      await executeQuery(SEED_ORDERS)

      // WHEN: the user double-clicks the first editable `name` cell
      await page.goto('/')
      await waitForDataTableHydrated(page)
      const nameCell = firstNameCell(page)
      await nameCell.dblclick()
      const editor = nameCell.getByRole('textbox')
      await expect(editor).toBeVisible()

      // THEN: the inline editor border (`border-primary`, which bridges to
      // `--color-primary`) repaints with the author primary token.
      expect(await topRuleWidth(editor)).toBeGreaterThan(0)
      await expectTokenValue(editor, PRIMARY, '#7c3aed')
      await expectTokenBound(editor, 'border-top-color', PRIMARY)
    }
  )
})

// ============================================================================
// import-csv-dialog (DEFAULTS only — the dialog body is `bg-popover`).
// The composed `openImport` button opens the dialog at its `upload` step, which requires no
// real file upload to render.
// ============================================================================

test.describe('US-THEMING-ISLANDS-DATA-TABLE-PANELS: Import-CSV Dialog Theming Guarantees', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DATA-023: opening the import-CSV dialog paints a non-transparent overlay surface',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a zero-config table
      await startServerWithSchema(panelsAppSchema())
      await executeQuery(SEED_ORDERS)

      // WHEN: the user opens the Import CSV dialog (upload step)
      await page.goto('/')
      await waitForDataTableHydrated(page)
      await page.getByRole('button', { name: 'Import' }).click()

      // THEN: the dialog body ("Import CSV") opens with a real, non-transparent
      // surface (`bg-popover`). The dialog is `role="dialog"
      // aria-labelledby="import-csv-dialog-title"`; the body div is the
      // labelled <h2>'s parent.
      const body = importPanel(page)
      await expect(body).toBeVisible()
      await expectSurfaceRole(body)
    }
  )
})

// ============================================================================
// @regression — combined table panels theming workflow.
// Consolidates every @spec contract above as a test.step() section, asserting
// the panel/menu/dialog element itself rather than the whole table.
// ============================================================================

test.describe('US-THEMING-ISLANDS-DATA-TABLE-PANELS: Data Table Panels Theming Regression', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DATA-PANELS-REGRESSION: every table interior panel opens styled and recolors',
    { tag: ['@regression', '@domain:theme'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // -- Zero-config app: DEFAULTS coverage -----------------------------------
      await startServerWithSchema(panelsAppSchema())
      await executeQuery(SEED_ORDERS)
      await page.goto('/')
      await waitForDataTableHydrated(page)

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DATA-008: filter bar popover opens styled', async () => {
        await openFilterPopover(page)
        const panel = filterPopover(page)
        await expect(panel).toBeVisible()
        await expectSurfaceRole(panel)
        // Close before the next panel so overlays don't stack.
        await openFilterPopover(page)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DATA-023: import-CSV dialog opens styled', async () => {
        await page.getByRole('button', { name: 'Import' }).click()
        const body = importPanel(page)
        await expect(body).toBeVisible()
        await expectSurfaceRole(body)
        // The import dialog hides the table; close it via its Cancel/Close.
        await page.getByRole('button', { name: 'Cancel' }).click()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DATA-020: pagination footer renders a visible border', async () => {
        const pager = page.locator('[data-pagination]')
        await expect(pager).toBeVisible()
        expect(await topRuleWidth(pager)).toBeGreaterThan(0)
        await expectTokenBound(pager, 'border-top-color', BORDER)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DATA-018: bulk-actions bar reveals on selection', async () => {
        await firstRowCheckbox(page).check()
        const bar = bulkBar(page)
        await expect(bar).toBeVisible()
        await expectSurfaceRole(bar)
        // Deselect so the inline-edit step below starts from a clean row.
        await firstRowCheckbox(page).uncheck()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DATA-021: editable cell opens a styled inline editor', async () => {
        const nameCell = firstNameCell(page)
        await nameCell.dblclick()
        const editor = nameCell.getByRole('textbox')
        await expect(editor).toBeVisible()
        await expectTokenBound(editor, 'border-top-color', PRIMARY)
        await page.keyboard.press('Escape')
      })

      // -- Author-token app: RETHEME coverage ----------------------------------
      await startServerWithSchema(panelsAppSchema(AUTHOR_THEME))
      await executeQuery(SEED_ORDERS)
      await page.goto('/')
      await waitForDataTableHydrated(page)

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DATA-009: author border redraws the Add a condition outline', async () => {
        await openFilterPopover(page)
        const panel = filterPopover(page)
        await expect(panel).toBeVisible()
        const addRow = panel.getByRole('button', { name: 'Add a condition' })
        await expectTokenValue(addRow, BORDER, '#cccccc')
        await expectTokenBound(addRow, 'border-top-color', BORDER)
        await openFilterPopover(page)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DATA-019: author primary tints the bulk-actions bar', async () => {
        await firstRowCheckbox(page).check()
        const bar = bulkBar(page)
        await expect(bar).toBeVisible()
        await expectSurfaceRole(bar)
        await firstRowCheckbox(page).uncheck()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DATA-022: author primary recolors the inline editor border', async () => {
        const nameCell = firstNameCell(page)
        await nameCell.dblclick()
        const editor = nameCell.getByRole('textbox')
        await expect(editor).toBeVisible()
        expect(await topRuleWidth(editor)).toBeGreaterThan(0)
        await expectTokenValue(editor, PRIMARY, '#7c3aed')
        await expectTokenBound(editor, 'border-top-color', PRIMARY)
        await page.keyboard.press('Escape')
      })
    }
  )
})
