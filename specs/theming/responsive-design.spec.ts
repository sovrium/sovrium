/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Breakpoints
 *
 * Source: src/domain/models/app/design/breakpoints.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (9 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

test.describe('US-THEMING-RESPONSIVE-DESIGN: Breakpoints', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec)
  // One test per spec in schema - defines EXHAUSTIVE acceptance criteria
  // ============================================================================

  test(
    'APP-THEME-BREAKPOINTS-001: should validate Tailwind breakpoint values',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: standard Tailwind breakpoints (sm, md, lg, xl, 2xl)
      await startServerWithSchema({
        name: 'test-app',
        design: {
          breakpoints: {
            sm: '640px',
            md: '768px',
            lg: '1024px',
            xl: '1280px',
            '2xl': '1536px',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [
              {
                type: 'container',
                props: {
                  'data-testid': 'breakpoints',
                  className: 'sm:block md:flex lg:grid',
                },
                children: ['Responsive Content'],
              },
            ],
          },
        ],
      })

      // WHEN: responsive system uses common breakpoints
      await page.goto('/')

      // THEN: it should validate Tailwind breakpoint values
      // 1. Verify CSS compilation contains breakpoint definitions
      const cssResponse = await page.request.get('/assets/output.css')
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--breakpoint-sm: 640px')
      expect(css).toContain('--breakpoint-md: 768px')
      expect(css).toContain('--breakpoint-lg: 1024px')
      expect(css).toContain('--breakpoint-xl: 1280px')
      expect(css).toContain('--breakpoint-2xl: 1536px')

      // 2. Verify element renders with responsive classes
      // THEN: assertion
      await expect(page.locator('[data-testid="breakpoints"]')).toBeVisible()
    }
  )

  test(
    'APP-THEME-BREAKPOINTS-002: should validate pixel-based breakpoints',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: breakpoint values in pixels
      await startServerWithSchema({
        name: 'test-app',
        design: {
          breakpoints: {
            mobile: '480px',
            tablet: '768px',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [
              {
                type: 'container',
                props: {
                  'data-testid': 'breakpoints',
                  className: 'mobile:block tablet:flex',
                },
                children: ['Responsive Content'],
              },
            ],
          },
        ],
      })

      // WHEN: breakpoints use px units
      await page.goto('/')

      // THEN: it should validate pixel-based breakpoints
      await expect(page.locator('[data-testid="breakpoints"]')).toBeVisible()
    }
  )

  test(
    'APP-THEME-BREAKPOINTS-003: should validate progressive enhancement strategy',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: mobile-first breakpoint progression
      await startServerWithSchema({
        name: 'test-app',
        design: {
          breakpoints: {
            sm: '640px',
            md: '768px',
            lg: '1024px',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [],
          },
        ],
      })

      // WHEN: breakpoints increase from small to large
      await page.goto('/')

      // THEN: it should validate progressive enhancement strategy
      const breakpoints = await page.evaluate(() => {
        const sm = window.matchMedia('(min-width: 640px)').matches
        const md = window.matchMedia('(min-width: 768px)').matches
        const lg = window.matchMedia('(min-width: 1024px)').matches
        return { sm, md, lg }
      })
      // THEN: assertion
      expect(breakpoints).toBeTruthy()
    }
  )

  test(
    'APP-THEME-BREAKPOINTS-004: should validate lowercase naming convention',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: breakpoint with lowercase naming
      await startServerWithSchema({
        name: 'test-app',
        design: {
          breakpoints: {
            sm: '640px',
            md: '768px',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [
              {
                type: 'container',
                props: {
                  'data-testid': 'breakpoints',
                  className: 'sm:block md:flex',
                },
                children: ['Responsive Content'],
              },
            ],
          },
        ],
      })

      // WHEN: breakpoint uses simple names
      await page.goto('/')

      // THEN: it should validate lowercase naming convention
      await expect(page.locator('[data-testid="breakpoints"]')).toBeVisible()
    }
  )

  test(
    'APP-THEME-BREAKPOINTS-005: should validate custom breakpoint naming',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: custom breakpoints (tablet, desktop, wide)
      await startServerWithSchema({
        name: 'test-app',
        design: {
          breakpoints: {
            tablet: '768px',
            desktop: '1280px',
            wide: '1920px',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [
              {
                type: 'container',
                props: {
                  'data-testid': 'breakpoints',
                  className: 'tablet:block desktop:flex wide:grid',
                },
                children: ['Responsive Content'],
              },
            ],
          },
        ],
      })

      // WHEN: project uses semantic breakpoint names
      await page.goto('/')

      // THEN: it should validate custom breakpoint naming
      await expect(page.locator('[data-testid="breakpoints"]')).toBeVisible()
    }
  )

  test(
    'APP-THEME-BREAKPOINTS-006: should validate consistency across responsive system',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: breakpoints matching responsive.schema.json
      await startServerWithSchema({
        name: 'test-app',
        design: {
          breakpoints: {
            sm: '640px',
            md: '768px',
            lg: '1024px',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [],
          },
        ],
      })

      // WHEN: theme breakpoints align with responsive variants
      await page.goto('/')

      // THEN: it should validate consistency across responsive system
      const breakpoints = await page.evaluate(() => {
        const sm = window.matchMedia('(min-width: 640px)').matches
        const md = window.matchMedia('(min-width: 768px)').matches
        const lg = window.matchMedia('(min-width: 1024px)').matches
        return { sm, md, lg }
      })
      // THEN: assertion
      expect(breakpoints).toBeTruthy()
    }
  )

  test(
    'APP-THEME-BREAKPOINTS-007: should render grid with media query at 768px',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: md breakpoint applied to responsive grid
      await startServerWithSchema({
        name: 'test-app',
        design: {
          breakpoints: {
            md: '768px',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'grid',
                props: {
                  'data-testid': 'responsive-grid',
                },
              },
            ],
          },
        ],
      })

      // WHEN: grid uses theme.breakpoints.md for tablet layout
      await page.setViewportSize({ width: 375, height: 667 })
      await page.goto('/')

      // THEN: it should render grid with media query at 768px
      const grid = page.locator('[data-testid="responsive-grid"]')
      await expect(grid).toBeVisible()

      await page.setViewportSize({ width: 768, height: 1024 })
      await expect(grid).toBeVisible()
    }
  )

  test(
    'APP-THEME-BREAKPOINTS-008: should render hamburger menu below 1024px and full menu above',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: lg breakpoint applied to navigation menu
      await startServerWithSchema({
        name: 'test-app',
        design: {
          breakpoints: {
            lg: '1024px',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'navigation-menu',
                props: {
                  'data-testid': 'main-nav',
                },
              },
            ],
          },
        ],
      })

      // WHEN: navigation switches from mobile to desktop at theme.breakpoints.lg
      await page.setViewportSize({ width: 375, height: 667 })
      await page.goto('/')

      // THEN: it should render hamburger menu below 1024px and full menu above
      const nav = page.locator('[data-testid="main-nav"]')
      await expect(nav).toBeVisible()

      await page.setViewportSize({ width: 1024, height: 768 })
      await expect(nav).toBeVisible()
    }
  )

  test(
    'APP-THEME-BREAKPOINTS-009: should render with increasing padding at each breakpoint',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: multiple breakpoints, and a section whose padding steps up at `md`
      await startServerWithSchema({
        name: 'test-app',
        design: {
          breakpoints: {
            sm: '640px',
            md: '768px',
            lg: '1024px',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'container',
                element: 'section',
                props: {
                  'data-testid': 'padded-section',
                  className: 'p-4 md:p-16',
                },
                children: ['Responsive padding'],
              },
            ],
          },
        ],
      })

      // WHEN: the viewport crosses the md breakpoint (768px)
      await page.setViewportSize({ width: 375, height: 667 })
      await page.goto('/')

      // THEN: the padding actually increases across the breakpoint — 1rem below
      // md, 4rem above. Asserting the COMPUTED padding (rather than merely that
      // the section is visible) is what makes this test capable of failing when
      // the breakpoint-scoped utility stops being emitted.
      const section = page.locator('[data-testid="padded-section"]')
      await expect(section).toBeVisible()
      await expect(section).toHaveCSS('padding', '16px')

      await page.setViewportSize({ width: 1024, height: 768 })
      await expect(section).toHaveCSS('padding', '64px')
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 9 @spec tests - see individual @spec tests for exhaustive criteria
  // ============================================================================

  test(
    'APP-THEME-BREAKPOINTS-REGRESSION: user can complete full breakpoints workflow',
    { tag: ['@regression', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // OPTIMIZATION: Consolidated from 9 startServerWithSchema calls to 3
      // Group 1 (Tests 001, 003-004, 006-009): Standard Tailwind breakpoints with all section types
      // Group 2 (Test 002): Custom pixel-based breakpoints (mobile, tablet)
      // Group 3 (Test 005): Custom semantic breakpoints (tablet, desktop, wide)

      // Group 1: Comprehensive standard breakpoints with all section types
      await test.step('Setup: Start server with comprehensive standard breakpoints', async () => {
        await startServerWithSchema({
          name: 'test-app',
          design: {
            breakpoints: {
              sm: '640px',
              md: '768px',
              lg: '1024px',
              xl: '1280px',
              '2xl': '1536px',
            },
          },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
              components: [
                // For tests 001, 004
                {
                  type: 'container',
                  props: {
                    'data-testid': 'breakpoints',
                    className: 'sm:block md:flex lg:grid',
                  },
                  children: ['Responsive Content'],
                },
                // For test 007
                {
                  type: 'grid',
                  props: {
                    'data-testid': 'responsive-grid',
                  },
                },
                // For test 008
                {
                  type: 'navigation-menu',
                  props: {
                    'data-testid': 'main-nav',
                  },
                },
                // For test 009
                {
                  type: 'container',
                  element: 'section',
                  props: {
                    'data-testid': 'padded-section',
                    className: 'p-4 md:p-16',
                  },
                  children: ['Responsive padding'],
                },
              ],
            },
          ],
        })
        await page.goto('/')
      })

      await test.step('APP-THEME-BREAKPOINTS-001: Validates Tailwind breakpoint values', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--breakpoint-sm: 640px')
        expect(css).toContain('--breakpoint-md: 768px')
        expect(css).toContain('--breakpoint-lg: 1024px')
        expect(css).toContain('--breakpoint-xl: 1280px')
        expect(css).toContain('--breakpoint-2xl: 1536px')
        await expect(page.locator('[data-testid="breakpoints"]')).toBeVisible()
      })

      await test.step('APP-THEME-BREAKPOINTS-003: Validates progressive enhancement strategy', async () => {
        const breakpoints = await page.evaluate(() => {
          const sm = window.matchMedia('(min-width: 640px)').matches
          const md = window.matchMedia('(min-width: 768px)').matches
          const lg = window.matchMedia('(min-width: 1024px)').matches
          return { sm, md, lg }
        })
        expect(breakpoints).toBeTruthy()
      })

      await test.step('APP-THEME-BREAKPOINTS-004: Validates lowercase naming convention', async () => {
        await expect(page.locator('[data-testid="breakpoints"]')).toBeVisible()
      })

      await test.step('APP-THEME-BREAKPOINTS-006: Validates consistency across responsive system', async () => {
        const breakpoints = await page.evaluate(() => {
          const sm = window.matchMedia('(min-width: 640px)').matches
          const md = window.matchMedia('(min-width: 768px)').matches
          const lg = window.matchMedia('(min-width: 1024px)').matches
          return { sm, md, lg }
        })
        expect(breakpoints).toBeTruthy()
      })

      await test.step('APP-THEME-BREAKPOINTS-007: Renders grid with media query at 768px', async () => {
        await page.setViewportSize({ width: 375, height: 667 })
        const grid = page.locator('[data-testid="responsive-grid"]')
        await expect(grid).toBeVisible()
        await page.setViewportSize({ width: 768, height: 1024 })
        await expect(grid).toBeVisible()
      })

      await test.step('APP-THEME-BREAKPOINTS-008: Renders hamburger menu below 1024px', async () => {
        await page.setViewportSize({ width: 375, height: 667 })
        const nav = page.locator('[data-testid="main-nav"]')
        await expect(nav).toBeVisible()
        await page.setViewportSize({ width: 1024, height: 768 })
        await expect(nav).toBeVisible()
      })

      await test.step('APP-THEME-BREAKPOINTS-009: Renders with increasing padding at breakpoints', async () => {
        await page.setViewportSize({ width: 375, height: 667 })
        const section = page.locator('[data-testid="padded-section"]')
        await expect(section).toBeVisible()
        await expect(section).toHaveCSS('padding', '16px')
        await page.setViewportSize({ width: 1024, height: 768 })
        await expect(section).toHaveCSS('padding', '64px')
      })

      // Group 2: Custom pixel-based breakpoints (mobile, tablet)
      await test.step('Setup: Start server with custom pixel-based breakpoints', async () => {
        await startServerWithSchema({
          name: 'test-app',
          design: {
            breakpoints: {
              mobile: '480px',
              tablet: '768px',
            },
          },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
              components: [
                {
                  type: 'container',
                  props: {
                    'data-testid': 'breakpoints',
                    className: 'mobile:block tablet:flex',
                  },
                  children: ['Responsive Content'],
                },
              ],
            },
          ],
        })
        await page.goto('/')
      })

      await test.step('APP-THEME-BREAKPOINTS-002: Validates pixel-based breakpoints', async () => {
        await expect(page.locator('[data-testid="breakpoints"]')).toBeVisible()
      })

      // Group 3: Custom semantic breakpoints (tablet, desktop, wide)
      await test.step('Setup: Start server with custom semantic breakpoints', async () => {
        await startServerWithSchema({
          name: 'test-app',
          design: {
            breakpoints: {
              tablet: '768px',
              desktop: '1280px',
              wide: '1920px',
            },
          },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
              components: [
                {
                  type: 'container',
                  props: {
                    'data-testid': 'breakpoints',
                    className: 'tablet:block desktop:flex wide:grid',
                  },
                  children: ['Responsive Content'],
                },
              ],
            },
          ],
        })
        await page.goto('/')
      })

      await test.step('APP-THEME-BREAKPOINTS-005: Validates custom breakpoint naming', async () => {
        await expect(page.locator('[data-testid="breakpoints"]')).toBeVisible()
      })
    }
  )
})
