/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for a pipeline board's money: a total per column, and a label on
 * a card footer item.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-kanban/column-totals-and-footer-labels.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-KANBAN-COLUMN-TOTALS-AND-FOOTER-LABELS
 * Source: src/domain/models/app/pages/components/component-types/data/kanban/schema.ts
 * Source: src/presentation/islands/kanban/kanban-column.tsx
 *
 * The shapes are the most conservative ones: one `kanbanGroupBy.aggregate`
 * object (`field` + `function`, the vocabulary of a grid summary), and one
 * optional `label` string per footer item.
 */

const dealsTable = {
  name: 'deals',
  permissions: { read: 'all' as const },
  fields: [
    { name: 'title', type: 'single-line-text' as const },
    { name: 'stage', type: 'single-select' as const, options: ['Lead', 'Proposal', 'Won'] },
    { name: 'company', type: 'single-line-text' as const },
    { name: 'amount', type: 'currency' as const, currency: 'EUR', precision: 2 },
  ],
}

/** One footer item of the board, as the spec declares it. */
interface FooterItem {
  readonly field: string
  readonly format: 'currency' | 'text'
  readonly label?: string
}

/** A pipeline page whose one kanban takes its column figure and card footer as given. */
const pipelineApp = (
  name: string,
  aggregate?: { readonly field: string; readonly function: 'sum' },
  footer?: readonly FooterItem[]
): AppEncoded => ({
  name,
  tables: [dealsTable],
  pages: [
    {
      name: 'pipeline',
      path: '/pipeline',
      meta: { lang: 'en-US', title: 'Pipeline', description: 'Sales pipeline' },
      components: [
        {
          type: 'kanban',
          props: { 'data-testid': 'pipeline' },
          dataSource: { table: 'deals' },
          kanbanGroupBy: { field: 'stage', ...(aggregate === undefined ? {} : { aggregate }) },
          card: {
            children: [{ type: 'text', element: 'h3', content: '$record.title' }],
            ...(footer === undefined ? {} : { footer }),
          },
        },
      ],
    },
  ],
})

/** The board with the sum of `amount` in each column header. */
const totalledApp = pipelineApp('kanban-column-totals', { field: 'amount', function: 'sum' })

/** The board whose amount footer item says what it is, beside an unlabelled one. */
const labelledFooterApp = pipelineApp('kanban-footer-labels', undefined, [
  { field: 'amount', format: 'currency', label: 'Amount' },
  { field: 'company', format: 'text' },
])

/** One 48,500 lead, and two won deals of 12,000 and 3,600. */
const DEALS = [
  "INSERT INTO deals (title, stage, company, amount) VALUES ('Q4 renewal', 'Lead', 'Acme Robotics', 48500)",
  "INSERT INTO deals (title, stage, company, amount) VALUES ('Fleet upgrade', 'Won', 'Globex', 12000)",
  "INSERT INTO deals (title, stage, company, amount) VALUES ('Support plan', 'Won', 'Acme Robotics', 3600)",
]

const column = (page: Page, stage: string) =>
  page.getByTestId('pipeline').locator(`[data-column="${stage}"]`)

const dealCard = (page: Page, title: string) =>
  page.getByTestId('pipeline').locator('[data-card]').filter({ hasText: title })

/** Each column prints its total, and no card prints an amount. Named `expect*` because it asserts. */
const expectColumnTotals = async (page: Page): Promise<void> => {
  await page.goto('/pipeline')
  await expect(column(page, 'Lead')).toContainText('Q4 renewal')

  // THEN: each column prints its total as money in the column's currency — no
  // card prints an amount, so the header is the only place it can come from
  await expect(column(page, 'Lead')).toContainText('€48,500.00')
  await expect(column(page, 'Won')).toContainText('€15,600.00')

  // AND: the cards themselves print no amount
  await expect(dealCard(page, 'Fleet upgrade')).not.toContainText('€')
}

/** The labelled footer item reads its label, the unlabelled one its value alone. */
const expectFooterLabels = async (page: Page): Promise<void> => {
  await page.goto('/pipeline')
  const card = dealCard(page, 'Q4 renewal')
  await expect(card).toBeVisible()

  // THEN: the amount item reads its label, then the money it formats
  await expect(card.locator('[data-footer-format="currency"]')).toHaveText(
    /^Amount\s*:?\s*€48,500\.00$/
  )

  // AND: the unlabelled company item prints its value alone
  await expect(card.locator('[data-footer-format="text"]')).toHaveText('Acme Robotics')
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-KANBAN-COLUMN-TOTALS-AND-FOOTER-LABELS: a pipeline board’s money', () => {
  test(
    'APP-KANBAN-PIPELINE-MONEY-001: kanbanGroupBy.aggregate sums a currency field per column and prints the total in the column header, in the field’s own format',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a pipeline summing `amount` per stage, whose cards print no amount
      await startServerWithSchema(totalledApp)
      await executeQuery(DEALS)

      // WHEN: the reader opens the pipeline
      // THEN: Lead totals €48,500.00 and Won €15,600.00, in the column headers
      await expectColumnTotals(page)
    }
  )

  test(
    'APP-KANBAN-PIPELINE-MONEY-002: a card.footer item with a label prints it before the formatted value, while an item without one prints the value alone',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a footer whose amount item is labelled `Amount` and whose company
      // item carries no label
      await startServerWithSchema(labelledFooterApp)
      await executeQuery(DEALS)

      // WHEN: the reader opens the pipeline
      // THEN: « Amount: €48,500.00 », and the company printed alone
      await expectFooterLabels(page)
    }
  )

  test(
    'APP-KANBAN-PIPELINE-MONEY-REGRESSION: a sales lead reads what each stage is worth and what each amount on a card is',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      await test.step('APP-KANBAN-PIPELINE-MONEY-001: each column header totals its deals', async () => {
        await startServerWithSchema(totalledApp)
        await executeQuery(DEALS)
        await expectColumnTotals(page)
      })

      await test.step('APP-KANBAN-PIPELINE-MONEY-002: a labelled footer item names its value', async () => {
        await startServerWithSchema(labelledFooterApp, { freshDatabase: true })
        await executeQuery(DEALS)
        await expectFooterLabels(page)
      })
    }
  )
})
