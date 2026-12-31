/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for searching a board
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-kanban/search.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-KANBAN-SEARCH
 */

// ============================================================================
// Searching a board (APP-PAGES-KANBAN-054)
//
// A board draws no search box of its own: a `search-input` above it publishes
// the query as `q` on a channel the board subscribes to, and the board asks
// the records endpoint for the matches — so a board of sixty requests can be
// searched without loading them all.
// ============================================================================

/** A support board subscribed to the channel a search box publishes on. */
const searchableBoardApp = {
  name: 'kanban-search-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'tickets',
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        {
          name: 'stage',
          type: 'single-select' as const,
          options: ['Open', 'Doing', 'Done'],
          default: 'Open',
        },
      ],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'support',
      path: '/support',
      meta: { lang: 'en-US', title: 'Support', description: 'Support board' },
      components: [
        {
          type: 'search-input' as const,
          placeholder: 'Search tickets',
          publishes: { bindTo: 'tickets-search', param: 'q' },
        },
        {
          type: 'kanban' as const,
          props: { 'data-testid': 'board' },
          dataSource: { table: 'tickets', bindTo: 'tickets-search', sharedFilter: {} },
          kanbanGroupBy: { field: 'stage' },
          card: {
            children: [
              {
                type: 'single-line-text' as const,
                element: 'h4' as const,
                content: '$record.title',
              },
            ],
          },
        },
      ],
    },
  ],
} as const

/** APP-PAGES-KANBAN-054, shared by the @spec and the regression. */
const expectBoardSearchNarrowsCards = async ({
  page,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedAdmin,
}: Pick<ServerFixtures, 'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedAdmin'> & {
  readonly page: Page
}) => {
  // GIVEN: four tickets across three columns, two of them about invoices
  await startServerWithSchema(searchableBoardApp)
  await createAuthenticatedAdmin({ email: 'admin@example.com' })
  await executeQuery([
    "INSERT INTO tickets (title, stage) VALUES ('Invoice PDF is blank', 'Open')",
    "INSERT INTO tickets (title, stage) VALUES ('Reset password mail delayed', 'Open')",
    "INSERT INTO tickets (title, stage) VALUES ('Invoice total rounds wrong', 'Doing')",
    "INSERT INTO tickets (title, stage) VALUES ('Export to CSV', 'Done')",
  ])

  // WHEN: the board loads
  await page.goto('/support')
  const board = page.getByTestId('board')
  await expect(board.locator('[data-card]')).toHaveCount(4)

  // THEN: the search box above the board is named by its placeholder
  const search = page.getByRole('searchbox', { name: 'Search tickets' })
  await expect(search).toBeVisible()

  // WHEN: the reader searches for "invoice"
  await search.fill('invoice')

  // THEN: only the two invoice tickets remain, each still in its own column
  await expect(board.locator('[data-card]')).toHaveCount(2)
  await expect(board.locator('[data-column="Open"]')).toContainText('Invoice PDF is blank')
  await expect(board.locator('[data-column="Doing"]')).toContainText('Invoice total rounds wrong')
  await expect(board).not.toContainText('Export to CSV')

  // WHEN: the search is cleared
  await search.fill('')

  // THEN: every ticket is back
  await expect(board.locator('[data-card]')).toHaveCount(4)
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-KANBAN-SEARCH: the board searches its own cards', () => {
  test(
    'APP-PAGES-KANBAN-054: a board subscribed to a search box’s channel keeps only the matching cards in their columns as the reader types',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a support board subscribed to a search box's channel, with four tickets
      // WHEN: the reader types "invoice" in its search box, then clears it
      // THEN: the two invoice tickets remain, then all four are back
      await expectBoardSearchNarrowsCards({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
      })
    }
  )

  test(
    'APP-PAGES-KANBAN-SEARCH-REGRESSION: a support lead finds the invoice tickets on her board',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      await test.step('APP-PAGES-KANBAN-054: the board search keeps the matching cards', async () => {
        await expectBoardSearchNarrowsCards({
          page,
          startServerWithSchema,
          executeQuery,
          createAuthenticatedAdmin,
        })
      })
    }
  )
})
