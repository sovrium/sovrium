/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Skeleton Component
 *
 */

test.describe('US-PAGES-FEEDBACK-SKELETON: Skeleton Component', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-SKELETON-001: type: skeleton renders a loading placeholder with specified dimensions',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with skeleton loading placeholders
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
                props: { id: 'title-skeleton' },
                skeletonVariant: 'text',
                skeletonWidth: '250px',
                skeletonHeight: '24px',
              },
              {
                type: 'skeleton',
                props: { id: 'avatar-skeleton' },
                skeletonVariant: 'circular',
                skeletonWidth: '48px',
                skeletonHeight: '48px',
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/loading')

      // THEN: both skeletons are visible with correct dimensions
      const titleSkeleton = page.locator('#title-skeleton')
      await expect(titleSkeleton).toBeVisible()
      const titleBox = await titleSkeleton.boundingBox()
      expect(titleBox?.width).toBeCloseTo(250, -1)
      expect(titleBox?.height).toBeCloseTo(24, -1)

      const avatarSkeleton = page.locator('#avatar-skeleton')
      await expect(avatarSkeleton).toBeVisible()
    }
  )

  test(
    'APP-PAGES-SKELETON-002: skeletonVariant: rectangular renders a rectangular placeholder',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a rectangular skeleton (e.g., card placeholder)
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
                props: { id: 'card-skeleton' },
                skeletonVariant: 'rectangular',
                skeletonWidth: '100%',
                skeletonHeight: '200px',
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/loading')

      // THEN: a rectangular skeleton is rendered
      const skeleton = page.locator('#card-skeleton')
      await expect(skeleton).toBeVisible()
      const box = await skeleton.boundingBox()
      expect(box?.height).toBeCloseTo(200, -1)
    }
  )

  test(
    'APP-PAGES-SKELETON-003: animate: true shows a pulsing animation on the skeleton',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with an animated skeleton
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
                props: { id: 'animated-skeleton' },
                skeletonVariant: 'text',
                skeletonWidth: '200px',
                skeletonHeight: '16px',
                animate: true,
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/loading')

      // THEN: the skeleton is running an animation (pulse/shimmer effect) — read
      // from the Web Animations API, whatever utility or keyframes drive it
      const skeleton = page.locator('#animated-skeleton')
      await expect(skeleton).toBeVisible()
      await expect
        .poll(() => skeleton.evaluate((el) => el.getAnimations().length))
        .toBeGreaterThan(0)
    }
  )

  test(
    'APP-PAGES-SKELETON-004: a skeleton names itself skeleton as shadcn/ui does, keeping the variant and animation it states',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a profile page loading a still circular avatar placeholder and
      // a pulsing line for the name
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
                props: { id: 'avatar-skeleton' },
                skeletonVariant: 'circular',
                skeletonWidth: '48px',
                skeletonHeight: '48px',
                animate: false,
              },
              {
                type: 'skeleton',
                props: { id: 'name-skeleton' },
                skeletonVariant: 'text',
                skeletonWidth: '180px',
                skeletonHeight: '16px',
                animate: true,
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/loading')

      // THEN: each block is shadcn/ui's `skeleton` …
      const avatar = page.locator('#avatar-skeleton')
      const name = page.locator('#name-skeleton')
      await expect(avatar).toHaveAttribute('data-slot', 'skeleton')
      await expect(name).toHaveAttribute('data-slot', 'skeleton')

      // … and states what it is: its own marker, its variant, and whether it animates — each block
      // its own value
      await expect(avatar).toHaveAttribute('data-skeleton', '')
      await expect(avatar).toHaveAttribute('data-skeleton-variant', 'circular')
      await expect(name).toHaveAttribute('data-skeleton-variant', 'text')
      await expect(avatar).toHaveAttribute('data-animate', 'false')
      await expect(name).toHaveAttribute('data-animate', 'true')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-SKELETON-REGRESSION: skeleton loading placeholders render with correct variants',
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
                props: { id: 'text-sk' },
                skeletonVariant: 'text',
                skeletonWidth: '200px',
                skeletonHeight: '20px',
                animate: true,
              },
              {
                type: 'skeleton',
                props: { id: 'circle-sk' },
                skeletonVariant: 'circular',
                skeletonWidth: '40px',
                skeletonHeight: '40px',
              },
              {
                type: 'skeleton',
                props: { id: 'rect-sk' },
                skeletonVariant: 'rectangular',
                skeletonWidth: '100%',
                skeletonHeight: '150px',
              },
            ],
          },
        ],
      })
      await page.goto('/loading')

      await test.step('APP-PAGES-SKELETON-001: renders with specified dimensions', async () => {
        await expect(page.locator('#text-sk')).toBeVisible()
        await expect(page.locator('#circle-sk')).toBeVisible()
      })

      await test.step('APP-PAGES-SKELETON-002: rectangular variant renders', async () => {
        await expect(page.locator('#rect-sk')).toBeVisible()
        const box = await page.locator('#rect-sk').boundingBox()
        expect(box?.height).toBeCloseTo(150, -1)
      })

      await test.step('APP-PAGES-SKELETON-003: animated skeleton has animation', async () => {
        const skeleton = page.locator('#text-sk')
        await expect
          .poll(() => skeleton.evaluate((el) => el.getAnimations().length))
          .toBeGreaterThan(0)
      })

      await test.step('APP-PAGES-SKELETON-004: each block is named skeleton and keeps its variant', async () => {
        await expect(page.locator('#circle-sk')).toHaveAttribute('data-slot', 'skeleton')
        await expect(page.locator('#circle-sk')).toHaveAttribute(
          'data-skeleton-variant',
          'circular'
        )
        await expect(page.locator('#text-sk')).toHaveAttribute('data-animate', 'true')
      })
    }
  )
})
