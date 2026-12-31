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
 * E2E specs for a mouse click on a card of a board that drags
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-kanban/click-while-draggable.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-KANBAN-CLICK-WHILE-DRAGGABLE
 */

/** A board move's write: the PATCH of one `tasks` record. */
const isMovePatch = (url: string, method: string): boolean =>
  method === 'PATCH' && /\/api\/tables\/tasks\/records\//.test(url)

/**
 * Drag the card titled `title` out of column `from` into column `to`, and
 * resolve once the board's PATCH for that move has answered. The gesture waits
 * for a draggable card, moves the pointer in steps, and is repeated only while
 * the card is still in its source column — the same helper the board's own
 * spec file uses (`data-kanban.spec.ts`).
 */
const dragCardToColumn = async (
  page: Page,
  title: string,
  from: string,
  to: string
): Promise<void> => {
  const patched = { answered: false }
  page.on('response', (res) => {
    if (isMovePatch(res.url(), res.request().method())) patched.answered = true
  })
  const card = page.locator(`[data-column="${from}"] [data-card]`).filter({ hasText: title })
  const target = page.locator(`[data-column="${to}"]`)
  await expect(card).toHaveAttribute('draggable', 'true', { timeout: 30_000 })

  await expect(async () => {
    if (!patched.answered && (await card.count()) > 0) {
      const source = await card.first().boundingBox()
      const destination = await target.boundingBox()
      if (source === null || destination === null) throw new Error('board not laid out yet')
      const startX = source.x + source.width / 2
      const startY = source.y + source.height / 2
      await page.mouse.move(startX, startY)
      await page.mouse.down()
      await page.mouse.move(startX + 12, startY + 12, { steps: 4 })
      await page.mouse.move(
        destination.x + destination.width / 2,
        destination.y + destination.height / 2,
        { steps: 20 }
      )
      await page.mouse.up()
    }
    await expect.poll(() => patched.answered, { timeout: 5000 }).toBe(true)
  }).toPass({ timeout: 45_000 })
}

/** Press and release the mouse on the middle of `card`, without moving. */
const stillClick = async (page: Page, card: ReturnType<Page['locator']>): Promise<void> => {
  const box = await card.boundingBox()
  if (box === null) throw new Error('card not laid out')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.up()
}

/**
 * A request board whose cards both move between status columns and open the request. The drag
 * sensor waits for the pointer to travel past an activation distance, so a press that does not
 * travel is a click, and reaches the card's `onClick`.
 */
const requestBoardApp = {
  name: 'kanban-request-board-app',
  tables: [
    {
      name: 'tasks',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'status', type: 'single-select', options: ['todo', 'in-progress', 'done'] },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: '5',
      name: 'board',
      path: '/board',
      components: [
        {
          type: 'kanban',
          dataSource: { table: 'tasks' },
          kanbanGroupBy: { field: 'status' },
          drag: { enabled: true },
          card: {
            onClick: { type: 'navigate', path: '/tasks/$record.id' },
            children: [{ type: 'text', content: '$record.title' }],
          },
        },
      ],
    },
    {
      id: '6',
      name: 'request',
      path: '/tasks/:id',
      components: [{ type: 'text', element: 'h1', content: 'Request detail' }],
    },
  ],
} as const

const REQUESTS = [
  "INSERT INTO tasks (id, title, status) VALUES (1, 'Renew the office lease', 'todo')",
  "INSERT INTO tasks (id, title, status) VALUES (2, 'Order new badges', 'todo')",
]

test.describe('US-PAGES-DATA-COMPONENTS-DATA-KANBAN-CLICK-WHILE-DRAGGABLE: Click a card on a board that drags', () => {
  test(
    'APP-PAGES-KANBAN-055: on a board with dragging on, a mouse click on a card that does not move runs the card onClick, and a real drag still moves the card',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a request board with dragging on and a card that opens its request
      await startServerWithSchema(requestBoardApp)
      await executeQuery(REQUESTS)
      await page.goto('/board')
      const lease = page.locator('[data-column="todo"] [data-card]').filter({
        hasText: 'Renew the office lease',
      })
      // The board is hydrated and dragging is on before the reader presses
      await expect(lease).toHaveAttribute('draggable', 'true', { timeout: 30_000 })

      // WHEN: the reader clicks the card with the mouse — press and release on
      // the same point, no movement
      await stillClick(page, lease)

      // THEN: the card's onClick opens the request
      await expect(page).toHaveURL('/tasks/1')
      await expect(page.getByRole('heading', { name: 'Request detail' })).toBeVisible()

      // AND (control): dragging is still on — a press that travels moves the
      // other card to another column, and opens nothing
      await page.goto('/board')
      await dragCardToColumn(page, 'Order new badges', 'todo', 'done')
      await expect(page).toHaveURL('/board')
      const { rows } = await executeQuery('SELECT status FROM tasks WHERE id = 2')
      expect(rows).toEqual([{ status: 'done' }])
    }
  )

  test(
    'APP-PAGES-KANBAN-CLICK-REGRESSION: a reader opens a request from its card and moves another one on the same board',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      await startServerWithSchema(requestBoardApp)
      await executeQuery(REQUESTS)

      await test.step('APP-PAGES-KANBAN-055: on a draggable board a still click opens the card, a real drag moves it', async () => {
        await page.goto('/board')
        const lease = page.locator('[data-column="todo"] [data-card]').filter({
          hasText: 'Renew the office lease',
        })
        await expect(lease).toHaveAttribute('draggable', 'true', { timeout: 30_000 })
        await stillClick(page, lease)
        await expect(page).toHaveURL('/tasks/1')
        await page.goto('/board')
        await dragCardToColumn(page, 'Order new badges', 'todo', 'done')
        await expect(page).toHaveURL('/board')
        const { rows } = await executeQuery('SELECT status FROM tasks WHERE id = 2')
        expect(rows).toEqual([{ status: 'done' }])
      })
    }
  )
})
