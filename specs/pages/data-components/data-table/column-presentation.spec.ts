/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, emptyAppTables } from '@/specs/fixtures'
import {
  expectTokenBound,
  expectTokenNotBound,
  expectTokenValue,
} from '@/specs/fixtures/token-contract'
import type { AppEncoded } from '@/domain/models/app'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for three field-column presentation keys: `truncate`, `badgeForm`
 * and the `tone` of a `cellStyle` rule.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-table.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-TABLE-COLUMN-PRESENTATION
 *
 * A tone is asserted as the colour role it binds (`specs/fixtures/token-contract.ts`),
 * so the assertions hold in any theme and never name a hex value. An outline
 * chip's empty ground and a written column's alignment are values the config
 * dictates, so they are read as values.
 */

/** The theme variable a tone's utility (`text-<tone>`, `bg-<tone>`) paints. */
const toneRole = (tone: 'success' | 'warning' | 'error'): readonly string[] => [`--color-${tone}`]

/** How many lines an element's text is laid out on, read from its line boxes. */
const lineCount = (locator: Locator): Promise<number> =>
  locator.evaluate((element) => {
    const range = document.createRange()
    range.selectNodeContents(element)
    const tops = Array.from(range.getClientRects())
      .filter((rect) => rect.width > 0)
      .map((rect) => Math.round(rect.top))
    return new Set(tops).size
  })

/** Whether an element's content is wider than its box, that is, cut. */
const isCut = (locator: Locator): Promise<boolean> =>
  locator.evaluate((element) => element.scrollWidth > element.clientWidth)

const LONG_RECEIPT =
  'https://files.example.com/receipts/2026/09/hotel-lyon-part-dieu-conference-week.pdf'

const expensesApp = (columns: readonly Readonly<Record<string, unknown>>[]) =>
  ({
    name: 'table-column-presentation',
    design: {
      colors: {
        success: 'oklch(0.52 0.12 155)',
        warning: 'oklch(0.5 0.12 75)',
        error: 'oklch(0.53 0.17 25)',
      },
    },
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        name: 'expenses',
        fields: [
          { name: 'description', type: 'single-line-text' as const },
          { name: 'receipt', type: 'url' as const },
          {
            name: 'category',
            type: 'single-select' as const,
            options: [
              { value: 'Travel', color: '#3B82F6' },
              { value: 'Meals', color: '#F59E0B' },
            ],
          },
          {
            name: 'status',
            type: 'single-select' as const,
            options: [
              { value: 'Overdue', color: '#EF4444' },
              { value: 'Submitted', color: '#64748B' },
            ],
          },
        ],
      },
    ],
    pages: [
      {
        name: 'expenses',
        path: '/expenses',
        meta: { lang: 'en-US', title: 'Expenses', description: 'My expense reports' },
        components: [{ type: 'table' as const, dataSource: { table: 'expenses' }, columns }],
      },
    ],
  }) as const

const SEED = [
  `INSERT INTO expenses (description, receipt, category, status) VALUES ('Hotel, conference week', '${LONG_RECEIPT}', 'Travel', 'Overdue')`,
  "INSERT INTO expenses (description, receipt, category, status) VALUES ('Team lunch', 'https://files.example.com/r/42.pdf', 'Meals', 'Submitted')",
]

const cell = (page: Page, field: string, rowText: string) =>
  page.getByRole('row').filter({ hasText: rowText }).locator(`td[data-field="${field}"]`)

