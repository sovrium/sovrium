/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { recordAnimationStarts, startedAnimations } from '@/specs/fixtures/animation-events'
import type { Locator, Page } from '@playwright/test'

/**
 * The `@keyframes` every entrance and scroll animation runs: shadcn/ui's
 * `enter` (tw-animate-css). The `animate-<name>` classes are hooks, and a class is not motion, so
 * the motion is read instead.
 */
const ENTER_KEYFRAMES = 'enter'

/** An entrance started at load: the element runs the `enter` keyframes. */
async function expectEnterMotion(element: Locator): Promise<void> {
  await expect(element).toHaveCSS('animation-name', ENTER_KEYFRAMES)
}

/**
 * Every animation already on `element` has finished, so an `animationstart`
 * recorded from here on can only be a NEW start.
 */
async function expectMotionSettled(element: Locator): Promise<void> {
  await expect
    .poll(() =>
      element.evaluate((el) => el.getAnimations().every((a) => a.playState === 'finished'))
    )
    .toBe(true)
}

/** Scrolling `element` into view STARTS the `enter` keyframes on it. */
async function expectScrollEntryStartsMotion(page: Page, element: Locator): Promise<void> {
  await recordAnimationStarts(element)
  await element.scrollIntoViewIfNeeded()
  await expect.poll(() => startedAnimations(page)).toContain(ENTER_KEYFRAMES)
}

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Combined Component Interactions
 *
 * Source: src/domain/models/app/pages/components/component-types/modules/interaction.ts
 *
 * Combined interactions verify that multiple interaction sub-types (click,
 * hover, entrance, scroll) can be configured on a single component without
 * conflicts.
 *
 * Test Organization:
 * 1. @spec tests - One per AC (8 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE hand-written multi-server test covering every @spec
 */

test.describe('US-PAGES-INTERACTIVITY-INTERACTIONS-003: Combined Interactions', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec)
  // ============================================================================

  test(
    'APP-PAGES-INTERACTION-MAIN-001: should support hover effects without other interaction types',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with only hover interactions
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [
              {
                type: 'button',
                props: {},
                interactions: { hover: { transform: 'scale(1.05)', duration: '200ms' } },
                children: ['Hover Me'],
              },
            ],
          },
        ],
      })

      // WHEN: component is configured
      await page.goto('/')

      // THEN: it should support hover effects without other interaction types
      const button = page.locator('button')
      await button.hover()
      // Note: Browsers convert scale(1.05) to matrix(1.05, 0, 0, 1.05, 0, 0)
      // THEN: assertion
      await expect(button).toHaveCSS('transform', /matrix\(1\.05, 0, 0, 1\.05, 0, 0\)/)
    }
  )

  test(
    'APP-PAGES-INTERACTION-MAIN-002: should support click actions without other interaction types',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with only click interactions
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [
              {
                type: 'button',
                props: {},
                interactions: { click: { animation: 'pulse', navigate: '/contact' } },
                children: ['Click Me'],
              },
            ],
          },
        ],
      })

      // WHEN: component is configured
      await page.goto('/')

      // THEN: it should support click actions without other interaction types
      const button = page.locator('button')
      await button.click()
      await expect(page).toHaveURL('/contact')
    }
  )

  test(
    'APP-PAGES-INTERACTION-MAIN-003: should support scroll animations without other interaction types',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with only scroll interactions
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [
              {
                type: 'container',
                props: { style: 'margin-top: 2000px' },
                interactions: { scroll: { animation: 'fadeInUp', threshold: 0.1 } },
                children: ['Scroll to see me'],
              },
            ],
          },
        ],
      })

      // WHEN: component is configured
      await page.goto('/')

      // THEN: it should support scroll animations without other interaction types
      const element = page.locator('div').first()
      await expect(element).toHaveCSS('animation-name', 'none')
      await expectScrollEntryStartsMotion(page, element)
    }
  )

  test(
    'APP-PAGES-INTERACTION-MAIN-004: should support entrance animations without other interaction types',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with only entrance interactions
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [
              {
                type: 'container',
                props: {},
                interactions: { entrance: { animation: 'fadeIn', delay: '100ms' } },
                children: ['Entrance Animation'],
              },
            ],
          },
        ],
      })

      // WHEN: component is configured
      await page.goto('/')

      // THEN: it should support entrance animations without other interaction types
      const element = page.locator('div').first()
      await expectEnterMotion(element)
    }
  )

  test(
    'APP-PAGES-INTERACTION-MAIN-005: should support both hover effects and click actions',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a button with hover and click interactions
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [
              {
                type: 'button',
                props: {},
                interactions: {
                  hover: { transform: 'scale(1.05)' },
                  click: { animation: 'pulse' },
                },
                children: ['Interactive Button'],
              },
            ],
          },
        ],
      })

      // WHEN: component is configured
      await page.goto('/')

      // THEN: it should support both hover effects and click actions
      const button = page.locator('button')
      await button.hover()
      // Note: Browsers convert scale(1.05) to matrix(1.05, 0, 0, 1.05, 0, 0)
      // THEN: assertion
      await expect(button).toHaveCSS('transform', /matrix\(1\.05, 0, 0, 1\.05, 0, 0\)/)
      await recordAnimationStarts(button)
      await button.click()
      // THEN: assertion
      await expect.poll(() => startedAnimations(page)).toContain('sv-click-pulse')
    }
  )

  test(
    'APP-PAGES-INTERACTION-MAIN-006: should play entrance animation on load and scroll animation on viewport entry',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with entrance and scroll interactions
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [
              {
                type: 'container',
                props: { style: 'margin-top: 2000px' },
                interactions: {
                  entrance: { animation: 'fadeIn' },
                  scroll: { animation: 'fadeInUp' },
                },
                children: ['Dual Animation'],
              },
            ],
          },
        ],
      })

      // WHEN: page loads and user scrolls
      await page.goto('/')

      // THEN: it should play entrance animation on load and scroll animation on viewport entry
      const element = page.locator('div').first()
      await expectEnterMotion(element)
      await expectMotionSettled(element)
      // THEN: entering the viewport plays the motion AGAIN — the scroll
      // animation is a second start, not the entrance left standing
      await expectScrollEntryStartsMotion(page, element)
    }
  )

  test(
    'APP-PAGES-INTERACTION-MAIN-007: all interactions should work independently and not interfere with each other',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with all four interaction types (hover, click, scroll, entrance)
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [
              {
                type: 'button',
                props: {},
                interactions: {
                  entrance: { animation: 'fadeIn' },
                  hover: { transform: 'scale(1.05)' },
                  click: { animation: 'pulse' },
                  scroll: { animation: 'fadeInUp' },
                },
                children: ['All Interactions'],
              },
            ],
          },
        ],
      })

      // WHEN: component is fully interactive
      await page.goto('/')

      // THEN: all interactions should work independently and not interfere with each other
      const button = page.locator('button')
      await expectEnterMotion(button)
      await button.hover()
      // Note: Browsers convert scale(1.05) to matrix(1.05, 0, 0, 1.05, 0, 0)
      // THEN: assertion
      await expect(button).toHaveCSS('transform', /matrix\(1\.05, 0, 0, 1\.05, 0, 0\)/)
      await recordAnimationStarts(button)
      await button.click()
      // THEN: assertion
      await expect.poll(() => startedAnimations(page)).toContain('sv-click-pulse')
    }
  )

  test(
    'APP-PAGES-INTERACTION-MAIN-008: hover effect should apply immediately and click should navigate after animation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a button with hover transform and click navigation
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [
              {
                type: 'button',
                props: {},
                interactions: {
                  hover: { transform: 'scale(1.05)', duration: '200ms' },
                  click: { animation: 'pulse', navigate: '/about' },
                },
                children: ['Navigate'],
              },
            ],
          },
          {
            name: 'About',
            path: '/about',
            meta: { lang: 'en-US', title: 'About' },
            components: [],
          },
        ],
      })

      // WHEN: user hovers then clicks
      await page.goto('/')
      const button = page.locator('button')
      await button.hover()
      // Note: Browsers convert scale(1.05) to matrix(1.05, 0, 0, 1.05, 0, 0)
      // THEN: assertion
      await expect(button).toHaveCSS('transform', /matrix\(1\.05, 0, 0, 1\.05, 0, 0\)/)
      await button.click()

      // THEN: hover effect should apply immediately and click should navigate after animation
      await expect(page).toHaveURL('/about')
    }
  )

  // ============================================================================
  // REGRESSION (hand-written; multi-server, per-step resetPublicSchema)
  //
  // Each combined-interactions scenario requires a distinct interactions
  // configuration, and three of them perform cross-page navigation. We restart
  // the server between sub-groups and reset the public schema for clean state
  // across server restarts.
  // ============================================================================

  test(
    'APP-PAGES-INTERACTION-COMBINED-REGRESSION: full combined interactions workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      test.setTimeout(180_000)

      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'system' AND table_name = 'schema_checksum') THEN EXECUTE 'TRUNCATE system.schema_checksum'; END IF; END $$;`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      }

      // ------------------------------------------------------------------
      // Group 1: Single-interaction-type scenarios (001, 003, 004) + combos
      // that stay on the same page (005, 006, 007). All scenarios use
      // distinct paths to avoid first-div locator collisions.
      // ------------------------------------------------------------------

      await test.step('Setup: same-page combined scenarios', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'HoverOnly',
              path: '/main-001',
              meta: { lang: 'en-US', title: 'HoverOnly' },
              components: [
                {
                  type: 'button',
                  props: {},
                  interactions: { hover: { transform: 'scale(1.05)', duration: '200ms' } },
                  children: ['Hover Me'],
                },
              ],
            },
            {
              name: 'ScrollOnly',
              path: '/main-003',
              meta: { lang: 'en-US', title: 'ScrollOnly' },
              components: [
                {
                  type: 'container',
                  props: { style: 'margin-top: 2000px' },
                  interactions: { scroll: { animation: 'fadeInUp', threshold: 0.1 } },
                  children: ['Scroll to see me'],
                },
              ],
            },
            {
              name: 'EntranceOnly',
              path: '/main-004',
              meta: { lang: 'en-US', title: 'EntranceOnly' },
              components: [
                {
                  type: 'container',
                  props: {},
                  interactions: { entrance: { animation: 'fadeIn', delay: '100ms' } },
                  children: ['Entrance Animation'],
                },
              ],
            },
            {
              name: 'HoverClick',
              path: '/main-005',
              meta: { lang: 'en-US', title: 'HoverClick' },
              components: [
                {
                  type: 'button',
                  props: {},
                  interactions: {
                    hover: { transform: 'scale(1.05)' },
                    click: { animation: 'pulse' },
                  },
                  children: ['Interactive Button'],
                },
              ],
            },
            {
              name: 'EntranceScroll',
              path: '/main-006',
              meta: { lang: 'en-US', title: 'EntranceScroll' },
              components: [
                {
                  type: 'container',
                  props: { style: 'margin-top: 2000px' },
                  interactions: {
                    entrance: { animation: 'fadeIn' },
                    scroll: { animation: 'fadeInUp' },
                  },
                  children: ['Dual Animation'],
                },
              ],
            },
            {
              name: 'AllFour',
              path: '/main-007',
              meta: { lang: 'en-US', title: 'AllFour' },
              components: [
                {
                  type: 'button',
                  props: {},
                  interactions: {
                    entrance: { animation: 'fadeIn' },
                    hover: { transform: 'scale(1.05)' },
                    click: { animation: 'pulse' },
                    scroll: { animation: 'fadeInUp' },
                  },
                  children: ['All Interactions'],
                },
              ],
            },
          ],
        })
      })

      await test.step('APP-PAGES-INTERACTION-MAIN-001: Hover effects without other types', async () => {
        await page.goto('/main-001')
        const button = page.locator('button')
        await button.hover()
        await expect(button).toHaveCSS('transform', /matrix\(1\.05, 0, 0, 1\.05, 0, 0\)/)
      })

      await test.step('APP-PAGES-INTERACTION-MAIN-003: Scroll animations without other types', async () => {
        await page.goto('/main-003')
        const element = page.locator('div').first()
        await expect(element).toHaveCSS('animation-name', 'none')
        await expectScrollEntryStartsMotion(page, element)
      })

      await test.step('APP-PAGES-INTERACTION-MAIN-004: Entrance animations without other types', async () => {
        await page.goto('/main-004')
        const element = page.locator('div').first()
        await expectEnterMotion(element)
      })

      await test.step('APP-PAGES-INTERACTION-MAIN-005: Both hover and click together', async () => {
        await page.goto('/main-005')
        const button = page.locator('button')
        await button.hover()
        await expect(button).toHaveCSS('transform', /matrix\(1\.05, 0, 0, 1\.05, 0, 0\)/)
        await recordAnimationStarts(button)
        await button.click()
        await expect.poll(() => startedAnimations(page)).toContain('sv-click-pulse')
      })

      await test.step('APP-PAGES-INTERACTION-MAIN-006: Entrance on load and scroll on viewport entry', async () => {
        await page.goto('/main-006')
        const element = page.locator('div').first()
        await expectEnterMotion(element)
        await expectMotionSettled(element)
        await expectScrollEntryStartsMotion(page, element)
      })

      await test.step('APP-PAGES-INTERACTION-MAIN-007: All four types work independently', async () => {
        await page.goto('/main-007')
        const button = page.locator('button')
        await expectEnterMotion(button)
        await button.hover()
        await expect(button).toHaveCSS('transform', /matrix\(1\.05, 0, 0, 1\.05, 0, 0\)/)
        await recordAnimationStarts(button)
        await button.click()
        await expect.poll(() => startedAnimations(page)).toContain('sv-click-pulse')
      })

      // ------------------------------------------------------------------
      // Group 2: Cross-page navigation scenarios (002, 008)
      // Both navigate away from the host page, so they need target pages.
      // ------------------------------------------------------------------

      await test.step('Setup: cross-page navigation scenarios', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'ClickOnly',
              path: '/main-002',
              meta: { lang: 'en-US', title: 'ClickOnly' },
              components: [
                {
                  type: 'button',
                  props: {},
                  interactions: { click: { animation: 'pulse', navigate: '/contact' } },
                  children: ['Click Me'],
                },
              ],
            },
            {
              name: 'HoverClickNav',
              path: '/main-008',
              meta: { lang: 'en-US', title: 'HoverClickNav' },
              components: [
                {
                  type: 'button',
                  props: {},
                  interactions: {
                    hover: { transform: 'scale(1.05)', duration: '200ms' },
                    click: { animation: 'pulse', navigate: '/about' },
                  },
                  children: ['Navigate'],
                },
              ],
            },
            {
              name: 'Contact',
              path: '/contact',
              meta: { lang: 'en-US', title: 'Contact' },
              components: [],
            },
            {
              name: 'About',
              path: '/about',
              meta: { lang: 'en-US', title: 'About' },
              components: [],
            },
          ],
        })
      })

      await test.step('APP-PAGES-INTERACTION-MAIN-002: Click actions without other types', async () => {
        await page.goto('/main-002')
        const button = page.locator('button')
        await button.click()
        await expect(page).toHaveURL('/contact')
      })

      await test.step('APP-PAGES-INTERACTION-MAIN-008: Hover applies immediately, click navigates after', async () => {
        await page.goto('/main-008')
        const button = page.locator('button')
        await button.hover()
        await expect(button).toHaveCSS('transform', /matrix\(1\.05, 0, 0, 1\.05, 0, 0\)/)
        await button.click()
        await expect(page).toHaveURL('/about')
      })
    }
  )
})
