/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Hover Card Component
 *
 * Source: docs/user-stories/as-developer/pages/overlays.md
 * User Story: US-PAGES-OVERLAY-COMPONENTS-005
 */

test.describe('US-PAGES-OVERLAYS-008: Hover Card', () => {
  const hoverCardSchema = {
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'team',
        path: '/team',
        components: [
          {
            type: 'hover-card',
            floatingSide: 'bottom',
            floatingAlign: 'start',
            openDelay: 300,
            closeDelay: 200,
            children: [
              {
                type: 'link',
                props: { href: '/users/alice', id: 'alice-link' },
                content: '@alice',
              },
              {
                type: 'container',
                props: { className: 'p-4 w-80' },
                children: [
                  { type: 'text', element: 'h2', props: { level: 4 }, content: 'Alice Johnson' },
                  { type: 'text', element: 'p', content: 'Senior Developer at Sovrium' },
                ],
              },
            ],
          },
        ],
      },
    ],
  } as const

  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-OVERLAY-029: type: hover-card shows rich content on hover of the first child trigger',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a hover card component
      await startServerWithSchema(hoverCardSchema)
      await page.goto('/team')

      // WHEN: user hovers over the trigger link
      await page.locator('#alice-link').hover()
      await page.waitForTimeout(400)

      // THEN: the hover card content is visible
      await expect(page.getByText('Alice Johnson')).toBeVisible()
      await expect(page.getByText('Senior Developer at Sovrium')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-OVERLAY-030: first child acts as trigger; remaining children form the hover card content',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a hover card
      await startServerWithSchema(hoverCardSchema)

      // WHEN: navigating to the team page before hovering over the trigger
      await page.goto('/team')

      // THEN: the trigger (first child) is visible
      await expect(page.locator('#alice-link')).toBeVisible()
      await expect(page.locator('#alice-link')).toHaveText('@alice')

      // AND: the hover card content is NOT visible before hovering
      await expect(page.getByText('Alice Johnson')).toBeHidden()
    }
  )

  test(
    'APP-PAGES-OVERLAY-031: openDelay controls the delay before the hover card appears',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a hover card with 300ms open delay
      await startServerWithSchema(hoverCardSchema)
      await page.goto('/team')

      // WHEN: user hovers over the trigger
      await page.locator('#alice-link').hover()

      // THEN: the content is NOT immediately visible
      await expect(page.getByText('Alice Johnson')).toBeHidden()

      // WHEN: waiting past the delay
      await page.waitForTimeout(400)

      // THEN: the hover card content becomes visible
      await expect(page.getByText('Alice Johnson')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-OVERLAY-032: closeDelay controls the delay before the hover card disappears after pointer exit',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an open hover card with 200ms close delay
      await startServerWithSchema(hoverCardSchema)
      await page.goto('/team')
      await page.locator('#alice-link').hover()
      await page.waitForTimeout(400)
      await expect(page.getByText('Alice Johnson')).toBeVisible()

      // WHEN: pointer leaves the trigger (steps:10 to dispatch intermediate
      // mousemove events that produce a real mouseleave on the trigger)
      await page.mouse.move(500, 500, { steps: 10 })

      // THEN: the hover card is still visible briefly (within close delay)
      await expect(page.getByText('Alice Johnson')).toBeVisible()

      // WHEN: waiting past the close delay
      await page.waitForTimeout(400)

      // THEN: the hover card disappears
      await expect(page.getByText('Alice Johnson')).toBeHidden()
    }
  )

  test(
    'APP-PAGES-OVERLAY-033: floatingSide and floatingAlign position the card relative to the trigger',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a hover card configured with floatingSide: bottom, floatingAlign: start
      await startServerWithSchema(hoverCardSchema)
      await page.goto('/team')

      // WHEN: the hover card is opened
      await page.locator('#alice-link').hover()
      await page.waitForTimeout(400)

      // THEN: the card appears below the trigger
      const triggerBox = await page.locator('#alice-link').boundingBox()
      const cardContent = page.getByText('Alice Johnson')
      await expect(cardContent).toBeVisible()
      const cardBox = await cardContent.boundingBox()
      expect(triggerBox).not.toBeNull()
      expect(cardBox).not.toBeNull()
      expect(cardBox!.y).toBeGreaterThan(triggerBox!.y)
    }
  )

  test(
    'APP-PAGES-OVERLAY-034: moving the pointer into the hover card content keeps it open',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an open hover card
      await startServerWithSchema(hoverCardSchema)
      await page.goto('/team')
      await page.locator('#alice-link').hover()
      await page.waitForTimeout(400)
      await expect(page.getByText('Alice Johnson')).toBeVisible()

      // WHEN: pointer moves from trigger into the hover card content
      await page.getByText('Alice Johnson').hover()

      // THEN: the hover card remains visible
      await page.waitForTimeout(300)
      await expect(page.getByText('Alice Johnson')).toBeVisible()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-OVERLAY-HOVERCARD-REGRESSION: hover card shows on hover and hides on leave',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await startServerWithSchema(hoverCardSchema)
      await page.goto('/team')

      await test.step('APP-PAGES-OVERLAY-030: trigger visible, content hidden', async () => {
        await expect(page.locator('#alice-link')).toBeVisible()
        await expect(page.getByText('Alice Johnson')).toBeHidden()
      })

      await test.step('APP-PAGES-OVERLAY-029: hover shows rich content', async () => {
        await page.locator('#alice-link').hover()
        await page.waitForTimeout(400)
        await expect(page.getByText('Alice Johnson')).toBeVisible()
      })

      await test.step('APP-PAGES-OVERLAY-034: moving into card keeps it open', async () => {
        await page.getByText('Alice Johnson').hover()
        await page.waitForTimeout(300)
        await expect(page.getByText('Alice Johnson')).toBeVisible()
      })

      await test.step('APP-PAGES-OVERLAY-032: leaving hides card after delay', async () => {
        await page.mouse.move(500, 500, { steps: 10 })
        await page.waitForTimeout(400)
        await expect(page.getByText('Alice Johnson')).toBeHidden()
      })

      // Both @spec tests boot `hoverCardSchema`, the schema this regression has booted, so they
      // only need the card re-opened.
      await test.step('APP-PAGES-OVERLAY-031: the card appears only after the open delay', async () => {
        await page.mouse.move(500, 500, { steps: 10 })
        await page.waitForTimeout(400)

        await page.locator('#alice-link').hover()
        // Hidden IMMEDIATELY after hover is the half that proves a delay
        // exists at all rather than the card simply appearing.
        await expect(page.getByText('Alice Johnson')).toBeHidden()
        await page.waitForTimeout(400)
        await expect(page.getByText('Alice Johnson')).toBeVisible()
      })

      await test.step('APP-PAGES-OVERLAY-033: the card is positioned below its trigger', async () => {
        const triggerBox = await page.locator('#alice-link').boundingBox()
        const cardContent = page.getByText('Alice Johnson')
        await expect(cardContent).toBeVisible()
        const cardBox = await cardContent.boundingBox()
        expect(triggerBox).not.toBeNull()
        expect(cardBox).not.toBeNull()
        expect(cardBox!.y).toBeGreaterThan(triggerBox!.y)
      })
    }
  )
})