/** A budget grid formatting its remaining amount as currency, toned error below zero (-018). */
const budgetsToneApp = {
  name: 'table-tone-currency',
  design: { colors: { error: 'oklch(0.53 0.17 25)' } },
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'budgets',
      fields: [
        { name: 'category', type: 'single-line-text' as const },
        { name: 'remaining', type: 'decimal' as const },
      ],
    },
  ],
  pages: [
    {
      name: 'budgets',
      path: '/budgets',
      meta: { lang: 'en-GB', title: 'Budgets', description: 'What each budget has left' },
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'budgets' },
          columns: [
            { field: 'category' },
            {
              field: 'remaining',
              format: 'currency' as const,
              cellStyle: [{ when: { lt: 0 }, tone: 'error' as const }],
            },
          ],
        },
      ],
    },
  ],
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-COLUMN-PRESENTATION: column presentation', () => {
  test(
    'APP-TABLE-COLUMN-PRESENTATION-001: a truncated column keeps a long link on one line within its width, the full value in the tooltip',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a 132px receipt column that truncates, and an expense whose receipt URL is long
      await startServerWithSchema(
        expensesApp([{ field: 'description' }, { field: 'receipt', width: 132, truncate: true }])
      )
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery(SEED)

      // WHEN: the expenses table loads
      await page.goto('/expenses')
      const receipt = cell(page, 'receipt', 'Hotel, conference week')
      const link = receipt.getByRole('link')
      await expect(link).toBeVisible()

      // THEN: the link reads on one line, and the part that does not fit is cut
      expect(await lineCount(link)).toBe(1)
      expect(await isCut(link)).toBe(true)

      // AND: it is no wider than the column's 132px
      const linkBox = await link.boundingBox()
      expect(linkBox?.width ?? Infinity).toBeLessThanOrEqual(132)

      // AND: the full address stays readable in the cell's tooltip
      await expect(receipt).toHaveAttribute('title', LONG_RECEIPT)
    }
  )

  test(
    'APP-TABLE-COLUMN-PRESENTATION-002: a cellStyle tone colours the matching cell and the option chip drawn inside it, and leaves the other rows alone',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a status column whose Overdue value is toned error
      await startServerWithSchema(
        expensesApp([
          { field: 'description' },
          { field: 'status', cellStyle: [{ when: { eq: 'Overdue' }, tone: 'error' }] },
        ])
      )
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery(SEED)

      // WHEN: the expenses table loads
      await page.goto('/expenses')

      // THEN: the Overdue chip's text is in the error colour — the tone reached inside the cell
      const overdueChip = cell(page, 'status', 'Hotel, conference week').locator(
        '[data-component-type="badge"]'
      )
      await expect(overdueChip).toHaveText('Overdue')
      await expectTokenBound(overdueChip, 'color', toneRole('error'))

      // AND: the Submitted chip on the other row is not
      const submittedChip = cell(page, 'status', 'Team lunch').locator(
        '[data-component-type="badge"]'
      )
      await expect(submittedChip).toHaveText('Submitted')
      await expectTokenNotBound(submittedChip, 'color', toneRole('error'))
    }
  )

  test(
    'APP-TABLE-COLUMN-PRESENTATION-003: badgeForm outline draws the chips of one column as neutral outlines while another column keeps its filled chips',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a secondary category column drawn as outlines beside a filled status column
      await startServerWithSchema(
        expensesApp([
          { field: 'description' },
          { field: 'category', badgeForm: 'outline' },
          { field: 'status' },
        ])
      )
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery(SEED)

      // WHEN: the expenses table loads
      await page.goto('/expenses')

      // THEN: the Travel category chip has a transparent ground and a visible outline
      const travel = cell(page, 'category', 'Hotel, conference week').locator(
        '[data-component-type="badge"]'
      )
      await expect(travel).toHaveText('Travel')
      await expect(travel).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      await expect(travel).not.toHaveCSS('border-top-width', '0px')

      // AND: it carries no colour dot (that is outline-dot's)
      await expect(travel.locator('[data-badge-dot]')).toHaveCount(0)

      // AND: the status chip in the column without badgeForm keeps a painted ground
      const overdue = cell(page, 'status', 'Hotel, conference week').locator(
        '[data-component-type="badge"]'
      )
      await expect(overdue).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    }
  )

  test(
    'APP-TABLE-COLUMN-PRESENTATION-004: a cellStyle tone colours a value that carries no colour of its own, such as the text a formula spells',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a stock grid whose status is a formula reading the stock against
      // the reorder point, Reorder toned warning and Out of stock toned error
      await startServerWithSchema({
        name: 'table-tone-formula-text',
        design: { colors: { warning: 'oklch(0.5 0.12 75)', error: 'oklch(0.53 0.17 25)' } },
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        tables: [
          {
            name: 'products',
            fields: [
              { name: 'name', type: 'single-line-text' as const },
              { name: 'stock_on_hand', type: 'integer' as const },
              { name: 'reorder_at', type: 'integer' as const },
              {
                name: 'stock_state',
                type: 'formula' as const,
                formula:
                  "CASE WHEN stock_on_hand <= 0 THEN 'Out of stock' WHEN stock_on_hand < reorder_at THEN 'Reorder' ELSE 'In stock' END",
                resultType: 'string' as const,
              },
            ],
          },
        ],
        pages: [
          {
            name: 'products',
            path: '/products',
            meta: { lang: 'en-US', title: 'Products', description: 'Stock by product' },
            components: [
              {
                type: 'table' as const,
                dataSource: { table: 'products' },
                columns: [
                  { field: 'name' },
                  {
                    field: 'stock_state',
                    cellStyle: [
                      { when: { eq: 'Reorder' }, tone: 'warning' as const },
                      { when: { eq: 'Out of stock' }, tone: 'error' as const },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery([
        "INSERT INTO products (name, stock_on_hand, reorder_at) VALUES ('Hex bolt M6 x 30', 40, 100)",
        "INSERT INTO products (name, stock_on_hand, reorder_at) VALUES ('Wing nut M8', 0, 50)",
        "INSERT INTO products (name, stock_on_hand, reorder_at) VALUES ('Flat washer 10mm', 900, 200)",
      ])

      // WHEN: the products grid loads
      await page.goto('/products')

      // THEN: the word Reorder is drawn in the warning ink, and Out of stock in the error ink
      const reorder = cell(page, 'stock_state', 'Hex bolt M6 x 30').getByText('Reorder')
      await expect(reorder).toBeVisible()
      await expectTokenBound(reorder, 'color', toneRole('warning'))
      await expectTokenBound(
        cell(page, 'stock_state', 'Wing nut M8').getByText('Out of stock'),
        'color',
        toneRole('error')
      )

      // AND: In stock, matched by no rule, keeps neither
      const inStock = cell(page, 'stock_state', 'Flat washer 10mm').getByText('In stock')
      await expectTokenNotBound(inStock, 'color', toneRole('warning'))
      await expectTokenNotBound(inStock, 'color', toneRole('error'))
    }
  )

  test(
    'APP-TABLE-COLUMN-PRESENTATION-018: a cellStyle tone colours a number its column formats, an amount below zero in the error ink under format currency',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a budget grid whose remaining amount is a decimal its column formats as currency, toned error below zero
      await startServerWithSchema(budgetsToneApp)
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery([
        "INSERT INTO budgets (category, remaining) VALUES ('Travel', -81)",
        "INSERT INTO budgets (category, remaining) VALUES ('Meals', 142.5)",
      ])

      // WHEN: the budget grid loads
      await page.goto('/budgets')

      // THEN: Travel's amount, formatted as currency, is drawn in the error ink
      const travel = cell(page, 'remaining', 'Travel')
      await expect(travel).toContainText('81')
      await expectTokenBound(travel.getByText(/81/), 'color', toneRole('error'))

      // AND: Meals, matched by no rule, is not
      await expectTokenNotBound(
        cell(page, 'remaining', 'Meals').getByText(/142/),
        'color',
        toneRole('error')
      )
    }
  )

  test(
    'APP-TABLE-COLUMN-PRESENTATION-005: a truncated attachment column keeps the file icon on the line of its link, and the row as tall as a row with no file',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a 132px receipt column of attachments that truncates, one claim
      // with a long receipt name and one with no receipt
      await startServerWithSchema({
        name: 'table-truncate-attachment',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        tables: [
          {
            name: 'claims',
            fields: [
              { name: 'description', type: 'single-line-text' as const },
              { name: 'receipt', type: 'single-attachment' as const },
            ],
          },
        ],
        pages: [
          {
            name: 'claims',
            path: '/claims',
            meta: { lang: 'en-US', title: 'My claims', description: 'Expense claims' },
            components: [
              {
                type: 'table' as const,
                dataSource: { table: 'claims' },
                columns: [
                  { field: 'description' },
                  { field: 'receipt', width: 132, truncate: true },
                ],
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery([
        `INSERT INTO claims (description, receipt) VALUES ('Hotel, conference week', '{"filename":"hotel-lyon-part-dieu-conference-week-receipt.pdf","url":"https://files.example.com/receipts/hotel-lyon-part-dieu-conference-week-receipt.pdf"}')`,
        "INSERT INTO claims (description) VALUES ('Team lunch')",
      ])

      // WHEN: the claims table loads
      await page.goto('/claims')
      const receipt = cell(page, 'receipt', 'Hotel, conference week')
      const link = receipt.getByRole('link', { name: /hotel-lyon/ })
      await expect(link).toBeVisible()
      const icon = receipt.locator('[aria-hidden="true"]').first()

      // THEN: the icon sits left of the link, on the same line
      const iconBox = await icon.boundingBox()
      const linkBox = await link.boundingBox()
      expect(iconBox, 'the file icon is laid out').not.toBeNull()
      expect((iconBox?.x ?? 0) + (iconBox?.width ?? 0)).toBeLessThanOrEqual((linkBox?.x ?? 0) + 1)
      const iconMiddle = (iconBox?.y ?? 0) + (iconBox?.height ?? 0) / 2
      const linkMiddle = (linkBox?.y ?? 0) + (linkBox?.height ?? 0) / 2
      expect(Math.abs(iconMiddle - linkMiddle)).toBeLessThanOrEqual(3)

      // AND: the link is still cut on one line
      expect(await lineCount(link)).toBe(1)
      expect(await isCut(link)).toBe(true)

      // AND: the row with the file is no taller than the row without one
      const withFile = await page
        .getByRole('row')
        .filter({ hasText: 'Hotel, conference week' })
        .boundingBox()
      const withoutFile = await page
        .getByRole('row')
        .filter({ hasText: 'Team lunch' })
        .boundingBox()
      expect(withFile?.height ?? Infinity).toBeLessThanOrEqual((withoutFile?.height ?? 0) + 1)
    }
  )

  test(
    'APP-TABLE-COLUMN-PRESENTATION-006: on a text column, badgeForm outline-dot draws the value as an outlined chip whose dot takes the matching tone',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a posts desk whose state is spelled by a text column, drawn as
      // outlined chips with a dot — green once published, amber while scheduled
      await startServerWithSchema({
        name: 'table-text-chip-tone',
        design: { colors: { success: 'oklch(0.52 0.12 155)', warning: 'oklch(0.5 0.12 75)' } },
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        tables: [
          {
            name: 'posts',
            fields: [
              { name: 'title', type: 'single-line-text' as const },
              { name: 'state', type: 'single-line-text' as const },
            ],
          },
        ],
        pages: [
          {
            name: 'posts',
            path: '/posts',
            meta: { lang: 'en-US', title: 'Posts', description: 'Every post and its state' },
            components: [
              {
                type: 'table' as const,
                dataSource: { table: 'posts' },
                columns: [
                  { field: 'title' },
                  {
                    field: 'state',
                    badgeForm: 'outline-dot' as const,
                    cellStyle: [
                      { when: { eq: 'Published' }, tone: 'success' as const },
                      { when: { eq: 'Scheduled' }, tone: 'warning' as const },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery([
        "INSERT INTO posts (title, state) VALUES ('Why we self-host', 'Published')",
        "INSERT INTO posts (title, state) VALUES ('Config is a contract', 'Scheduled')",
      ])

      // WHEN: the posts desk loads
      await page.goto('/posts')

      // THEN: the published post's state is a chip with a visible outline and no fill
      const published = cell(page, 'state', 'Why we self-host').locator(
        '[data-component-type="badge"]'
      )
      await expect(published).toHaveText('Published')
      await expect(published).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      await expect(published).not.toHaveCSS('border-top-width', '0px')

      // AND: its dot is in the success colour, and the scheduled post's dot in the warning colour
      await expectTokenBound(
        published.locator('[data-badge-dot]'),
        'background-color',
        toneRole('success')
      )
      await expectTokenBound(
        cell(page, 'state', 'Config is a contract').locator(
          '[data-component-type="badge"] [data-badge-dot]'
        ),
        'background-color',
        toneRole('warning')
      )
    }
  )

  test(
    'APP-TABLE-COLUMN-PRESENTATION-007: a written table aligns a column and styles its body cells through tableColumns',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a booking sheet written in the config: the time in the mono
      // face, the covers right-aligned
      await startServerWithSchema({
        name: 'table-written-columns',
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Tonight', description: 'Tonight’s bookings' },
            components: [
              {
                type: 'table' as const,
                caption: 'Tonight’s bookings',
                tableHeaders: ['Time', 'Guest', 'Covers'],
                tableRows: [
                  ['19:30', 'Nadia Benali', '4'],
                  ['20:15', 'Tom Becker', '12'],
                ],
                tableColumns: [{ className: 'font-mono' }, {}, { align: 'right' as const }],
              },
            ],
          },
        ],
      })

      // WHEN: the page loads
      await page.goto('/')
      const table = page.getByRole('table', { name: 'Tonight’s bookings' })
      await expect(table).toBeVisible()

      // THEN: the times are in the mono face, and the Time header is not
      // The author's own class is the customisation contract here, so the
      // class list is what is read: it reaches the body cell and not the header.
      await expect(table.getByRole('cell', { name: '19:30' })).toHaveClass(/\bfont-mono\b/)
      await expect(table.getByRole('columnheader', { name: 'Time' })).not.toHaveClass(
        /\bfont-mono\b/
      )

      // AND: the covers and their header are right-aligned, and the guests are not
      await expect(table.getByRole('cell', { name: '12', exact: true })).toHaveCSS(
        'text-align',
        'right'
      )
      await expect(table.getByRole('columnheader', { name: 'Covers' })).toHaveCSS(
        'text-align',
        'right'
      )
      await expect(table.getByRole('cell', { name: 'Tom Becker' })).not.toHaveCSS(
        'text-align',
        'right'
      )
    }
  )

  test(
    'APP-TABLE-COLUMN-PRESENTATION-008: tableColumns beside a dataSource is refused at boot, naming the key',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a bound expenses grid that also declares written-table columns
      const config = expensesApp([{ field: 'description' }, { field: 'status' }])
      const withWrittenColumns = {
        ...config,
        pages: [
          {
            ...config.pages[0],
            components: [
              { ...config.pages[0].components[0], tableColumns: [{ align: 'right' as const }] },
            ],
          },
        ],
      }

      // WHEN: the app boots
      // THEN: it is refused, and the message names tableColumns — the binding
      // would otherwise drop the written columns without a trace
      await expect(startServerWithSchema(withWrittenColumns)).rejects.toThrow(/tableColumns/)
    }
  )

  test(
    'APP-TABLE-COLUMN-PRESENTATION-REGRESSION: an expenses table truncates long receipts, tones overdue statuses and outlines its categories',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      context,
      signIn,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      executeQuery,
    }) => {
      // Each step re-boots the configuration its @spec test declares.
      await test.step('APP-TABLE-COLUMN-PRESENTATION-001: a truncated column keeps a long link on one line within its width, the full value in the tooltip', async () => {
        // GIVEN: a 132px receipt column that truncates, and an expense whose receipt URL is long
        await startServerWithSchema(
          expensesApp([{ field: 'description' }, { field: 'receipt', width: 132, truncate: true }])
        )
        await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
        await executeQuery(SEED)

        // WHEN: the expenses table loads
        await page.goto('/expenses')
        const receipt = cell(page, 'receipt', 'Hotel, conference week')
        const link = receipt.getByRole('link')
        await expect(link).toBeVisible()

        // THEN: the link reads on one line, and the part that does not fit is cut
        expect(await lineCount(link)).toBe(1)
        expect(await isCut(link)).toBe(true)

        // AND: it is no wider than the column's 132px
        const linkBox = await link.boundingBox()
        expect(linkBox?.width ?? Infinity).toBeLessThanOrEqual(132)

        // AND: the full address stays readable in the cell's tooltip
        await expect(receipt).toHaveAttribute('title', LONG_RECEIPT)
      })

      await test.step('APP-TABLE-COLUMN-PRESENTATION-002: a cellStyle tone colours the matching cell and the option chip drawn inside it, and leaves the other rows alone', async () => {
        // GIVEN: a status column whose Overdue value is toned error
        await startServerWithSchema(
          expensesApp([
            { field: 'description' },
            { field: 'status', cellStyle: [{ when: { eq: 'Overdue' }, tone: 'error' }] },
          ])
        )
        // The re-boot keeps this test's database: sign the first step's admin back in.
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        // SEED is already in the database the first step seeded.

        // WHEN: the expenses table loads
        await page.goto('/expenses')

        // THEN: the Overdue chip's text is in the error colour — the tone reached inside the cell
        const overdueChip = cell(page, 'status', 'Hotel, conference week').locator(
          '[data-component-type="badge"]'
        )
        await expect(overdueChip).toHaveText('Overdue')
        await expectTokenBound(overdueChip, 'color', toneRole('error'))

        // AND: the Submitted chip on the other row is not
        const submittedChip = cell(page, 'status', 'Team lunch').locator(
          '[data-component-type="badge"]'
        )
        await expect(submittedChip).toHaveText('Submitted')
        await expectTokenNotBound(submittedChip, 'color', toneRole('error'))
      })

      await test.step('APP-TABLE-COLUMN-PRESENTATION-003: badgeForm outline draws the chips of one column as neutral outlines while another column keeps its filled chips', async () => {
        // GIVEN: a secondary category column drawn as outlines beside a filled status column
        await startServerWithSchema(
          expensesApp([
            { field: 'description' },
            { field: 'category', badgeForm: 'outline' },
            { field: 'status' },
          ])
        )
        // The re-boot keeps this test's database: sign the first step's admin back in.
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        // SEED is already in the database the first step seeded.

        // WHEN: the expenses table loads
        await page.goto('/expenses')

        // THEN: the Travel category chip has a transparent ground and a visible outline
        const travel = cell(page, 'category', 'Hotel, conference week').locator(
          '[data-component-type="badge"]'
        )
        await expect(travel).toHaveText('Travel')
        await expect(travel).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
        await expect(travel).not.toHaveCSS('border-top-width', '0px')

        // AND: it carries no colour dot (that is outline-dot's)
        await expect(travel.locator('[data-badge-dot]')).toHaveCount(0)

        // AND: the status chip in the column without badgeForm keeps a painted ground
        const overdue = cell(page, 'status', 'Hotel, conference week').locator(
          '[data-component-type="badge"]'
        )
        await expect(overdue).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      })

      await test.step('APP-TABLE-COLUMN-PRESENTATION-004: a cellStyle tone colours a value that carries no colour of its own, such as the text a formula spells', async () => {
        await emptyAppTables(executeQuery)
        // GIVEN: a stock grid whose status is a formula reading the stock against
        // the reorder point, Reorder toned warning and Out of stock toned error
        await startServerWithSchema({
          name: 'table-tone-formula-text',
          design: { colors: { warning: 'oklch(0.5 0.12 75)', error: 'oklch(0.53 0.17 25)' } },
          auth: { strategies: [{ type: 'emailAndPassword' as const }] },
          tables: [
            {
              name: 'products',
              fields: [
                { name: 'name', type: 'single-line-text' as const },
                { name: 'stock_on_hand', type: 'integer' as const },
                { name: 'reorder_at', type: 'integer' as const },
                {
                  name: 'stock_state',
                  type: 'formula' as const,
                  formula:
                    "CASE WHEN stock_on_hand <= 0 THEN 'Out of stock' WHEN stock_on_hand < reorder_at THEN 'Reorder' ELSE 'In stock' END",
                  resultType: 'string' as const,
                },
              ],
            },
          ],
          pages: [
            {
              name: 'products',
              path: '/products',
              meta: { lang: 'en-US', title: 'Products', description: 'Stock by product' },
              components: [
                {
                  type: 'table' as const,
                  dataSource: { table: 'products' },
                  columns: [
                    { field: 'name' },
                    {
                      field: 'stock_state',
                      cellStyle: [
                        { when: { eq: 'Reorder' }, tone: 'warning' as const },
                        { when: { eq: 'Out of stock' }, tone: 'error' as const },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        })
        // The re-boot keeps this test's database: sign the first step's admin back in.
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        await executeQuery([
          "INSERT INTO products (name, stock_on_hand, reorder_at) VALUES ('Hex bolt M6 x 30', 40, 100)",
          "INSERT INTO products (name, stock_on_hand, reorder_at) VALUES ('Wing nut M8', 0, 50)",
          "INSERT INTO products (name, stock_on_hand, reorder_at) VALUES ('Flat washer 10mm', 900, 200)",
        ])

        // WHEN: the products grid loads
        await page.goto('/products')

        // THEN: the word Reorder is drawn in the warning ink, and Out of stock in the error ink
        const reorder = cell(page, 'stock_state', 'Hex bolt M6 x 30').getByText('Reorder')
        await expect(reorder).toBeVisible()
        await expectTokenBound(reorder, 'color', toneRole('warning'))
        await expectTokenBound(
          cell(page, 'stock_state', 'Wing nut M8').getByText('Out of stock'),
          'color',
          toneRole('error')
        )

        // AND: In stock, matched by no rule, keeps neither
        const inStock = cell(page, 'stock_state', 'Flat washer 10mm').getByText('In stock')
        await expectTokenNotBound(inStock, 'color', toneRole('warning'))
        await expectTokenNotBound(inStock, 'color', toneRole('error'))
      })

      await test.step('APP-TABLE-COLUMN-PRESENTATION-005: a truncated attachment column keeps the file icon on the line of its link, and the row as tall as a row with no file', async () => {
        await emptyAppTables(executeQuery)
        // GIVEN: a 132px receipt column of attachments that truncates, one claim
        // with a long receipt name and one with no receipt
        await startServerWithSchema({
          name: 'table-truncate-attachment',
          auth: { strategies: [{ type: 'emailAndPassword' as const }] },
          tables: [
            {
              name: 'claims',
              fields: [
                { name: 'description', type: 'single-line-text' as const },
                { name: 'receipt', type: 'single-attachment' as const },
              ],
            },
          ],
          pages: [
            {
              name: 'claims',
              path: '/claims',
              meta: { lang: 'en-US', title: 'My claims', description: 'Expense claims' },
              components: [
                {
                  type: 'table' as const,
                  dataSource: { table: 'claims' },
                  columns: [
                    { field: 'description' },
                    { field: 'receipt', width: 132, truncate: true },
                  ],
                },
              ],
            },
          ],
        })
        // The re-boot keeps this test's database: sign the first step's admin back in.
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        await executeQuery([
          `INSERT INTO claims (description, receipt) VALUES ('Hotel, conference week', '{"filename":"hotel-lyon-part-dieu-conference-week-receipt.pdf","url":"https://files.example.com/receipts/hotel-lyon-part-dieu-conference-week-receipt.pdf"}')`,
          "INSERT INTO claims (description) VALUES ('Team lunch')",
        ])

        // WHEN: the claims table loads
        await page.goto('/claims')
        const receipt = cell(page, 'receipt', 'Hotel, conference week')
        const link = receipt.getByRole('link', { name: /hotel-lyon/ })
        await expect(link).toBeVisible()
        const icon = receipt.locator('[aria-hidden="true"]').first()

        // THEN: the icon sits left of the link, on the same line
        const iconBox = await icon.boundingBox()
        const linkBox = await link.boundingBox()
        expect(iconBox, 'the file icon is laid out').not.toBeNull()
        expect((iconBox?.x ?? 0) + (iconBox?.width ?? 0)).toBeLessThanOrEqual((linkBox?.x ?? 0) + 1)
        const iconMiddle = (iconBox?.y ?? 0) + (iconBox?.height ?? 0) / 2
        const linkMiddle = (linkBox?.y ?? 0) + (linkBox?.height ?? 0) / 2
        expect(Math.abs(iconMiddle - linkMiddle)).toBeLessThanOrEqual(3)

        // AND: the link is still cut on one line
        expect(await lineCount(link)).toBe(1)
        expect(await isCut(link)).toBe(true)

        // AND: the row with the file is no taller than the row without one
        const withFile = await page
          .getByRole('row')
          .filter({ hasText: 'Hotel, conference week' })
          .boundingBox()
        const withoutFile = await page
          .getByRole('row')
          .filter({ hasText: 'Team lunch' })
          .boundingBox()
        expect(withFile?.height ?? Infinity).toBeLessThanOrEqual((withoutFile?.height ?? 0) + 1)
      })

      await test.step('APP-TABLE-COLUMN-PRESENTATION-006: on a text column, badgeForm outline-dot draws the value as an outlined chip whose dot takes the matching tone', async () => {
        await emptyAppTables(executeQuery)
        // GIVEN: a posts desk whose state is spelled by a text column, drawn as
        // outlined chips with a dot — green once published, amber while scheduled
        await startServerWithSchema({
          name: 'table-text-chip-tone',
          design: { colors: { success: 'oklch(0.52 0.12 155)', warning: 'oklch(0.5 0.12 75)' } },
          auth: { strategies: [{ type: 'emailAndPassword' as const }] },
          tables: [
            {
              name: 'posts',
              fields: [
                { name: 'title', type: 'single-line-text' as const },
                { name: 'state', type: 'single-line-text' as const },
              ],
            },
          ],
          pages: [
            {
              name: 'posts',
              path: '/posts',
              meta: { lang: 'en-US', title: 'Posts', description: 'Every post and its state' },
              components: [
                {
                  type: 'table' as const,
                  dataSource: { table: 'posts' },
                  columns: [
                    { field: 'title' },
                    {
                      field: 'state',
                      badgeForm: 'outline-dot' as const,
                      cellStyle: [
                        { when: { eq: 'Published' }, tone: 'success' as const },
                        { when: { eq: 'Scheduled' }, tone: 'warning' as const },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        })
        // The re-boot keeps this test's database: sign the first step's admin back in.
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        await executeQuery([
          "INSERT INTO posts (title, state) VALUES ('Why we self-host', 'Published')",
          "INSERT INTO posts (title, state) VALUES ('Config is a contract', 'Scheduled')",
        ])

        // WHEN: the posts desk loads
        await page.goto('/posts')

        // THEN: the published post's state is a chip with a visible outline and no fill
        const published = cell(page, 'state', 'Why we self-host').locator(
          '[data-component-type="badge"]'
        )
        await expect(published).toHaveText('Published')
        await expect(published).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
        await expect(published).not.toHaveCSS('border-top-width', '0px')

        // AND: its dot is in the success colour, and the scheduled post's dot in the warning colour
        await expectTokenBound(
          published.locator('[data-badge-dot]'),
          'background-color',
          toneRole('success')
        )
        await expectTokenBound(
          cell(page, 'state', 'Config is a contract').locator(
            '[data-component-type="badge"] [data-badge-dot]'
          ),
          'background-color',
          toneRole('warning')
        )
      })

      await test.step('APP-TABLE-COLUMN-PRESENTATION-007: a written table aligns a column and styles its body cells through tableColumns', async () => {
        await emptyAppTables(executeQuery)
        // GIVEN: a booking sheet written in the config: the time in the mono
        // face, the covers right-aligned
        await startServerWithSchema({
          name: 'table-written-columns',
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Tonight', description: 'Tonight’s bookings' },
              components: [
                {
                  type: 'table' as const,
                  caption: 'Tonight’s bookings',
                  tableHeaders: ['Time', 'Guest', 'Covers'],
                  tableRows: [
                    ['19:30', 'Nadia Benali', '4'],
                    ['20:15', 'Tom Becker', '12'],
                  ],
                  tableColumns: [{ className: 'font-mono' }, {}, { align: 'right' as const }],
                },
              ],
            },
          ],
        })

        // WHEN: the page loads
        await page.goto('/')
        const table = page.getByRole('table', { name: 'Tonight’s bookings' })
        await expect(table).toBeVisible()

        // THEN: the times are in the mono face, and the Time header is not
        // The author's own class is the customisation contract here, so the
        // class list is what is read: it reaches the body cell and not the header.
        await expect(table.getByRole('cell', { name: '19:30' })).toHaveClass(/\bfont-mono\b/)
        await expect(table.getByRole('columnheader', { name: 'Time' })).not.toHaveClass(
          /\bfont-mono\b/
        )

        // AND: the covers and their header are right-aligned, and the guests are not
        await expect(table.getByRole('cell', { name: '12', exact: true })).toHaveCSS(
          'text-align',
          'right'
        )
        await expect(table.getByRole('columnheader', { name: 'Covers' })).toHaveCSS(
          'text-align',
          'right'
        )
        await expect(table.getByRole('cell', { name: 'Tom Becker' })).not.toHaveCSS(
          'text-align',
          'right'
        )
      })

      await test.step('APP-TABLE-COLUMN-PRESENTATION-008: tableColumns beside a dataSource is refused at boot, naming the key', async () => {
        await emptyAppTables(executeQuery)
        // GIVEN: a bound expenses grid that also declares written-table columns
        const config = expensesApp([{ field: 'description' }, { field: 'status' }])
        const withWrittenColumns = {
          ...config,
          pages: [
            {
              ...config.pages[0],
              components: [
                { ...config.pages[0].components[0], tableColumns: [{ align: 'right' as const }] },
              ],
            },
          ],
        }

        // WHEN: the app boots
        // THEN: it is refused, and the message names tableColumns — the binding
        // would otherwise drop the written columns without a trace
        await expect(startServerWithSchema(withWrittenColumns)).rejects.toThrow(/tableColumns/)
      })

      await test.step('APP-TABLE-COLUMN-PRESENTATION-REGRESSION-2 + APP-TABLE-COLUMN-PRESENTATION-009: the tone reaches the outlined chip with nothing else on the page naming it', async () => {
        await emptyAppTables(executeQuery)
        // GIVEN: the expenses grid toning Overdue as error on outlined chips
        await startServerWithSchema(
          expensesApp([
            { field: 'description' },
            {
              field: 'status',
              badgeForm: 'outline',
              cellStyle: [{ when: { eq: 'Overdue' }, tone: 'error' }],
            },
          ])
        )
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        await executeQuery(SEED)
        await page.goto('/expenses')
        const overdueChip = cell(page, 'status', 'Hotel, conference week').locator(
          '[data-component-type="badge"]'
        )
        await expect(overdueChip).toHaveText('Overdue')
        await expectTokenBound(overdueChip, 'color', toneRole('error'))
      })

      await test.step('APP-TABLE-COLUMN-PRESENTATION-010: declaring only the error colour moves the error tone, and success and warning keep distinct inks of their own', async () => {
        await startServerWithSchema(invoicesApp({ error: 'oklch(0.5 0.2 25)' }), {
          freshDatabase: true,
        })
        await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
        await executeQuery(INVOICE_SEED)
        await page.goto('/invoices')
        const stateOf = (client: string) => cell(page, 'state', client)
        const toned = {
          success: stateOf('Acme Logistics'),
          warning: stateOf('Globex Studio'),
          error: stateOf('Initech Labs'),
        }
        await expect(toned.error).toHaveText('Overdue')
        await expectTokenBound(toned.error, 'color', toneRole('error'))
        await expectTokenValue(toned.error, toneRole('error'), 'oklch(0.5 0.2 25)')
        for (const role of ['success', 'warning'] as const) {
          await expectTokenBound(toned[role], 'color', toneRole(role))
          await expectTokenNotBound(toned[role], 'color', toneRole('error'))
          await expectTokenNotBound(toned[role], 'color', ['--color-foreground', '--foreground'])
        }
        await expectTokenNotBound(toned.success, 'color', toneRole('warning'))
      })

      await test.step('APP-TABLE-COLUMN-PRESENTATION-011: a column naming a secondaryField draws that field as a second line under the value', async () => {
        await startServerWithSchema(auditEntriesApp, { freshDatabase: true })
        await executeQuery(SEED_ENTRY)
        await page.goto('/entries')
        const action = cell(page, 'label', 'Viewed account')
        const [value, code] = [action.getByText('Viewed account'), action.getByText('user.read')]
        await expect(code).toBeVisible()
        const [valueBox, codeBox] = [await value.boundingBox(), await code.boundingBox()]
        expect(codeBox?.y ?? 0).toBeGreaterThan(valueBox?.y ?? Number.POSITIVE_INFINITY)
        await expect(page.getByRole('columnheader')).toHaveCount(2)
      })

      await test.step('APP-TABLE-COLUMN-PRESENTATION-012: format short-id draws the first eight and last four characters with the whole id in the title', async () => {
        const resource = cell(page, 'resource_id', 'Viewed account')
        await expect(resource.getByText('usr_3c9d…a41e')).toBeVisible()
        await expect(resource.locator(`[title="${RESOURCE_ID}"]`)).toHaveCount(1)
        await expect(resource).not.toContainText(RESOURCE_ID)
      })

      await test.step('APP-TABLE-COLUMN-PRESENTATION-013: a column with a copyLabel copies the whole value, not the shortened one', async () => {
        await context.grantPermissions(['clipboard-read', 'clipboard-write'])
        await cell(page, 'resource_id', 'Viewed account')
          .getByRole('button', { name: 'Copy id' })
          .click()
        await expect
          .poll(() => page.evaluate(() => navigator.clipboard.readText()))
          .toBe(RESOURCE_ID)
      })

      await test.step('APP-TABLE-COLUMN-PRESENTATION-014: a secondaryField naming no field of the grid’s table is refused at boot, naming the field and the column', async () => {
        await expect(startServerWithSchema(misspeltSecondaryApp)).rejects.toThrow(
          /secondaryField 'codes' on column 'label' is not a field of table 'entries'/
        )
      })

      await test.step('APP-TABLE-COLUMN-PRESENTATION-015: a reader who may not read the secondaryField sees the value on one line, and a reader who may sees both', async () => {
        await startServerWithSchema(restrictedCodeApp, { freshDatabase: true })
        await executeQuery(SEED_ENTRY)
        await createAuthenticatedMember({ email: 'member@example.com' })
        await page.goto('/entries')
        const action = cell(page, 'label', 'Viewed account')
        await expect(action).toHaveText('Viewed account')
        await expect(action.getByText('user.read')).toHaveCount(0)
        await createAuthenticatedAdmin({ email: 'admin@example.com' })
        await page.goto('/entries')
        await expect(cell(page, 'label', 'Viewed account').getByText('user.read')).toBeVisible()
      })

      await test.step('APP-TABLE-COLUMN-PRESENTATION-016: a truncated column with a secondaryField keeps the value and its second line on two lines, each cut at the column width', async () => {
        await startServerWithSchema(staffDirectoryApp, { freshDatabase: true })
        await executeQuery(
          `INSERT INTO people (name, role) VALUES ('${LONG_NAME}', '${LONG_ROLE}'), ('Grace Hopper', 'Archivist')`
        )
        await page.goto('/people')
        await expect(cell(page, 'name', 'Grace Hopper').getByTestId('cell-caption')).toHaveText(
          'Archivist'
        )
        const ada = page.locator('td[data-field="name"]').filter({ hasText: 'Ada Augusta' })
        const caption = ada.getByTestId('cell-caption')
        const value = ada.getByText(LONG_NAME, { exact: true })
        await expect(caption).toBeVisible()
        const [valueBox, captionBox] = [await value.boundingBox(), await caption.boundingBox()]
        expect(captionBox?.y ?? 0).toBeGreaterThan(
          (valueBox?.y ?? Number.POSITIVE_INFINITY) + (valueBox?.height ?? 0) / 2
        )
        for (const line of [value, caption]) {
          expect(await lineCount(line)).toBe(1)
          expect(await isCut(line)).toBe(true)
          expect((await line.boundingBox())?.width ?? Infinity).toBeLessThanOrEqual(200)
        }
        await expect(ada).toHaveAttribute('title', LONG_NAME)
        const role = page
          .locator('td[data-field="role"]')
          .filter({ hasText: 'Project officer' })
          .getByText(LONG_ROLE, { exact: true })
        expect(await lineCount(role)).toBe(1)
        expect(await isCut(role)).toBe(true)
      })

      await test.step('APP-TABLE-COLUMN-PRESENTATION-017: an attachment whose stored name is its storage key is named after the file, as a bare key is', async () => {
        await startServerWithSchema(siteReportsApp, { freshDatabase: true })
        await executeQuery(SITE_REPORT_ROWS)
        await page.goto('/reports')
        const photoOf = (site: string) => cell(page, 'photos', site).getByRole('link')
        await expect(photoOf('Quai 4')).toHaveText('facade.png')
        await expect(photoOf('Quai 3')).toHaveText('image.png')
        await expect(photoOf('Quai 5')).toHaveText('Plan de masse.pdf')
      })

      await test.step('APP-TABLE-COLUMN-PRESENTATION-018: a cellStyle tone colours a number its column formats as currency', async () => {
        await startServerWithSchema(budgetsToneApp, { freshDatabase: true })
        await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
        await executeQuery([
          "INSERT INTO budgets (category, remaining) VALUES ('Travel', -81)",
          "INSERT INTO budgets (category, remaining) VALUES ('Meals', 142.5)",
        ])
        await page.goto('/budgets')
        await expectTokenBound(
          cell(page, 'remaining', 'Travel').getByText(/81/),
          'color',
          toneRole('error')
        )
        await expectTokenNotBound(
          cell(page, 'remaining', 'Meals').getByText(/142/),
          'color',
          toneRole('error')
        )
      })
    }
  )
})

// ---------------------------------------------------------------------------
// A tone colours on any page, chip or no chip (-009)
//
// No spec in this file places a reference element carrying the tone's utility (`text-error`): such
// an element would itself put the utility in the page's stylesheet, and the tone must colour the
// cell without it. On an option column drawn with `badgeForm`, the tone must reach the chip.
//
// This criterion reads the tone as the theme variable the cell binds
// (`specs/fixtures/token-contract.ts`), so nothing on the page can supply the
// missing utility.
// ---------------------------------------------------------------------------

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-COLUMN-PRESENTATION: tones without a reference', () => {
  test(
    'APP-TABLE-COLUMN-PRESENTATION-009: a cellStyle tone colours a plain cell and an outlined option chip on a page where nothing else names the tone',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an expenses grid with no reference element — the description of
      // the team lunch toned error, and Overdue statuses toned error on a
      // status column drawn as outlined chips
      await startServerWithSchema(
        expensesApp([
          {
            field: 'description',
            cellStyle: [{ when: { eq: 'Team lunch' }, tone: 'error' }],
          },
          {
            field: 'status',
            badgeForm: 'outline',
            cellStyle: [{ when: { eq: 'Overdue' }, tone: 'error' }],
          },
        ])
      )
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery(SEED)

      // WHEN: the expenses table loads
      await page.goto('/expenses')
      const lunch = cell(page, 'description', 'Team lunch')
      await expect(lunch).toHaveText('Team lunch')

      // THEN (control): an untoned cell does not paint the error role, so the
      // binding below means the tone was applied. The read fails when the
      // role does not resolve at all, so it cannot pass on emptiness.
      await expectTokenNotBound(
        cell(page, 'description', 'Hotel, conference week'),
        'color',
        toneRole('error')
      )

      // THEN: the toned plain cell's text is in the error colour
      await expectTokenBound(lunch, 'color', toneRole('error'))

      // AND: the Overdue chip, drawn as an outline, is in the error colour
      const overdueChip = cell(page, 'status', 'Hotel, conference week').locator(
        '[data-component-type="badge"]'
      )
      await expect(overdueChip).toHaveText('Overdue')
      await expectTokenBound(overdueChip, 'color', toneRole('error'))

      // AND: the Submitted chip, which matches no rule, is not
      const submittedChip = cell(page, 'status', 'Team lunch').locator(
        '[data-component-type="badge"]'
      )
      await expectTokenNotBound(submittedChip, 'color', toneRole('error'))
    }
  )
})

// ---------------------------------------------------------------------------
// The three status tones on the DEFAULT palette (-010)
//
// Every criterion above declares `design.colors.success|warning|error`, so none
// of them sees what an app that declares no colour at all sees. On the default
// palette the three tones must still draw three different, readable inks — the
// manual calls them "the theme's status roles" — and declaring one of them must
// move only that one.
//
// A tone is read as the role it binds (`specs/fixtures/token-contract.ts`).
// "Distinct" is then a binding statement: the success cell binds
// `--color-success` and does NOT bind `--color-warning`, `--color-error` or the
// body ink, which can only hold when the four roles resolve to four different
// colours. A role that does not resolve at all fails the read outright.
// ---------------------------------------------------------------------------

const invoicesApp = (colors?: Readonly<Record<string, string>>) =>
  ({
    name: 'table-status-tones',
    ...(colors === undefined ? {} : { design: { colors } }),
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        name: 'invoices',
        fields: [
          { name: 'client', type: 'single-line-text' as const },
          { name: 'state', type: 'single-line-text' as const },
        ],
      },
    ],
    pages: [
      {
        name: 'invoices',
        path: '/invoices',
        meta: { lang: 'en-US', title: 'Invoices', description: 'Invoices by payment state' },
        components: [
          {
            type: 'table' as const,
            dataSource: { table: 'invoices' },
            columns: [
              { field: 'client' },
              {
                field: 'state',
                cellStyle: [
                  { when: { eq: 'Paid' }, tone: 'success' as const },
                  { when: { eq: 'Pending' }, tone: 'warning' as const },
                  { when: { eq: 'Overdue' }, tone: 'error' as const },
                ],
              },
            ],
          },
        ],
      },
    ],
  }) as const

const INVOICE_SEED = [
  "INSERT INTO invoices (client, state) VALUES ('Acme Logistics', 'Paid')",
  "INSERT INTO invoices (client, state) VALUES ('Globex Studio', 'Pending')",
  "INSERT INTO invoices (client, state) VALUES ('Initech Labs', 'Overdue')",
  "INSERT INTO invoices (client, state) VALUES ('Umbrella Foods', 'Draft')",
]

const STATUS_ROLES = ['success', 'warning', 'error'] as const

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-COLUMN-PRESENTATION: status tones on the default palette', () => {
  test(
    'APP-TABLE-COLUMN-PRESENTATION-010: with no declared colours, the success, warning and error tones draw three distinct inks, and declaring the error colour moves only the error tone',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an invoices grid toning Paid as success, Pending as warning and
      // Overdue as error, in an app that declares NO colour of its own
      await startServerWithSchema(invoicesApp())
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery(INVOICE_SEED)

      // WHEN: the invoices table loads
      await page.goto('/invoices')
      const stateOf = (client: string) => cell(page, 'state', client)
      const toned = {
        success: stateOf('Acme Logistics'),
        warning: stateOf('Globex Studio'),
        error: stateOf('Initech Labs'),
      }
      await expect(toned.success).toHaveText('Paid')

      // THEN (control): the Draft cell, which matches no rule, paints the body
      // ink — so the reads below compare the tones against a real colour.
      const draft = stateOf('Umbrella Foods')
      await expect(draft).toHaveText('Draft')
      await expectTokenBound(draft, 'color', ['--color-foreground', '--foreground'])

      // THEN: each toned cell paints its own status role, and none of the
      // other two nor the body ink — three distinct, non-default colours
      for (const role of STATUS_ROLES) {
        await expectTokenBound(toned[role], 'color', toneRole(role))
        for (const other of STATUS_ROLES.filter((candidate) => candidate !== role)) {
          await expectTokenNotBound(toned[role], 'color', toneRole(other))
        }
        await expectTokenNotBound(toned[role], 'color', ['--color-foreground', '--foreground'])
      }

      // GIVEN: the same app, now declaring ONLY the error colour
      await startServerWithSchema(invoicesApp({ error: 'oklch(0.5 0.2 25)' }), {
        freshDatabase: true,
      })
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery(INVOICE_SEED)
      await page.goto('/invoices')
      await expect(toned.error).toHaveText('Overdue')

      // THEN: the error tone takes the declared colour
      await expectTokenBound(toned.error, 'color', toneRole('error'))
      await expectTokenValue(toned.error, toneRole('error'), 'oklch(0.5 0.2 25)')

      // AND: success and warning still paint their own roles, distinct from
      // the new error ink and from each other — declaring one status colour
      // did not collapse or recolour the other two
      for (const role of ['success', 'warning'] as const) {
        await expectTokenBound(toned[role], 'color', toneRole(role))
        await expectTokenNotBound(toned[role], 'color', toneRole('error'))
        await expectTokenNotBound(toned[role], 'color', ['--color-foreground', '--foreground'])
      }
      await expectTokenNotBound(toned.success, 'color', toneRole('warning'))
    }
  )
})

const auditEntriesApp = {
  name: 'table-column-secondary-and-ids',
  tables: [
    {
      name: 'entries',
      permissions: { read: 'all' },
      fields: [
        { name: 'label', type: 'single-line-text' },
        { name: 'code', type: 'single-line-text' },
        { name: 'resource_id', type: 'single-line-text' },
      ],
    },
  ],
  pages: [
    {
      name: 'entries',
      path: '/entries',
      meta: { lang: 'en-US', title: 'Entries', description: 'Entries' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'entries' },
          columns: [
            { field: 'label', label: 'Action', secondaryField: 'code' },
            { field: 'resource_id', label: 'Resource', format: 'short-id', copyLabel: 'Copy id' },
          ],
        },
      ],
    },
  ],
} as unknown as AppEncoded

const RESOURCE_ID = 'usr_3c9d71e2b84f4a06a41e'
const SEED_ENTRY = `INSERT INTO entries (label, code, resource_id) VALUES ('Viewed account', 'user.read', '${RESOURCE_ID}')`

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-COLUMN-PRESENTATION: a second line and a short id', () => {
  test(
    'APP-TABLE-COLUMN-PRESENTATION-011: a column naming a secondaryField draws that field as a second line under the value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an action column carrying the raw code under its operator wording
      await startServerWithSchema(auditEntriesApp)
      await executeQuery(SEED_ENTRY)

      // WHEN: the grid renders
      await page.goto('/entries')
      const action = cell(page, 'label', 'Viewed account')
      await expect(action).toBeVisible()

      // THEN: both values sit in the one cell, the code on its own line beneath
      const [value, code] = [action.getByText('Viewed account'), action.getByText('user.read')]
      await expect(code).toBeVisible()
      const [valueBox, codeBox] = [await value.boundingBox(), await code.boundingBox()]
      expect(codeBox?.y ?? 0).toBeGreaterThan(valueBox?.y ?? Number.POSITIVE_INFINITY)

      // AND: no column of its own was added for it
      await expect(page.getByRole('columnheader')).toHaveCount(2)
    }
  )

  test(
    'APP-TABLE-COLUMN-PRESENTATION-012: format short-id draws the first eight and last four characters with the whole id in the title',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a resource column holding a long id
      await startServerWithSchema(auditEntriesApp)
      await executeQuery(SEED_ENTRY)

      // WHEN: the grid renders
      await page.goto('/entries')
      const resource = cell(page, 'resource_id', 'Viewed account')

      // THEN: the cell reads the shortened id, and the title gives the whole one
      await expect(resource.getByText('usr_3c9d…a41e')).toBeVisible()
      await expect(resource.locator(`[title="${RESOURCE_ID}"]`)).toHaveCount(1)
      await expect(resource).not.toContainText(RESOURCE_ID)
    }
  )

  test(
    'APP-TABLE-COLUMN-PRESENTATION-013: a column with a copyLabel copies the whole value, not the shortened one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, context, startServerWithSchema, executeQuery }) => {
      // GIVEN: a shortened id with a copy button, on a page allowed the clipboard
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      await startServerWithSchema(auditEntriesApp)
      await executeQuery(SEED_ENTRY)
      await page.goto('/entries')

      // WHEN: the operator presses the copy button in the cell
      await cell(page, 'resource_id', 'Viewed account')
        .getByRole('button', { name: 'Copy id' })
        .click()

      // THEN: the clipboard holds the id in full
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(RESOURCE_ID)
    }
  )
})

/**
 * The same entries, on a signed-in app where only an admin may read the raw
 * code: the second line is read off the row, so a reader the row carries no
 * code for sees the operator wording alone.
 */
const restrictedCodeApp = {
  ...auditEntriesApp,
  name: 'table-column-secondary-restricted',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      ...auditEntriesApp.tables![0]!,
      permissions: { read: 'authenticated', fields: [{ field: 'code', read: ['admin'] }] },
    },
  ],
} as unknown as AppEncoded

/** The entries grid with its second line pointing at a field the table does not have. */
const misspeltSecondaryApp = {
  ...auditEntriesApp,
  pages: [
    {
      ...auditEntriesApp.pages![0]!,
      components: [
        {
          type: 'table',
          dataSource: { table: 'entries' },
          columns: [{ field: 'label', label: 'Action', secondaryField: 'codes' }],
        },
      ],
    },
  ],
} as unknown as AppEncoded

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-COLUMN-PRESENTATION: a second line that cannot be drawn', () => {
  test(
    'APP-TABLE-COLUMN-PRESENTATION-014: a secondaryField naming no field of the grid’s table is refused at boot, naming the field and the column',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: an action column whose second line names `codes`, where the
      // entries table has `code`
      // WHEN: the app boots
      // THEN: it is refused, naming the misspelt field, its column and the
      // table — a typo would otherwise draw no second line on any row, silently
      await expect(startServerWithSchema(misspeltSecondaryApp)).rejects.toThrow(
        /secondaryField 'codes' on column 'label' is not a field of table 'entries'/
      )
    }
  )

  test(
    'APP-TABLE-COLUMN-PRESENTATION-015: a reader who may not read the secondaryField sees the value on one line, and a reader who may sees both',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: the entries grid, whose raw code only an admin may read
      await startServerWithSchema(restrictedCodeApp)
      await executeQuery(SEED_ENTRY)

      // WHEN: a member opens it
      await createAuthenticatedMember({ email: 'member@example.com' })
      await page.goto('/entries')
      const action = cell(page, 'label', 'Viewed account')

      // THEN: the action reads its operator wording alone, with no second line
      await expect(action).toHaveText('Viewed account')
      await expect(action.getByText('user.read')).toHaveCount(0)

      // WHEN: an admin opens the same grid (control: the line is drawn for a
      // reader who may read the code, so its absence above is the permission)
      await createAuthenticatedAdmin({ email: 'admin@example.com' })
      await page.goto('/entries')

      // THEN: the code sits under the wording
      await expect(cell(page, 'label', 'Viewed account').getByText('user.read')).toBeVisible()
    }
  )
})

/**
 * A directory grid whose Name column carries the person's role as its second
 * line and truncates at 200px, beside a plain truncated Role column — the
 * control that a `truncate` column with no `secondaryField` keeps its one line.
 */
const staffDirectoryApp = {
  name: 'staff-directory',
  tables: [
    {
      name: 'people',
      permissions: { read: 'all' },
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'role', type: 'single-line-text' },
      ],
    },
  ],
  pages: [
    {
      name: 'people',
      path: '/people',
      meta: { lang: 'en-US', title: 'People', description: 'Staff directory' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'people' },
          columns: [
            { field: 'name', label: 'Name', secondaryField: 'role', width: 200, truncate: true },
            { field: 'role', label: 'Role', width: 160, truncate: true },
          ],
        },
      ],
    },
  ],
} as unknown as AppEncoded

