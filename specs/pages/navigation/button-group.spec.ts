/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Button Group Component
 *
 */

test.describe('US-PAGES-NAVIGATION-006: Button Group Component', () => {
  const buttonGroupSchema = {
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'toolbar',
        path: '/toolbar',
        components: [
          {
            type: 'button-group',
            props: { id: 'pagination-controls', label: 'Pagination' },
            children: [
              {
                type: 'button',
                props: { id: 'prev-btn', label: 'Previous' },
                variant: 'outline',
              },
              {
                type: 'button',
                props: { id: 'page-1-btn', label: '1' },
                variant: 'outline',
              },
              {
                type: 'button',
                props: { id: 'page-2-btn', label: '2' },
                variant: 'outline',
              },
              {
                type: 'button',
                props: { id: 'page-3-btn', label: '3' },
                variant: 'outline',
              },
              {
                type: 'button',
                props: { id: 'next-btn', label: 'Next' },
                variant: 'outline',
              },
            ],
          },
        ],
      },
    ],
  } as const

  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-BUTTON-GROUP-001: type: button-group renders children buttons as a visual group',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a button group component
      await startServerWithSchema(buttonGroupSchema)

      // WHEN: user navigates to the page
      await page.goto('/toolbar')

      // THEN: all grouped buttons are visible
      await expect(page.getByRole('button', { name: 'Previous' })).toBeVisible()
      await expect(page.getByRole('button', { name: '1' })).toBeVisible()
      await expect(page.getByRole('button', { name: '2' })).toBeVisible()
      await expect(page.getByRole('button', { name: '3' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Next' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-BUTTON-GROUP-002: grouped buttons have joined borders (no double borders)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a rendered button group
      await startServerWithSchema(buttonGroupSchema)

      // WHEN: navigating to the toolbar page with grouped buttons
      await page.goto('/toolbar')

      // THEN: the buttons are visually adjacent (no gap between them)
      const btn1Box = await page.getByRole('button', { name: '1' }).boundingBox()
      const btn2Box = await page.getByRole('button', { name: '2' }).boundingBox()
      expect(btn1Box).not.toBeNull()
      expect(btn2Box).not.toBeNull()

      // Buttons should be touching or overlapping (gap <= 1px for border merging)
      const gap = btn2Box!.x - (btn1Box!.x + btn1Box!.width)
      expect(gap).toBeLessThanOrEqual(1)
    }
  )

  test(
    'APP-PAGES-BUTTON-GROUP-003: button group has role="group" for accessibility',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a rendered button group with a label
      await startServerWithSchema(buttonGroupSchema)

      // WHEN: navigating to the toolbar page with the accessible button group
      await page.goto('/toolbar')

      // THEN: the container has role="group" and an accessible label
      const group = page.getByRole('group', { name: 'Pagination' })
      await expect(group).toBeVisible()
      // AND: the group contains the expected buttons
      await expect(group.getByRole('button', { name: 'Previous' })).toBeVisible()
      await expect(group.getByRole('button', { name: 'Next' })).toBeVisible()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-BUTTON-GROUP-REGRESSION: button group renders joined, accessible grouped buttons',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await startServerWithSchema(buttonGroupSchema)
      await page.goto('/toolbar')

      await test.step('APP-PAGES-BUTTON-GROUP-001: renders all grouped buttons', async () => {
        await expect(page.getByRole('button', { name: 'Previous' })).toBeVisible()
        await expect(page.getByRole('button', { name: '1' })).toBeVisible()
        await expect(page.getByRole('button', { name: 'Next' })).toBeVisible()
      })

      await test.step('APP-PAGES-BUTTON-GROUP-002: buttons have joined borders', async () => {
        const btn1Box = await page.getByRole('button', { name: '1' }).boundingBox()
        const btn2Box = await page.getByRole('button', { name: '2' }).boundingBox()
        const gap = btn2Box!.x - (btn1Box!.x + btn1Box!.width)
        expect(gap).toBeLessThanOrEqual(1)
      })

      await test.step('APP-PAGES-BUTTON-GROUP-003: has accessible group role', async () => {
        const group = page.getByRole('group', { name: 'Pagination' })
        await expect(group).toBeVisible()
        await expect(group.getByRole('button', { name: 'Previous' })).toBeVisible()
      })

      {
        // ── Story: APP-PAGES-BUTTON-GROUP-REGRESSION-2 (-004, -005)
        await test.step('APP-PAGES-BUTTON-GROUP-REGRESSION-2: an editor toolbar carries a vertical zoom control and a composed page navigation group', async () => {
          await startServerWithSchema(toolbarApp([zoomGroup, pageGroup]), { freshDatabase: true })
          await page.goto('/editor')
        })

        await test.step('APP-PAGES-BUTTON-GROUP-004: the zoom control is a vertical column', async () => {
          const group = page.getByRole('group', { name: 'Zoom' })
          await expect(group).toHaveAttribute('data-orientation', 'vertical')
          const zoomIn = await group.getByRole('button', { name: 'Zoom in' }).boundingBox()
          const zoomOut = await group.getByRole('button', { name: 'Zoom out' }).boundingBox()
          expect(zoomIn && zoomOut).toBeTruthy()
          if (!zoomIn || !zoomOut) return
          expect(zoomOut.y).toBeGreaterThan(zoomIn.y)
          expect(Math.abs(zoomOut.x - zoomIn.x)).toBeLessThanOrEqual(1)
        })

        await test.step('APP-PAGES-BUTTON-GROUP-005: the page navigation group composes its children', async () => {
          const group = page.getByRole('group', { name: 'Page navigation' })
          await expect(group.getByText('Page 4 of 9')).toBeVisible()
          await expect(group.getByRole('separator')).toHaveAttribute('aria-orientation', 'vertical')
          await expect(
            group.getByRole('group', { name: 'Step' }).getByRole('button', { name: 'Next page' })
          ).toBeVisible()
        })
      }
    }
  )
})

