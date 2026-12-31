/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectTokenValue, isTokenBound } from '@/specs/fixtures/token-contract'
import type { Locator } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Progress Component
 *
 * Source: docs/user-stories/as-developer/pages/overlays.md
 * User Story: US-PAGES-OVERLAY-COMPONENTS-007
 */

/** The filled portion binds the primary role. */
const PRIMARY_TOKENS = ['--color-primary', '--primary'] as const

/**
 * Asserts some part inside the progress bar paints the primary role as its
 * fill. Reads every descendant rather than a named child, so it holds whatever
 * anatomy draws the track and the indicator.
 */
async function expectFilledPortionPaintsPrimary(progressbar: Locator): Promise<void> {
  await expect
    .poll(async () => {
      for (const part of await progressbar.locator('*').all()) {
        if (await isTokenBound(part, 'background-color', PRIMARY_TOKENS)) return true
      }
      return false
    })
    .toBe(true)
}

test.describe('US-PAGES-OVERLAYS-006: Progress', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-OVERLAY-043: type: progress renders a horizontal progress bar',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a progress component
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'onboarding',
            path: '/onboarding',
            components: [
              {
                type: 'progress',
                props: {
                  id: 'onboarding-progress',
                  'aria-label': 'Onboarding progress',
                  className: 'w-full',
                },
                progressValue: 60,
                progressMax: 100,
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/onboarding')

      // THEN: a progress bar is visible
      const progressbar = page.getByRole('progressbar')
      await expect(progressbar).toBeVisible()
    }
  )

  test(
    'APP-PAGES-OVERLAY-044: progressValue sets the filled portion of the bar',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a progress bar configured with value 60 of 100
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'progress-page',
            path: '/progress',
            components: [
              {
                type: 'progress',
                props: { id: 'progress-bar', 'aria-label': 'Task progress' },
                progressValue: 60,
                progressMax: 100,
              },
            ],
          },
        ],
      })

      // WHEN: navigating to the page with the progress bar
      await page.goto('/progress')

      // THEN: the progress bar reports the correct value
      const progressbar = page.getByRole('progressbar')
      await expect(progressbar).toHaveAttribute('aria-valuenow', '60')
    }
  )

  test(
    'APP-PAGES-OVERLAY-045: progressMax sets the maximum value (default: 100)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a progress bar with max set to 200 instead of the default 100
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'progress-page',
            path: '/progress',
            components: [
              {
                type: 'progress',
                props: { id: 'custom-max', 'aria-label': 'Custom max progress' },
                progressValue: 100,
                progressMax: 200,
              },
            ],
          },
        ],
      })

      // WHEN: navigating to the page with the custom-max progress bar
      await page.goto('/progress')

      // THEN: the progress bar max is set to 200
      const progressbar = page.getByRole('progressbar')
      await expect(progressbar).toHaveAttribute('aria-valuemax', '200')
    }
  )

  test(
    'APP-PAGES-OVERLAY-046: showLabel: true displays the percentage text alongside the bar',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a progress bar with showLabel enabled
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'progress-page',
            path: '/progress',
            components: [
              {
                type: 'progress',
                props: { id: 'labeled-progress', 'aria-label': 'Upload progress' },
                progressValue: 75,
                progressMax: 100,
                showLabel: true,
              },
            ],
          },
        ],
      })

      // WHEN: navigating to the page with the label-enabled progress bar
      await page.goto('/progress')

      // THEN: the percentage label is visible
      await expect(page.getByText('75%')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-OVERLAY-047: size applies sm/md/lg track height',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: two progress bars with different sizes
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'progress-page',
            path: '/progress',
            components: [
              {
                type: 'progress',
                props: { id: 'small-progress', 'aria-label': 'Small progress' },
                progressValue: 50,
                size: 'sm',
              },
              {
                type: 'progress',
                props: { id: 'large-progress', 'aria-label': 'Large progress' },
                progressValue: 50,
                size: 'lg',
              },
            ],
          },
        ],
      })
      // WHEN: navigating to the page with different-sized progress bars
      await page.goto('/progress')

      // THEN: the large progress bar is taller than the small one
      const smallBox = await page.locator('#small-progress').boundingBox()
      const largeBox = await page.locator('#large-progress').boundingBox()
      expect(smallBox).not.toBeNull()
      expect(largeBox).not.toBeNull()
      expect(largeBox!.height).toBeGreaterThan(smallBox!.height)
    }
  )

  test(
    'APP-PAGES-OVERLAY-048: progress bar consumes theme primary color for the filled portion',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a progress bar with a custom primary theme color
      await startServerWithSchema({
        name: 'test-app',
        design: { colors: { primary: '#8b5cf6' } },
        pages: [
          {
            id: '1',
            name: 'progress-page',
            path: '/progress',
            components: [
              {
                type: 'progress',
                props: { id: 'themed-progress', 'aria-label': 'Themed progress' },
                progressValue: 50,
              },
            ],
          },
        ],
      })
      // WHEN: navigating to the page with the theme-colored progress bar
      await page.goto('/progress')

      // THEN: the primary role carries the configured violet, and the filled
      // portion paints that role
      const progressbar = page.locator('#themed-progress')
      await expect(progressbar).toBeVisible()
      await expectTokenValue(progressbar, PRIMARY_TOKENS, '#8b5cf6')
      await expectFilledPortionPaintsPrimary(progressbar)
    }
  )

  test(
    'APP-PAGES-OVERLAY-049: progressValue: 0 renders an empty bar; progressValue >= progressMax fills it completely',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: two progress bars - one empty, one full
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'progress-page',
            path: '/progress',
            components: [
              {
                type: 'progress',
                props: { id: 'empty-progress', 'aria-label': 'Empty progress' },
                progressValue: 0,
                progressMax: 100,
              },
              {
                type: 'progress',
                props: { id: 'full-progress', 'aria-label': 'Full progress' },
                progressValue: 100,
                progressMax: 100,
              },
            ],
          },
        ],
      })
      // WHEN: navigating to the page with empty and full progress bars
      await page.goto('/progress')

      // THEN: the empty progress has value 0
      await expect(page.locator('#empty-progress')).toHaveAttribute('aria-valuenow', '0')

      // AND: the full progress has value 100
      await expect(page.locator('#full-progress')).toHaveAttribute('aria-valuenow', '100')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-OVERLAY-PROGRESS-REGRESSION: progress bar renders with all configuration options',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'progress-page',
            path: '/progress',
            components: [
              {
                type: 'progress',
                props: { id: 'main-progress', 'aria-label': 'Upload progress' },
                progressValue: 75,
                progressMax: 100,
                showLabel: true,
                size: 'default',
              },
              {
                type: 'progress',
                props: { id: 'custom-max', 'aria-label': 'Custom max progress' },
                progressValue: 100,
                progressMax: 200,
              },
              {
                type: 'progress',
                props: { id: 'empty-progress', 'aria-label': 'Empty progress' },
                progressValue: 0,
                progressMax: 100,
              },
              {
                type: 'progress',
                props: { id: 'full-progress', 'aria-label': 'Full progress' },
                progressValue: 100,
                progressMax: 100,
              },
            ],
          },
        ],
      })
      await page.goto('/progress')

      await test.step('APP-PAGES-OVERLAY-043: renders progress bar', async () => {
        await expect(page.locator('#main-progress')).toBeVisible()
      })

      await test.step('APP-PAGES-OVERLAY-044: value is set correctly', async () => {
        await expect(page.locator('#main-progress')).toHaveAttribute('aria-valuenow', '75')
      })

      await test.step('APP-PAGES-OVERLAY-046: percentage label is shown', async () => {
        await expect(page.getByText('75%')).toBeVisible()
      })

      await test.step('APP-PAGES-OVERLAY-045: progressMax overrides the default maximum', async () => {
        await expect(page.locator('#custom-max')).toHaveAttribute('aria-valuemax', '200')
        // The default-max bar next to it still reports 100 — the override is
        // per-component, not global.
        await expect(page.locator('#main-progress')).toHaveAttribute('aria-valuemax', '100')
      })

      await test.step('APP-PAGES-OVERLAY-047: size applies sm/md/lg track height', async () => {
        // Replay AC: regression's progress component has the default size; assert it reports a positive track height (theme-token output) without locking to a specific value
        const track = page.locator('#main-progress')
        const box = await track.boundingBox()
        expect(box).not.toBeNull()
        expect(box!.height).toBeGreaterThan(0)
      })

      await test.step('APP-PAGES-OVERLAY-048: progress bar consumes theme primary color for the filled por', async () => {
        // Replay AC: the filled portion paints the primary role (zero-config
        // here, so the role keeps its default value)
        await expectFilledPortionPaintsPrimary(page.locator('#main-progress'))
      })

      await test.step('APP-PAGES-OVERLAY-049: the zero and at-maximum edges render as empty and full', async () => {
        await expect(page.locator('#empty-progress')).toHaveAttribute('aria-valuenow', '0')
        await expect(page.locator('#full-progress')).toHaveAttribute('aria-valuenow', '100')
      })
    }
  )
})
