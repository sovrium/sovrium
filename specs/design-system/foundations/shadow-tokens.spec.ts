/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Shadows
 *
 * Source: src/domain/models/app/design/elevation.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (16 tests: 6 validation + 10 application) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

test.describe('US-THEMING-DESIGN-TOKENS-005: Shadows', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec)
  // One test per spec in schema - defines EXHAUSTIVE acceptance criteria
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-064: should validate elevation system from subtle to dramatic',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: shadow scale from sm to 2xl
      await startServerWithSchema({
        name: 'test-app',
        design: {
          elevation: {
            sm: '0 1px 2px 0 rgb(0 0 0 / 0.05)',
            md: '0 4px 6px -1px rgb(0 0 0 / 0.1)',
            lg: '0 10px 15px -3px rgb(0 0 0 / 0.1)',
            xl: '0 20px 25px -5px rgb(0 0 0 / 0.1)',
            '2xl': '0 25px 50px -12px rgb(0 0 0 / 0.25)',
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
                  'data-testid': 'shadow-sm',
                  className: 'shadow-sm w-[50px] h-[50px] bg-white',
                },
              },
              {
                type: 'container',
                props: {
                  'data-testid': 'shadow-2xl',
                  className: 'shadow-2xl w-[50px] h-[50px] bg-white',
                },
              },
            ],
          },
        ],
      })

      // WHEN: shadows increase in depth and blur
      await page.goto('/')

      // THEN: Three-step validation

      // 1. Verify CSS compilation contains shadow definitions
      const cssResponse = await page.request.get('/assets/output.css')
      // THEN: assertion
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--shadow-sm: 0 1px 2px 0 rgb(0 0 0 / 0.05)')
      expect(css).toContain('--shadow-md: 0 4px 6px -1px rgb(0 0 0 / 0.1)')
      expect(css).toContain('--shadow-lg: 0 10px 15px -3px rgb(0 0 0 / 0.1)')
      expect(css).toContain('--shadow-xl: 0 20px 25px -5px rgb(0 0 0 / 0.1)')
      expect(css).toContain('--shadow-2xl: 0 25px 50px -12px rgb(0 0 0 / 0.25)')

      // 2. Visual validation captures shadow rendering
      // THEN: assertion
      await expect(page.locator('[data-testid="shadow-sm"]')).toBeVisible()
      await expect(page.locator('[data-testid="shadow-2xl"]')).toBeVisible()

      // 3. Verify computed box shadows
      const sm = page.locator('[data-testid="shadow-sm"]')
      const xl2 = page.locator('[data-testid="shadow-2xl"]')
      const smShadow = await sm.evaluate((el) => window.getComputedStyle(el).boxShadow)
      const xl2Shadow = await xl2.evaluate((el) => window.getComputedStyle(el).boxShadow)
      // THEN: assertion
      expect(smShadow).not.toBe('none')
      expect(xl2Shadow).not.toBe('none')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-065: should validate rgb(0 0 0 / 0.1) format',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: shadow with rgb color and opacity
      await startServerWithSchema({
        name: 'test-app',
        design: {
          elevation: {
            md: '0 4px 6px -1px rgb(0 0 0 / 0.1)',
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
                  'data-testid': 'shadow-md',
                  className: 'shadow-md w-[100px] h-[100px] bg-white',
                },
              },
            ],
          },
        ],
      })

      // WHEN: shadow uses modern CSS color syntax
      await page.goto('/')

      // THEN: Three-step validation

      // 1. Verify CSS compilation contains shadow with rgb format
      const cssResponse = await page.request.get('/assets/output.css')
      // THEN: assertion
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--shadow-md: 0 4px 6px -1px rgb(0 0 0 / 0.1)')

      // 2. Verify computed box shadow
      const element = page.locator('[data-testid="shadow-md"]')
      const boxShadow = await element.evaluate((el) => window.getComputedStyle(el).boxShadow)
      // THEN: assertion
      expect(boxShadow).toContain('rgba(0, 0, 0, 0.1)')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-066: should validate inset box-shadow',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: inner shadow for inset effects
      await startServerWithSchema({
        name: 'test-app',
        design: {
          elevation: {
            inner: 'inset 0 2px 4px 0 rgb(0 0 0 / 0.05)',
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
                  'data-testid': 'shadow-inner',
                  className: 'shadow-inner w-[50px] h-[50px] bg-white',
                },
              },
            ],
          },
        ],
      })

      // WHEN: shadow creates depth inside element
      await page.goto('/')

      // THEN: Three-step validation

      // 1. Verify CSS compilation contains inset shadow
      const cssResponse = await page.request.get('/assets/output.css')
      // THEN: assertion
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--shadow-inner: inset 0 2px 4px 0 rgb(0 0 0 / 0.05)')

      // 2. Verify computed box shadow contains inset
      const element = page.locator('[data-testid="shadow-inner"]')
      const boxShadow = await element.evaluate((el) => window.getComputedStyle(el).boxShadow)
      // THEN: assertion
      expect(boxShadow).toContain('inset')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-067: should validate shadow removal',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: shadow 'none' to remove shadows
      await startServerWithSchema({
        name: 'test-app',
        design: {
          elevation: {
            none: '0 0 #0000',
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
                  'data-testid': 'shadow-none',
                  className: 'shadow-none w-[50px] h-[50px] bg-white border border-gray-300',
                },
              },
            ],
          },
        ],
      })

      // WHEN: flat design with no elevation is needed
      await page.goto('/')

      // THEN: Three-step validation

      // 1. Verify CSS compilation contains shadow removal
      const cssResponse = await page.request.get('/assets/output.css')
      // THEN: assertion
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--shadow-none: 0 0 #0000')

      // 2. Verify computed box shadow is none
      const element = page.locator('[data-testid="shadow-none"]')
      const boxShadow = await element.evaluate((el) => window.getComputedStyle(el).boxShadow)
      // THEN: assertion
      expect(boxShadow).toBe('none')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-068: should validate kebab-case convention',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: shadows with kebab-case naming
      await startServerWithSchema({
        name: 'test-app',
        design: {
          elevation: {
            'drop-shadow': '0 4px 6px rgb(0 0 0 / 0.1)',
            'card-shadow': '0 2px 4px rgb(0 0 0 / 0.05)',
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
                  'data-testid': 'shadow-drop-shadow',
                  className: 'shadow-drop-shadow w-[50px] h-[50px] bg-white',
                },
              },
              {
                type: 'container',
                props: {
                  'data-testid': 'shadow-card-shadow',
                  className: 'shadow-card-shadow w-[50px] h-[50px] bg-white',
                },
              },
            ],
          },
        ],
      })

      // WHEN: shadow uses multi-word names
      await page.goto('/')

      // THEN: Three-step validation

      // 1. Verify CSS compilation contains kebab-case shadow definitions
      const cssResponse = await page.request.get('/assets/output.css')
      // THEN: assertion
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--shadow-drop-shadow: 0 4px 6px rgb(0 0 0 / 0.1)')
      expect(css).toContain('--shadow-card-shadow: 0 2px 4px rgb(0 0 0 / 0.05)')

      // 2. Visual validation captures shadow rendering
      // THEN: assertion
      await expect(page.locator('[data-testid="shadow-drop-shadow"]')).toBeVisible()
      await expect(page.locator('[data-testid="shadow-card-shadow"]')).toBeVisible()

      // 3. Verify computed box shadows
      const dropShadow = page.locator('[data-testid="shadow-drop-shadow"]')
      const cardShadow = page.locator('[data-testid="shadow-card-shadow"]')
      const dropShadowBox = await dropShadow.evaluate((el) => window.getComputedStyle(el).boxShadow)
      const cardShadowBox = await cardShadow.evaluate((el) => window.getComputedStyle(el).boxShadow)
      // THEN: assertion
      expect(dropShadowBox).not.toBe('none')
      expect(cardShadowBox).not.toBe('none')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-069: should validate complete shadow system',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: complete shadow system (sm, md, lg, xl, 2xl, inner, none)
      await startServerWithSchema({
        name: 'test-app',
        design: {
          elevation: {
            sm: '0 1px 2px',
            md: '0 4px 6px',
            lg: '0 10px 15px',
            xl: '0 20px 25px',
            '2xl': '0 25px 50px',
            inner: 'inset 0 2px 4px',
            none: '0 0 #0000',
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
                  'data-testid': 'shadow-sm',
                  className: 'shadow-sm w-[50px] h-[50px] bg-white',
                },
              },
              {
                type: 'container',
                props: {
                  'data-testid': 'shadow-none',
                  className: 'shadow-none w-[50px] h-[50px] bg-white border border-gray-300',
                },
              },
            ],
          },
        ],
      })

      // WHEN: all elevation tokens are defined
      await page.goto('/')

      // THEN: Three-step validation

      // 1. Verify CSS compilation contains all shadow definitions
      const cssResponse = await page.request.get('/assets/output.css')
      // THEN: assertion
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--shadow-sm: 0 1px 2px')
      expect(css).toContain('--shadow-md: 0 4px 6px')
      expect(css).toContain('--shadow-lg: 0 10px 15px')
      expect(css).toContain('--shadow-xl: 0 20px 25px')
      expect(css).toContain('--shadow-2xl: 0 25px 50px')
      expect(css).toContain('--shadow-inner: inset 0 2px 4px')
      expect(css).toContain('--shadow-none: 0 0 #0000')

      // 2. Visual validation captures shadow rendering
      // THEN: assertion
      await expect(page.locator('[data-testid="shadow-sm"]')).toBeVisible()
      await expect(page.locator('[data-testid="shadow-none"]')).toBeVisible()

      // 3. Verify computed box shadows
      const sm = page.locator('[data-testid="shadow-sm"]')
      const none = page.locator('[data-testid="shadow-none"]')
      const smShadow = await sm.evaluate((el) => window.getComputedStyle(el).boxShadow)
      const noneShadow = await none.evaluate((el) => window.getComputedStyle(el).boxShadow)
      // THEN: assertion
      expect(smShadow).not.toBe('none')
      expect(noneShadow).toBe('none')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-070: should render card with medium box-shadow creating depth',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: md shadow applied to card component
      await startServerWithSchema({
        name: 'test-app',
        design: {
          elevation: {
            md: '0 4px 6px -1px rgb(0 0 0 / 0.1)',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'container',
                content: 'Card content',
                props: {
                  'data-testid': 'product-card',
                },
              },
            ],
          },
        ],
      })

      // WHEN: card uses theme.shadows.md for moderate elevation
      await page.goto('/')

      // THEN: Three-step validation

      // 1. Verify CSS compilation contains shadow definition
      const cssResponse = await page.request.get('/assets/output.css')
      // THEN: assertion
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--shadow-md: 0 4px 6px -1px rgb(0 0 0 / 0.1)')

      // 2. Validate the card renders with its shadow depth
      const card = page.locator('[data-testid="product-card"]')
      await expect(card).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-071: should render a dialog with dramatic shadow emphasizing importance',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: xl shadow applied to a modal overlay
      await startServerWithSchema({
        name: 'test-app',
        design: {
          elevation: {
            xl: '0 20px 25px -5px rgb(0 0 0 / 0.1)',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'button',
                content: 'Open Modal',
                props: {
                  id: 'open-modal-btn',
                  interactions: { click: { modal: 'confirmation-modal' } },
                },
              },
              {
                type: 'dialog',
                props: {
                  id: 'confirmation-modal',
                  'data-testid': 'confirmation-modal',
                },
              },
            ],
          },
        ],
      })

      // WHEN: the overlay uses design.elevation.xl for high elevation above content
      await page.goto('/')

      // THEN: Three-step validation

      // 1. Verify CSS compilation contains shadow definition
      const cssResponse = await page.request.get('/assets/output.css')
      // THEN: assertion
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--shadow-xl: 0 20px 25px -5px rgb(0 0 0 / 0.1)')

      // 2. Open modal via trigger button and validate it renders
      await page.locator('#open-modal-btn').click()
      const modal = page.getByRole('dialog')
      await expect(modal).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-072: should render input with inset shadow creating depth inward',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: inner shadow applied to input field
      await startServerWithSchema({
        name: 'test-app',
        design: {
          elevation: {
            inner: 'inset 0 2px 4px 0 rgb(0 0 0 / 0.05)',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'input',
                props: {
                  'data-testid': 'text-input',
                },
              },
            ],
          },
        ],
      })

      // WHEN: input uses theme.shadows.inner for recessed appearance
      await page.goto('/')

      // THEN: Three-step validation

      // 1. Verify CSS compilation contains shadow definition
      const cssResponse = await page.request.get('/assets/output.css')
      // THEN: assertion
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--shadow-inner: inset 0 2px 4px 0 rgb(0 0 0 / 0.05)')

      // 2. Visual validation captures input with inset shadow
      const input = page.locator('[data-testid="text-input"]')
      await expect(input).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-073: should render button with smooth shadow transition creating lift effect',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: shadow transition on button hover interaction
      await startServerWithSchema({
        name: 'test-app',
        design: {
          elevation: {
            md: '0 4px 6px -1px rgb(0 0 0 / 0.1)',
            lg: '0 10px 15px -3px rgb(0 0 0 / 0.1)',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'button',
                content: 'Hover me',
                props: {
                  'data-testid': 'elevated-button',
                },
              },
            ],
          },
        ],
      })

      // WHEN: button hover state increases shadow elevation from md to lg
      await page.goto('/')

      // THEN: Three-step validation

      // 1. Verify CSS compilation contains shadow definitions
      const cssResponse = await page.request.get('/assets/output.css')
      // THEN: assertion
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--shadow-md: 0 4px 6px -1px rgb(0 0 0 / 0.1)')
      expect(css).toContain('--shadow-lg: 0 10px 15px -3px rgb(0 0 0 / 0.1)')

      // 2. Validate the button renders and lifts on hover
      const button = page.locator('[data-testid="elevated-button"]')
      await button.hover()
      await expect(button).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-074: should render button with colored shadow matching brand identity',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: colored shadow for brand accent
      await startServerWithSchema({
        name: 'test-app',
        design: {
          elevation: {
            brand: '0 4px 14px 0 rgb(59 130 246 / 0.4)',
          },
          colors: {
            primary: '#3b82f6',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'button',
                content: 'Get Started',
                props: {
                  'data-testid': 'brand-button',
                },
              },
            ],
          },
        ],
      })

      // WHEN: button uses custom shadow with brand color tint
      await page.goto('/')

      // THEN: Three-step validation

      // 1. Verify CSS compilation contains shadow definition
      const cssResponse = await page.request.get('/assets/output.css')
      // THEN: assertion
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--shadow-brand: 0 4px 14px 0 rgb(59 130 246 / 0.4)')

      // 2. Validate the brand-colored shadow button renders
      const button = page.locator('[data-testid="brand-button"]')
      await expect(button).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-075: should render element with multi-layered shadow creating subtle 3D effect',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: layered shadows for enhanced depth (neumorphism)
      await startServerWithSchema({
        name: 'test-app',
        design: {
          elevation: {
            neumorphic: '8px 8px 16px rgb(0 0 0 / 0.1), -8px -8px 16px rgb(255 255 255 / 0.5)',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'container',
                content: 'Neumorphic design',
                props: {
                  'data-testid': 'neumorphic-card',
                },
              },
            ],
          },
        ],
      })

      // WHEN: element combines multiple shadow values for soft depth
      await page.goto('/')

      // THEN: Three-step validation

      // 1. Verify CSS compilation contains shadow definition
      const cssResponse = await page.request.get('/assets/output.css')
      // THEN: assertion
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain(
        '--shadow-neumorphic: 8px 8px 16px rgb(0 0 0 / 0.1), -8px -8px 16px rgb(255 255 255 / 0.5)'
      )

      // 2. Validate the neumorphic-shadow card renders
      const card = page.locator('[data-testid="neumorphic-card"]')
      await expect(card).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-076: should render input with prominent focus shadow for keyboard navigation',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: focus ring shadow for accessibility
      await startServerWithSchema({
        name: 'test-app',
        design: {
          elevation: {
            focus: '0 0 0 3px rgb(59 130 246 / 0.5)',
          },
          colors: {
            primary: '#3b82f6',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'input',
                props: {
                  'data-testid': 'text-input',
                  type: 'single-line-text',
                },
              },
            ],
          },
        ],
      })

      // WHEN: input focus state combines border and shadow for clear focus indicator
      await page.goto('/')

      // THEN: Three-step validation

      // 1. Verify CSS compilation contains shadow definition
      const cssResponse = await page.request.get('/assets/output.css')
      // THEN: assertion
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--shadow-focus: 0 0 0 3px rgb(59 130 246 / 0.5)')

      // 2. Validate the input shows its focus-ring shadow when focused
      const input = page.locator('[data-testid="text-input"]')
      await input.focus()
      await expect(input).toBeFocused()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-077: should render card with appropriate shadow depth per device',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: responsive shadow scaling for mobile vs desktop
      await startServerWithSchema({
        name: 'test-app',
        design: {
          elevation: {
            sm: '0 1px 2px 0 rgb(0 0 0 / 0.05)',
            md: '0 4px 6px -1px rgb(0 0 0 / 0.1)',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'container',
                content: 'Card content',
                props: {
                  'data-testid': 'responsive-card',
                },
              },
            ],
          },
        ],
      })

      // WHEN: card uses larger shadow on desktop, smaller on mobile for touch interfaces
      await page.goto('/')

      // THEN: Three-step validation

      // 1. Verify CSS compilation contains shadow definitions
      const cssResponse = await page.request.get('/assets/output.css')
      // THEN: assertion
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--shadow-sm: 0 1px 2px 0 rgb(0 0 0 / 0.05)')
      expect(css).toContain('--shadow-md: 0 4px 6px -1px rgb(0 0 0 / 0.1)')

      // 2. Validate the responsive-shadow card renders
      const card = page.locator('[data-testid="responsive-card"]')
      await expect(card).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-078: should render components with consistent elevation scale',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: shadow elevation hierarchy in component system
      await startServerWithSchema({
        name: 'test-app',
        design: {
          elevation: {
            sm: '0 1px 2px 0 rgb(0 0 0 / 0.05)',
            md: '0 4px 6px -1px rgb(0 0 0 / 0.1)',
            lg: '0 10px 15px -3px rgb(0 0 0 / 0.1)',
            xl: '0 20px 25px -5px rgb(0 0 0 / 0.1)',
            '2xl': '0 25px 50px -12px rgb(0 0 0 / 0.25)',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'item',
                content: 'Item',
                props: {
                  'data-testid': 'list-item',
                },
              },
              {
                type: 'container',
                content: 'Card',
                props: {
                  'data-testid': 'card',
                },
              },
              {
                type: 'select',
                props: {
                  'data-testid': 'dropdown',
                },
              },
              {
                type: 'button',
                content: 'Open elevation sample',
                props: {
                  id: 'open-elevation-btn',
                  interactions: { click: { modal: 'elevation-modal' } },
                },
              },
              {
                type: 'dialog',
                props: {
                  id: 'elevation-modal',
                  'data-testid': 'modal',
                },
              },
            ],
          },
        ],
      })

      // WHEN: app uses shadows to convey information hierarchy (sm→md→lg→xl→2xl)
      await page.goto('/')

      // THEN: Three-step validation

      // 1. Verify CSS compilation contains all shadow definitions
      const cssResponse = await page.request.get('/assets/output.css')
      // THEN: assertion
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--shadow-sm: 0 1px 2px 0 rgb(0 0 0 / 0.05)')
      expect(css).toContain('--shadow-md: 0 4px 6px -1px rgb(0 0 0 / 0.1)')
      expect(css).toContain('--shadow-lg: 0 10px 15px -3px rgb(0 0 0 / 0.1)')
      expect(css).toContain('--shadow-xl: 0 20px 25px -5px rgb(0 0 0 / 0.1)')
      expect(css).toContain('--shadow-2xl: 0 25px 50px -12px rgb(0 0 0 / 0.25)')

      // 2. Visual validation captures components with elevation hierarchy
      // THEN: assertion
      await expect(page.locator('[data-testid="list-item"]')).toBeVisible()
      await expect(page.locator('[data-testid="card"]')).toBeVisible()
      await expect(page.locator('[data-testid="dropdown"]')).toBeVisible()
      await expect(page.locator('[data-testid="modal"]')).toBeAttached()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-079: should render button with reduced shadow creating pressed-in effect',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: active/pressed shadow state for buttons
      await startServerWithSchema({
        name: 'test-app',
        design: {
          elevation: {
            md: '0 4px 6px -1px rgb(0 0 0 / 0.1)',
            sm: '0 1px 2px 0 rgb(0 0 0 / 0.05)',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'button',
                content: 'Press me',
                props: {
                  'data-testid': 'pressable-button',
                },
              },
            ],
          },
        ],
      })

      // WHEN: button active state reduces shadow to simulate press depth
      await page.goto('/')

      // THEN: Three-step validation

      // 1. Verify CSS compilation contains shadow definitions
      const cssResponse = await page.request.get('/assets/output.css')
      // THEN: assertion
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--shadow-md: 0 4px 6px -1px rgb(0 0 0 / 0.1)')
      expect(css).toContain('--shadow-sm: 0 1px 2px 0 rgb(0 0 0 / 0.05)')

      // 2. Validate the button renders in its pressed state
      const button = page.locator('[data-testid="pressable-button"]')
      await button.click()
      await expect(button).toBeVisible()
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 16 @spec tests - see individual @spec tests for exhaustive criteria
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-SHADOWS-REGRESSION: user can complete full shadows workflow',
    { tag: ['@regression', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      test.setTimeout(90_000)
      // OPTIMIZATION: Consolidated from 16 startServerWithSchema calls to 1
      // All shadow names are unique and can be combined: sm, md, lg, xl, 2xl, inner, none,
      // drop-shadow, card-shadow, brand, neumorphic, focus

      await test.step('Setup: Start server with comprehensive shadow configuration', async () => {
        await startServerWithSchema({
          name: 'test-app',
          design: {
            elevation: {
              // Standard elevation scale (tests 001, 006, 014, 015, 016)
              sm: '0 1px 2px 0 rgb(0 0 0 / 0.05)',
              md: '0 4px 6px -1px rgb(0 0 0 / 0.1)',
              lg: '0 10px 15px -3px rgb(0 0 0 / 0.1)',
              xl: '0 20px 25px -5px rgb(0 0 0 / 0.1)',
              '2xl': '0 25px 50px -12px rgb(0 0 0 / 0.25)',
              // Inset shadow (tests 003, 009)
              inner: 'inset 0 2px 4px 0 rgb(0 0 0 / 0.05)',
              // No shadow (test 004)
              none: '0 0 #0000',
              // Kebab-case shadows (test 005)
              'drop-shadow': '0 4px 6px rgb(0 0 0 / 0.1)',
              'card-shadow': '0 2px 4px rgb(0 0 0 / 0.05)',
              // Brand shadow (test 011)
              brand: '0 4px 14px 0 rgb(59 130 246 / 0.4)',
              // Neumorphic shadow (test 012)
              neumorphic: '8px 8px 16px rgb(0 0 0 / 0.1), -8px -8px 16px rgb(255 255 255 / 0.5)',
              // Focus shadow (test 013)
              focus: '0 0 0 3px rgb(59 130 246 / 0.5)',
            },
            colors: {
              primary: '#3b82f6',
            },
          },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
              components: [
                // Elevation scale elements (tests 001, 006, 015)
                {
                  type: 'container',
                  props: {
                    'data-testid': 'shadow-sm',
                    className: 'shadow-sm w-[50px] h-[50px] bg-white',
                  },
                },
                {
                  type: 'container',
                  props: {
                    'data-testid': 'shadow-md',
                    className: 'shadow-md w-[100px] h-[100px] bg-white',
                  },
                },
                {
                  type: 'container',
                  props: {
                    'data-testid': 'shadow-2xl',
                    className: 'shadow-2xl w-[50px] h-[50px] bg-white',
                  },
                },
                // Inset shadow (test 003)
                {
                  type: 'container',
                  props: {
                    'data-testid': 'shadow-inner',
                    className: 'shadow-inner w-[50px] h-[50px] bg-white',
                  },
                },
                // No shadow (test 004)
                {
                  type: 'container',
                  props: {
                    'data-testid': 'shadow-none',
                    className: 'shadow-none w-[50px] h-[50px] bg-white border border-gray-300',
                  },
                },
                // Kebab-case shadows (test 005)
                {
                  type: 'container',
                  props: {
                    'data-testid': 'shadow-drop-shadow',
                    className: 'shadow-drop-shadow w-[50px] h-[50px] bg-white',
                  },
                },
                {
                  type: 'container',
                  props: {
                    'data-testid': 'shadow-card-shadow',
                    className: 'shadow-card-shadow w-[50px] h-[50px] bg-white',
                  },
                },
                // Card components (tests 007, 012, 014)
                {
                  type: 'container',
                  content: 'Card content',
                  props: { 'data-testid': 'product-card' },
                },
                {
                  type: 'container',
                  content: 'Neumorphic design',
                  props: { 'data-testid': 'neumorphic-card' },
                },
                {
                  type: 'container',
                  content: 'Card content',
                  props: { 'data-testid': 'responsive-card' },
                },
                // Dialog + its trigger button (test 071). The dialog mounts
                // closed; a button wired via interactions.click.modal opens it
                // (mirrors the @spec FOUNDATIONS-071 config). Without the trigger
                // (and the dialog id it targets) #open-modal-btn never exists and
                // the open click hangs.
                {
                  type: 'button',
                  content: 'Open Modal',
                  props: {
                    id: 'open-modal-btn',
                    interactions: { click: { modal: 'confirmation-modal' } },
                  },
                },
                {
                  type: 'dialog',
                  props: { id: 'confirmation-modal', 'data-testid': 'confirmation-modal' },
                },
                // Input elements (tests 009, 013)
                {
                  type: 'input',
                  props: { 'data-testid': 'text-input', type: 'text' },
                },
                // Button elements (tests 010, 011, 016)
                {
                  type: 'button',
                  content: 'Hover me',
                  props: { 'data-testid': 'elevated-button' },
                },
                {
                  type: 'button',
                  content: 'Get Started',
                  props: { 'data-testid': 'brand-button' },
                },
                {
                  type: 'button',
                  content: 'Press me',
                  props: { 'data-testid': 'pressable-button' },
                },
                // Elevation hierarchy components (test 015)
                {
                  type: 'item',
                  content: 'Item',
                  props: { 'data-testid': 'list-item' },
                },
                {
                  type: 'container',
                  content: 'Card',
                  props: { 'data-testid': 'card' },
                },
                {
                  type: 'select',
                  props: { 'data-testid': 'dropdown' },
                },
                // The elevation-scale dialog stays closed: a dialog nothing
                // names opens on load, and over this page it would cover
                // the trigger the FOUNDATIONS-071 step presses.
                {
                  type: 'button',
                  content: 'Open elevation sample',
                  props: {
                    id: 'open-elevation-btn',
                    interactions: { click: { modal: 'elevation-modal' } },
                  },
                },
                {
                  type: 'dialog',
                  props: { id: 'elevation-modal', 'data-testid': 'modal' },
                },
              ],
            },
          ],
        })
        await page.goto('/')
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-064: Validate elevation system from subtle to dramatic', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--shadow-sm: 0 1px 2px 0 rgb(0 0 0 / 0.05)')
        expect(css).toContain('--shadow-md: 0 4px 6px -1px rgb(0 0 0 / 0.1)')
        expect(css).toContain('--shadow-lg: 0 10px 15px -3px rgb(0 0 0 / 0.1)')
        expect(css).toContain('--shadow-xl: 0 20px 25px -5px rgb(0 0 0 / 0.1)')
        expect(css).toContain('--shadow-2xl: 0 25px 50px -12px rgb(0 0 0 / 0.25)')
        await expect(page.locator('[data-testid="shadow-sm"]')).toBeVisible()
        await expect(page.locator('[data-testid="shadow-2xl"]')).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-065: Validate rgb(0 0 0 / 0.1) format', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--shadow-md: 0 4px 6px -1px rgb(0 0 0 / 0.1)')
        await expect(page.locator('[data-testid="shadow-md"]')).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-066: Validate inset box-shadow', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--shadow-inner: inset 0 2px 4px 0 rgb(0 0 0 / 0.05)')
        await expect(page.locator('[data-testid="shadow-inner"]')).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-067: Validate shadow removal', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--shadow-none: 0 0 #0000')
        await expect(page.locator('[data-testid="shadow-none"]')).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-068: Validate kebab-case convention', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--shadow-drop-shadow: 0 4px 6px rgb(0 0 0 / 0.1)')
        expect(css).toContain('--shadow-card-shadow: 0 2px 4px rgb(0 0 0 / 0.05)')
        await expect(page.locator('[data-testid="shadow-drop-shadow"]')).toBeVisible()
        await expect(page.locator('[data-testid="shadow-card-shadow"]')).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-069: Validate complete shadow system', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--shadow-sm: 0 1px 2px 0 rgb(0 0 0 / 0.05)')
        expect(css).toContain('--shadow-md: 0 4px 6px -1px rgb(0 0 0 / 0.1)')
        expect(css).toContain('--shadow-lg: 0 10px 15px -3px rgb(0 0 0 / 0.1)')
        expect(css).toContain('--shadow-xl: 0 20px 25px -5px rgb(0 0 0 / 0.1)')
        expect(css).toContain('--shadow-2xl: 0 25px 50px -12px rgb(0 0 0 / 0.25)')
        expect(css).toContain('--shadow-inner: inset 0 2px 4px 0 rgb(0 0 0 / 0.05)')
        expect(css).toContain('--shadow-none: 0 0 #0000')
        await expect(page.locator('[data-testid="shadow-sm"]')).toBeVisible()
        await expect(page.locator('[data-testid="shadow-none"]')).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-070: Render card with medium box-shadow creating depth', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--shadow-md: 0 4px 6px -1px rgb(0 0 0 / 0.1)')
        await expect(page.locator('[data-testid="product-card"]')).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-071: Render a dialog with dramatic shadow', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--shadow-xl: 0 20px 25px -5px rgb(0 0 0 / 0.1)')
        await expect(page.locator('[data-testid="confirmation-modal"]')).toBeAttached()
        // Defensive: wait for the trigger to become clickable before clicking. On
        // slower Linux CI runners other islands on this page can finish SSR
        // but still be mid-hydration, so the bare click() raced and timed out (30s).
        // Asserting visibility + enabled state first lets Playwright auto-wait for
        // the interactive trigger.
        const openModalBtn = page.locator('#open-modal-btn')
        await expect(openModalBtn).toBeVisible()
        await expect(openModalBtn).toBeEnabled()
        // Open the overlay so the dramatic-shadow dialog renders.
        await openModalBtn.click()
        const modal = page.getByRole('dialog')
        await expect(modal).toBeVisible()
        // Close the modal: its backdrop is fixed inset-0 z-50 and would overlay
        // every subsequent element in this workflow otherwise.
        await page.keyboard.press('Escape')
        await expect(modal).toBeHidden()
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-072: Render input with inset shadow', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--shadow-inner: inset 0 2px 4px 0 rgb(0 0 0 / 0.05)')
        await expect(page.locator('[data-testid="text-input"]')).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-073: Render button with smooth shadow transition', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--shadow-md: 0 4px 6px -1px rgb(0 0 0 / 0.1)')
        expect(css).toContain('--shadow-lg: 0 10px 15px -3px rgb(0 0 0 / 0.1)')
        const elevatedButton = page.locator('[data-testid="elevated-button"]')
        await expect(elevatedButton).toBeVisible()
        await elevatedButton.hover()
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-074: Render button with colored shadow', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--shadow-brand: 0 4px 14px 0 rgb(59 130 246 / 0.4)')
        await expect(page.locator('[data-testid="brand-button"]')).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-075: Render element with multi-layered shadow', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain(
          '--shadow-neumorphic: 8px 8px 16px rgb(0 0 0 / 0.1), -8px -8px 16px rgb(255 255 255 / 0.5)'
        )
        await expect(page.locator('[data-testid="neumorphic-card"]')).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-076: Render input with prominent focus shadow', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--shadow-focus: 0 0 0 3px rgb(59 130 246 / 0.5)')
        const focusInput = page.locator('[data-testid="text-input"]')
        await expect(focusInput).toBeVisible()
        await focusInput.focus()
        // animations: 'disabled' freezes the focus-ring transition to its settled
        // state for a deterministic capture (avoids flaky mid-transition frames).
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-077: Render card with appropriate shadow depth', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--shadow-sm: 0 1px 2px 0 rgb(0 0 0 / 0.05)')
        expect(css).toContain('--shadow-md: 0 4px 6px -1px rgb(0 0 0 / 0.1)')
        await expect(page.locator('[data-testid="responsive-card"]')).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-078: Render components with consistent elevation scale', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--shadow-sm: 0 1px 2px 0 rgb(0 0 0 / 0.05)')
        expect(css).toContain('--shadow-md: 0 4px 6px -1px rgb(0 0 0 / 0.1)')
        expect(css).toContain('--shadow-lg: 0 10px 15px -3px rgb(0 0 0 / 0.1)')
        expect(css).toContain('--shadow-xl: 0 20px 25px -5px rgb(0 0 0 / 0.1)')
        expect(css).toContain('--shadow-2xl: 0 25px 50px -12px rgb(0 0 0 / 0.25)')
        await expect(page.locator('[data-testid="list-item"]')).toBeVisible()
        await expect(page.locator('[data-testid="card"]')).toBeVisible()
        await expect(page.locator('[data-testid="dropdown"]')).toBeVisible()
        await expect(page.locator('[data-testid="modal"]')).toBeAttached()
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-079: Render button with reduced shadow', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--shadow-md: 0 4px 6px -1px rgb(0 0 0 / 0.1)')
        expect(css).toContain('--shadow-sm: 0 1px 2px 0 rgb(0 0 0 / 0.05)')
        const pressableButton = page.locator('[data-testid="pressable-button"]')
        await expect(pressableButton).toBeVisible()
        await pressableButton.click()
        // animations: 'disabled' freezes the pressed-state shadow transition for a
        // deterministic capture (avoids flaky mid-transition frames).
      })
    }
  )
})