// ── Orientation and composed groups ──
//
// `button-group` takes an `orientation`, and the group is a container type, so a separator, a text
// addon and a nested group compose it from its children (Reference: shadcn/ui Button Group).

/** A one-page editor toolbar built from the given components. */
const toolbarApp = (components: readonly unknown[]) => ({
  name: 'test-app',
  pages: [
    {
      id: '1',
      name: 'editor',
      path: '/editor',
      meta: { lang: 'en-US', title: 'Editor', description: 'Document editor' },
      components,
    },
  ],
})

const zoomGroup = {
  type: 'button-group',
  orientation: 'vertical',
  props: { label: 'Zoom' },
  children: [
    { type: 'button', variant: 'outline', label: 'Zoom in' },
    { type: 'button', variant: 'outline', label: 'Reset zoom' },
    { type: 'button', variant: 'outline', label: 'Zoom out' },
  ],
}

const pageGroup = {
  type: 'button-group',
  props: { label: 'Page navigation' },
  children: [
    { type: 'text', element: 'span', content: 'Page 4 of 9' },
    { type: 'separator', orientation: 'vertical' },
    {
      type: 'button-group',
      props: { label: 'Step' },
      children: [
        { type: 'button', variant: 'outline', label: 'Previous page' },
        { type: 'button', variant: 'outline', label: 'Next page' },
      ],
    },
  ],
}

test.describe('US-PAGES-NAVIGATION-006: button group orientation and composition', () => {
  test(
    'APP-PAGES-BUTTON-GROUP-004: orientation vertical stacks the grouped buttons in one joined column',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A zoom control laid out vertically
      await startServerWithSchema(toolbarApp([zoomGroup]))

      // WHEN: The editor is rendered
      await page.goto('/editor')
      const group = page.getByRole('group', { name: 'Zoom' })

      // THEN: The group names its orientation …
      await expect(group).toHaveAttribute('data-orientation', 'vertical')

      // … and its buttons share one column, each directly under the last
      const boxes = await Promise.all(
        ['Zoom in', 'Reset zoom', 'Zoom out'].map((name) =>
          group.getByRole('button', { name }).boundingBox()
        )
      )
      for (const box of boxes) expect(box).not.toBeNull()
      const [first, second, third] = boxes as { x: number; y: number; height: number }[]
      expect(Math.abs(first!.x - second!.x)).toBeLessThanOrEqual(1)
      expect(Math.abs(second!.x - third!.x)).toBeLessThanOrEqual(1)
      expect(second!.y - (first!.y + first!.height)).toBeLessThanOrEqual(1)
      expect(third!.y - (second!.y + second!.height)).toBeLessThanOrEqual(1)
    }
  )

  test(
    'APP-PAGES-BUTTON-GROUP-005: a separator, a text addon and a nested button group compose a group from its children, in order',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A page navigation group: a position read-out, a separator, and a
      // nested previous/next group
      await startServerWithSchema(toolbarApp([pageGroup]))

      // WHEN: The editor is rendered
      await page.goto('/editor')
      const group = page.getByRole('group', { name: 'Page navigation' })

      // THEN: The read-out, the separator and the nested group are all inside it …
      await expect(group.getByText('Page 4 of 9')).toBeVisible()
      await expect(group.getByRole('separator')).toHaveAttribute('aria-orientation', 'vertical')
      const step = group.getByRole('group', { name: 'Step' })
      await expect(step.getByRole('button', { name: 'Previous page' })).toBeVisible()
      await expect(step.getByRole('button', { name: 'Next page' })).toBeVisible()

      // … drawn left to right in the order they were written
      const readOut = await group.getByText('Page 4 of 9').boundingBox()
      const separator = await group.getByRole('separator').boundingBox()
      const nested = await step.boundingBox()
      expect(readOut && separator && nested).toBeTruthy()
      if (!readOut || !separator || !nested) return
      expect(separator.x).toBeGreaterThanOrEqual(readOut.x + readOut.width - 1)
      expect(nested.x).toBeGreaterThanOrEqual(separator.x + separator.width - 1)
    }
  )
})
