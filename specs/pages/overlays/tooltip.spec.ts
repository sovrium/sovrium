/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Tooltip Component
 *
 */

test.describe('US-PAGES-OVERLAYS-004: Tooltip Component', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-TOOLTIP-001: type: tooltip shows content on hover over the trigger element',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a tooltip wrapping a button
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'demo',
            path: '/demo',
            components: [
              {
                type: 'tooltip',
                props: { id: 'save-tooltip' },
                tooltipContent: 'Save your changes (Ctrl+S)',
                floatingSide: 'top',
                children: [
                  {
                    type: 'button',
                    props: { id: 'save-btn', label: 'Save' },
                  },
                ],
              },
            ],
          },
        ],
      })
      await page.goto('/demo')

      // WHEN: user hovers over the save button
      await page.locator('#save-btn').hover()

      // THEN: the tooltip text appears
      await expect(page.getByText('Save your changes (Ctrl+S)')).toBeVisible()

      // AND: the authored button is the control, never a button nested in the
      // trigger's own button (invalid HTML, two tab stops for one control)
      await expect(page.locator('#save-btn')).toHaveJSProperty('tagName', 'BUTTON')
      await expect(page.locator('button button')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-TOOLTIP-002: tooltip disappears when the pointer leaves the trigger',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a tooltip
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'demo',
            path: '/demo',
            components: [
              {
                type: 'tooltip',
                props: { id: 'help-tooltip' },
                tooltipContent: 'Click for help',
                children: [
                  {
                    type: 'button',
                    props: { id: 'help-btn', label: 'Help' },
                  },
                ],
              },
            ],
          },
        ],
      })
      await page.goto('/demo')

      // Hover to show tooltip
      await page.locator('#help-btn').hover()
      await expect(page.getByText('Click for help')).toBeVisible()

      // WHEN: pointer moves away from the trigger to a far area of the viewport
      // (steps:10 dispatches intermediate mousemove events so the button receives
      // a mouseleave, which Base UI Tooltip listens to for closing the popup)
      await page.mouse.move(500, 500, { steps: 10 })

      // THEN: the tooltip disappears
      await expect(page.getByText('Click for help')).toBeHidden()
    }
  )

  test(
    'APP-PAGES-TOOLTIP-003: tooltipDelay controls the delay before showing the tooltip',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a tooltip with a 500ms delay
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'demo',
            path: '/demo',
            components: [
              {
                type: 'tooltip',
                props: { id: 'delayed-tooltip' },
                tooltipContent: 'Delayed tooltip content',
                tooltipDelay: 500,
                children: [
                  {
                    type: 'button',
                    props: { id: 'delayed-btn', label: 'Hover me' },
                  },
                ],
              },
            ],
          },
        ],
      })
      await page.goto('/demo')

      // WHEN: user hovers over the button
      await page.locator('#delayed-btn').hover()

      // THEN: the tooltip is NOT immediately visible (due to delay)
      await expect(page.getByText('Delayed tooltip content')).toBeHidden()

      // WHEN: waiting for the delay to pass
      await page.waitForTimeout(600)

      // THEN: the tooltip becomes visible
      await expect(page.getByText('Delayed tooltip content')).toBeVisible()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-TOOLTIP-REGRESSION: tooltip shows on hover and hides on leave',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'demo',
            path: '/demo',
            components: [
              {
                type: 'tooltip',
                props: { id: 'reg-tooltip' },
                tooltipContent: 'Tooltip text here',
                floatingSide: 'bottom',
                children: [{ type: 'button', props: { id: 'reg-btn', label: 'Hover' } }],
              },
            ],
          },
        ],
      })
      await page.goto('/demo')

      await test.step('APP-PAGES-TOOLTIP-001: hover shows tooltip', async () => {
        await page.locator('#reg-btn').hover()
        await expect(page.getByText('Tooltip text here')).toBeVisible()
        await expect(page.locator('button button')).toHaveCount(0)
      })

      await test.step('APP-PAGES-TOOLTIP-002: leaving hides tooltip', async () => {
        await page.mouse.move(500, 500, { steps: 10 })
        await expect(page.getByText('Tooltip text here')).toBeHidden()
      })

      await test.step('APP-PAGES-TOOLTIP-003: tooltipDelay holds the tooltip back before showing it', async () => {
        // A non-default delay is needed, and changing it would invalidate the timing assertions
        // above — so this re-boots with the delay, AFTER those assertions have run.
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              id: '1',
              name: 'demo',
              path: '/demo',
              components: [
                {
                  type: 'tooltip',
                  props: { id: 'delayed-tooltip' },
                  tooltipContent: 'Delayed tooltip content',
                  tooltipDelay: 500,
                  children: [{ type: 'button', props: { id: 'delayed-btn', label: 'Hover me' } }],
                },
              ],
            },
          ],
        })
        await page.goto('/demo')

        await page.locator('#delayed-btn').hover()
        // Hidden immediately, visible after the delay — the first half is what
        // makes this a delay assertion rather than a visibility one.
        await expect(page.getByText('Delayed tooltip content')).toBeHidden()
        await page.waitForTimeout(600)
        await expect(page.getByText('Delayed tooltip content')).toBeVisible()
      })
    }
  )
})
