/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectTokenBound, expectTokenValue } from '@/specs/fixtures/token-contract'
import type { Locator } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Skeleton Component
 *
 * Source: docs/user-stories/as-developer/pages/overlays.md
 * User Story: US-PAGES-OVERLAY-COMPONENTS-006
 */

/** The placeholder fill binds the muted role. */
const MUTED_TOKENS = ['--color-muted', '--muted'] as const

/**
 * How many animations are running on the element. Read through the Web
 * Animations API, so it proves the placeholder actually shimmers rather than
 * which utility class names the shimmer.
 */
async function runningAnimations(locator: Locator): Promise<number> {
  return locator.evaluate((el) => el.getAnimations().length)
}

test.describe('US-PAGES-OVERLAYS-005: Skeleton', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-OVERLAY-035: type: skeleton renders a loading placeholder element',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a skeleton component
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'loading',
            path: '/loading',
            components: [
              {
                type: 'skeleton',
                skeletonVariant: 'text',
                skeletonWidth: '200px',
                skeletonHeight: '20px',
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/loading')

      // THEN: a skeleton placeholder element is visible
      const skeleton = page.locator('[data-skeleton]')
      await expect(skeleton.first()).toBeVisible()
    }
  )

  test(
    'APP-PAGES-OVERLAY-036: skeletonVariant: text renders a rounded rectangle for text lines',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a text variant skeleton
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'loading',
            path: '/loading',
            components: [
              {
                type: 'skeleton',
                skeletonVariant: 'text',
                skeletonWidth: '200px',
                skeletonHeight: '20px',
              },
            ],
          },
        ],
      })
      // WHEN: navigating to the loading page with a text-variant skeleton
      await page.goto('/loading')

      // THEN: the placeholder renders as the text-line shape at the authored
      // line size. The shape is exposed as `data-skeleton-variant`; the radius
      // each shape paints is the recipe's, pinned by its unit test.
      const skeleton = page.locator('[data-skeleton]').first()
      await expect(skeleton).toBeVisible()
      await expect(skeleton).toHaveAttribute('data-skeleton-variant', 'text')
      const box = await skeleton.boundingBox()
      expect(box).not.toBeNull()
      expect(box!.width).toBeGreaterThan(box!.height)
    }
  )

  test(
    'APP-PAGES-OVERLAY-037: skeletonVariant: circular renders a circle (for avatars)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a circular skeleton
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'loading',
            path: '/loading',
            components: [
              {
                type: 'skeleton',
                skeletonVariant: 'circular',
                skeletonWidth: '48px',
                skeletonHeight: '48px',
              },
            ],
          },
        ],
      })
      // WHEN: navigating to the loading page with a circular skeleton
      await page.goto('/loading')

      // THEN: the placeholder renders as the circular shape on a square box —
      // the avatar placeholder. The shape is exposed as
      // `data-skeleton-variant`; the full radius it paints is the recipe's,
      // pinned by its unit test.
      const skeleton = page.locator('[data-skeleton]').first()
      await expect(skeleton).toBeVisible()
      await expect(skeleton).toHaveAttribute('data-skeleton-variant', 'circular')
      const box = await skeleton.boundingBox()
      expect(box).not.toBeNull()
      expect(box!.width).toBeCloseTo(box!.height, 0)
    }
  )

  test(
    'APP-PAGES-OVERLAY-038: skeletonVariant: rectangular renders a rectangle (for images/cards)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a rectangular skeleton
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'loading',
            path: '/loading',
            components: [
              {
                type: 'skeleton',
                skeletonVariant: 'rectangular',
                skeletonWidth: '100%',
                skeletonHeight: '200px',
              },
            ],
          },
        ],
      })
      // WHEN: navigating to the loading page with a rectangular skeleton
      await page.goto('/loading')

      // THEN: the skeleton is rendered as a rectangle
      const skeleton = page.locator('[data-skeleton]').first()
      await expect(skeleton).toBeVisible()
      await expect(skeleton).toHaveAttribute('data-skeleton-variant', 'rectangular')
      const box = await skeleton.boundingBox()
      expect(box).not.toBeNull()
      expect(box!.height).toBeGreaterThanOrEqual(180)
    }
  )

  test(
    'APP-PAGES-OVERLAY-039: skeletonWidth and skeletonHeight set CSS dimensions',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a skeleton with specific dimensions
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'loading',
            path: '/loading',
            components: [
              {
                type: 'skeleton',
                skeletonVariant: 'text',
                skeletonWidth: '300px',
                skeletonHeight: '16px',
              },
            ],
          },
        ],
      })
      // WHEN: navigating to the loading page with a sized skeleton
      await page.goto('/loading')

      // THEN: the skeleton has the specified dimensions
      const skeleton = page.locator('[data-skeleton]').first()
      const box = await skeleton.boundingBox()
      expect(box).not.toBeNull()
      expect(box!.width).toBeCloseTo(300, -1)
      expect(box!.height).toBeCloseTo(16, -1)
    }
  )

  test(
    'APP-PAGES-OVERLAY-040: animate: true enables a pulse animation (default behavior)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a skeleton with animation enabled (default)
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'loading',
            path: '/loading',
            components: [
              {
                type: 'skeleton',
                skeletonVariant: 'text',
                skeletonWidth: '200px',
                skeletonHeight: '20px',
                animate: true,
              },
            ],
          },
        ],
      })
      // WHEN: navigating to the loading page with an animated skeleton
      await page.goto('/loading')

      // THEN: the skeleton declares the animated state and is shimmering
      const skeleton = page.locator('[data-skeleton]').first()
      await expect(skeleton).toHaveAttribute('data-animate', 'true')
      expect(await runningAnimations(skeleton)).toBeGreaterThan(0)
    }
  )

  test(
    'APP-PAGES-OVERLAY-041: animate: false renders a static placeholder with no animation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a skeleton with animation disabled
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'loading',
            path: '/loading',
            components: [
              {
                type: 'skeleton',
                skeletonVariant: 'rectangular',
                skeletonWidth: '100%',
                skeletonHeight: '200px',
                animate: false,
              },
            ],
          },
        ],
      })
      // WHEN: navigating to the loading page with animation disabled
      await page.goto('/loading')

      // THEN: the skeleton declares the static state and runs no animation
      const skeleton = page.locator('[data-skeleton]').first()
      await expect(skeleton).toHaveAttribute('data-animate', 'false')
      expect(await runningAnimations(skeleton)).toBe(0)
    }
  )

  test(
    'APP-PAGES-OVERLAY-042: skeleton consumes theme muted color token for the placeholder background',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a skeleton with a custom muted theme token
      await startServerWithSchema({
        name: 'test-app',
        design: { colors: { muted: '#e2e8f0' } },
        pages: [
          {
            id: '1',
            name: 'loading',
            path: '/loading',
            components: [
              {
                type: 'skeleton',
                skeletonVariant: 'text',
                skeletonWidth: '200px',
                skeletonHeight: '20px',
              },
            ],
          },
        ],
      })
      // WHEN: navigating to the loading page with theme-colored skeletons
      await page.goto('/loading')

      // THEN: the muted role carries the configured colour, and the
      // placeholder fill paints that role.
      const skeleton = page.locator('[data-skeleton]').first()
      await expect(skeleton).toBeVisible()
      await expectTokenValue(skeleton, MUTED_TOKENS, '#e2e8f0')
      await expectTokenBound(skeleton, 'background-color', MUTED_TOKENS)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-OVERLAY-SKELETON-REGRESSION: skeleton loading placeholders render correctly',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'loading',
            path: '/loading',
            components: [
              {
                type: 'skeleton',
                skeletonVariant: 'circular',
                skeletonWidth: '48px',
                skeletonHeight: '48px',
              },
              {
                type: 'skeleton',
                skeletonVariant: 'text',
                skeletonWidth: '200px',
                skeletonHeight: '20px',
                animate: true,
              },
              {
                type: 'skeleton',
                skeletonVariant: 'rectangular',
                skeletonWidth: '100%',
                skeletonHeight: '200px',
                animate: false,
              },
            ],
          },
        ],
      })
      await page.goto('/loading')

      await test.step('APP-PAGES-OVERLAY-035: renders skeleton placeholders', async () => {
        const skeletons = page.locator('[data-skeleton]')
        await expect(skeletons.first()).toBeVisible()
      })

      await test.step('APP-PAGES-OVERLAY-037: circular renders as circle', async () => {
        const first = page.locator('[data-skeleton]').first()
        await expect(first).toHaveAttribute('data-skeleton-variant', 'circular')
        const box = await first.boundingBox()
        expect(box!.width).toBeCloseTo(box!.height, 0)
      })

      await test.step('APP-PAGES-OVERLAY-041: animate false has no animation', async () => {
        const last = page.locator('[data-skeleton]').last()
        await expect(last).toHaveAttribute('data-animate', 'false')
        expect(await runningAnimations(last)).toBe(0)
      })

      await test.step('APP-PAGES-OVERLAY-036: skeletonVariant: text renders a rounded rectangle', async () => {
        // Replay AC: the second component is the text-line shape, wider than tall
        const textSkeleton = page.locator('[data-skeleton]').nth(1)
        await expect(textSkeleton).toHaveAttribute('data-skeleton-variant', 'text')
        const box = await textSkeleton.boundingBox()
        expect(box!.width).toBeGreaterThan(box!.height)
      })

      await test.step('APP-PAGES-OVERLAY-038: skeletonVariant: rectangular renders a rectangle', async () => {
        // Replay AC: the third component is the rectangular shape at the authored height
        const rectSkeleton = page.locator('[data-skeleton]').nth(2)
        await expect(rectSkeleton).toHaveAttribute('data-skeleton-variant', 'rectangular')
        const box = await rectSkeleton.boundingBox()
        expect(box!.height).toBeGreaterThanOrEqual(180)
      })

      await test.step('APP-PAGES-OVERLAY-039: skeletonWidth and skeletonHeight set CSS dimensions', async () => {
        // Replay AC: the text-variant skeleton (second) was given 200px×20px and reports those dimensions
        const textSkeleton = page.locator('[data-skeleton]').nth(1)
        const box = await textSkeleton.boundingBox()
        expect(box?.width).toBeCloseTo(200, 0)
        expect(box?.height).toBeCloseTo(20, 0)
      })

      await test.step('APP-PAGES-OVERLAY-040: animate: true enables a pulse animation', async () => {
        // Replay AC: the second skeleton has animate:true and is shimmering
        const animated = page.locator('[data-skeleton]').nth(1)
        await expect(animated).toHaveAttribute('data-animate', 'true')
        expect(await runningAnimations(animated)).toBeGreaterThan(0)
      })

      await test.step('APP-PAGES-OVERLAY-042: skeleton consumes theme muted color token', async () => {
        // Replay AC: the placeholder fill paints the muted role (zero-config here,
        // so the role keeps its default value)
        const skeleton = page.locator('[data-skeleton]').first()
        await expectTokenBound(skeleton, 'background-color', MUTED_TOKENS)
      })
    }
  )
})
