/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the Resizable Layout Component
 *
 * Source: src/domain/models/app/pages/components/component-types/layout/split-pane.ts
 * User Story: US-PAGES-LAYOUT-RESIZABLE
 *
 * A `resizable` splits its first two children into panes with a handle between
 * them. These specs hold its behaviour: each one on a page owns its panes and its handle (001), and
 * `orientation: vertical` stacks them (002).
 */

/** An inbox page with two resizables: orders beside their detail, customers beside theirs. */
const twoResizablesApp = {
  name: 'order-desk',
  pages: [
    {
      name: 'inbox',
      path: '/inbox',
      meta: { lang: 'en-GB', title: 'Inbox', description: 'Orders and customers' },
      components: [
        {
          type: 'resizable',
          children: [
            { type: 'text', element: 'p', content: 'Orders' },
            { type: 'text', element: 'p', content: 'Order 1043' },
          ],
        },
        {
          type: 'resizable',
          children: [
            { type: 'text', element: 'p', content: 'Customers' },
            { type: 'text', element: 'p', content: 'Ada Lovelace' },
          ],
        },
      ],
    },
  ],
} as const

/** A page with one stacked resizable and one left at the default orientation. */
const stackedResizableApp = {
  name: 'order-desk',
  pages: [
    {
      name: 'stacked',
      path: '/stacked',
      meta: { lang: 'en-GB', title: 'Stacked', description: 'Orders over their detail' },
      components: [
        {
          type: 'resizable',
          orientation: 'vertical',
          props: { className: 'h-96' },
          children: [
            { type: 'text', element: 'p', content: 'Orders' },
            { type: 'text', element: 'p', content: 'Order 1043' },
          ],
        },
      ],
    },
    {
      name: 'side-by-side',
      path: '/side-by-side',
      meta: { lang: 'en-GB', title: 'Side by side', description: 'Orders beside their detail' },
      components: [
        {
          type: 'resizable',
          children: [
            { type: 'text', element: 'p', content: 'Orders' },
            { type: 'text', element: 'p', content: 'Order 1043' },
          ],
        },
      ],
    },
  ],
} as const

/**
 * APP-PAGES-RESIZABLE-003 — an orders page whose two order popovers each hold
 * a resizable: the order's lines beside its notes.
 */
