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
 * E2E specs for three inputs of the table's display layer: a declared currency code, a declared
 * row-number column, and the width of the viewport it is drawn into.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-table.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-TABLE-DISPLAY-CONFIG
 *
 * ## 1. `currency` renders the code its field declares
 *
 * The field's `currency`, `precision`, `symbolPosition` and `thousandsSeparator` decide how the
 * `currency` column format writes an amount (`src/presentation/islands/data-table/formatting.tsx`):
 * a field declaring `currency: EUR` reads in euros, never behind a default `$`.
 *
 * ## 2. `showRowNumbers` draws a row-number column
 *
 * The numbering counts through the view, across pages.
 *
 * ## 3. The controls row fits a phone
 *
 * The grid draws no toolbar: its controls are page components laid out in a row above it — the row
 * the library block `block/data-table-toolbar` writes, a `role="toolbar"` container wrapping its
 * search box, filter bar and buttons. That row must fit a phone: when it overflows, the page body
 * itself does not scroll, so the controls past the fold are silently unreachable. Any app composes
 * the same row, so it is held once here.
 *
 * Single-dialect (postgres default): all three are client-side render concerns.
 */

/**
 * What the page language writes before and after the digits of a euro amount,
 * read from the browser's own `Intl` — French puts nothing before and a
 * no-break space plus `€` after.
 */
const euroPattern = (page: Page, locale: string) =>
  page.evaluate((tag) => {
    const parts = new Intl.NumberFormat(tag, { style: 'currency', currency: 'EUR' }).formatToParts(
      1234.5
    )
    const digits = /^(integer|group|decimal|fraction)$/
    const first = parts.findIndex((part) => digits.test(part.type))
    const last = parts.findLastIndex((part) => digits.test(part.type))
    return {
      before: parts
        .slice(0, first)
        .map((part) => part.value)
        .join(''),
      after: parts
        .slice(last + 1)
        .map((part) => part.value)
        .join(''),
    }
  }, locale)

