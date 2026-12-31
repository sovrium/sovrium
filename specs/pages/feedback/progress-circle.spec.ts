/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Circular Progress Component
 *
 */

test.describe('US-PAGES-FEEDBACK-PROGRESS-CIRCLE: Circular Progress Component', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-PROGRESSCIRCLE-001: progressVariant: circle renders circular progress',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a circular progress indicator at 75%
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'upload',
            path: '/upload',
            components: [
              {
                type: 'progress',
                props: { id: 'upload-progress' },
                progressVariant: 'circle',
                progressValue: 75,
                progressMax: 100,
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the upload page
      await page.goto('/upload')

      // THEN: a circular progress element with role "progressbar" is visible
      const progress = page.getByRole('progressbar')
      await expect(progress).toBeVisible()
      await expect(progress).toHaveAttribute('aria-valuenow', '75')
      await expect(progress).toHaveAttribute('aria-valuemax', '100')
    }
  )

  test(
    'APP-PAGES-PROGRESSCIRCLE-002: showLabel displays percentage in center',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a circular progress that shows its label
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'course',
            path: '/course',
            components: [
              {
                type: 'progress',
                props: { id: 'course-progress' },
                progressVariant: 'circle',
                progressValue: 75,
                progressMax: 100,
                showLabel: true,
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the course page
      await page.goto('/course')

      // THEN: the progress element is visible and the "75%" label is displayed
      const progress = page.getByRole('progressbar')
      await expect(progress).toBeVisible()
      await expect(page.getByText('75%')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-PROGRESSCIRCLE-003: the ring names its root progress and its centred percentage progress-value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a course page showing a learner's completion as a ring
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'course',
            path: '/course',
            components: [
              {
                type: 'progress',
                props: { id: 'course-progress', label: 'Course completion' },
                progressVariant: 'circle',
                progressValue: 60,
                progressMax: 100,
                showLabel: true,
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the course page
      await page.goto('/course')

      // THEN: the element carrying the progressbar role is the ring's root,
      // named `progress`
      const ring = page.getByRole('progressbar', { name: 'Course completion' })
      await expect(ring).toHaveAttribute('aria-valuenow', '60')
      await expect(ring).toHaveAttribute('data-slot', 'progress')

      // AND: its centred percentage is the `progress-value`
      await expect(ring.locator('[data-slot="progress-value"]')).toHaveText('60%')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-PROGRESSCIRCLE-REGRESSION: circular progress renders with label',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'course',
            path: '/course',
            components: [
              {
                type: 'progress',
                props: { id: 'course-progress' },
                progressVariant: 'circle',
                progressValue: 75,
                progressMax: 100,
                showLabel: true,
              },
            ],
          },
        ],
      })
      await page.goto('/course')

      await test.step('APP-PAGES-PROGRESSCIRCLE-001: renders circular progress with ARIA attributes', async () => {
        const progress = page.getByRole('progressbar')
        await expect(progress).toBeVisible()
        await expect(progress).toHaveAttribute('aria-valuenow', '75')
        await expect(progress).toHaveAttribute('aria-valuemax', '100')
      })

      await test.step('APP-PAGES-PROGRESSCIRCLE-002: displays percentage label in center', async () => {
        await expect(page.getByText('75%')).toBeVisible()
      })

      await test.step('APP-PAGES-PROGRESSCIRCLE-003: the ring names its root and its percentage', async () => {
        const ring = page.getByRole('progressbar')
        await expect(ring).toHaveAttribute('data-slot', 'progress')
        await expect(ring.locator('[data-slot="progress-value"]')).toHaveText('75%')
      })
    }
  )
})
