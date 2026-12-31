/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Component Props and Responsive Overrides
 *
 * Source: src/domain/models/app/pages/common/, src/domain/models/app/pages/components/responsive.ts
 *
 * Consolidates:
 * - component-props.spec.ts       (10 specs: APP-PAGES-PROPS-001..010)
 * - responsive-overrides.spec.ts  (10 specs: APP-PAGES-RESPONSIVE-001..010)
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (20 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

test.describe('US-PAGES-COMMON-SCHEMAS-COMPONENT-CONFIGURATION: Component Props and Responsive Overrides', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec) - Component Props (10)
  // ============================================================================

  test(
    'APP-PAGES-PROPS-001: should accept string property',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: props with string value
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
                props: { className: 'text-center mb-4' },
                children: ['Content'],
              },
            ],
          },
        ],
      })

      // WHEN: className is 'text-center mb-4'
      await page.goto('/')

      // THEN: it should accept string property
      await expect(page.locator('div.text-center')).toBeVisible()
      await expect(page.locator('div.mb-4')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-PROPS-002: should accept numeric property',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: props with number value
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [{ type: 'container', props: { size: 16 }, children: ['Content'] }],
          },
        ],
      })

      // WHEN: size is 16
      await page.goto('/')

      // THEN: it should accept numeric property
      await expect(page.locator('div[data-size="16"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-PROPS-003: should accept boolean property',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: props with boolean value
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [{ type: 'button', props: { enabled: true }, children: ['Click'] }],
          },
        ],
      })

      // WHEN: enabled is true
      await page.goto('/')

      // THEN: it should accept boolean property
      await expect(page.locator('button[data-enabled="true"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-PROPS-004: should accept nested object property',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: props with object value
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
                props: { style: { padding: '1rem', margin: '2rem' } },
                children: ['Content'],
              },
            ],
          },
        ],
      })

      // WHEN: style is { padding: '1rem', margin: '2rem' }
      await page.goto('/')

      // THEN: it should accept nested object property
      const div = page.locator('div').first()
      await expect(div).toHaveCSS('padding', '16px')
      await expect(div).toHaveCSS('margin', '32px')
    }
  )

  test(
    'APP-PAGES-PROPS-005: should accept array property',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: props with array value
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [
              { type: 'container', props: { items: ['one', 'two', 'three'] }, children: ['List'] },
            ],
          },
        ],
      })

      // WHEN: items is ['one', 'two', 'three']
      await page.goto('/')

      // THEN: it should accept array property
      const dataItems = await page.locator('div').first().getAttribute('data-items')
      expect(JSON.parse(dataItems!)).toEqual(['one', 'two', 'three'])
    }
  )

  test(
    'APP-PAGES-PROPS-006: should accept string with $variable syntax',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: props with variable reference
      await startServerWithSchema({
        name: 'test-app',
        components: [
          {
            name: 'welcome',
            type: 'container',
            props: { text: 'Welcome to $siteName' },
            children: [],
          },
        ],
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [{ component: 'welcome', vars: { siteName: 'My Site' } }],
          },
        ],
      })

      // WHEN: text is 'Welcome to $siteName'
      await page.goto('/')

      // THEN: it should accept string with $variable syntax
      await expect(page.locator('div[data-text="Welcome to My Site"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-PROPS-007: should support mixed property types',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: props with multiple properties of different types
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
                props: { className: 'container', size: 24, enabled: true },
                children: ['Mixed'],
              },
            ],
          },
        ],
      })

      // WHEN: object has className (string), size (number), enabled (boolean)
      await page.goto('/')

      // THEN: it should support mixed property types
      const div = page.locator('div.container')
      await expect(div).toHaveClass(/container/)
      await expect(div).toHaveAttribute('data-size', '24')
      await expect(div).toHaveAttribute('data-enabled', 'true')
    }
  )

  test(
    'APP-PAGES-PROPS-008: should validate camelCase naming convention',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: props with camelCase property names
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
                props: { maxWidth: '1200px', minHeight: '400px', backgroundColor: '#f0f0f0' },
                children: ['Styled'],
              },
            ],
          },
        ],
      })

      // WHEN: properties are maxWidth, minHeight, backgroundColor
      await page.goto('/')

      // THEN: it should validate camelCase naming convention
      const div = page.locator('div').first()
      await expect(div).toHaveCSS('max-width', '1200px')
      await expect(div).toHaveCSS('min-height', '400px')
      await expect(div).toHaveCSS('background-color', 'rgb(240, 240, 240)')
    }
  )

  test(
    'APP-PAGES-PROPS-009: should support multiple variable references across properties',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: props object referencing theme tokens
      await startServerWithSchema({
        name: 'test-app',
        components: [
          {
            name: 'greeting',
            type: 'container',
            props: { color: '$primaryColor', text: 'Hello $userName' },
            children: [],
          },
        ],
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [
              { component: 'greeting', vars: { primaryColor: 'blue', userName: 'John' } },
            ],
          },
        ],
      })

      // WHEN: color is '$primaryColor' and text is 'Hello $userName'
      await page.goto('/')

      // THEN: it should support multiple variable references across properties
      const div = page.locator('div[data-testid="component-greeting"]')
      await expect(div).toHaveAttribute('data-color', 'blue')
      await expect(div).toHaveAttribute('data-text', 'Hello John')
    }
  )

  test(
    'APP-PAGES-PROPS-010: should accept empty object for components without props',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: empty props object
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [{ type: 'container', props: {}, children: ['No Props'] }],
          },
        ],
      })

      // WHEN: no properties are provided
      await page.goto('/')

      // THEN: it should accept empty object for components without props
      await expect(page.locator('[data-component-type="container"]')).toContainText('No Props')
    }
  )

  // ============================================================================
  // SPECIFICATION TESTS (@spec) - Responsive Overrides (10)
  // ============================================================================

  test(
    'APP-PAGES-RESPONSIVE-001: should apply mobile className and styles',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a heading with mobile-specific props
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'text',
                element: 'h1',
                responsive: {
                  mobile: {
                    props: {
                      className: 'text-2xl text-center',
                    },
                  },
                },
              },
            ],
          },
        ],
      })

      // WHEN: viewed on mobile device
      await page.setViewportSize({ width: 375, height: 667 })
      await page.goto('/')

      // THEN: it should apply mobile className and styles
      const heading = page.locator('h1')
      await expect(heading).toHaveClass(/text-2xl/)
      await expect(heading).toHaveClass(/text-center/)
    }
  )

  test(
    'APP-PAGES-RESPONSIVE-002: content should update to match each breakpoint',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a heading with different content per breakpoint (mobile, md, lg)
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'text',
                element: 'h1',
                content: 'Default Content',
                responsive: {
                  mobile: {
                    content: 'Mobile!',
                  },
                  md: {
                    content: 'Tablet Welcome',
                  },
                  lg: {
                    content: 'Desktop Welcome',
                  },
                },
              },
            ],
          },
        ],
      })

      // WHEN: viewport changes from mobile to tablet to desktop
      await page.setViewportSize({ width: 375, height: 667 })
      await page.goto('/')
      // THEN: assertion
      await expect(page.locator('h1')).toHaveText('Mobile!', { useInnerText: true })

      await page.setViewportSize({ width: 768, height: 1024 })
      // THEN: assertion
      await expect(page.locator('h1')).toHaveText('Tablet Welcome', { useInnerText: true })

      await page.setViewportSize({ width: 1024, height: 768 })

      // THEN: content should update to match each breakpoint
      await expect(page.locator('h1')).toHaveText('Desktop Welcome', { useInnerText: true })
    }
  )

  test(
    'APP-PAGES-RESPONSIVE-003: component should be hidden on mobile and shown on large screens',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with visible false on mobile, visible true on lg
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'text',
                props: { 'data-testid': 'text' },
                content: 'Desktop Only Content',
                responsive: {
                  mobile: {
                    visible: false,
                  },
                  lg: {
                    visible: true,
                  },
                },
              },
            ],
          },
        ],
      })

      // WHEN: viewport changes from mobile to desktop
      await page.setViewportSize({ width: 375, height: 667 })
      await page.goto('/')
      // THEN: assertion
      await expect(page.locator('[data-testid="text"]')).toBeHidden()

      await page.setViewportSize({ width: 1024, height: 768 })

      // THEN: component should be shown on large screens
      await expect(page.locator('[data-testid="text"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-RESPONSIVE-004: should render different child components based on breakpoint',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with different children at mobile vs desktop
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'container',
                responsive: {
                  mobile: {
                    children: [
                      {
                        type: 'button',
                        content: 'Mobile Button',
                      },
                    ],
                  },
                  lg: {
                    children: [
                      {
                        type: 'button',
                        content: 'Desktop Button 1',
                      },
                      {
                        type: 'button',
                        content: 'Desktop Button 2',
                      },
                    ],
                  },
                },
              },
            ],
          },
        ],
      })

      // WHEN: viewport changes
      await page.setViewportSize({ width: 375, height: 667 })
      await page.goto('/')

      // Count only visible buttons using Playwright's built-in visibility detection
      // CSS-based responsive rendering uses display:none for hidden elements
      const visibleMobileButtons = page.locator('button').filter({ visible: true })
      // THEN: assertion
      await expect(visibleMobileButtons).toHaveCount(1)
      await expect(page.locator('button').first()).toHaveText('Mobile Button')

      await page.setViewportSize({ width: 1024, height: 768 })

      // THEN: it should render different child components
      const visibleDesktopButtons = page.locator('button').filter({ visible: true })
      // THEN: assertion
      await expect(visibleDesktopButtons).toHaveCount(2)
      const allDesktopButtons = await page.locator('button').all()
      const visibleDesktopTexts = await Promise.all(
        allDesktopButtons.map(async (btn) => {
          const isVisible = await btn.isVisible()
          if (isVisible) return await btn.textContent()
          return null
        })
      )
      const filteredTexts = visibleDesktopTexts.filter((t) => t !== null)
      // THEN: assertion
      expect(filteredTexts[0]).toBe('Desktop Button 1')
      expect(filteredTexts[1]).toBe('Desktop Button 2')
    }
  )

  test(
    'APP-PAGES-RESPONSIVE-005: should apply sm-specific props',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with props overrides at sm breakpoint
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'text',
                content: 'Text content',
                props: {
                  'data-testid': 'text',
                  className: 'text-base',
                },
                responsive: {
                  sm: {
                    props: {
                      className: 'text-lg font-semibold',
                    },
                  },
                },
              },
            ],
          },
        ],
      })

      // WHEN: viewport reaches 640px (sm)
      await page.setViewportSize({ width: 375, height: 667 })
      await page.goto('/')
      // THEN: assertion
      await expect(page.locator('[data-testid="text"]')).toHaveClass(/text-base/)

      await page.setViewportSize({ width: 640, height: 480 })

      // THEN: it should apply sm-specific props
      await expect(page.locator('[data-testid="text"]')).toHaveClass(/text-lg/)
      await expect(page.locator('[data-testid="text"]')).toHaveClass(/font-semibold/)
    }
  )

  test(
    'APP-PAGES-RESPONSIVE-006: should apply md-specific props',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with props overrides at md breakpoint
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'container',
                props: {
                  className: 'p-4',
                },
                responsive: {
                  md: {
                    props: {
                      className: 'p-8 max-w-4xl',
                    },
                  },
                },
              },
            ],
          },
        ],
      })

      // WHEN: viewport reaches 768px (md)
      await page.setViewportSize({ width: 375, height: 667 })
      await page.goto('/')
      // THEN: assertion
      await expect(page.locator('[data-testid="container"]')).toHaveClass(/p-4/)

      await page.setViewportSize({ width: 768, height: 1024 })

      // THEN: it should apply md-specific props
      await expect(page.locator('[data-testid="container"]')).toHaveClass(/p-8/)
      await expect(page.locator('[data-testid="container"]')).toHaveClass(/max-w-4xl/)
    }
  )

  test(
    'APP-PAGES-RESPONSIVE-007: should apply xl/2xl-specific props for very wide screens',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with props overrides at xl and 2xl breakpoints
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'container',
                props: {
                  className: 'max-w-md',
                },
                responsive: {
                  xl: {
                    props: {
                      className: 'max-w-6xl px-8',
                    },
                  },
                  '2xl': {
                    props: {
                      className: 'max-w-7xl px-12',
                    },
                  },
                },
              },
            ],
          },
        ],
      })

      // WHEN: viewport reaches extra large sizes
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/')
      // THEN: assertion
      await expect(page.locator('[data-testid="container"]')).toHaveClass(/max-w-6xl/)
      await expect(page.locator('[data-testid="container"]')).toHaveClass(/px-8/)

      await page.setViewportSize({ width: 1536, height: 864 })

      // THEN: it should apply 2xl-specific props
      await expect(page.locator('[data-testid="container"]')).toHaveClass(/max-w-7xl/)
      await expect(page.locator('[data-testid="container"]')).toHaveClass(/px-12/)
    }
  )

  test(
    'APP-PAGES-RESPONSIVE-008: each breakpoint should override the previous, creating progressive enhancement',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a component with mobile-first progression (mobile → sm → md → lg)
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'text',
                element: 'h1',
                content: 'Responsive Heading',
                responsive: {
                  mobile: {
                    props: { className: 'text-xl' },
                  },
                  sm: {
                    props: { className: 'text-2xl' },
                  },
                  md: {
                    props: { className: 'text-3xl' },
                  },
                  lg: {
                    props: { className: 'text-4xl' },
                  },
                },
              },
            ],
          },
        ],
      })

      // WHEN: viewport expands from mobile to desktop
      await page.setViewportSize({ width: 375, height: 667 })
      await page.goto('/')
      // THEN: assertion
      await expect(page.locator('h1')).toHaveClass(/text-xl/)

      await page.setViewportSize({ width: 640, height: 480 })
      // THEN: assertion
      await expect(page.locator('h1')).toHaveClass(/text-2xl/)

      await page.setViewportSize({ width: 768, height: 1024 })
      // THEN: assertion
      await expect(page.locator('h1')).toHaveClass(/text-3xl/)

      await page.setViewportSize({ width: 1024, height: 768 })

      // THEN: each breakpoint overrides the previous
      await expect(page.locator('h1')).toHaveClass(/text-4xl/)
    }
  )

  test(
    'APP-PAGES-RESPONSIVE-009: all three override types should apply simultaneously at each breakpoint',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a button with props, content, and visible all configured per breakpoint
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'button',
                content: 'Default Button',
                props: {
                  className: 'btn-default',
                },
                responsive: {
                  mobile: {
                    props: { className: 'btn-sm' },
                    content: 'Tap Me',
                    visible: true,
                  },
                  lg: {
                    props: { className: 'btn-lg' },
                    content: 'Click Me',
                    visible: true,
                  },
                },
              },
            ],
          },
        ],
      })

      // WHEN: viewport changes
      await page.setViewportSize({ width: 375, height: 667 })
      await page.goto('/')
      const button = page.locator('button')
      // THEN: assertion
      await expect(button).toBeVisible()
      await expect(button).toHaveClass(/btn-sm/)
      await expect(button).toHaveText('Tap Me', { useInnerText: true })

      await page.setViewportSize({ width: 1024, height: 768 })

      // THEN: all three override types should apply simultaneously
      await expect(button).toBeVisible()
      await expect(button).toHaveClass(/btn-lg/)
      await expect(button).toHaveText('Click Me', { useInnerText: true })
    }
  )

  test(
    'APP-PAGES-RESPONSIVE-010: mobile should show hamburger menu, desktop should show full navigation links',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a navigation menu with visible true on mobile, different children on desktop
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'navigation-menu',
                responsive: {
                  mobile: {
                    visible: true,
                    children: [
                      {
                        type: 'button',
                        content: '☰',
                        props: { 'aria-label': 'Open menu' },
                      },
                    ],
                  },
                  lg: {
                    visible: true,
                    children: [
                      {
                        type: 'link',
                        content: 'Home',
                        props: { href: '/' },
                      },
                      {
                        type: 'link',
                        content: 'About',
                        props: { href: '/about' },
                      },
                      {
                        type: 'link',
                        content: 'Contact',
                        props: { href: '/contact' },
                      },
                    ],
                  },
                },
              },
            ],
          },
        ],
      })

      // WHEN: switching between mobile and desktop views
      await page.setViewportSize({ width: 375, height: 667 })
      await page.goto('/')
      // THEN: assertion
      await expect(page.locator('nav button')).toBeVisible()
      await expect(page.locator('nav button')).toHaveText('☰')

      await page.setViewportSize({ width: 1024, height: 768 })

      // THEN: desktop should show full navigation links
      await expect(page.locator('nav a')).toHaveCount(3)
      await expect(page.locator('nav a').first()).toHaveText('Home')
      await expect(page.locator('nav a').nth(1)).toHaveText('About')
      await expect(page.locator('nav a').last()).toHaveText('Contact')
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE hand-written test covering all 20 @spec scenarios.
  //
  // Hand-written because the source @spec tests use non-trivially-compatible schemas (props vs
  // responsive; conflicting selectors like `div.first()` and `button` on different layouts). We use
  // multiple server restarts with resetPublicSchema() between groups so prior step state never
  // bleeds into the next. Precedent: the regression of authentication/email-password-auth.
  // ============================================================================

  test(
    'APP-PAGES-COMMON-SCHEMAS-COMPONENT-CONFIGURATION-REGRESSION: user can complete full component-configuration workflow',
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

      // =======================================================================
      // GROUP A: PROPS — superset page covering 001, 002, 003, 005, 006, 007, 009, 010
      // (004 and 008 each need page.locator('div').first() with conflicting CSS,
      // so they get their own servers later.)
      // =======================================================================
      await test.step('Setup: Restart server with combined props page', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'welcome',
              type: 'container',
              props: { text: 'Welcome to $siteName' },
              children: [],
            },
            {
              name: 'greeting',
              type: 'container',
              props: { color: '$primaryColor', text: 'Hello $userName' },
              children: [],
            },
          ],
          pages: [
            {
              name: 'Test',
              path: '/',
              meta: { lang: 'en-US', title: 'Test' },
              components: [
                // 001: string property
                {
                  type: 'container',
                  props: { className: 'text-center mb-4' },
                  children: ['Content'],
                },
                // 002: numeric property
                { type: 'container', props: { size: 16 }, children: ['Content'] },
                // 003: boolean property
                { type: 'button', props: { enabled: true }, children: ['Click'] },
                // 005: array property
                {
                  type: 'container',
                  props: { items: ['one', 'two', 'three'] },
                  children: ['List'],
                },
                // 006: $variable syntax
                { component: 'welcome', vars: { siteName: 'My Site' } },
                // 007: mixed property types
                {
                  type: 'container',
                  props: { className: 'container', size: 24, enabled: true },
                  children: ['Mixed'],
                },
                // 009: multiple variable references
                { component: 'greeting', vars: { primaryColor: 'blue', userName: 'John' } },
                // 010: empty props
                { type: 'container', props: {}, children: ['No Props'] },
              ],
            },
          ],
        })
        await page.goto('/')
      })

      await test.step('APP-PAGES-PROPS-001: Accept string property', async () => {
        await expect(page.locator('div.text-center')).toBeVisible()
        await expect(page.locator('div.mb-4')).toBeVisible()
      })

      await test.step('APP-PAGES-PROPS-002: Accept numeric property', async () => {
        await expect(page.locator('div[data-size="16"]')).toBeVisible()
      })

      await test.step('APP-PAGES-PROPS-003: Accept boolean property', async () => {
        await expect(page.locator('button[data-enabled="true"]')).toBeVisible()
      })

      await test.step('APP-PAGES-PROPS-005: Accept array property', async () => {
        const dataItems = await page.locator('div[data-items]').getAttribute('data-items')
        expect(JSON.parse(dataItems!)).toEqual(['one', 'two', 'three'])
      })

      await test.step('APP-PAGES-PROPS-006: Accept string with $variable syntax', async () => {
        await expect(page.locator('div[data-text="Welcome to My Site"]')).toBeVisible()
      })

      await test.step('APP-PAGES-PROPS-007: Support mixed property types', async () => {
        const div = page.locator('div.container')
        await expect(div).toHaveClass(/container/)
        await expect(div).toHaveAttribute('data-size', '24')
        await expect(div).toHaveAttribute('data-enabled', 'true')
      })

      await test.step('APP-PAGES-PROPS-009: Support multiple variable references', async () => {
        const div = page.locator('div[data-testid="component-greeting"]')
        await expect(div).toHaveAttribute('data-color', 'blue')
        await expect(div).toHaveAttribute('data-text', 'Hello John')
      })

      await test.step('APP-PAGES-PROPS-010: Accept empty object for no props', async () => {
        await expect(page.locator('div').filter({ hasText: 'No Props' })).toBeVisible()
      })

      await test.step('APP-PAGES-PROPS-004: Accept nested object property', async () => {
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
                  props: { style: { padding: '1rem', margin: '2rem' } },
                  children: ['Content'],
                },
              ],
            },
          ],
        })
        await page.goto('/')
        const div = page.locator('div').first()
        await expect(div).toHaveCSS('padding', '16px')
        await expect(div).toHaveCSS('margin', '32px')
      })

      await test.step('APP-PAGES-PROPS-008: Validate camelCase naming convention', async () => {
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
                  props: { maxWidth: '1200px', minHeight: '400px', backgroundColor: '#f0f0f0' },
                  children: ['Styled'],
                },
              ],
            },
          ],
        })
        await page.goto('/')
        const div = page.locator('div').first()
        await expect(div).toHaveCSS('max-width', '1200px')
        await expect(div).toHaveCSS('min-height', '400px')
        await expect(div).toHaveCSS('background-color', 'rgb(240, 240, 240)')
      })

      // =======================================================================
      // GROUP B: RESPONSIVE — heading-based tests (001, 002, 008)
      // =======================================================================
      await test.step('Setup: Restart server with heading-based responsive page', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'home',
              path: '/',
              components: [
                // For 001
                {
                  type: 'text',
                  props: { 'data-testid': 'heading-001' },
                  responsive: {
                    mobile: { props: { className: 'text-2xl text-center' } },
                  },
                },
                // For 002
                {
                  type: 'text',
                  props: { 'data-testid': 'heading-002' },
                  content: 'Default Content',
                  responsive: {
                    mobile: { content: 'Mobile!' },
                    md: { content: 'Tablet Welcome' },
                    lg: { content: 'Desktop Welcome' },
                  },
                },
                // For 008
                {
                  type: 'text',
                  props: { 'data-testid': 'heading-008' },
                  content: 'Responsive Heading',
                  responsive: {
                    mobile: { props: { className: 'text-xl' } },
                    sm: { props: { className: 'text-2xl' } },
                    md: { props: { className: 'text-3xl' } },
                    lg: { props: { className: 'text-4xl' } },
                  },
                },
              ],
            },
          ],
        })
      })

      await test.step('APP-PAGES-RESPONSIVE-001: Apply mobile className and styles', async () => {
        await page.setViewportSize({ width: 375, height: 667 })
        await page.goto('/')
        const heading = page.locator('[data-testid="heading-001"]')
        await expect(heading).toHaveClass(/text-2xl/)
        await expect(heading).toHaveClass(/text-center/)
      })

      await test.step('APP-PAGES-RESPONSIVE-002: Content updates to match breakpoint', async () => {
        await page.setViewportSize({ width: 375, height: 667 })
        await expect(page.locator('[data-testid="heading-002"]')).toHaveText('Mobile!', {
          useInnerText: true,
        })
        await page.setViewportSize({ width: 768, height: 1024 })
        await expect(page.locator('[data-testid="heading-002"]')).toHaveText('Tablet Welcome', {
          useInnerText: true,
        })
        await page.setViewportSize({ width: 1024, height: 768 })
        await expect(page.locator('[data-testid="heading-002"]')).toHaveText('Desktop Welcome', {
          useInnerText: true,
        })
      })

      await test.step('APP-PAGES-RESPONSIVE-008: Progressive enhancement', async () => {
        await page.setViewportSize({ width: 375, height: 667 })
        await expect(page.locator('[data-testid="heading-008"]')).toHaveClass(/text-xl/)
        await page.setViewportSize({ width: 640, height: 480 })
        await expect(page.locator('[data-testid="heading-008"]')).toHaveClass(/text-2xl/)
        await page.setViewportSize({ width: 768, height: 1024 })
        await expect(page.locator('[data-testid="heading-008"]')).toHaveClass(/text-3xl/)
        await page.setViewportSize({ width: 1024, height: 768 })
        await expect(page.locator('[data-testid="heading-008"]')).toHaveClass(/text-4xl/)
      })

      // =======================================================================
      // GROUP C: RESPONSIVE — text tests (003, 005)
      // =======================================================================
      await test.step('Setup: Restart server with text-based responsive page', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'home',
              path: '/',
              components: [
                {
                  type: 'text',
                  props: { 'data-testid': 'text-003' },
                  content: 'Desktop Only Content',
                  responsive: {
                    mobile: { visible: false },
                    lg: { visible: true },
                  },
                },
                {
                  type: 'text',
                  content: 'Text content',
                  props: { 'data-testid': 'text-005', className: 'text-base' },
                  responsive: {
                    sm: { props: { className: 'text-lg font-semibold' } },
                  },
                },
              ],
            },
          ],
        })
      })

      await test.step('APP-PAGES-RESPONSIVE-003: Component hidden on mobile, shown on large', async () => {
        await page.setViewportSize({ width: 375, height: 667 })
        await page.goto('/')
        await expect(page.locator('[data-testid="text-003"]')).toBeHidden()
        await page.setViewportSize({ width: 1024, height: 768 })
        await expect(page.locator('[data-testid="text-003"]')).toBeVisible()
      })

      await test.step('APP-PAGES-RESPONSIVE-005: Apply sm-specific props', async () => {
        await page.setViewportSize({ width: 375, height: 667 })
        await expect(page.locator('[data-testid="text-005"]')).toHaveClass(/text-base/)
        await page.setViewportSize({ width: 640, height: 480 })
        await expect(page.locator('[data-testid="text-005"]')).toHaveClass(/text-lg/)
      })

      // =======================================================================
      // GROUP D: RESPONSIVE — container tests (006, 007)
      // =======================================================================
      await test.step('Setup: Restart server with container-based responsive page', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'home',
              path: '/',
              components: [
                {
                  type: 'container',
                  props: { 'data-testid': 'container-006', className: 'p-4' },
                  responsive: {
                    md: { props: { className: 'p-8 max-w-4xl' } },
                  },
                },
                {
                  type: 'container',
                  props: { 'data-testid': 'container-007', className: 'max-w-md' },
                  responsive: {
                    xl: { props: { className: 'max-w-6xl px-8' } },
                    '2xl': { props: { className: 'max-w-7xl px-12' } },
                  },
                },
              ],
            },
          ],
        })
      })

      await test.step('APP-PAGES-RESPONSIVE-006: Apply md-specific props', async () => {
        await page.setViewportSize({ width: 375, height: 667 })
        await page.goto('/')
        await expect(page.locator('[data-testid="container-006"]')).toHaveClass(/p-4/)
        await page.setViewportSize({ width: 768, height: 1024 })
        await expect(page.locator('[data-testid="container-006"]')).toHaveClass(/p-8/)
      })

      await test.step('APP-PAGES-RESPONSIVE-007: Apply xl/2xl-specific props', async () => {
        await page.setViewportSize({ width: 1280, height: 800 })
        await expect(page.locator('[data-testid="container-007"]')).toHaveClass(/max-w-6xl/)
        await page.setViewportSize({ width: 1536, height: 864 })
        await expect(page.locator('[data-testid="container-007"]')).toHaveClass(/max-w-7xl/)
      })

      // =======================================================================
      // GROUP E: RESPONSIVE — isolated interactive tests (004, 009, 010)
      // Each needs its own server because button counts / nav structure
      // conflict if combined on a single page.
      // =======================================================================
      await test.step('APP-PAGES-RESPONSIVE-004: Render different children by breakpoint', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'home',
              path: '/',
              components: [
                {
                  type: 'container',
                  responsive: {
                    mobile: {
                      children: [{ type: 'button', content: 'Mobile Button' }],
                    },
                    lg: {
                      children: [
                        { type: 'button', content: 'Desktop Button 1' },
                        { type: 'button', content: 'Desktop Button 2' },
                      ],
                    },
                  },
                },
              ],
            },
          ],
        })
        await page.setViewportSize({ width: 375, height: 667 })
        await page.goto('/')
        const visibleMobileButtons = page.locator('button').filter({ visible: true })
        await expect(visibleMobileButtons).toHaveCount(1)
        await page.setViewportSize({ width: 1024, height: 768 })
        const visibleDesktopButtons = page.locator('button').filter({ visible: true })
        await expect(visibleDesktopButtons).toHaveCount(2)
      })

      await test.step('APP-PAGES-RESPONSIVE-009: All three override types apply', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'home',
              path: '/',
              components: [
                {
                  type: 'button',
                  content: 'Default Button',
                  props: { className: 'btn-default' },
                  responsive: {
                    mobile: {
                      props: { className: 'btn-sm' },
                      content: 'Tap Me',
                      visible: true,
                    },
                    lg: {
                      props: { className: 'btn-lg' },
                      content: 'Click Me',
                      visible: true,
                    },
                  },
                },
              ],
            },
          ],
        })
        await page.setViewportSize({ width: 375, height: 667 })
        await page.goto('/')
        const button = page.locator('button')
        await expect(button).toBeVisible()
        await expect(button).toHaveClass(/btn-sm/)
        await expect(button).toHaveText('Tap Me', { useInnerText: true })
        await page.setViewportSize({ width: 1024, height: 768 })
        await expect(button).toHaveClass(/btn-lg/)
        await expect(button).toHaveText('Click Me', { useInnerText: true })
      })

      await test.step('APP-PAGES-RESPONSIVE-010: Navigation adapts to viewport', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'home',
              path: '/',
              components: [
                {
                  type: 'navigation-menu',
                  responsive: {
                    mobile: {
                      visible: true,
                      children: [
                        { type: 'button', content: '☰', props: { 'aria-label': 'Open menu' } },
                      ],
                    },
                    lg: {
                      visible: true,
                      children: [
                        { type: 'link', content: 'Home', props: { href: '/' } },
                        { type: 'link', content: 'About', props: { href: '/about' } },
                        { type: 'link', content: 'Contact', props: { href: '/contact' } },
                      ],
                    },
                  },
                },
              ],
            },
          ],
        })
        await page.setViewportSize({ width: 375, height: 667 })
        await page.goto('/')
        await expect(page.locator('nav button')).toBeVisible()
        await expect(page.locator('nav button')).toHaveText('☰')
        await page.setViewportSize({ width: 1024, height: 768 })
        await expect(page.locator('nav a')).toHaveCount(3)
      })
    }
  )
})