const displayConfigApp = {
  name: 'data-table-display-config-app',
  tables: [
    {
      name: 'products',
      fields: [
        { name: 'name', type: 'single-line-text' },
        {
          name: 'unit_price',
          type: 'currency',
          currency: 'EUR',
          precision: 2,
          thousandsSeparator: 'comma',
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'products',
      name: 'products',
      path: '/products',
      meta: { lang: 'en-US', title: 'Products', description: 'Product catalogue' },
      components: [
        // The controls row the library block `block/data-table-toolbar` lays
        // out above a grid: a search box, a filter bar and the action buttons,
        // in one `role="toolbar"` row that wraps on a phone.
        {
          type: 'container',
          element: 'div',
          props: {
            role: 'toolbar',
            'aria-label': 'Product controls',
            className: 'flex flex-wrap items-center gap-2',
          },
          children: [
            {
              type: 'search-input',
              placeholder: 'Search products',
              publishes: { bindTo: 'products', param: 'q' },
            },
            {
              type: 'filter-bar',
              publishes: { bindTo: 'products' },
              fieldsFrom: { table: 'products' },
            },
            {
              type: 'container',
              element: 'div',
              props: { className: 'flex items-center gap-2 sm:ml-auto' },
              children: [
                {
                  type: 'button',
                  label: 'Export CSV',
                  variant: 'outline',
                  size: 'sm',
                  icon: 'download',
                  action: {
                    type: 'fetch',
                    mode: 'download',
                    url: '/api/tables/products/export?format=csv',
                    filename: 'products.csv',
                  },
                },
                {
                  type: 'button',
                  label: 'Import CSV',
                  variant: 'outline',
                  size: 'sm',
                  icon: 'upload',
                  action: { action: 'openImport', table: 'products' },
                },
              ],
            },
          ],
        },
        {
          type: 'table',
          dataSource: {
            table: 'products',
            sort: [{ field: 'name', direction: 'asc' }],
            bindTo: 'products',
            sharedFilter: {},
          },
          columns: [
            { field: 'name', label: 'Name' },
            { field: 'unit_price', label: 'Unit price', format: 'currency' },
          ],
          showRowNumbers: true,
          pagination: { pageSize: 3 },
        },
      ],
    },
  ],
} as const

const PRODUCT_ROWS = [
  `INSERT INTO products (name, unit_price) VALUES
     ('Anvil', 1234.5),
     ('Bolt', 0.35),
     ('Cog', 12.4),
     ('Drill', 99.99),
     ('Elbow', 7)`,
]

const gridReady = async (page: Page): Promise<void> => {
  await page.goto('/products')
  await expect(page.getByRole('table')).toBeVisible()
  // Page 1 holds the first three rows; wait for the last so the hydrated island
  // has replaced the SSR skeleton.
  await expect(page.getByRole('row').filter({ hasText: 'Cog' })).toBeVisible()
}

/** The unit-price cell of the row naming `name`. */
const priceOf = (page: Page, name: string) =>
  page.getByRole('row').filter({ hasText: name }).locator('[data-field="unit_price"]')

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-DISPLAY-CONFIG: declared display config', () => {
  test(
    'APP-PAGES-DATATABLE-DISPLAYCFG-001: a currency column renders the symbol and grouping of the code its field declares',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a currency field declaring EUR, precision 2, comma grouping
      await startServerWithSchema(displayConfigApp)
      await executeQuery(PRODUCT_ROWS)

      // WHEN: the grid renders
      await gridReady(page)

      // THEN: the declared code decides the symbol.
      await expect(priceOf(page, 'Bolt')).toHaveText('€0.35')

      // AND: the declared precision and grouping are honoured too.
      await expect(priceOf(page, 'Anvil')).toHaveText('€1,234.50')

      // AND: a whole number still gains the declared two decimals. Elbow is the row that shows
      // `precision` — without it the value would print as `7` — but it is the fifth row, and this
      // grid pages three to a page, so it has to be reached rather than assumed visible.
      await page.getByRole('button', { name: 'Next page' }).click()
      await expect(priceOf(page, 'Elbow')).toHaveText('€7.00')
    }
  )

  test(
    'APP-PAGES-DATATABLE-DISPLAYCFG-002: showRowNumbers renders a row-number column that keeps counting across pages',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a grid declaring showRowNumbers, paginated 3 to a page
      await startServerWithSchema(displayConfigApp)
      await executeQuery(PRODUCT_ROWS)

      // WHEN: the first page renders
      await gridReady(page)

      // THEN: each row carries its ordinal.
      await expect(page.locator('tbody [data-row-number]')).toHaveText(['1', '2', '3'])

      // WHEN: the reader moves to the second page
      await page.getByRole('button', { name: 'Next page' }).click()
      await expect(page.getByRole('row').filter({ hasText: 'Drill' })).toBeVisible()

      // THEN: numbering continues through the view rather than restarting. A
      // per-page 1..3 would make two different rows both "row 1", which is the
      // one thing a row number exists to prevent.
      await expect(page.locator('tbody [data-row-number]')).toHaveText(['4', '5'])
    }
  )

  test(
    'APP-PAGES-DATATABLE-DISPLAYCFG-003: the controls row above the grid fits a 375px viewport instead of overflowing its container',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a grid with the full controls row composed above it
      await startServerWithSchema(displayConfigApp)
      await executeQuery(PRODUCT_ROWS)

      // WHEN: it is drawn on a phone-width viewport
      await page.setViewportSize({ width: 375, height: 800 })
      await gridReady(page)

      // THEN: the row's content fits the box it is drawn in: the composed row wraps rather than
      // leaving controls past the fold.
      const toolbar = page.getByRole('toolbar', { name: 'Product controls' })
      await expect(toolbar).toBeVisible()

      const fit = await toolbar.evaluate((el: Element) => ({
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
      }))
      expect(
        fit.scrollWidth,
        `controls row is ${String(fit.scrollWidth)}px inside a ${String(fit.clientWidth)}px box — it must wrap, not overflow`
      ).toBeLessThanOrEqual(fit.clientWidth + 1)

      // AND: the page as a whole does not scroll sideways: a control, proving the measurement above
      // reads the row rather than a page that was already too wide for the viewport.
      const bodyFits = await page.evaluate(() => document.body.scrollWidth <= window.innerWidth + 1)
      expect(bodyFits).toBe(true)
    }
  )

  // ==========================================================================
  // 4. A DECLARED CODE drives the symbol — not the field's TYPE
  //
  // A `formula` computing `unit_price * quantity` is money too. `FormulaFieldSchema` takes the five
  // display properties `CurrencyFieldSchema` has, and the renderer keys on the declared code
  // (`resolveCurrencyOptions`, `islands/data-table/formatting.tsx`), so the computed column and the
  // summary total under it print the same currency as the column they are multiplied from. Written
  // as an assertion about what the reader SEES: reaching for the prop struct or the data attribute
  // would re-state the implementation rather than the behaviour.
  //
  // Its own fixture, deliberately: the three criteria above share a grid and a
  // page size, and adding columns to it would quietly re-index their row and
  // toolbar measurements.
  // ==========================================================================

  const formulaCurrencyApp = {
    name: 'data-table-formula-currency-app',
    tables: [
      {
        name: 'invoices',
        fields: [
          { name: 'name', type: 'single-line-text' },
          { name: 'quantity', type: 'integer' },
          {
            name: 'unit_price',
            type: 'currency',
            currency: 'EUR',
            precision: 2,
            thousandsSeparator: 'comma',
          },
          // Money computed from money. Nothing is inferred from `unit_price` —
          // a formula may reference several fields or none — so the code is
          // declared here explicitly.
          {
            name: 'line_total',
            type: 'formula',
            formula: 'unit_price * quantity',
            resultType: 'decimal',
            currency: 'EUR',
            precision: 2,
            thousandsSeparator: 'comma',
          },
          // CONTROL: the same expression declaring NO currency. It must keep
          // the USD default. Without this arm, a change that simply painted
          // every `format: currency` column with a euro sign would satisfy the
          // assertions above it.
          {
            name: 'line_total_undeclared',
            type: 'formula',
            formula: 'unit_price * quantity',
            resultType: 'decimal',
          },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: 'invoices',
        name: 'invoices',
        path: '/invoices',
        meta: { lang: 'en-US', title: 'Invoices', description: 'Invoice lines' },
        components: [
          {
            type: 'table',
            dataSource: { table: 'invoices', sort: [{ field: 'name', direction: 'asc' }] },
            columns: [
              { field: 'name', label: 'Name' },
              { field: 'unit_price', label: 'Unit price', format: 'currency' },
              { field: 'line_total', label: 'Line total', format: 'currency' },
              { field: 'line_total_undeclared', label: 'Untagged total', format: 'currency' },
            ],
            summary: [{ field: 'line_total', function: 'sum', label: 'Total' }],
          },
        ],
      },
    ],
  } as const

  const INVOICE_ROWS = [
    `INSERT INTO invoices (name, quantity, unit_price) VALUES
       ('Anvil', 2, 1234.50),
       ('Bolt', 3, 28.63)`,
  ]

  test(
    'APP-PAGES-DATATABLE-DISPLAYCFG-004: a formula column renders the currency it declares, and one that declares none keeps the default',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a formula over money declaring EUR, beside an identical formula
      // declaring nothing
      await startServerWithSchema(formulaCurrencyApp)
      await executeQuery(INVOICE_ROWS)

      // WHEN: the grid renders
      await page.goto('/invoices')
      await expect(page.getByRole('table')).toBeVisible()
      await expect(page.getByRole('row').filter({ hasText: 'Bolt' })).toBeVisible()

      const cell = (row: string, field: string) =>
        page.getByRole('row').filter({ hasText: row }).locator(`[data-field="${field}"]`)

      // THEN: the source amount carries the euro sign it declares. This is the control that
      // separates "the formula column is wrong" from "currency rendering is wrong".
      await expect(cell('Bolt', 'unit_price')).toHaveText('€28.63')

      // AND: the computed amount beside it carries the SAME sign: the wrong currency directly next
      // to the right one, for a value derived from it, is what this criterion rules out.
      await expect(cell('Bolt', 'line_total')).toHaveText('€85.89')

      // AND: the declared precision and grouping travel with the code, so a
      // four-figure computed total groups the way its author asked.
      await expect(cell('Anvil', 'line_total')).toHaveText('€2,469.00')

      // AND: the formula that declares nothing still prints the USD default.
      // Declaring nothing means "unchanged", not "inherit from a neighbour".
      await expect(cell('Bolt', 'line_total_undeclared')).toHaveText('$85.89')

      // AND: the summary total under the column agrees with the cells above it.
      // The footer formats through the same `resolveCurrencyOptions`, and a
      // total that disagreed with its own column about what the money is worth
      // would be worse than either being wrong alone.
      await expect(page.getByText('€2,554.89')).toBeVisible()
    }
  )

  // ==========================================================================
  // 5. The page language places the symbol; a declared separator groups the digits
  //
  // Numbers and currency follow the page language. The two choices are independent: the separator
  // is the author's statement about how the digits are grouped, where the symbol goes is the
  // reader's language. A field declaring `thousandsSeparator: space` therefore reads `9 600 €` on a
  // French page, and only a declared `symbolPosition` moves the symbol.
  //
  // Three fields, three separators, so each one has its control beside it: `space`, `none`, which
  // keeps its digits ungrouped, and `period`, which keeps its comma decimal — the last two would
  // both read differently if the page language had simply taken over the grouping too. The English
  // page is the control that an English reader sees the symbol first.
  //
  // The French gap before the euro sign is the browser's own `Intl` output (a
  // no-break space), taken from the same browser rather than hard-coded.
  // ==========================================================================

  const renovationBudgetsApp = {
    name: 'data-table-renovation-budgets-app',
    tables: [
      {
        name: 'renovations',
        fields: [
          { name: 'name', type: 'single-line-text' },
          {
            name: 'budget',
            type: 'currency',
            currency: 'EUR',
            precision: 0,
            thousandsSeparator: 'space',
          },
          {
            name: 'ceiling',
            type: 'currency',
            currency: 'EUR',
            precision: 0,
            thousandsSeparator: 'none',
          },
          {
            name: 'deposit',
            type: 'currency',
            currency: 'EUR',
            precision: 2,
            thousandsSeparator: 'period',
          },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: (
      [
        ['renovations', '/renovations', 'en-US', 'Renovations'],
        ['chantiers', '/fr/chantiers', 'fr-FR', 'Chantiers'],
      ] as const
    ).map(([name, path, lang, title]) => ({
      id: name,
      name,
      path,
      meta: { lang, title, description: title },
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'renovations' },
          columns: [
            { field: 'name', label: 'Name' },
            { field: 'budget', label: 'Budget' },
            { field: 'ceiling', label: 'Ceiling', format: 'currency' as const },
            { field: 'deposit', label: 'Deposit', format: 'currency' as const },
          ],
        },
      ],
    })),
  } as const

  const DUBOIS_KITCHEN =
    "INSERT INTO renovations (name, budget, ceiling, deposit) VALUES ('Cuisine Dubois', 9600, 48500, 1234.5)"

  test(
    'APP-PAGES-DATATABLE-DISPLAYCFG-005: on a French page a currency amount whose field declares its separator but no symbol position puts the symbol where French does, grouped by the declared separator',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a kitchen renovation with a 9,600 euro budget grouped by a space,
      // a 48,500 euro ceiling declared ungrouped, and a 1,234.50 euro deposit
      // grouped by a period — none of the three declaring a symbol position
      await startServerWithSchema(renovationBudgetsApp)
      await executeQuery(DUBOIS_KITCHEN)

      // WHEN: the site manager opens the French register
      await page.goto('/fr/chantiers')
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr-FR')
      const row = page.getByRole('row').filter({ hasText: 'Cuisine Dubois' })
      await expect(row).toHaveCount(1)
      const french = await euroPattern(page, 'fr-FR')

      // THEN (control): French writes the euro sign after the amount
      expect(french.before).toBe('')
      expect(french.after).toContain('€')

      // THEN: the budget reads `9 600 €` — the declared space between the
      // digits, the French place for the symbol
      await expect(row.locator('[data-field="budget"]')).toHaveText(`9 600${french.after}`)

      // AND: the ungrouped ceiling stays ungrouped, the symbol after it
      await expect(row.locator('[data-field="ceiling"]')).toHaveText(`48500${french.after}`)

      // AND: the period-grouped deposit keeps its period and comma decimal
      await expect(row.locator('[data-field="deposit"]')).toHaveText(`1.234,50${french.after}`)

      // WHEN: the same register is opened on the English page
      await page.goto('/renovations')
      const englishRow = page.getByRole('row').filter({ hasText: 'Cuisine Dubois' })
      await expect(englishRow).toHaveCount(1)

      // THEN (control): an English reader sees the symbol first, the digits grouped as declared
      await expect(englishRow.locator('[data-field="budget"]')).toHaveText('€9 600')
      await expect(englishRow.locator('[data-field="ceiling"]')).toHaveText('€48500')
      await expect(englishRow.locator('[data-field="deposit"]')).toHaveText('€1.234,50')
    }
  )

  // ==========================================================================
  // 6. A formula that is money reads as money in any grid
  //
  // A `formula` field declaring `format: currency` reads like a `currency` field's cell, in the
  // page language, in a grid whose column does not repeat `format: currency`: the field's own
  // declaration is the author's statement that the number is an amount. The operator console's
  // Records grid is the plainest case: it derives its columns from the table and never declares a
  // column format at all.
  //
  // Three grids over the same record: an authored English grid and an
  // authored French grid, neither declaring a column format, and a French
  // grid bound to the table the URL names, whose columns are derived.
  // ==========================================================================

  const weightedPipelineGrid = {
    type: 'table' as const,
    dataSource: { table: 'deals' },
    columns: [
      { field: 'name', label: 'Deal' },
      { field: 'weighted_value', label: 'Weighted value' },
    ],
  }

  const weightedPipelineApp = {
    name: 'data-table-weighted-pipeline-app',
    tables: [
      {
        name: 'deals',
        fields: [
          { name: 'name', type: 'single-line-text' },
          {
            name: 'value',
            type: 'currency',
            currency: 'EUR',
            precision: 0,
            thousandsSeparator: 'space',
          },
          { name: 'probability', type: 'integer' },
          // The value the pipeline can count on: the deal's value times its
          // chance of closing — an amount, and declared as one.
          {
            name: 'weighted_value',
            type: 'formula',
            formula: 'value * probability / 100',
            resultType: 'number',
            format: 'currency',
            currency: 'EUR',
            precision: 0,
            thousandsSeparator: 'space',
          },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: 'deals',
        name: 'deals',
        path: '/deals',
        meta: { lang: 'en-US', title: 'Deals', description: 'Weighted pipeline' },
        components: [weightedPipelineGrid],
      },
      {
        id: 'affaires',
        name: 'affaires',
        path: '/fr/affaires',
        meta: { lang: 'fr-FR', title: 'Affaires', description: 'Pipeline pondéré' },
        components: [weightedPipelineGrid],
      },
      {
        id: 'registre',
        name: 'registre',
        path: '/fr/registre/:table',
        meta: { lang: 'fr-FR', title: 'Registre', description: 'Les lignes de la table' },
        components: [
          {
            type: 'table',
            props: { 'data-testid': 'records' },
            dataSource: { table: '$param.table' },
            columnsFrom: 'table',
          },
        ],
      },
    ],
  } as const

  const SAINT_ROCH_DEAL =
    "INSERT INTO deals (name, value, probability) VALUES ('Clinique du Hérisson Poli portal', 78000, 60)"

  test(
    'APP-PAGES-DATATABLE-DISPLAYCFG-006: a formula declaring format currency reads as an amount in the page language in a grid whose column declares no format, derived columns included',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a 78,000 euro deal at 60 %, whose weighted value — a formula
      // declaring `format: currency`, EUR, whole euros, grouped by a space —
      // is 46,800 euros
      await startServerWithSchema(weightedPipelineApp)
      await executeQuery(SAINT_ROCH_DEAL)

      // WHEN: the sales lead opens the English pipeline, whose column declares
      // no format
      await page.goto('/deals')
      const row = page.getByRole('row').filter({ hasText: 'Clinique du Hérisson Poli portal' })
      await expect(row).toHaveCount(1)

      // THEN: the weighted value reads as euros, never the bare `46800`
      await expect(row.locator('[data-field="weighted_value"]')).toHaveText('€46 800')

      // WHEN: she opens the French pipeline
      await page.goto('/fr/affaires')
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr-FR')
      const french = await euroPattern(page, 'fr-FR')
      const frenchRow = page
        .getByRole('row')
        .filter({ hasText: 'Clinique du Hérisson Poli portal' })
      await expect(frenchRow).toHaveCount(1)

      // THEN: it reads `46 800 €`, as the deal value's own currency cell would
      await expect(frenchRow.locator('[data-field="weighted_value"]')).toHaveText(
        `46 800${french.after}`
      )

      // WHEN: she opens the French register bound to the table the URL names,
      // whose columns are derived from the table and carry no format
      await page.goto('/fr/registre/deals')
      const derivedRow = page
        .getByTestId('records')
        .getByRole('row')
        .filter({ hasText: 'Clinique du Hérisson Poli portal' })
      await expect(derivedRow).toHaveCount(1)

      // THEN (control): the deal value itself is a currency cell in French
      await expect(derivedRow.locator('[data-field="value"]')).toHaveText(`78 000${french.after}`)

      // AND: the weighted value beside it reads the same way
      await expect(derivedRow.locator('[data-field="weighted_value"]')).toHaveText(
        `46 800${french.after}`
      )
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized pass over the same grid.
  // ==========================================================================
  test(
    'APP-PAGES-DATATABLE-DISPLAYCFG-REGRESSION: the grid honours a declared currency code and row numbering, and the controls row above it fits a phone',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      await startServerWithSchema(displayConfigApp)
      await executeQuery(PRODUCT_ROWS)
      await gridReady(page)

      await test.step('APP-PAGES-DATATABLE-DISPLAYCFG-001: a declared currency code drives symbol and grouping', async () => {
        await expect(priceOf(page, 'Bolt')).toHaveText('€0.35')
        await expect(priceOf(page, 'Anvil')).toHaveText('€1,234.50')
      })

      await test.step('APP-PAGES-DATATABLE-DISPLAYCFG-002: row numbers render and continue across pages', async () => {
        await expect(page.locator('tbody [data-row-number]')).toHaveText(['1', '2', '3'])
        await page.getByRole('button', { name: 'Next page' }).click()
        await expect(page.getByRole('row').filter({ hasText: 'Drill' })).toBeVisible()
        await expect(page.locator('tbody [data-row-number]')).toHaveText(['4', '5'])
      })

      await test.step('APP-PAGES-DATATABLE-DISPLAYCFG-003: the controls row above the grid fits a 375px viewport', async () => {
        await page.setViewportSize({ width: 375, height: 800 })
        const toolbar = page.getByRole('toolbar', { name: 'Product controls' })
        await expect(toolbar).toBeVisible()
        const fit = await toolbar.evaluate((el: Element) => ({
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
        }))
        expect(fit.scrollWidth).toBeLessThanOrEqual(fit.clientWidth + 1)
      })

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })

        const { cell } =
          await test.step('APP-PAGES-DATATABLE-DISPLAYCFG-REGRESSION-2: a computed money column and the total beneath it agree on the currency the field declares', async () => {
            await startServerWithSchema(formulaCurrencyApp, { freshDatabase: true })
            await executeQuery(INVOICE_ROWS)
            await page.goto('/invoices')
            await expect(page.getByRole('table')).toBeVisible()
            await expect(page.getByRole('row').filter({ hasText: 'Bolt' })).toBeVisible()

            const cell = (row: string, field: string) =>
              page.getByRole('row').filter({ hasText: row }).locator(`[data-field="${field}"]`)

            return { cell }
          })

        await test.step('APP-PAGES-DATATABLE-DISPLAYCFG-004: a formula column renders its declared currency', async () => {
          await expect(cell('Bolt', 'unit_price')).toHaveText('€28.63')
          await expect(cell('Bolt', 'line_total')).toHaveText('€85.89')
          await expect(cell('Anvil', 'line_total')).toHaveText('€2,469.00')
        })

        await test.step('APP-PAGES-DATATABLE-DISPLAYCFG-004: a formula declaring no currency keeps the default', async () => {
          await expect(cell('Bolt', 'line_total_undeclared')).toHaveText('$85.89')
        })

        await test.step('APP-PAGES-DATATABLE-DISPLAYCFG-004: the summary total agrees with its column', async () => {
          await expect(page.getByText('€2,554.89')).toBeVisible()
        })
      }

      await test.step('APP-PAGES-DATATABLE-DISPLAYCFG-005: a French page places the symbol, the declared separator groups the digits', async () => {
        await startServerWithSchema(renovationBudgetsApp, { freshDatabase: true })
        await executeQuery(DUBOIS_KITCHEN)
        await page.goto('/fr/chantiers')
        const french = await euroPattern(page, 'fr-FR')
        expect(french.before).toBe('')
        const row = page.getByRole('row').filter({ hasText: 'Cuisine Dubois' })
        await expect(row.locator('[data-field="budget"]')).toHaveText(`9 600${french.after}`)
        await expect(row.locator('[data-field="ceiling"]')).toHaveText(`48500${french.after}`)
        await expect(row.locator('[data-field="deposit"]')).toHaveText(`1.234,50${french.after}`)
        await page.goto('/renovations')
        const englishRow = page.getByRole('row').filter({ hasText: 'Cuisine Dubois' })
        await expect(englishRow.locator('[data-field="budget"]')).toHaveText('€9 600')
        await expect(englishRow.locator('[data-field="ceiling"]')).toHaveText('€48500')
      })

      await test.step('APP-PAGES-DATATABLE-DISPLAYCFG-006: a currency formula reads as an amount in authored and derived grids', async () => {
        await startServerWithSchema(weightedPipelineApp, { freshDatabase: true })
        await executeQuery(SAINT_ROCH_DEAL)
        await page.goto('/deals')
        await expect(
          page
            .getByRole('row')
            .filter({ hasText: 'Clinique du Hérisson Poli portal' })
            .locator('[data-field="weighted_value"]')
        ).toHaveText('€46 800')
        await page.goto('/fr/affaires')
        const french = await euroPattern(page, 'fr-FR')
        await expect(
          page
            .getByRole('row')
            .filter({ hasText: 'Clinique du Hérisson Poli portal' })
            .locator('[data-field="weighted_value"]')
        ).toHaveText(`46 800${french.after}`)
        await page.goto('/fr/registre/deals')
        await expect(
          page
            .getByTestId('records')
            .getByRole('row')
            .filter({ hasText: 'Clinique du Hérisson Poli portal' })
            .locator('[data-field="weighted_value"]')
        ).toHaveText(`46 800${french.after}`)
      })
    }
  )
})
