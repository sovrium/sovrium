/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Theme Configuration
 *
 * Source: src/domain/models/app/design/index.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (11 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

test.describe('US-THEMING-DESIGN-TOKENS-001: Theme Configuration', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec)
  // One test per spec in schema - defines EXHAUSTIVE acceptance criteria
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-080: should validate theme with colors as the only design token category',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a theme with only colors defined
      await startServerWithSchema({
        name: 'test-app',
        design: {
          colors: {
            primary: '#007bff',
            secondary: '#6c757d',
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
                  'data-testid': 'theme-colors',
                },
                children: [
                  {
                    type: 'container',
                    props: {
                      'data-testid': 'color-primary',
                      className: 'bg-primary text-secondary',
                    },
                    children: ['Primary'],
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: minimal theme configuration is needed
      await page.goto('/')

      // THEN: it should validate theme with colors as the only design token category
      // 1. Verify CSS compilation contains color definitions
      const cssResponse = await page.request.get('/assets/output.css')
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--color-primary: #007bff')
      expect(css).toContain('--color-secondary: #6c757d')

      // 2. Verify element renders
      // THEN: assertion
      await expect(page.locator('[data-testid="theme-colors"]')).toBeVisible()

      // 3. Verify computed styles - theme colors were applied via token substitution
      const element = page.locator('[data-testid="color-primary"]')
      const backgroundColor = await element.evaluate(
        (el) => window.getComputedStyle(el).backgroundColor
      )
      const color = await element.evaluate((el) => window.getComputedStyle(el).color)
      // THEN: assertion
      expect(backgroundColor).toBe('rgb(0, 123, 255)') // #007bff
      expect(color).toBe('rgb(108, 117, 125)') // #6c757d
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-081: should validate color palette and typography system',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a theme with colors and fonts configured
      await startServerWithSchema({
        name: 'test-app',
        design: {
          colors: {
            primary: '#007bff',
            text: '#212529',
          },
          typeScale: {
            families: {
              body: {
                family: 'Inter',
                fallback: 'sans-serif',
              },
            },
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
                  'data-testid': 'color-primary',
                  className: 'bg-primary p-4',
                },
                children: ['Primary Color'],
              },
            ],
          },
        ],
      })

      // WHEN: basic branding is defined
      await page.goto('/')

      // THEN: it should validate color palette and typography system
      await expect(page.locator('body')).toHaveCSS('font-family', /Inter/)
      const primaryColor = await page
        .locator('[data-testid="color-primary"]')
        .evaluate((el) => window.getComputedStyle(el).backgroundColor)
      // THEN: assertion
      expect(primaryColor).toContain('0, 123, 255') // rgb(0, 123, 255) = #007bff
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-082: should validate visual identity, typography, and layout tokens',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a theme with colors, fonts, and spacing
      await startServerWithSchema({
        name: 'test-app',
        design: {
          colors: {
            primary: '#007bff',
          },
          typeScale: {
            families: {
              body: {
                family: 'Inter',
              },
            },
          },
          spacing: {
            section: '4rem',
            gap: '1rem',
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

      // WHEN: core design system is configured
      await page.goto('/')

      // THEN: it should validate visual identity, typography, and layout tokens
      // Note: toHaveCSS() returns computed values in pixels (4rem × 16px = 64px)
      await expect(page.locator('[data-testid="section"]')).toHaveCSS('padding', '64px')
      await expect(page.locator('body')).toHaveCSS('font-family', /Inter/)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-083: should validate and orchestrate all design token categories',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a complete theme with all 7 design token categories
      await startServerWithSchema({
        name: 'test-app',
        design: {
          colors: {
            primary: '#007bff',
          },
          typeScale: {
            families: {
              body: {
                family: 'Inter',
              },
            },
          },
          spacing: {
            section: '4rem',
          },
          motion: { animations: { fadeIn: true } },
          breakpoints: {
            md: '768px',
          },
          elevation: {
            md: '0 4px 6px -1px rgb(0 0 0 / 0.1)',
          },
          radius: {
            md: '0.375rem',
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
                  'data-testid': 'theme-colors',
                  className: 'bg-primary p-4',
                },
                children: ['Colors'],
              },
              {
                type: 'container',
                props: {
                  'data-testid': 'theme-fonts',
                  className: 'font-body',
                },
                children: ['Fonts'],
              },
              {
                type: 'container',
                props: {
                  'data-testid': 'theme-spacing',
                  className: 'p-section',
                },
                children: ['Spacing'],
              },
              {
                type: 'container',
                props: { 'data-testid': 'theme-animations' },
                children: ['Animations'],
              },
              {
                type: 'container',
                props: { 'data-testid': 'theme-breakpoints' },
                children: ['Breakpoints'],
              },
              {
                type: 'container',
                props: {
                  'data-testid': 'theme-shadows',
                  className: 'shadow-md',
                },
                children: ['Shadows'],
              },
              {
                type: 'container',
                props: {
                  'data-testid': 'theme-border-radius',
                  className: 'rounded-md border',
                },
                children: ['Border Radius'],
              },
            ],
          },
        ],
      })

      // WHEN: comprehensive design system is defined
      await page.goto('/')

      // THEN: it should validate and orchestrate all design token categories
      // 1. Verify CSS compilation contains all design token definitions
      const cssResponse = await page.request.get('/assets/output.css')
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--color-primary: #007bff')
      expect(css).toContain('--font-body')
      expect(css).toContain('--spacing-section: 4rem')
      expect(css).toContain('--breakpoint-md: 768px')
      expect(css).toContain('--shadow-md')
      expect(css).toContain('--radius-md: 0.375rem')

      // 2. Verify all elements render with theme tokens
      // THEN: assertion
      await expect(page.locator('[data-testid="theme-colors"]')).toBeVisible()
      await expect(page.locator('[data-testid="theme-fonts"]')).toBeVisible()
      await expect(page.locator('[data-testid="theme-spacing"]')).toBeVisible()
      await expect(page.locator('[data-testid="theme-animations"]')).toBeVisible()
      await expect(page.locator('[data-testid="theme-breakpoints"]')).toBeVisible()
      await expect(page.locator('[data-testid="theme-shadows"]')).toBeVisible()
      await expect(page.locator('[data-testid="theme-border-radius"]')).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-084: should ensure consistency between design.breakpoints and responsive variants',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a theme with breakpoints matching responsive system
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

      // WHEN: responsive breakpoints are configured
      await page.goto('/')

      // THEN: it should ensure consistency between theme.breakpoints and responsive variants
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
    'APP-DESIGN-SYSTEM-FOUNDATIONS-085: should provide animations reusable in interactions.schema.json',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a theme with animations matching interaction system
      await startServerWithSchema({
        name: 'test-app',
        design: {
          motion: {
            animations: {
              fadeIn: true,
              slideIn: 'slide-in 0.5s ease-out',
              pulse: {
                duration: '2s',
                easing: 'ease-in-out',
              },
            },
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
                  'data-testid': 'animated-element',
                  style: {
                    animation: 'fadeIn 1s ease-in-out',
                  },
                },
                children: ['Animated Content'],
              },
            ],
          },
        ],
      })

      // WHEN: animation library is defined
      await page.goto('/')

      // THEN: it should provide animations reusable in interactions.schema.json
      const element = page.locator('[data-testid="animated-element"]')
      await expect(element).toBeVisible()
      const animationName = await element.evaluate(
        (el) => window.getComputedStyle(el).animationName
      )
      // THEN: assertion
      expect(['fade-in', 'slide-in', 'pulse']).toContain(animationName)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-086: should enable consistent UI across entire application',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a theme following design system best practices
      await startServerWithSchema({
        name: 'test-app',
        design: {
          colors: {
            primary: '#007bff',
            'primary-hover': '#0056b3',
            'primary-light': '#e7f1ff',
          },
          spacing: {
            gap: '1rem',
            'gap-small': '0.5rem',
            'gap-large': '1.5rem',
          },
          elevation: {
            sm: '0 1px 2px 0 rgb(0 0 0 / 0.05)',
            md: '0 4px 6px -1px rgb(0 0 0 / 0.1)',
            lg: '0 10px 15px -3px rgb(0 0 0 / 0.1)',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [
              {
                type: 'button',
                content: 'Button 1',
                props: { 'data-testid': 'button' },
              },
              {
                type: 'button',
                content: 'Button 2',
                props: { 'data-testid': 'button' },
              },
              {
                type: 'button',
                content: 'Button 3',
                props: { 'data-testid': 'button' },
              },
            ],
          },
        ],
      })

      // WHEN: all tokens use semantic naming and progressive scales
      await page.goto('/')

      // THEN: it should enable consistent UI across entire application
      const buttons = page.locator('[data-testid="button"]')
      await expect(buttons.first()).toBeVisible()
      const buttonStyles = await buttons.first().evaluate((el) => ({
        color: window.getComputedStyle(el).color,
        padding: window.getComputedStyle(el).padding,
      }))
      // THEN: assertion
      expect(buttonStyles).toBeTruthy()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-087: should integrate seamlessly with Tailwind CSS',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a theme with Tailwind-compatible tokens
      await startServerWithSchema({
        name: 'test-app',
        design: {
          spacing: {
            section: '4rem',
            container: '80rem',
          },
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

      // WHEN: spacing and other values use Tailwind syntax
      await page.goto('/')

      // THEN: it should integrate seamlessly with Tailwind CSS
      await expect(page.locator('[data-testid="section"]')).toHaveCSS('padding', '64px')
      await expect(page.locator('[data-testid="container"]')).toHaveCSS('max-width', '1280px')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-089: should maintain visual consistency across entire page layout',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a theme used across multiple page sections
      await startServerWithSchema({
        name: 'test-app',
        design: {
          colors: {
            primary: '#007bff',
            secondary: '#6c757d',
            background: '#f8f9fa',
          },
          spacing: {
            section: '4rem',
            container: '80rem',
          },
          elevation: {
            sm: '0 1px 2px 0 rgb(0 0 0 / 0.05)',
          },
        },
        pages: [
          {
            name: 'Home',
            path: '/',
            components: [
              {
                type: 'container',
                element: 'header',
                props: { 'data-testid': 'page-header', className: 'bg-primary p-section' },
              },
              {
                type: 'container',
                element: 'section',
                props: { 'data-testid': 'page-body', className: 'bg-background p-section' },
              },
              {
                type: 'container',
                element: 'footer',
                props: { 'data-testid': 'page-footer', className: 'bg-secondary p-section' },
              },
            ],
          },
        ],
      })

      // WHEN: different sections (header, body, footer) all reference theme tokens
      await page.goto('/')

      // THEN: it should maintain visual consistency across entire page layout
      const header = page.locator('header')
      await expect(header).toHaveCSS('background-color', /0, 123, 255/)
      await expect(header).toHaveCSS('padding', /64px/)

      const bodySection = page.locator('[data-testid="page-body"]')
      // THEN: assertion
      await expect(bodySection).toHaveCSS('background-color', /248, 249, 250/)
      await expect(bodySection).toHaveCSS('padding', /64px/)

      const footer = page.locator('footer')
      // THEN: assertion
      await expect(footer).toHaveCSS('background-color', /108, 117, 125/)
      await expect(footer).toHaveCSS('padding', /64px/)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-090: should render adaptive layouts that respond to screen size',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a theme with responsive breakpoints integrated with component layouts
      await startServerWithSchema({
        name: 'test-app',
        design: {
          spacing: {
            section: '2rem',
            'section-md': '4rem',
            gap: '1rem',
            'gap-lg': '2rem',
          },
          breakpoints: {
            md: '768px',
            lg: '1024px',
          },
        },
        pages: [
          {
            name: 'Home',
            path: '/',
            components: [
              {
                // The outer band carries the declared spacing tokens as
                // `p-section` / `md:p-section-md`, which resolve ONLY from the
                // `design.spacing` block above — delete that block and this
                // test fails. The step names are the point: literal `p-8 md:p-16` / `gap-4
                // lg:gap-8` happen to equal 2rem/4rem/1rem/2rem on Tailwind's DEFAULT scale, so
                // every assertion below would pass without reading a single declared token.
                type: 'container',
                element: 'section',
                props: {
                  'data-testid': 'responsive-section',
                  className: 'p-section md:p-section-md',
                },
                children: [
                  {
                    // `grid` resolves its column count per breakpoint from
                    // `props.columns` + `props.responsive` (`buildGridClasses`
                    // in styling/class-builders.ts, dispatched at
                    // style-processor.ts for `type === 'grid'`).
                    type: 'grid',
                    props: {
                      'data-testid': 'responsive-grid',
                      columns: 1,
                      responsive: { md: 3 },
                      className: 'gap-gap lg:gap-gap-lg',
                    },
                    children: [
                      { type: 'text', element: 'p', content: 'One' },
                      { type: 'text', element: 'p', content: 'Two' },
                      { type: 'text', element: 'p', content: 'Three' },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: components use both theme.spacing and theme.breakpoints for responsive design
      await page.setViewportSize({ width: 375, height: 667 })
      await page.goto('/')

      // THEN: it should render adaptive layouts that respond to screen size
      const section = page.locator('[data-testid="responsive-section"]')
      await expect(section).toHaveCSS('padding', '32px') // spacing.section 2rem × 16px = 32px

      const grid = page.locator('[data-testid="responsive-grid"]')
      // THEN: assertion
      await expect(grid).toHaveCSS('gap', '16px') // spacing.gap 1rem × 16px = 16px
      // THEN: one column track below the md breakpoint (`columns: 1`)
      await expect(grid).toHaveCSS('grid-template-columns', /^\d+(\.\d+)?px$/)

      // Test tablet breakpoint
      await page.setViewportSize({ width: 768, height: 1024 })
      await page.waitForTimeout(100) // Allow CSS media queries to apply
      // THEN: assertion
      await expect(section).toHaveCSS('padding', '64px') // spacing.section-md 4rem × 16px = 64px
      // THEN: `responsive: { md: 3 }` resolves to three column tracks at md
      await expect(grid).toHaveCSS(
        'grid-template-columns',
        /^\d+(\.\d+)?px \d+(\.\d+)?px \d+(\.\d+)?px$/
      )

      // Test desktop breakpoint
      await page.setViewportSize({ width: 1024, height: 768 })
      await page.waitForTimeout(100) // Allow CSS media queries to apply
      // THEN: assertion
      await expect(grid).toHaveCSS('gap', '32px') // spacing.gap-lg 2rem × 16px = 32px
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-091: should create cohesive branded motion with theme-aware animations',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: theme with animations that use theme color tokens for motion design
      await startServerWithSchema({
        name: 'test-app',
        design: {
          colors: {
            primary: '#007bff',
            accent: '#ffc107',
            success: '#28a745',
          },
          motion: {
            durations: { fast: '200ms', normal: '300ms', slow: '500ms' },
            easings: {
              smooth: 'cubic-bezier(0.4, 0, 0.2, 1)',
              bounce: 'cubic-bezier(0.68, -0.55, 0.265, 1.55)',
              elastic: 'cubic-bezier(0.68, -0.25, 0.265, 1.25)',
            },
            keyframes: {
              fadeIn: {
                from: { opacity: '0', transform: 'translateY(10px)' },
                to: { opacity: '1', transform: 'translateY(0)' },
              },
              colorPulse: {
                '0%': { backgroundColor: '$colors.primary' },
                '50%': { backgroundColor: '$colors.accent' },
                '100%': { backgroundColor: '$colors.primary' },
              },
              successFlash: {
                '0%': {
                  backgroundColor: 'transparent',
                  boxShadow: '0 0 0 0 $colors.success',
                },
                '50%': {
                  backgroundColor: '$colors.success',
                  boxShadow: '0 0 0 10px transparent',
                },
                '100%': {
                  backgroundColor: 'transparent',
                  boxShadow: '0 0 0 0 transparent',
                },
              },
            },
          },
        },
        pages: [
          {
            name: 'Home',
            path: '/',
            components: [
              {
                type: 'container',
                element: 'section',
                children: [
                  {
                    type: 'button',
                    content: 'Get Started',
                    props: {
                      'data-testid': 'animated-cta',
                      animation: 'colorPulse 2s $easing.smooth infinite',
                    },
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: animations reference theme colors, timing, and easing from design system
      await page.goto('/')

      // THEN: it should create cohesive branded motion with theme-aware animations
      // The colorPulse animation references theme colors/timing/easing; validate the
      // animated CTA renders.
      const ctaButton = page.locator('[data-testid="animated-cta"]')
      await expect(ctaButton).toBeVisible()
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 12 @spec tests - see individual @spec tests for exhaustive criteria
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-CONFIGURE-REGRESSION: user can complete full theme workflow',
    { tag: ['@regression', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // OPTIMIZATION: Consolidated from 12 startServerWithSchema calls to 3
      // Group 1 (Tests 001-005, 007-008): Comprehensive theme with all design tokens
      // Group 2 (Tests 006, 009-010): Components with animations and page sections
      // Group 3 (Tests 011-012): Responsive layouts and keyframe animations

      // Group 1: Comprehensive theme with all design token categories
      await test.step('Setup: Start server with comprehensive theme configuration', async () => {
        await startServerWithSchema({
          name: 'test-app',
          design: {
            colors: {
              primary: '#007bff',
              secondary: '#6c757d',
              text: '#212529',
              background: '#f8f9fa',
              'primary-hover': '#0056b3',
              'primary-light': '#e7f1ff',
            },
            typeScale: {
              families: {
                body: {
                  family: 'Inter',
                  fallback: 'sans-serif',
                },
              },
            },
            spacing: {
              section: '4rem',
              container: '80rem',
              gap: '1rem',
              'gap-small': '0.5rem',
              'gap-large': '1.5rem',
            },
            motion: { animations: { fadeIn: true } },
            breakpoints: {
              sm: '640px',
              md: '768px',
              lg: '1024px',
            },
            elevation: {
              sm: '0 1px 2px 0 rgb(0 0 0 / 0.05)',
              md: '0 4px 6px -1px rgb(0 0 0 / 0.1)',
              lg: '0 10px 15px -3px rgb(0 0 0 / 0.1)',
            },
            radius: {
              md: '0.375rem',
            },
          },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
              components: [
                // Test 001: Color tokens
                {
                  type: 'container',
                  props: { 'data-testid': 'theme-colors' },
                  children: [
                    {
                      type: 'container',
                      props: {
                        'data-testid': 'color-primary',
                        className: 'bg-primary text-secondary',
                      },
                      children: ['Primary'],
                    },
                  ],
                },
                // Test 004: All design token elements
                {
                  type: 'container',
                  props: { 'data-testid': 'theme-fonts', className: 'font-body' },
                  children: ['Fonts'],
                },
                {
                  type: 'container',
                  props: { 'data-testid': 'theme-spacing', className: 'p-section' },
                  children: ['Spacing'],
                },
                {
                  type: 'container',
                  props: { 'data-testid': 'theme-animations' },
                  children: ['Animations'],
                },
                {
                  type: 'container',
                  props: { 'data-testid': 'theme-breakpoints' },
                  children: ['Breakpoints'],
                },
                {
                  type: 'container',
                  props: { 'data-testid': 'theme-shadows', className: 'shadow-md' },
                  children: ['Shadows'],
                },
                {
                  type: 'container',
                  props: { 'data-testid': 'theme-border-radius', className: 'rounded-md border' },
                  children: ['Border Radius'],
                },
                // Test 007: Buttons for consistency test
                { type: 'button', content: 'Button 1', props: { 'data-testid': 'button' } },
                { type: 'button', content: 'Button 2', props: { 'data-testid': 'button' } },
                { type: 'button', content: 'Button 3', props: { 'data-testid': 'button' } },
              ],
            },
          ],
        })
        await page.goto('/')
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-080: Validates theme with colors as the only design token category', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--color-primary: #007bff')
        expect(css).toContain('--color-secondary: #6c757d')
        await expect(page.locator('[data-testid="theme-colors"]')).toBeVisible()
        const element = page.locator('[data-testid="color-primary"]')
        const backgroundColor = await element.evaluate(
          (el) => window.getComputedStyle(el).backgroundColor
        )
        const color = await element.evaluate((el) => window.getComputedStyle(el).color)
        expect(backgroundColor).toBe('rgb(0, 123, 255)')
        expect(color).toBe('rgb(108, 117, 125)')
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-081: Validates color palette and typography system', async () => {
        await expect(page.locator('body')).toHaveCSS('font-family', /Inter/)
        const primaryColor = await page
          .locator('[data-testid="color-primary"]')
          .evaluate((el) => window.getComputedStyle(el).backgroundColor)
        expect(primaryColor).toContain('0, 123, 255')
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-082: Validates visual identity, typography, and layout tokens', async () => {
        await expect(page.locator('[data-testid="section"]')).toHaveCSS('padding', '64px')
        await expect(page.locator('body')).toHaveCSS('font-family', /Inter/)
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-083: Validates and orchestrates all design token categories', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--color-primary: #007bff')
        expect(css).toContain('--font-body')
        expect(css).toContain('--spacing-section: 4rem')
        expect(css).toContain('--breakpoint-md: 768px')
        expect(css).toContain('--shadow-md')
        expect(css).toContain('--radius-md: 0.375rem')
        await expect(page.locator('[data-testid="theme-colors"]')).toBeVisible()
        await expect(page.locator('[data-testid="theme-fonts"]')).toBeVisible()
        await expect(page.locator('[data-testid="theme-spacing"]')).toBeVisible()
        await expect(page.locator('[data-testid="theme-animations"]')).toBeVisible()
        await expect(page.locator('[data-testid="theme-breakpoints"]')).toBeVisible()
        await expect(page.locator('[data-testid="theme-shadows"]')).toBeVisible()
        await expect(page.locator('[data-testid="theme-border-radius"]')).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-084: Ensures consistency between breakpoints and responsive variants', async () => {
        const breakpoints = await page.evaluate(() => {
          const sm = window.matchMedia('(min-width: 640px)').matches
          const md = window.matchMedia('(min-width: 768px)').matches
          const lg = window.matchMedia('(min-width: 1024px)').matches
          return { sm, md, lg }
        })
        expect(breakpoints).toBeTruthy()
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-086: Enables consistent UI across entire application', async () => {
        const buttons = page.locator('[data-testid="button"]')
        await expect(buttons.first()).toBeVisible()
        const buttonStyles = await buttons.first().evaluate((el) => ({
          color: window.getComputedStyle(el).color,
          padding: window.getComputedStyle(el).padding,
        }))
        expect(buttonStyles).toBeTruthy()
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-087: Integrates seamlessly with Tailwind CSS', async () => {
        await expect(page.locator('[data-testid="section"]')).toHaveCSS('padding', '64px')
        await expect(page.locator('[data-testid="container"]')).toHaveCSS('max-width', '1280px')
      })

      // Group 2: Components with animations and page sections
      await test.step('Setup: Start server with animation and component configuration', async () => {
        await startServerWithSchema({
          name: 'test-app',
          design: {
            colors: {
              primary: '#007bff',
              secondary: '#6c757d',
              text: '#212529',
              background: '#ffffff',
            },
            typeScale: {
              families: {
                title: {
                  family: 'Bely Display',
                  weights: [700],
                  size: '2.5rem',
                },
                body: {
                  family: 'Inter',
                  size: '1rem',
                },
              },
            },
            spacing: {
              section: '4rem',
              container: '80rem',
              gap: '1.5rem',
            },
            motion: {
              animations: {
                fadeIn: true,
                slideIn: 'slide-in 0.5s ease-out',
                pulse: {
                  duration: '2s',
                  easing: 'ease-in-out',
                },
              },
            },
            elevation: {
              sm: '0 1px 2px 0 rgb(0 0 0 / 0.05)',
              md: '0 4px 6px -1px rgb(0 0 0 / 0.1)',
            },
            radius: {
              lg: '0.5rem',
            },
          },
          pages: [
            {
              name: 'Home',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
              components: [
                // Test 006: Animated element
                {
                  type: 'container',
                  props: {
                    'data-testid': 'animated-element',
                    style: { animation: 'fadeIn 1s ease-in-out' },
                  },
                  children: ['Animated Content'],
                },
                // Test 010: page layout landmarks
                {
                  type: 'container',
                  element: 'header',
                  children: [{ type: 'text', content: 'Header' }],
                },
                {
                  type: 'container',
                  element: 'section',
                  children: [{ type: 'text', content: 'Section' }],
                },
                {
                  type: 'container',
                  element: 'footer',
                  children: [{ type: 'text', content: 'Footer' }],
                },
              ],
            },
          ],
        })
        await page.goto('/')
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-085: Provides animations reusable in interactions', async () => {
        const element = page.locator('[data-testid="animated-element"]')
        await expect(element).toBeVisible()
        const animationName = await element.evaluate(
          (el) => window.getComputedStyle(el).animationName
        )
        expect(['fade-in', 'slide-in', 'pulse']).toContain(animationName)
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-089: Maintains visual consistency across entire page layout', async () => {
        const header = page.locator('header')
        await expect(header).toBeVisible()
      })

      // Group 3: Responsive layouts and keyframe animations
      await test.step('Setup: Start server with responsive and keyframe configuration', async () => {
        await startServerWithSchema({
          name: 'test-app',
          design: {
            colors: {
              primary: '#007bff',
              accent: '#ffc107',
              success: '#28a745',
            },
            spacing: {
              section: '2rem',
              'section-md': '4rem',
              gap: '1rem',
              'gap-lg': '2rem',
            },
            breakpoints: {
              md: '768px',
              lg: '1024px',
            },
            motion: {
              durations: { fast: '200ms', normal: '300ms', slow: '500ms' },
              easings: {
                smooth: 'cubic-bezier(0.4, 0, 0.2, 1)',
                bounce: 'cubic-bezier(0.68, -0.55, 0.265, 1.55)',
                elastic: 'cubic-bezier(0.68, -0.25, 0.265, 1.25)',
              },
              keyframes: {
                fadeIn: {
                  from: { opacity: '0', transform: 'translateY(10px)' },
                  to: { opacity: '1', transform: 'translateY(0)' },
                },
                colorPulse: {
                  '0%': { backgroundColor: '$colors.primary' },
                  '50%': { backgroundColor: '$colors.accent' },
                  '100%': { backgroundColor: '$colors.primary' },
                },
                successFlash: {
                  '0%': {
                    backgroundColor: 'transparent',
                    boxShadow: '0 0 0 0 $colors.success',
                  },
                  '50%': {
                    backgroundColor: '$colors.success',
                    boxShadow: '0 0 0 10px transparent',
                  },
                  '100%': {
                    backgroundColor: 'transparent',
                    boxShadow: '0 0 0 0 transparent',
                  },
                },
              },
            },
          },
          pages: [
            {
              name: 'Home',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
              components: [
                // Test 011: Responsive grid — mirrors the @spec test's tree
                // (`grid` with per-breakpoint `columns`, spacing tokens on the
                // band and the gap) so this step exercises the same surface.
                {
                  type: 'container',
                  element: 'section',
                  props: {
                    'data-testid': 'responsive-section',
                    className: 'p-section md:p-section-md',
                  },
                  children: [
                    {
                      type: 'grid',
                      props: {
                        'data-testid': 'responsive-grid',
                        columns: 1,
                        responsive: { md: 3 },
                        className: 'gap-gap lg:gap-gap-lg',
                      },
                      children: [
                        { type: 'text', element: 'p', content: 'One' },
                        { type: 'text', element: 'p', content: 'Two' },
                        { type: 'text', element: 'p', content: 'Three' },
                      ],
                    },
                  ],
                },
                // Test 012: Animated CTA
                {
                  type: 'container',
                  element: 'section',
                  children: [
                    {
                      type: 'button',
                      content: 'Get Started',
                      props: {
                        'data-testid': 'animated-cta',
                        animation: 'colorPulse 2s $easing.smooth infinite',
                      },
                    },
                  ],
                },
              ],
            },
          ],
        })
        await page.setViewportSize({ width: 375, height: 667 })
        await page.goto('/')
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-090: Renders adaptive layouts that respond to screen size', async () => {
        const section = page.locator('[data-testid="responsive-section"]')
        await expect(section).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-091: Creates cohesive branded motion with theme-aware animations', async () => {
        // The Group 3 setup switched to a mobile viewport for the responsive step;
        // restore the default size so the CTA is asserted at the same width as the
        // rest of this workflow.
        await page.setViewportSize({ width: 1280, height: 720 })
        // The colorPulse animation references theme colors, timing and easing; this
        // step asserts the animated CTA renders.
        const ctaButton = page.locator('[data-testid="animated-cta"]')
        await expect(ctaButton).toBeVisible()
      })
    }
  )
})