const resizablesInPopoversApp = {
  name: 'order-desk',
  pages: [
    {
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-GB', title: 'Orders', description: 'Open orders' },
      components: [
        {
          type: 'popover',
          children: [
            { type: 'button', label: 'Order 1043' },
            {
              type: 'resizable',
              children: [
                { type: 'text', element: 'p', content: 'Two notebooks' },
                { type: 'text', element: 'p', content: 'Gift wrap' },
              ],
            },
          ],
        },
        {
          type: 'popover',
          children: [
            { type: 'button', label: 'Order 1044' },
            {
              type: 'resizable',
              children: [
                { type: 'text', element: 'p', content: 'One fountain pen' },
                { type: 'text', element: 'p', content: 'Leave at the door' },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

/** Wait until every resizable island on the page has mounted. */
const waitForResizables = async (page: Page, count: number): Promise<void> => {
  await expect(page.locator('[data-island="resizable"][data-island-ready]')).toHaveCount(count)
}

/** The rendered size of a pane, read from its box. */
const sizeOf = async (
  pane: Locator
): Promise<{ readonly width: number; readonly height: number }> => {
  const box = await pane.boundingBox()
  return { width: box?.width ?? 0, height: box?.height ?? 0 }
}

/** Drag a handle by `dx`, `dy` pixels with the pointer. */
const dragHandle = async (page: Page, handle: Locator, dx: number, dy: number): Promise<void> => {
  const box = await handle.boundingBox()
  if (box === null) throw new Error('resizable handle not drawn')
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx, y + dy, { steps: 10 })
  await page.mouse.up()
}

test.describe('US-PAGES-LAYOUT-RESIZABLE: Resizable Layout Component', () => {
  test(
    'APP-PAGES-RESIZABLE-001: two resizables on one page each own a distinct id, their own two panes holding their own children, and a handle that resizes only them',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request }) => {
      // GIVEN: an inbox page with orders beside their detail and customers beside theirs
      await startServerWithSchema(twoResizablesApp)

      // WHEN: the page is served
      const html = await (await request.get('/inbox')).text()

      // THEN: both resizables are served (the control), and no id appears twice in the page
      expect(html).toContain('Ada Lovelace')
      const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1])
      expect(ids.filter((id, index) => ids.indexOf(id) !== index)).toEqual([])

      // WHEN: a reader opens the page and both islands mount
      await page.goto('/inbox')
      await waitForResizables(page, 2)

      // THEN: each panel group holds exactly its own two children, one per pane
      const groups = page.locator('[data-slot="resizable-panel-group"]')
      await expect(groups).toHaveCount(2)
      const first = groups.nth(0)
      const second = groups.nth(1)
      await expect(first.locator('[data-slot="resizable-panel"]')).toHaveCount(2)
      await expect(second.locator('[data-slot="resizable-panel"]')).toHaveCount(2)
      await expect(first.locator('[data-slot="resizable-panel"]').nth(0)).toHaveText('Orders')
      await expect(first.locator('[data-slot="resizable-panel"]').nth(1)).toHaveText('Order 1043')
      await expect(second.locator('[data-slot="resizable-panel"]').nth(0)).toHaveText('Customers')
      await expect(second.locator('[data-slot="resizable-panel"]').nth(1)).toHaveText(
        'Ada Lovelace'
      )
      await expect(first.locator('[data-slot="resizable-handle"]')).toHaveCount(1)
      await expect(second.locator('[data-slot="resizable-handle"]')).toHaveCount(1)

      // WHEN: the reader drags the second resizable's handle to the right
      const firstPane = first.locator('[data-slot="resizable-panel"]').nth(0)
      const secondPane = second.locator('[data-slot="resizable-panel"]').nth(0)
      const firstBefore = await sizeOf(firstPane)
      const secondBefore = await sizeOf(secondPane)
      await dragHandle(page, second.locator('[data-slot="resizable-handle"]'), 120, 0)

      // THEN: only the second resizable's first pane grew
      await expect
        .poll(async () => (await sizeOf(secondPane)).width)
        .toBeGreaterThan(secondBefore.width + 60)
      expect((await sizeOf(firstPane)).width).toBeCloseTo(firstBefore.width, 0)
    }
  )

  test(
    'APP-PAGES-RESIZABLE-002: orientation vertical stacks the first pane above the second with a horizontal handle that grows it downward, and no orientation keeps them side by side',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a stacked resizable on one page, a default one on another
      await startServerWithSchema(stackedResizableApp)

      // WHEN: a reader opens the stacked page and the island mounts
      await page.goto('/stacked')
      await waitForResizables(page, 1)
      const group = page.locator('[data-slot="resizable-panel-group"]')
      const panes = group.locator('[data-slot="resizable-panel"]')
      const handle = group.getByRole('separator')

      // THEN: the first pane sits above the second, not beside it
      const top = await panes.nth(0).boundingBox()
      const bottom = await panes.nth(1).boundingBox()
      expect(top).not.toBeNull()
      expect(bottom).not.toBeNull()
      expect(bottom!.y).toBeGreaterThanOrEqual(top!.y + top!.height - 1)
      expect(Math.abs(bottom!.x - top!.x)).toBeLessThanOrEqual(1)

      // THEN: the handle between them is horizontal
      await expect(handle).toHaveAttribute('aria-orientation', 'horizontal')

      // WHEN: the reader drags the handle down
      const before = await sizeOf(panes.nth(0))
      await dragHandle(page, handle, 0, 60)

      // THEN: the first pane grows in height
      await expect
        .poll(async () => (await sizeOf(panes.nth(0))).height)
        .toBeGreaterThan(before.height + 30)

      // WHEN: the reader moves the handle with the keyboard
      const dragged = await sizeOf(panes.nth(0))
      await handle.focus()
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('ArrowDown')

      // THEN: the first pane grows again
      await expect
        .poll(async () => (await sizeOf(panes.nth(0))).height)
        .toBeGreaterThan(dragged.height)

      // WHEN: the reader opens the page whose resizable names no orientation
      await page.goto('/side-by-side')
      await waitForResizables(page, 1)
      const left = await panes.nth(0).boundingBox()
      const right = await panes.nth(1).boundingBox()

      // THEN: the panes stay side by side
      expect(left).not.toBeNull()
      expect(right).not.toBeNull()
      expect(right!.x).toBeGreaterThanOrEqual(left!.x + left!.width - 1)
      expect(Math.abs(right!.y - left!.y)).toBeLessThanOrEqual(1)
    }
  )

  test(
    'APP-PAGES-RESIZABLE-003: two resizables each drawn in its own popover each resize their own panes',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an orders page whose two order popovers each hold the order's lines beside its notes
      await startServerWithSchema(resizablesInPopoversApp)
      await page.goto('/orders')

      // WHEN: the reader opens the first order and drags its handle to the right
      await page.getByRole('button', { name: 'Order 1043' }).click()
      const firstGroup = page
        .locator('[data-slot="resizable-panel-group"]')
        .filter({ hasText: 'Two notebooks' })
      await expect(firstGroup.locator('[data-slot="resizable-panel"]')).toHaveCount(2)
      const firstPane = firstGroup.locator('[data-slot="resizable-panel"]').nth(0)
      const firstBefore = await sizeOf(firstPane)
      await dragHandle(page, firstGroup.locator('[data-slot="resizable-handle"]'), 60, 0)

      // THEN: its first pane grew (the control: a resizable in a popover resizes at all)
      await expect
        .poll(async () => (await sizeOf(firstPane)).width)
        .toBeGreaterThan(firstBefore.width + 20)

      // WHEN: the reader closes it, opens the second order and drags its handle
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Order 1044' }).click()
      const secondGroup = page
        .locator('[data-slot="resizable-panel-group"]')
        .filter({ hasText: 'One fountain pen' })
      await expect(secondGroup.locator('[data-slot="resizable-panel"]')).toHaveCount(2)
      const secondPane = secondGroup.locator('[data-slot="resizable-panel"]').nth(0)
      const secondBefore = await sizeOf(secondPane)
      await dragHandle(page, secondGroup.locator('[data-slot="resizable-handle"]'), 60, 0)

      // THEN: the second order's first pane grew too
      await expect
        .poll(async () => (await sizeOf(secondPane)).width)
        .toBeGreaterThan(secondBefore.width + 20)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE test replaying each @spec as a step; three boots, one per app
  // ============================================================================

  test(
    'APP-PAGES-RESIZABLE-REGRESSION: a reader resizes two side-by-side resizables on one page, then a stacked one',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, request }) => {
      await startServerWithSchema(twoResizablesApp)

      await test.step('APP-PAGES-RESIZABLE-001: two resizables each own their panes and handle', async () => {
        const html = await (await request.get('/inbox')).text()
        expect(html).toContain('Ada Lovelace')
        const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1])
        expect(ids.filter((id, index) => ids.indexOf(id) !== index)).toEqual([])
        await page.goto('/inbox')
        await waitForResizables(page, 2)
        const groups = page.locator('[data-slot="resizable-panel-group"]')
        await expect(groups).toHaveCount(2)
        const first = groups.nth(0)
        const second = groups.nth(1)
        await expect(first.locator('[data-slot="resizable-panel"]')).toHaveText([
          'Orders',
          'Order 1043',
        ])
        await expect(second.locator('[data-slot="resizable-panel"]')).toHaveText([
          'Customers',
          'Ada Lovelace',
        ])
        const firstPane = first.locator('[data-slot="resizable-panel"]').nth(0)
        const secondPane = second.locator('[data-slot="resizable-panel"]').nth(0)
        const firstBefore = await sizeOf(firstPane)
        const secondBefore = await sizeOf(secondPane)
        await dragHandle(page, second.locator('[data-slot="resizable-handle"]'), 120, 0)
        await expect
          .poll(async () => (await sizeOf(secondPane)).width)
          .toBeGreaterThan(secondBefore.width + 60)
        expect((await sizeOf(firstPane)).width).toBeCloseTo(firstBefore.width, 0)
      })

      await test.step('APP-PAGES-RESIZABLE-002: orientation vertical stacks the panes', async () => {
        await startServerWithSchema(stackedResizableApp, { freshDatabase: true })
        await page.goto('/stacked')
        await waitForResizables(page, 1)
        const group = page.locator('[data-slot="resizable-panel-group"]')
        const panes = group.locator('[data-slot="resizable-panel"]')
        const handle = group.getByRole('separator')
        const top = await panes.nth(0).boundingBox()
        const bottom = await panes.nth(1).boundingBox()
        expect(bottom!.y).toBeGreaterThanOrEqual(top!.y + top!.height - 1)
        await expect(handle).toHaveAttribute('aria-orientation', 'horizontal')
        const before = await sizeOf(panes.nth(0))
        await dragHandle(page, handle, 0, 60)
        await expect
          .poll(async () => (await sizeOf(panes.nth(0))).height)
          .toBeGreaterThan(before.height + 30)
        await page.goto('/side-by-side')
        await waitForResizables(page, 1)
        const left = await panes.nth(0).boundingBox()
        const right = await panes.nth(1).boundingBox()
        expect(right!.x).toBeGreaterThanOrEqual(left!.x + left!.width - 1)
      })

      await test.step('APP-PAGES-RESIZABLE-003: two resizables in their own popovers each resize their own panes', async () => {
        await startServerWithSchema(resizablesInPopoversApp, { freshDatabase: true })
        await page.goto('/orders')
        for (const [order, line] of [
          ['Order 1043', 'Two notebooks'],
          ['Order 1044', 'One fountain pen'],
        ] as const) {
          await page.getByRole('button', { name: order }).click()
          const group = page
            .locator('[data-slot="resizable-panel-group"]')
            .filter({ hasText: line })
          await expect(group.locator('[data-slot="resizable-panel"]')).toHaveCount(2)
          const pane = group.locator('[data-slot="resizable-panel"]').nth(0)
          const before = await sizeOf(pane)
          await dragHandle(page, group.locator('[data-slot="resizable-handle"]'), 60, 0)
          await expect
            .poll(async () => (await sizeOf(pane)).width)
            .toBeGreaterThan(before.width + 20)
          await page.keyboard.press('Escape')
        }
      })
    }
  )
})
