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
 * E2E specs for a kanban board paged by scroll: `dataSource.pagination.style:
 * infinite` on a `kanban`.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-kanban/infinite-scroll.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-KANBAN-INFINITE-SCROLL
 *
 * The board has one infinite-scroll sentinel, the grid's, as a single continuation for the whole
 * board — not one per column — so each page of records, in the board's sort, lands in the columns
 * its group values name. A focusable "Load more" stays for the keyboard, and a polite status counts
 * what is loaded.
 *
 * The next page is asked for only once the reader has scrolled, so the specs
 * read the board through a short viewport where the first page overflows and
 * the scroll to the end of the board is real.
 */

const KANBAN = '[data-component="kanban"]'
const STATUSES = ['todo', 'in-progress', 'done'] as const

/** A viewport short enough that the first page of cards overflows it. */
const SHORT_VIEWPORT = { width: 1280, height: 200 } as const

/**
 * The reader scrolls down to the end of the board with the mouse wheel — a
 * scroll that passes through frames as a person's does, rather than a jump to
 * the end within the frame the last page was drawn in.
 */
const scrollToEndOfBoard = async (page: Page): Promise<void> => {
  await page.mouse.move(640, 100)
  await page.mouse.wheel(0, 2000)
}

/** A sprint board of 30 tasks, 12 to a page, ordered by title. */
const sprintBoardApp = {
  name: 'kanban-infinite-scroll',
  tables: [
    {
      name: 'sprint_tasks',
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        { name: 'status', type: 'single-select' as const, options: [...STATUSES] },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  pages: [
    {
      id: 'sprint',
      name: 'sprint',
      path: '/sprint',
      meta: { lang: 'en-US', title: 'Sprint', description: 'Sprint board' },
      components: [
        {
          type: 'kanban' as const,
          dataSource: {
            table: 'sprint_tasks',
            sort: [{ field: 'title', direction: 'asc' as const }],
            pagination: { pageSize: 12, style: 'infinite' as const },
          },
          kanbanGroupBy: { field: 'status' },
          card: {
            children: [{ type: 'text' as const, element: 'h3' as const, content: '$record.title' }],
          },
        },
      ],
    },
  ],
}

/** Task 01..Task 30, cycling through the three statuses. */
const SPRINT_TASKS = Array.from(
  { length: 30 },
  (_, i) =>
    `INSERT INTO sprint_tasks (title, status) VALUES ('Task ${String(i + 1).padStart(2, '0')}', '${STATUSES[i % 3]}')`
)

test.describe('US-PAGES-DATA-COMPONENTS-DATA-KANBAN-INFINITE-SCROLL: infinite scroll on a board', () => {
  test(
    'APP-KANBAN-INFINITE-SCROLL-001: a board whose dataSource pagination style is infinite loads the next page of cards into their columns as the reader scrolls to the end of the board, keeps a Load more control for the keyboard, and announces how many cards are loaded',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: 30 tasks spread over three columns, loaded 12 at a time by title
      await startServerWithSchema(sprintBoardApp)
      await executeQuery(SPRINT_TASKS)

      // WHEN: the board renders
      await page.setViewportSize(SHORT_VIEWPORT)
      await page.goto('/sprint')
      const board = page.locator(KANBAN)
      const cards = board.locator('[data-card]')

      // THEN: the first page — Task 01 to Task 12 — is on the board, not all 30
      await expect(cards).toHaveCount(12)
      await expect(cards.filter({ hasText: 'Task 13' })).toHaveCount(0)

      // WHEN: the reader scrolls to the end of the board
      await scrollToEndOfBoard(page)

      // THEN: the next twelve join, each in the column its status names
      await expect(cards).toHaveCount(24)
      await expect(
        board.locator('[data-column="todo"] [data-card]').filter({ hasText: 'Task 13' })
      ).toHaveCount(1)
      await expect(
        board.locator('[data-column="in-progress"] [data-card]').filter({ hasText: 'Task 14' })
      ).toHaveCount(1)
      await expect(page.getByRole('status').filter({ hasText: 'loaded' })).toContainText(
        '24 of 30 loaded'
      )

      // WHEN: a keyboard reader presses the Load more control
      const loadMore = page.getByRole('button', { name: /load more/i })
      await loadMore.focus()
      await page.keyboard.press('Enter')

      // THEN: every task is on the board and there is nothing left to ask for
      await expect(cards).toHaveCount(30)
      await expect(
        board.locator('[data-column="done"] [data-card]').filter({ hasText: 'Task 30' })
      ).toHaveCount(1)
      await expect(loadMore).toHaveCount(0)
    }
  )

  test(
    'APP-KANBAN-INFINITE-SCROLL-REGRESSION: a team lead scrolls a long sprint board page by page',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      await startServerWithSchema(sprintBoardApp)
      await executeQuery(SPRINT_TASKS)
      await page.setViewportSize(SHORT_VIEWPORT)
      await page.goto('/sprint')
      const board = page.locator(KANBAN)
      const cards = board.locator('[data-card]')

      await test.step('APP-KANBAN-INFINITE-SCROLL-001: scrolling loads the next page of cards into their columns', async () => {
        await expect(cards).toHaveCount(12)
        await scrollToEndOfBoard(page)
        await expect(cards).toHaveCount(24)
        await scrollToEndOfBoard(page)
        await expect(cards).toHaveCount(30)
        await expect(page.getByRole('status').filter({ hasText: 'loaded' })).toContainText(
          '30 of 30 loaded'
        )
      })
    }
  )
})
