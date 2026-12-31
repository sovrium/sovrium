/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { recordAnimationStarts, startedAnimations } from '@/specs/fixtures/animation-events'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Page-Driven Animations (Entrance + Scroll)
 *
 * Source: src/domain/models/app/pages/components/component-types/modules/interaction.ts
 *
 * Test Organization:
 * 1. @spec tests - One per AC (20 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE hand-written multi-server test covering every @spec
 *
 * ─── THE MOTION IS ASSERTED, NOT THE CLASS THAT NAMES IT ────────────────────
 *
 * The `animate-<name>` class the renderer and the scroll script put on the element is a hook: a
 * class can name an animation no stylesheet defines. What is asserted is the motion: the element
 * runs the `enter` keyframes shadcn/ui's components animate with (tw-animate-css), at load for an
 * entrance and on viewport entry for a scroll.
 *
 * - An entrance starts at load, before any assertion can attach a listener,
 *   so it is read as the element's computed `animation-name`.
 * - A scroll animation must NOT run before the element enters the viewport, so
 *   it is read as `none` first, then as an `animationstart` event recorded
 *   across the scroll (`specs/fixtures/animation-events.ts`) — the event is
 *   what proves the entry started it, rather than the page load.
 * - The regression reads the computed name after each scroll instead: its
 *   scroll elements share one page, so a neighbour can enter the viewport
 *   alongside the element under test and start before its step runs.
 */

/** The `@keyframes` every entrance and scroll animation runs. */
const ENTER_KEYFRAMES = 'enter'

/** The element runs the `enter` keyframes (running, or finished and still applied). */
async function expectEnterMotion(element: Locator): Promise<void> {
  await expect(element).toHaveCSS('animation-name', ENTER_KEYFRAMES)
}

/**
 * Nothing runs on `element` before it is scrolled to, and scrolling it into
 * view starts the `enter` keyframes on it.
 */
async function expectScrollEntryStartsMotion(page: Page, element: Locator): Promise<void> {
  await expect(element).toHaveCSS('animation-name', 'none')
  await recordAnimationStarts(element)
  await element.scrollIntoViewIfNeeded()
  await expect.poll(() => startedAnimations(page)).toContain(ENTER_KEYFRAMES)
}

test.describe('US-PAGES-INTERACTIVITY-INTERACTIONS-002: Page-Driven Animations', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec) — Entrance sub-group
  // ============================================================================

  test(
    'APP-PAGES-INTERACTION-ENTRANCE-001: should fade in smoothly',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with entrance animation 'fadeIn'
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
                interactions: { entrance: { animation: 'fadeIn' } },
                children: ['Fade In'],
              },
            ],
          },
        ],
      })

      // WHEN: page loads
      await page.goto('/')

      // THEN: it should fade in smoothly
      const element = page.locator('div').first()
      await expectEnterMotion(element)
    }
  )

  test(
    'APP-PAGES-INTERACTION-ENTRANCE-002: should fade in while moving up from below',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with entrance animation 'fadeInUp'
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
                interactions: { entrance: { animation: 'fadeInUp' } },
                children: ['Fade In Up'],
              },
            ],
          },
        ],
      })

      // WHEN: page loads
      await page.goto('/')

      // THEN: it should fade in while moving up from below
      const element = page.locator('div').first()
      await expectEnterMotion(element)
    }
  )

  test(
    'APP-PAGES-INTERACTION-ENTRANCE-003: should zoom in from small to normal size',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with entrance animation 'zoomIn'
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
                interactions: { entrance: { animation: 'zoomIn' } },
                children: ['Zoom In'],
              },
            ],
          },
        ],
      })

      // WHEN: page loads
      await page.goto('/')

      // THEN: it should zoom in from small to normal size
      const element = page.locator('div').first()
      await expectEnterMotion(element)
    }
  )

  test(
    'APP-PAGES-INTERACTION-ENTRANCE-004: should wait 500ms before starting the entrance animation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with entrance delay '500ms'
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
                interactions: { entrance: { animation: 'fadeIn', delay: '500ms' } },
                children: ['Delayed'],
              },
            ],
          },
        ],
      })

      // WHEN: page loads
      await page.goto('/')

      // THEN: it should wait 500ms before starting the entrance animation
      const element = page.locator('div').first()
      // Note: Browsers normalize '500ms' to '0.5s' - both are equivalent
      await expect(element).toHaveCSS('animation-delay', '0.5s')
    }
  )

  test(
    'APP-PAGES-INTERACTION-ENTRANCE-005: should complete the entrance animation in 1 second',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with entrance duration '1000ms'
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
                interactions: { entrance: { animation: 'fadeIn', duration: '1000ms' } },
                children: ['Long Duration'],
              },
            ],
          },
        ],
      })

      // WHEN: animation starts
      await page.goto('/')

      // THEN: it should complete the entrance animation in 1 second
      const element = page.locator('div').first()
      // Note: Browsers normalize '1000ms' to '1s' - both are equivalent
      await expect(element).toHaveCSS('animation-duration', '1s')
    }
  )

  test(
    'APP-PAGES-INTERACTION-ENTRANCE-006: each component should animate 100ms after the previous sibling',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: multiple sibling components with stagger '100ms'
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
                children: [
                  {
                    type: 'container',
                    props: {},
                    interactions: { entrance: { animation: 'fadeIn', stagger: '100ms' } },
                    children: ['Item 1'],
                  },
                  {
                    type: 'container',
                    props: {},
                    interactions: { entrance: { animation: 'fadeIn', stagger: '100ms' } },
                    children: ['Item 2'],
                  },
                  {
                    type: 'container',
                    props: {},
                    interactions: { entrance: { animation: 'fadeIn', stagger: '100ms' } },
                    children: ['Item 3'],
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: page loads
      await page.goto('/')

      // THEN: each component should animate 100ms after the previous sibling
      const items = page.locator('div > div')
      // Note: Browsers normalize '0ms' to '0s' - both are equivalent
      await expect(items.nth(0)).toHaveCSS('animation-delay', '0s')
      // Note: Browsers normalize '100ms' to '0.1s' - both are equivalent
      // THEN: assertion
      await expect(items.nth(1)).toHaveCSS('animation-delay', '0.1s')
      // Note: Browsers normalize '200ms' to '0.2s' - both are equivalent
      // THEN: assertion
      await expect(items.nth(2)).toHaveCSS('animation-delay', '0.2s')
    }
  )

  test(
    'APP-PAGES-INTERACTION-ENTRANCE-007: should wait 200ms base delay plus 50ms per sibling index before animating',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with delay '200ms' and stagger '50ms'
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
                children: [
                  {
                    type: 'container',
                    props: {},
                    interactions: {
                      entrance: { animation: 'fadeIn', delay: '200ms', stagger: '50ms' },
                    },
                    children: ['Item 1'],
                  },
                  {
                    type: 'container',
                    props: {},
                    interactions: {
                      entrance: { animation: 'fadeIn', delay: '200ms', stagger: '50ms' },
                    },
                    children: ['Item 2'],
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: page loads
      await page.goto('/')

      // THEN: it should wait 200ms base delay plus 50ms per sibling index before animating
      const items = page.locator('div > div')
      // Note: Browsers normalize '200ms' to '0.2s' - both are equivalent
      await expect(items.nth(0)).toHaveCSS('animation-delay', '0.2s')
      // Note: Browsers normalize '250ms' to '0.25s' - both are equivalent
      // THEN: assertion
      await expect(items.nth(1)).toHaveCSS('animation-delay', '0.25s')
    }
  )

  test(
    'APP-PAGES-INTERACTION-ENTRANCE-008: should wait the delay period then animate for the specified duration',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with animation, delay, and duration all configured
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
                interactions: {
                  entrance: { animation: 'fadeInUp', delay: '300ms', duration: '800ms' },
                },
                children: ['Complete Config'],
              },
            ],
          },
        ],
      })

      // WHEN: page loads
      await page.goto('/')

      // THEN: it should wait the delay period then animate for the specified duration
      const element = page.locator('div').first()
      await expectEnterMotion(element)
      // Note: Browsers normalize '300ms' to '0.3s' - both are equivalent
      // THEN: assertion
      await expect(element).toHaveCSS('animation-delay', '0.3s')
      // Note: Browsers normalize '800ms' to '0.8s' - both are equivalent
      // THEN: assertion
      await expect(element).toHaveCSS('animation-duration', '0.8s')
    }
  )

  // ============================================================================
  // SPECIFICATION TESTS (@spec) — Scroll sub-group
  // ============================================================================

  test(
    'APP-PAGES-INTERACTION-SCROLL-001: should fade in while moving up',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with scroll animation 'fadeInUp'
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
                interactions: { scroll: { animation: 'fadeInUp' } },
                children: ['Scroll to see'],
              },
            ],
          },
        ],
      })

      // WHEN: component enters the viewport
      await page.goto('/')
      const element = page.locator('div').first()

      // THEN: it should fade in while moving up
      await expectScrollEntryStartsMotion(page, element)
    }
  )

  test(
    'APP-PAGES-INTERACTION-SCROLL-002: should fade in smoothly',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with scroll animation 'fadeIn'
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
                interactions: { scroll: { animation: 'fadeIn' } },
                children: ['Scroll to see'],
              },
            ],
          },
        ],
      })

      // WHEN: component enters the viewport
      await page.goto('/')
      const element = page.locator('div').first()

      // THEN: it should fade in smoothly
      await expectScrollEntryStartsMotion(page, element)
    }
  )

  test(
    'APP-PAGES-INTERACTION-SCROLL-003: should zoom in from small to normal size',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with scroll animation 'zoomIn'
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
                interactions: { scroll: { animation: 'zoomIn' } },
                children: ['Scroll to see'],
              },
            ],
          },
        ],
      })

      // WHEN: component enters the viewport
      await page.goto('/')
      const element = page.locator('div').first()

      // THEN: it should zoom in from small to normal size
      await expectScrollEntryStartsMotion(page, element)
    }
  )

  test(
    'APP-PAGES-INTERACTION-SCROLL-004: should fade in while sliding from the left',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with scroll animation 'fadeInLeft'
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
                interactions: { scroll: { animation: 'fadeInLeft' } },
                children: ['Scroll to see'],
              },
            ],
          },
        ],
      })

      // WHEN: component enters the viewport
      await page.goto('/')
      const element = page.locator('div').first()

      // THEN: it should fade in while sliding from the left
      await expectScrollEntryStartsMotion(page, element)
    }
  )

  test(
    'APP-PAGES-INTERACTION-SCROLL-005: should trigger the animation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with threshold 0.1 (10% visible)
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
                props: { style: 'margin-top: 2000px; height: 1000px' },
                interactions: { scroll: { animation: 'fadeIn', threshold: 0.1 } },
                children: ['Scroll to see'],
              },
            ],
          },
        ],
      })

      // WHEN: 10% of component becomes visible
      await page.goto('/')
      const element = page.locator('div').first()

      // THEN: it should trigger the animation
      await expectScrollEntryStartsMotion(page, element)
    }
  )

  test(
    'APP-PAGES-INTERACTION-SCROLL-006: should trigger the animation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with threshold 0.5 (50% visible)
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
                props: { style: 'margin-top: 2000px; height: 1000px' },
                interactions: { scroll: { animation: 'fadeIn', threshold: 0.5 } },
                children: ['Scroll to see'],
              },
            ],
          },
        ],
      })

      // WHEN: 50% of component becomes visible
      await page.goto('/')
      const element = page.locator('div').first()

      // THEN: it should trigger the animation
      await expectScrollEntryStartsMotion(page, element)
    }
  )

  test(
    'APP-PAGES-INTERACTION-SCROLL-007: should trigger the animation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with threshold 1.0 (fully visible)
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
                props: { style: 'margin-top: 2000px; height: 300px' },
                interactions: { scroll: { animation: 'fadeIn', threshold: 1.0 } },
                children: ['Scroll to see'],
              },
            ],
          },
        ],
      })

      // WHEN: 100% of component becomes visible
      await page.goto('/')
      const element = page.locator('div').first()

      // THEN: it should trigger the animation
      await expectScrollEntryStartsMotion(page, element)
    }
  )

  test(
    'APP-PAGES-INTERACTION-SCROLL-008: should wait 200ms before starting the animation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with delay '200ms'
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
                interactions: { scroll: { animation: 'fadeIn', delay: '200ms' } },
                children: ['Scroll to see'],
              },
            ],
          },
        ],
      })

      // WHEN: component enters the viewport
      await page.goto('/')
      const element = page.locator('div').first()

      // THEN: entering the viewport starts the motion …
      await expectScrollEntryStartsMotion(page, element)

      // … and it should wait 200ms before starting the animation
      // Note: Browsers may normalize 200ms to 0.2s, both are equivalent
      await expect(element).toHaveCSS('animation-delay', '0.2s')
    }
  )

  test(
    'APP-PAGES-INTERACTION-SCROLL-009: should complete the animation in 1 second',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with duration '1000ms'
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
                interactions: { scroll: { animation: 'fadeIn', duration: '1000ms' } },
                children: ['Scroll to see'],
              },
            ],
          },
        ],
      })

      // WHEN: animation starts
      await page.goto('/')
      const element = page.locator('div').first()

      // THEN: entering the viewport starts the motion …
      await expectScrollEntryStartsMotion(page, element)

      // … and it should complete the animation in 1 second
      // Note: Browsers may normalize 1000ms to 1s, both are equivalent
      await expect(element).toHaveCSS('animation-duration', '1s')
    }
  )

  test(
    'APP-PAGES-INTERACTION-SCROLL-010: should animate only on the first entry',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with once set to true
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
                interactions: { scroll: { animation: 'fadeIn', once: true } },
                children: ['Scroll to see'],
              },
            ],
          },
        ],
      })

      // WHEN: component enters viewport multiple times
      await page.goto('/')
      const element = page.locator('div').first()

      // First entry: the motion starts, once
      await expectScrollEntryStartsMotion(page, element)
      await expect.poll(() => startedAnimations(page)).toEqual([ENTER_KEYFRAMES])

      // Scroll away and back
      await page.evaluate(() => window.scrollTo(0, 0))
      await page.waitForTimeout(500)
      await element.scrollIntoViewIfNeeded()
      await page.waitForTimeout(500)

      // THEN: it should animate only on the first entry — the second entry
      // starts nothing, and the element keeps the motion it finished
      expect(await startedAnimations(page)).toEqual([ENTER_KEYFRAMES])
      await expectEnterMotion(element)
      await expect(element).toHaveAttribute('data-scroll-once', 'true')
    }
  )

  test(
    'APP-PAGES-INTERACTION-SCROLL-011: should animate every time it enters the viewport',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with once set to false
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
                interactions: { scroll: { animation: 'fadeIn', once: false } },
                children: ['Scroll to see'],
              },
            ],
          },
        ],
      })

      // WHEN: component enters viewport multiple times
      await page.goto('/')
      const element = page.locator('div').first()

      // First entry: the motion starts
      await expectScrollEntryStartsMotion(page, element)
      await expect.poll(() => startedAnimations(page)).toEqual([ENTER_KEYFRAMES])

      // Scroll away: leaving the viewport takes the motion off, ready to replay
      await page.evaluate(() => window.scrollTo(0, 0))
      await expect(element).toHaveCSS('animation-name', 'none')

      // … and back
      await element.scrollIntoViewIfNeeded()

      // THEN: it should animate every time it enters the viewport — the second
      // entry starts the motion a second time
      await expect.poll(() => startedAnimations(page)).toEqual([ENTER_KEYFRAMES, ENTER_KEYFRAMES])
      await expect(element).not.toHaveAttribute('data-scroll-once')
    }
  )

  test(
    'APP-PAGES-INTERACTION-SCROLL-012: should apply all settings in sequence (wait delay, then animate with duration)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with animation, threshold, delay, and duration all configured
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
                  scroll: {
                    animation: 'fadeInUp',
                    threshold: 0.2,
                    delay: '300ms',
                    duration: '800ms',
                  },
                },
                children: ['Scroll to see'],
              },
            ],
          },
        ],
      })

      // WHEN: component reaches the threshold visibility
      await page.goto('/')
      const element = page.locator('div').first()

      // THEN: it should apply all settings in sequence (wait delay, then animate with duration)
      await expectScrollEntryStartsMotion(page, element)
      // Note: Browsers may normalize 300ms to 0.3s and 800ms to 0.8s, both are equivalent
      await expect(element).toHaveCSS('animation-delay', '0.3s')
      await expect(element).toHaveCSS('animation-duration', '0.8s')
    }
  )

  // ============================================================================
  // REGRESSION (hand-written; multi-server, per-step resetPublicSchema)
  //
  // Entrance and scroll animations both target `<container>` elements (not
  // buttons), so we cannot easily merge them into one page (the locator
  // `div.first()` collides). We restart the server between sub-groups and
  // reset the public schema for clean state across restarts.
  // ============================================================================

  test(
    'APP-PAGES-INTERACTION-PAGE-DRIVEN-REGRESSION: full entrance + scroll workflow',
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
      // Entrance sub-group: one page per scenario (ENTRANCE-001..008)
      // Each `entrance` config requires a distinct page (firstdiv locator).
      // ------------------------------------------------------------------

      await test.step('Setup: entrance scenarios on separate pages', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'FadeIn',
              path: '/entrance-001',
              meta: { lang: 'en-US', title: 'FadeIn' },
              components: [
                {
                  type: 'container',
                  props: {},
                  interactions: { entrance: { animation: 'fadeIn' } },
                  children: ['Fade In'],
                },
              ],
            },
            {
              name: 'FadeInUp',
              path: '/entrance-002',
              meta: { lang: 'en-US', title: 'FadeInUp' },
              components: [
                {
                  type: 'container',
                  props: {},
                  interactions: { entrance: { animation: 'fadeInUp' } },
                  children: ['Fade In Up'],
                },
              ],
            },
            {
              name: 'ZoomIn',
              path: '/entrance-003',
              meta: { lang: 'en-US', title: 'ZoomIn' },
              components: [
                {
                  type: 'container',
                  props: {},
                  interactions: { entrance: { animation: 'zoomIn' } },
                  children: ['Zoom In'],
                },
              ],
            },
            {
              name: 'Delay',
              path: '/entrance-004',
              meta: { lang: 'en-US', title: 'Delay' },
              components: [
                {
                  type: 'container',
                  props: {},
                  interactions: { entrance: { animation: 'fadeIn', delay: '500ms' } },
                  children: ['Delayed'],
                },
              ],
            },
            {
              name: 'Duration',
              path: '/entrance-005',
              meta: { lang: 'en-US', title: 'Duration' },
              components: [
                {
                  type: 'container',
                  props: {},
                  interactions: { entrance: { animation: 'fadeIn', duration: '1000ms' } },
                  children: ['Long Duration'],
                },
              ],
            },
            {
              name: 'Stagger',
              path: '/entrance-006',
              meta: { lang: 'en-US', title: 'Stagger' },
              components: [
                {
                  type: 'container',
                  props: {},
                  children: [
                    {
                      type: 'container',
                      props: {},
                      interactions: { entrance: { animation: 'fadeIn', stagger: '100ms' } },
                      children: ['Item 1'],
                    },
                    {
                      type: 'container',
                      props: {},
                      interactions: { entrance: { animation: 'fadeIn', stagger: '100ms' } },
                      children: ['Item 2'],
                    },
                    {
                      type: 'container',
                      props: {},
                      interactions: { entrance: { animation: 'fadeIn', stagger: '100ms' } },
                      children: ['Item 3'],
                    },
                  ],
                },
              ],
            },
            {
              name: 'DelayStagger',
              path: '/entrance-007',
              meta: { lang: 'en-US', title: 'DelayStagger' },
              components: [
                {
                  type: 'container',
                  props: {},
                  children: [
                    {
                      type: 'container',
                      props: {},
                      interactions: {
                        entrance: { animation: 'fadeIn', delay: '200ms', stagger: '50ms' },
                      },
                      children: ['Item 1'],
                    },
                    {
                      type: 'container',
                      props: {},
                      interactions: {
                        entrance: { animation: 'fadeIn', delay: '200ms', stagger: '50ms' },
                      },
                      children: ['Item 2'],
                    },
                  ],
                },
              ],
            },
            {
              name: 'Combined',
              path: '/entrance-008',
              meta: { lang: 'en-US', title: 'Combined' },
              components: [
                {
                  type: 'container',
                  props: {},
                  interactions: {
                    entrance: { animation: 'fadeInUp', delay: '300ms', duration: '800ms' },
                  },
                  children: ['Complete Config'],
                },
              ],
            },
          ],
        })
      })

      await test.step('APP-PAGES-INTERACTION-ENTRANCE-001: Fade in smoothly', async () => {
        await page.goto('/entrance-001')
        const element = page.locator('div').first()
        await expectEnterMotion(element)
      })

      await test.step('APP-PAGES-INTERACTION-ENTRANCE-002: Fade in while moving up', async () => {
        await page.goto('/entrance-002')
        const element = page.locator('div').first()
        await expectEnterMotion(element)
      })

      await test.step('APP-PAGES-INTERACTION-ENTRANCE-003: Zoom in from small to normal', async () => {
        await page.goto('/entrance-003')
        const element = page.locator('div').first()
        await expectEnterMotion(element)
      })

      await test.step('APP-PAGES-INTERACTION-ENTRANCE-004: Wait 500ms before animating', async () => {
        await page.goto('/entrance-004')
        const element = page.locator('div').first()
        await expect(element).toHaveCSS('animation-delay', '0.5s')
      })

      await test.step('APP-PAGES-INTERACTION-ENTRANCE-005: Complete animation in 1 second', async () => {
        await page.goto('/entrance-005')
        const element = page.locator('div').first()
        await expect(element).toHaveCSS('animation-duration', '1s')
      })

      await test.step('APP-PAGES-INTERACTION-ENTRANCE-006: Stagger 100ms per sibling', async () => {
        await page.goto('/entrance-006')
        const items = page.locator('div > div')
        await expect(items.nth(0)).toHaveCSS('animation-delay', '0s')
        await expect(items.nth(1)).toHaveCSS('animation-delay', '0.1s')
        await expect(items.nth(2)).toHaveCSS('animation-delay', '0.2s')
      })

      await test.step('APP-PAGES-INTERACTION-ENTRANCE-007: 200ms base + 50ms stagger', async () => {
        await page.goto('/entrance-007')
        const items = page.locator('div > div')
        await expect(items.nth(0)).toHaveCSS('animation-delay', '0.2s')
        await expect(items.nth(1)).toHaveCSS('animation-delay', '0.25s')
      })

      await test.step('APP-PAGES-INTERACTION-ENTRANCE-008: Delay then duration', async () => {
        await page.goto('/entrance-008')
        const element = page.locator('div').first()
        await expectEnterMotion(element)
        await expect(element).toHaveCSS('animation-delay', '0.3s')
        await expect(element).toHaveCSS('animation-duration', '0.8s')
      })

      // ------------------------------------------------------------------
      // Scroll animation types + timing (SCROLL-001..004, 008, 009, 012)
      // One page with multiple containers stacked vertically.
      // ------------------------------------------------------------------

      await test.step('Setup: scroll animation types + timing configuration', async () => {
        await resetPublicSchema()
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
                  props: { 'data-testid': 'anim-fadeInUp', style: 'margin-top: 2000px' },
                  interactions: { scroll: { animation: 'fadeInUp' } },
                  children: ['FadeInUp'],
                },
                {
                  type: 'container',
                  props: { 'data-testid': 'anim-fadeIn', style: 'margin-top: 500px' },
                  interactions: { scroll: { animation: 'fadeIn' } },
                  children: ['FadeIn'],
                },
                {
                  type: 'container',
                  props: { 'data-testid': 'anim-zoomIn', style: 'margin-top: 500px' },
                  interactions: { scroll: { animation: 'zoomIn' } },
                  children: ['ZoomIn'],
                },
                {
                  type: 'container',
                  props: { 'data-testid': 'anim-fadeInLeft', style: 'margin-top: 500px' },
                  interactions: { scroll: { animation: 'fadeInLeft' } },
                  children: ['FadeInLeft'],
                },
                {
                  type: 'container',
                  props: { 'data-testid': 'anim-delay', style: 'margin-top: 500px' },
                  interactions: { scroll: { animation: 'fadeIn', delay: '200ms' } },
                  children: ['Delay'],
                },
                {
                  type: 'container',
                  props: { 'data-testid': 'anim-duration', style: 'margin-top: 500px' },
                  interactions: { scroll: { animation: 'fadeIn', duration: '1000ms' } },
                  children: ['Duration'],
                },
                {
                  type: 'container',
                  props: { 'data-testid': 'anim-combined', style: 'margin-top: 500px' },
                  interactions: {
                    scroll: {
                      animation: 'fadeInUp',
                      threshold: 0.2,
                      delay: '300ms',
                      duration: '800ms',
                    },
                  },
                  children: ['Combined'],
                },
              ],
            },
          ],
        })
        await page.goto('/')
      })

      await test.step('APP-PAGES-INTERACTION-SCROLL-001: Fade in while moving up', async () => {
        const element = page.locator('[data-testid="anim-fadeInUp"]')
        await element.scrollIntoViewIfNeeded()
        await expectEnterMotion(element)
      })

      await test.step('APP-PAGES-INTERACTION-SCROLL-002: Fade in smoothly', async () => {
        const element = page.locator('[data-testid="anim-fadeIn"]')
        await element.scrollIntoViewIfNeeded()
        await expectEnterMotion(element)
      })

      await test.step('APP-PAGES-INTERACTION-SCROLL-003: Zoom in from small', async () => {
        const element = page.locator('[data-testid="anim-zoomIn"]')
        await element.scrollIntoViewIfNeeded()
        await expectEnterMotion(element)
      })

      await test.step('APP-PAGES-INTERACTION-SCROLL-004: Fade in from left', async () => {
        const element = page.locator('[data-testid="anim-fadeInLeft"]')
        await element.scrollIntoViewIfNeeded()
        await expectEnterMotion(element)
      })

      await test.step('APP-PAGES-INTERACTION-SCROLL-008: Wait 200ms before animating', async () => {
        const element = page.locator('[data-testid="anim-delay"]')
        await element.scrollIntoViewIfNeeded()
        await expect(element).toHaveCSS('animation-delay', '0.2s')
      })

      await test.step('APP-PAGES-INTERACTION-SCROLL-009: Complete animation in 1 second', async () => {
        const element = page.locator('[data-testid="anim-duration"]')
        await element.scrollIntoViewIfNeeded()
        await expect(element).toHaveCSS('animation-duration', '1s')
      })

      await test.step('APP-PAGES-INTERACTION-SCROLL-012: Apply all settings in sequence', async () => {
        const element = page.locator('[data-testid="anim-combined"]')
        await element.scrollIntoViewIfNeeded()
        await expectEnterMotion(element)
        await expect(element).toHaveCSS('animation-delay', '0.3s')
        await expect(element).toHaveCSS('animation-duration', '0.8s')
      })

      // ------------------------------------------------------------------
      // Scroll threshold tests (SCROLL-005..007)
      // Need different element heights per threshold.
      // ------------------------------------------------------------------

      await test.step('Setup: scroll threshold configuration', async () => {
        await resetPublicSchema()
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
                  props: {
                    'data-testid': 'thresh-10',
                    style: 'margin-top: 2000px; height: 1000px',
                  },
                  interactions: { scroll: { animation: 'fadeIn', threshold: 0.1 } },
                  children: ['Threshold 10%'],
                },
                {
                  type: 'container',
                  props: { 'data-testid': 'thresh-50', style: 'margin-top: 500px; height: 1000px' },
                  interactions: { scroll: { animation: 'fadeIn', threshold: 0.5 } },
                  children: ['Threshold 50%'],
                },
                {
                  type: 'container',
                  props: { 'data-testid': 'thresh-100', style: 'margin-top: 500px; height: 300px' },
                  interactions: { scroll: { animation: 'fadeIn', threshold: 1.0 } },
                  children: ['Threshold 100%'],
                },
              ],
            },
          ],
        })
        await page.goto('/')
      })

      await test.step('APP-PAGES-INTERACTION-SCROLL-005: Trigger at 10% threshold', async () => {
        const element = page.locator('[data-testid="thresh-10"]')
        await element.scrollIntoViewIfNeeded()
        await expectEnterMotion(element)
      })

      await test.step('APP-PAGES-INTERACTION-SCROLL-006: Trigger at 50% threshold', async () => {
        const element = page.locator('[data-testid="thresh-50"]')
        await element.scrollIntoViewIfNeeded({ timeout: 5000 })
        await expectEnterMotion(element)
      })

      await test.step('APP-PAGES-INTERACTION-SCROLL-007: Trigger at 100% threshold', async () => {
        const element = page.locator('[data-testid="thresh-100"]')
        await element.scrollIntoViewIfNeeded({ timeout: 5000 })
        await expectEnterMotion(element)
      })

      // ------------------------------------------------------------------
      // Scroll `once` behavior (SCROLL-010, 011)
      // Need scroll-away-and-back behavior to verify `once` semantics.
      // ------------------------------------------------------------------

      await test.step('Setup: scroll once behavior configuration', async () => {
        await resetPublicSchema()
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
                  props: { 'data-testid': 'once-true', style: 'margin-top: 2000px' },
                  interactions: { scroll: { animation: 'fadeIn', once: true } },
                  children: ['Once True'],
                },
                {
                  type: 'container',
                  props: { 'data-testid': 'once-false', style: 'margin-top: 500px' },
                  interactions: { scroll: { animation: 'fadeIn', once: false } },
                  children: ['Once False'],
                },
              ],
            },
          ],
        })
        await page.goto('/')
      })

      await test.step('APP-PAGES-INTERACTION-SCROLL-010: Animate only on first entry', async () => {
        const element = page.locator('[data-testid="once-true"]')
        await element.scrollIntoViewIfNeeded()
        await expectEnterMotion(element)
        await page.evaluate(() => window.scrollTo(0, 0))
        await page.waitForTimeout(500)
        // Leaving the viewport does not take the motion off: it ran once and stays
        await expectEnterMotion(element)
        await element.scrollIntoViewIfNeeded()
        await expect(element).toHaveAttribute('data-scroll-once', 'true')
      })

      await test.step('APP-PAGES-INTERACTION-SCROLL-011: Animate every viewport entry', async () => {
        const element = page.locator('[data-testid="once-false"]')
        await element.scrollIntoViewIfNeeded()
        await expectEnterMotion(element)
        await page.evaluate(() => window.scrollTo(0, 0))
        // Leaving the viewport takes the motion off, so the next entry replays it
        await expect(element).toHaveCSS('animation-name', 'none')
        await element.scrollIntoViewIfNeeded()
        await expectEnterMotion(element)
        await expect(element).not.toHaveAttribute('data-scroll-once')
      })
    }
  )
})
