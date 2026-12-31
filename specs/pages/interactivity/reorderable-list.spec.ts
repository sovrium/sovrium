/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectTokenBound, expectTokenNotBound } from '@/specs/fixtures/token-contract'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Reorderable List Component
 *
 */

/** An outlined row draws its edge in the border role. */
const BORDER_TOKENS = ['--color-border', '--border'] as const

/** A row picked up for moving paints the muted surface. */
const MUTED_TOKENS = ['--color-muted', '--muted'] as const

test.describe('US-PAGES-INTERACTIVITY-REORDERABLE-LIST: Reorderable List Component', () => {
  const reorderableListSchema = {
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'tasks',
        path: '/tasks',
        components: [
          {
            type: 'reorderable-list',
            props: { id: 'task-list' },
            reorderable: true,
            children: [
              { type: 'item', props: { id: 'item-1' }, content: 'Review pull request' },
              { type: 'item', props: { id: 'item-2' }, content: 'Write documentation' },
              { type: 'item', props: { id: 'item-3' }, content: 'Deploy to staging' },
            ],
          },
        ],
      },
    ],
  } as const

  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-REORDERLIST-001: type: reorderable-list renders list with drag handles',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a reorderable list containing three task items
      await startServerWithSchema(reorderableListSchema)

      // WHEN: user navigates to the tasks page
      await page.goto('/tasks')

      // THEN: all three list items are visible in the correct order
      const taskList = page.locator('#task-list')
      await expect(taskList).toBeVisible()
      await expect(page.getByText('Review pull request')).toBeVisible()
      await expect(page.getByText('Write documentation')).toBeVisible()
      await expect(page.getByText('Deploy to staging')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-REORDERLIST-002: items have drag handle elements for reordering',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a reorderable list
      await startServerWithSchema(reorderableListSchema)

      // WHEN: user navigates to the tasks page
      await page.goto('/tasks')

      // THEN: each list item has a visible drag handle element
      const taskList = page.locator('#task-list')
      await expect(taskList).toBeVisible()
      const dragHandles = taskList.locator('[data-drag-handle]')
      await expect(dragHandles).toHaveCount(3)
    }
  )

  test(
    'APP-PAGES-REORDERLIST-003: keyboard reorder moves items and triggers onReorder action',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a reorderable list that shows a toast on reorder
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'priorities',
            path: '/priorities',
            components: [
              {
                type: 'reorderable-list',
                props: { id: 'priority-list' },
                reorderable: true,
                onReorder: { type: 'toast', message: 'Reordered' },
                children: [
                  { type: 'item', props: { id: 'p-1' }, content: 'High priority' },
                  { type: 'item', props: { id: 'p-2' }, content: 'Medium priority' },
                  { type: 'item', props: { id: 'p-3' }, content: 'Low priority' },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the priorities page
      await page.goto('/priorities')

      const priorityList = page.locator('#priority-list')
      await expect(priorityList).toBeVisible()

      // AND: verifies initial order: High, Medium, Low
      const items = priorityList.locator('[data-drag-handle]')
      await expect(items).toHaveCount(3)

      // WHEN: user focuses the first drag handle and activates keyboard reorder
      await items.first().focus()
      // Space activates the drag mode, ArrowDown moves it down, Space confirms
      await page.keyboard.press('Space')
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('Space')

      // THEN: the first item moves down one position
      // New order should be: Medium, High, Low
      const reorderedItems = priorityList.locator('[role="listitem"], li')
      const firstItem = reorderedItems.first()
      await expect(firstItem).toContainText('Medium priority')

      // AND: the onReorder toast is displayed
      await expect(page.getByText('Reordered')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-REORDERLIST-004: each row is an outlined item with a grip handle, the rows stand apart, and a row picked up for moving paints the muted surface',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a reorderable list of three tasks
      await startServerWithSchema(reorderableListSchema)

      // WHEN: user navigates to the tasks page
      await page.goto('/tasks')

      // THEN: the list keeps its list role and names itself
      const taskList = page.locator('#task-list')
      await expect(taskList).toHaveAttribute('data-slot', 'reorderable-list')
      await expect(taskList.getByRole('listitem')).toHaveCount(3)

      // AND: each row is an outlined, small item whose text sits in its content part
      const rows = taskList.locator(':scope > [data-slot="item"]')
      await expect(rows).toHaveCount(3)
      for (let index = 0; index < 3; index += 1) {
        const row = rows.nth(index)
        await expect(row).toHaveAttribute('role', 'listitem')
        await expect(row).toHaveAttribute('data-variant', 'outline')
        await expect(row).toHaveAttribute('data-size', 'sm')
      }
      await expect(rows.nth(0).locator('[data-slot="item-content"]')).toHaveText(
        'Review pull request'
      )
      await expectTokenBound(rows.nth(0), 'border-top-color', BORDER_TOKENS)

      // AND: the rows stand apart rather than touching
      const firstBox = await rows.nth(0).boundingBox()
      const secondBox = await rows.nth(1).boundingBox()
      expect(secondBox!.y).toBeGreaterThan(firstBox!.y + firstBox!.height)

      // AND: each handle keeps its button role, its name and its drag marker, and draws a grip glyph
      const handle = rows.nth(0).locator('[data-slot="reorderable-list-handle"]')
      await expect(handle).toHaveAttribute('data-drag-handle', 'true')
      await expect(handle).toHaveAttribute('role', 'button')
      await expect(handle).toHaveAccessibleName('Drag to reorder')
      await expect(handle.locator('svg[aria-hidden="true"]')).toHaveCount(1)
      await expect(handle).toHaveText('')

      // AND: a row at rest does not paint the muted surface
      await expectTokenNotBound(rows.nth(0), 'background-color', MUTED_TOKENS)

      // WHEN: user picks the first row up from its handle
      await handle.focus()
      await page.keyboard.press('Space')

      // THEN: the picked row is marked and paints the muted surface
      await expect(rows.nth(0)).toHaveAttribute('data-reorder-active', 'true')
      await expectTokenBound(rows.nth(0), 'background-color', MUTED_TOKENS)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-REORDERLIST-REGRESSION: reorderable list renders items with drag handles',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await startServerWithSchema(reorderableListSchema)
      await page.goto('/tasks')

      await test.step('APP-PAGES-REORDERLIST-001: renders all list items', async () => {
        await expect(page.locator('#task-list')).toBeVisible()
        await expect(page.getByText('Review pull request')).toBeVisible()
        await expect(page.getByText('Write documentation')).toBeVisible()
        await expect(page.getByText('Deploy to staging')).toBeVisible()
      })

      await test.step('APP-PAGES-REORDERLIST-002: items have drag handles', async () => {
        const dragHandles = page.locator('#task-list [data-drag-handle]')
        await expect(dragHandles).toHaveCount(3)
      })

      await test.step('APP-PAGES-REORDERLIST-003: keyboard reorder changes item position', async () => {
        const handles = page.locator('#task-list [data-drag-handle]')
        await handles.first().focus()
        await page.keyboard.press('Space')
        await page.keyboard.press('ArrowDown')
        await page.keyboard.press('Space')
        // After moving first item down, "Write documentation" should be first
        const items = page.locator('#task-list [role="listitem"], #task-list li')
        await expect(items.first()).toContainText('Write documentation')
      })

      await test.step('APP-PAGES-REORDERLIST-004: rows are outlined items with grip handles', async () => {
        const rows = page.locator('#task-list > [data-slot="item"]')
        await expect(page.locator('#task-list')).toHaveAttribute('data-slot', 'reorderable-list')
        await expect(rows).toHaveCount(3)
        await expect(rows.first()).toHaveAttribute('data-variant', 'outline')
        await expect(
          rows.first().locator('[data-slot="reorderable-list-handle"]')
        ).toHaveAccessibleName('Drag to reorder')
        await expectTokenBound(rows.first(), 'border-top-color', BORDER_TOKENS)
      })
    }
  )
})