const LONG_NAME = 'Ada Augusta King, Countess of Lovelace'
const LONG_ROLE = 'Project officer for prevention and equality at the regional office'

/**
 * Site reports and their photos. A stored file normally names itself by its
 * key, whose upload prefix the grid drops; here one file was written with its
 * `name` set to that same key, as an import copying the key into the name does.
 */
const siteReportsApp = {
  name: 'site-reports',
  buckets: [{ name: 'photos', public: true }],
  tables: [
    {
      name: 'reports',
      permissions: { read: 'all' },
      fields: [
        { name: 'site', type: 'single-line-text' },
        { name: 'photos', type: 'multiple-attachments', bucket: 'photos' },
      ],
    },
  ],
  pages: [
    {
      name: 'reports',
      path: '/reports',
      meta: { lang: 'en-US', title: 'Site reports', description: 'Photos per site' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'reports' },
          columns: [
            { field: 'site', label: 'Site' },
            { field: 'photos', label: 'Photos' },
          ],
        },
      ],
    },
  ],
} as unknown as AppEncoded

const NAMED_BY_KEY = 'a7d57270-1b2c-4d3e-8f90-0123456789ab-image.png'
const BARE_KEY = '5e0c9a41-77d2-4b8e-9c1f-a2b3c4d5e6f7-facade.png'
const SITE_REPORT_ROWS = [
  `INSERT INTO reports (site, photos) VALUES ('Quai 3', '[{"key":"${NAMED_BY_KEY}","name":"${NAMED_BY_KEY}"}]')`,
  `INSERT INTO reports (site, photos) VALUES ('Quai 4', '["${BARE_KEY}"]')`,
  `INSERT INTO reports (site, photos) VALUES ('Quai 5', '[{"key":"0f1e2d3c-4b5a-4968-8776-655443322110-plan.pdf","name":"Plan de masse.pdf"}]')`,
]

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-COLUMN-PRESENTATION: a truncated second line and a file named by its key', () => {
  test(
    'APP-TABLE-COLUMN-PRESENTATION-016: a truncated column with a secondaryField keeps the value and its second line on two lines, each cut at the column width',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a directory whose 200px Name column truncates and carries the role
      // beneath it, and a person whose name and role are both wider than that
      await startServerWithSchema(staffDirectoryApp)
      await executeQuery(
        `INSERT INTO people (name, role) VALUES ('${LONG_NAME}', '${LONG_ROLE}'), ('Grace Hopper', 'Archivist')`
      )

      // WHEN: the directory loads
      await page.goto('/people')
      const name = cell(page, 'name', 'Grace Hopper')
      await expect(name.getByTestId('cell-caption')).toHaveText('Archivist')
      const ada = page.locator('td[data-field="name"]').filter({ hasText: 'Ada Augusta' })
      const caption = ada.getByTestId('cell-caption')
      const value = ada.getByText(LONG_NAME, { exact: true })
      await expect(caption).toBeVisible()

      // THEN: the role sits on its own line, beneath the name, not after it
      const [valueBox, captionBox] = [await value.boundingBox(), await caption.boundingBox()]
      expect(captionBox?.y ?? 0).toBeGreaterThan(
        (valueBox?.y ?? Number.POSITIVE_INFINITY) + (valueBox?.height ?? 0) / 2
      )
      expect(
        await ada.evaluate(
          (td, joined) => td.textContent?.includes(joined),
          `${LONG_NAME}${LONG_ROLE}`
        )
      ).toBe(false)

      // AND: each line is one line, cut with an ellipsis at the column's width
      for (const line of [value, caption]) {
        expect(await lineCount(line)).toBe(1)
        expect(await isCut(line)).toBe(true)
        expect((await line.boundingBox())?.width ?? Infinity).toBeLessThanOrEqual(200)
      }

      // AND: the cell's tooltip still names the whole value
      await expect(ada).toHaveAttribute('title', LONG_NAME)

      // AND (control): a truncated column with no second line keeps its one cut line
      const role = page
        .locator('td[data-field="role"]')
        .filter({ hasText: 'Project officer' })
        .getByText(LONG_ROLE, { exact: true })
      expect(await lineCount(role)).toBe(1)
      expect(await isCut(role)).toBe(true)
    }
  )

  test(
    'APP-TABLE-COLUMN-PRESENTATION-017: an attachment whose stored name is its storage key is named after the file, as a bare key is',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: three site reports, one photo each: one stored with its key as its
      // name, one as a bare key, one with a name of its own
      await startServerWithSchema(siteReportsApp)
      await executeQuery(SITE_REPORT_ROWS)

      // WHEN: the reports grid loads
      await page.goto('/reports')
      const photoOf = (site: string) => cell(page, 'photos', site).getByRole('link')

      // THEN (control): the bare key reads as the file it holds
      await expect(photoOf('Quai 4')).toHaveText('facade.png')

      // AND: the photo stored with its key as its name reads as the file too,
      // with no part of the upload prefix left in front of it
      await expect(photoOf('Quai 3')).toHaveText('image.png')

      // AND: a name of its own is kept as it is
      await expect(photoOf('Quai 5')).toHaveText('Plan de masse.pdf')
    }
  )
})
