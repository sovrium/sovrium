/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Request } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Font Configuration
 *
 * Source: src/domain/models/app/design/type-scale.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (12 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

/** One page with an `h1` and a paragraph carrying the given props. */
const homePage = (paragraph: Record<string, string>) => ({
  name: 'home',
  path: '/',
  components: [
    {
      type: 'text',
      element: 'h1',
      content: 'Harbour fees',
      props: { 'data-testid': 'heading' },
    },
    { type: 'text', element: 'p', content: 'Paid at the quay.', props: paragraph },
  ],
})

test.describe('US-THEMING-DESIGN-TOKENS-003: Font Configuration', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec)
  // One test per spec in schema - defines EXHAUSTIVE acceptance criteria
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-025: should validate font family as the only required property',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a font with only family defined
      await startServerWithSchema({
        name: 'test-app',
        design: {
          typeScale: {
            families: {
              body: {
                family: 'Inter',
              },
            },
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

      // WHEN: font uses minimal configuration
      await page.goto('/')

      // THEN: Three-step validation

      // 1. Verify CSS compilation contains font family
      const cssResponse = await page.request.get('/assets/output.css')
      // THEN: assertion
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--font-body: Inter')

      // 2. Verify base layer applies font-sans to body
      const body = page.locator('body')
      const fontFamily = await body.evaluate((el) => window.getComputedStyle(el).fontFamily)
      // THEN: assertion
      expect(fontFamily).toContain('Inter')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-026: should validate graceful fallback for missing fonts',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a font with family and fallback stack
      await startServerWithSchema({
        name: 'test-app',
        design: {
          typeScale: {
            families: {
              body: {
                family: 'Inter',
                fallback: 'system-ui, sans-serif',
              },
            },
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

      // WHEN: font includes fallback fonts (e.g., 'Inter', 'system-ui, sans-serif')
      await page.goto('/')

      // THEN: Three-step validation

      // 1. Verify CSS compilation contains font family with fallback
      const cssResponse = await page.request.get('/assets/output.css')
      // THEN: assertion
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--font-body: Inter, system-ui, sans-serif')

      // 2. Verify computed font stack includes fallback
      const body = page.locator('body')
      const fontFamily = await body.evaluate((el) => window.getComputedStyle(el).fontFamily)
      // THEN: assertion
      expect(fontFamily).toMatch(/Inter|system-ui|sans-serif/)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-027: should validate weight values from 100-900 in increments of 100',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a font with multiple weights [300, 400, 500, 600, 700]
      await startServerWithSchema({
        name: 'test-app',
        design: {
          typeScale: {
            families: {
              body: {
                family: 'Inter',
                fallback: 'sans-serif',
                weights: [300, 400, 500, 600, 700],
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
                  'data-testid': 'font-weights',
                  className: 'flex flex-col gap-4 p-5',
                },
                children: [
                  {
                    type: 'container',
                    props: {
                      className: 'font-body font-light text-lg',
                    },
                    children: ['Font Weight 300 - Light'],
                  },
                  {
                    type: 'container',
                    props: {
                      className: 'font-body font-normal text-lg',
                    },
                    children: ['Font Weight 400 - Regular'],
                  },
                  {
                    type: 'container',
                    props: {
                      className: 'font-body font-medium text-lg',
                    },
                    children: ['Font Weight 500 - Medium'],
                  },
                  {
                    type: 'container',
                    props: {
                      className: 'font-body font-semibold text-lg',
                    },
                    children: ['Font Weight 600 - Semibold'],
                  },
                  {
                    type: 'container',
                    props: {
                      className: 'font-body font-bold text-lg',
                    },
                    children: ['Font Weight 700 - Bold'],
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: font supports various weight options
      await page.goto('/')

      // THEN: Three-step validation

      // 1. Verify CSS compilation contains font family
      const cssResponse = await page.request.get('/assets/output.css')
      // THEN: assertion
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--font-body: Inter, sans-serif')

      // 2. Verify computed font weights
      const light = page.locator('[data-testid="font-weights"] > div').nth(0)
      const bold = page.locator('[data-testid="font-weights"] > div').nth(4)
      const lightWeight = await light.evaluate((el) => window.getComputedStyle(el).fontWeight)
      const boldWeight = await bold.evaluate((el) => window.getComputedStyle(el).fontWeight)
      // THEN: assertion
      expect(lightWeight).toBe('300')
      expect(boldWeight).toBe('700')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-028: should validate normal, italic, or oblique styles',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a font with style set to 'italic'
      await startServerWithSchema({
        name: 'test-app',
        design: {
          typeScale: {
            families: {
              title: {
                family: 'Georgia',
                style: 'italic',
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
                type: 'text',
                element: 'h1',
                props: {},
                content: 'Italic Heading',
              },
            ],
          },
        ],
      })

      // WHEN: font uses italic style
      await page.goto('/')

      // THEN: Three-step validation

      // 1. Verify CSS compilation contains font family
      const cssResponse = await page.request.get('/assets/output.css')
      // THEN: assertion
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--font-title: Georgia')

      // 2. Verify computed font style
      const heading = page.locator('h1')
      const fontStyle = await heading.evaluate((el) => window.getComputedStyle(el).fontStyle)
      // THEN: assertion
      expect(fontStyle).toBe('italic')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-029: should validate typography metrics for body text',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a font with size '16px' and lineHeight '1.5'
      await startServerWithSchema({
        name: 'test-app',
        design: {
          typeScale: {
            families: {
              body: {
                family: 'Inter',
                size: '16px',
                lineHeight: '1.5',
              },
            },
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

      // WHEN: font defines default size and line spacing
      await page.goto('/')

      // THEN: Three-step validation

      // 1. Verify CSS compilation contains font definition
      const cssResponse = await page.request.get('/assets/output.css')
      // THEN: assertion
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--font-body: Inter')

      // 2. Verify computed font metrics
      const body = page.locator('body')
      const fontSize = await body.evaluate((el) => window.getComputedStyle(el).fontSize)
      const lineHeight = await body.evaluate((el) => window.getComputedStyle(el).lineHeight)
      // THEN: assertion
      expect(fontSize).toBe('16px')
      expect(lineHeight).toBe('24px') // 16px * 1.5 = 24px
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-030: should validate character spacing for readability',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a font with letterSpacing '0.05em'
      await startServerWithSchema({
        name: 'test-app',
        design: {
          typeScale: {
            families: {
              title: {
                family: 'Bely Display',
                fallback: 'Georgia, serif',
                letterSpacing: '0.05em',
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
                type: 'text',
                element: 'h1',
                props: {},
                content: 'Display Heading',
              },
            ],
          },
        ],
      })

      // WHEN: font includes letter spacing for display text
      await page.goto('/')

      // THEN: Three-step validation

      // 1. Verify CSS compilation contains font definition
      const cssResponse = await page.request.get('/assets/output.css')
      // THEN: assertion
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--font-title: Bely Display, Georgia, serif')

      // 2. Verify computed letter spacing
      const heading = page.locator('h1')
      const letterSpacing = await heading.evaluate(
        (el) => window.getComputedStyle(el).letterSpacing
      )
      // THEN: assertion
      expect(letterSpacing).not.toBe('normal')
      expect(letterSpacing).not.toBe('0px')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-031: should validate none, uppercase, lowercase, or capitalize',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a font with transform 'uppercase'
      await startServerWithSchema({
        name: 'test-app',
        design: {
          typeScale: {
            families: {
              label: {
                family: 'Inter',
                fallback: 'sans-serif',
                transform: 'uppercase',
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
                  'data-testid': 'label',
                  className: 'font-label text-sm p-2 uppercase',
                },
                children: ['Label Text'],
              },
            ],
          },
        ],
      })

      // WHEN: font uses text transformation
      await page.goto('/')

      // THEN: Three-step validation

      // 1. Verify CSS compilation contains font definition
      const cssResponse = await page.request.get('/assets/output.css')
      // THEN: assertion
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--font-label: Inter, sans-serif')

      // 2. Verify computed text transform
      const label = page.locator('[data-testid="label"]')
      const textTransform = await label.evaluate((el) => window.getComputedStyle(el).textTransform)
      // THEN: assertion
      expect(textTransform).toBe('uppercase')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-032: should validate font URL for remote loading',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a font with Google Fonts URL
      await startServerWithSchema({
        name: 'test-app',
        design: {
          typeScale: {
            families: {
              body: {
                family: 'Inter',
                url: 'https://fonts.googleapis.com/css2?family=Inter:wght@300..700',
              },
            },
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

      // WHEN: font is loaded from external source
      await page.goto('/')

      // THEN: it should validate font URL for remote loading
      const linkTag = page.locator('link[href*="fonts.googleapis.com/css2"]')
      await expect(linkTag).toHaveAttribute('rel', 'stylesheet')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-033: should validate comprehensive typography settings',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a complete font config with all properties
      await startServerWithSchema({
        name: 'test-app',
        design: {
          typeScale: {
            families: {
              body: {
                family: 'Inter',
                fallback: 'system-ui, sans-serif',
                weights: [400, 700],
                style: 'normal',
                size: '16px',
                lineHeight: '1.5',
                letterSpacing: '0',
                transform: 'none',
                url: 'https://fonts.googleapis.com/css2?family=Inter',
              },
            },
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

      // WHEN: font is fully configured
      await page.goto('/')

      // THEN: Three-step validation

      // 1. Verify CSS compilation contains font family with fallback
      const cssResponse = await page.request.get('/assets/output.css')
      // THEN: assertion
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--font-body: Inter, system-ui, sans-serif')

      // 2. Verify font URL is loaded
      const linkTag = page.locator('link[href*="fonts.googleapis.com/css2"]')
      // THEN: assertion
      await expect(linkTag).toHaveAttribute('rel', 'stylesheet')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-034: should validate semantic font system for all UI contexts',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a theme with multiple font categories (title, body, mono)
      await startServerWithSchema({
        name: 'test-app',
        design: {
          typeScale: {
            families: {
              title: {
                family: 'Bely Display',
                fallback: 'Georgia, serif',
              },
              body: {
                family: 'Inter',
                fallback: 'system-ui, sans-serif',
              },
              mono: {
                family: 'JetBrains Mono',
                fallback: 'monospace',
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
                type: 'text',
                element: 'h1',
                props: {},
                content: 'Typography System',
              },
              {
                type: 'text',
                props: {},
                content: 'Body text using Inter font family',
              },
            ],
          },
        ],
      })

      // WHEN: different fonts are defined for headings, body text, and code
      await page.goto('/')

      // THEN: Three-step validation

      // 1. Verify CSS compilation contains all font categories
      const cssResponse = await page.request.get('/assets/output.css')
      // THEN: assertion
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--font-title: Bely Display, Georgia, serif')
      expect(css).toContain('--font-body: Inter, system-ui, sans-serif')
      expect(css).toContain('--font-mono: JetBrains Mono, monospace')

      // 2. Verify computed font families for different contexts
      const heading = page.locator('h1')
      const body = page.locator('body')
      const headingFont = await heading.evaluate((el) => window.getComputedStyle(el).fontFamily)
      const bodyFont = await body.evaluate((el) => window.getComputedStyle(el).fontFamily)
      // THEN: assertion
      expect(headingFont).toMatch(/Bely Display|Georgia/)
      expect(bodyFont).toMatch(/Inter|system-ui/)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-035: should render with body font family and metrics',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: body font applied to paragraph
      await startServerWithSchema({
        name: 'test-app',
        design: {
          typeScale: {
            families: {
              body: {
                family: 'Inter',
                fallback: 'sans-serif',
                size: '16px',
                lineHeight: '1.5',
              },
            },
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'text',
                element: 'p',
                content: 'Body text',
              },
            ],
          },
        ],
      })

      // WHEN: paragraph uses theme.fonts.body
      await page.goto('/')

      // THEN: Three-step validation

      // 1. Verify CSS compilation contains body font
      const cssResponse = await page.request.get('/assets/output.css')
      // THEN: assertion
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--font-body: Inter, sans-serif')

      // 2. Verify computed font properties on paragraph
      const paragraph = page.locator('p')
      const fontFamily = await paragraph.evaluate((el) => window.getComputedStyle(el).fontFamily)
      const fontSize = await paragraph.evaluate((el) => window.getComputedStyle(el).fontSize)
      // THEN: body copy is 14px, a deliberate size.
      //
      // A bare `<p>` and a `text` component's body paragraph must render alike, or which element an
      // author reached for becomes a visual decision they did not make. `computeBodyClasses()` puts
      // body copy on the 14px rung (shadcn/ui's own body size, `text-sm`; DEC-1689 point 9), so the
      // base layer joins it there. If body copy should be 16px, the thing to change is
      // `computeBodyClasses()` AND this — never one of them.
      //
      // `text-md` sits at 17px, so a body paragraph drawn `text-md` reads 17px here and fails this,
      // which is the slip it exists to catch.
      expect(fontFamily).toContain('Inter')
      expect(fontSize).toBe('14px')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-036: should render with title font and text transformation',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: title font applied to heading
      await startServerWithSchema({
        name: 'test-app',
        design: {
          typeScale: {
            families: {
              title: {
                family: 'Bely Display',
                fallback: 'Georgia, serif',
                transform: 'lowercase',
                letterSpacing: '0.05em',
              },
            },
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'text',
                element: 'h1',
                content: 'Our Mission',
              },
            ],
          },
        ],
      })

      // WHEN: heading uses theme.fonts.title with transform
      await page.goto('/')

      // THEN: Three-step validation

      // 1. Verify CSS compilation contains title font
      const cssResponse = await page.request.get('/assets/output.css')
      // THEN: assertion
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      // THEN: assertion
      expect(css).toContain('--font-title: Bely Display, Georgia, serif')

      // 2. Verify computed text transform and letter spacing
      const heading = page.locator('h1')
      const textTransform = await heading.evaluate(
        (el) => window.getComputedStyle(el).textTransform
      )
      const letterSpacing = await heading.evaluate(
        (el) => window.getComputedStyle(el).letterSpacing
      )
      // THEN: assertion
      expect(textTransform).toBe('lowercase')
      expect(letterSpacing).not.toBe('normal')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-093: a declared type-scale step utility survives beside a text colour on the same element, variants included',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app declaring an `h1` and a `body` rung, and three elements
      //        whose className pairs a step utility with a text COLOUR — the
      //        combination the manual promises ("applying it sets the size and
      //        folds in the leading, weight and tracking in one class")
      await startServerWithSchema({
        name: 'type-scale-merge-app',
        design: {
          typeScale: {
            steps: {
              h1: { size: '48px', lineHeight: 1.25, weight: 600 },
              body: { size: '1rem', lineHeight: 1.6 },
            },
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Release notes', description: 'Type scale merge' },
            components: [
              {
                type: 'text',
                element: 'h1',
                content: 'Release notes',
                props: { 'data-testid': 'title', className: 'text-h1 text-foreground' },
              },
              {
                type: 'text',
                element: 'p',
                content: 'Version 4 ships the new importer.',
                props: {
                  'data-testid': 'lede',
                  className: 'md:text-h1 hover:text-body text-muted-foreground',
                },
              },
              {
                type: 'text',
                element: 'span',
                content: 'Two sizes, one wins',
                props: { 'data-testid': 'two-steps', className: 'text-body text-h1' },
              },
            ],
          },
        ],
      })

      // WHEN: the page is rendered
      await page.goto('/')
      const classesOf = async (testId: string): Promise<readonly string[]> =>
        ((await page.getByTestId(testId).getAttribute('class')) ?? '').split(/\s+/)

      // THEN: the step and the colour both reach the heading — tailwind-merge
      // files the step under font SIZE, so a colour does not evict it
      const title = await classesOf('title')
      expect(title).toContain('text-foreground')
      expect(title).toContain('text-h1')

      // AND: the step's rung is what the heading is set in, not the body size
      const titleSize = await page
        .getByTestId('title')
        .evaluate((element) => window.getComputedStyle(element).fontSize)
      expect(titleSize).toBe('48px')

      // AND: a VARIANT of a step survives beside a colour too
      const lede = await classesOf('lede')
      expect(lede).toContain('text-muted-foreground')
      expect(lede).toContain('md:text-h1')
      expect(lede).toContain('hover:text-body')

      // AND: two steps on one element still conflict — they are two font sizes,
      // and the later one wins, exactly as two size utilities do
      const twoSteps = await classesOf('two-steps')
      expect(twoSteps).toContain('text-h1')
      expect(twoSteps).not.toContain('text-body')
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 14 @spec tests - see individual @spec tests for exhaustive criteria
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-096: a heading with no title face follows the body face, while the font-sans utility keeps naming the default',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      const body = { family: 'Quayside Text', fallback: 'serif' }
      const fontOf = (testId: string) =>
        page.getByTestId(testId).evaluate((el) => window.getComputedStyle(el).fontFamily)

      // GIVEN: An app that names one body family and no title family
      await startServerWithSchema({
        name: 'test-app',
        design: { typeScale: { families: { body } } },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                type: 'text',
                element: 'h1',
                content: 'Harbour fees',
                props: { 'data-testid': 'heading' },
              },
              {
                type: 'text',
                element: 'p',
                content: 'Paid at the quay.',
                props: { 'data-testid': 'paragraph' },
              },
            ],
          },
        ],
      })
      const fonts: string[] = []
      page.on('request', (request) => {
        if (request.resourceType() === 'font') fonts.push(request.url())
      })

      // WHEN: The page is rendered
      await page.goto('/')
      await page.evaluate(() => document.fonts.ready.then(() => undefined))

      // THEN: The heading is set in the family the app named, as the paragraph
      // beside it is, and not in a typeface the config never mentions
      expect(await fontOf('paragraph')).toContain('Quayside Text')
      expect(await fontOf('heading')).toContain('Quayside Text')

      // AND: Nothing on the page draws Geist, so its file is not fetched
      expect(fonts.filter((url) => /geist/i.test(url))).toEqual([])

      // GIVEN: The same app with a title family too, and an element asking for
      // the sans-serif by its utility
      await startServerWithSchema(
        {
          name: 'test-app',
          design: {
            typeScale: { families: { body, title: { family: 'Quayside Display' } } },
          },
          pages: [
            {
              name: 'home',
              path: '/',
              components: [
                {
                  type: 'text',
                  element: 'h1',
                  content: 'Harbour fees',
                  props: { 'data-testid': 'heading' },
                },
                {
                  type: 'text',
                  element: 'p',
                  content: 'Paid at the quay.',
                  props: { 'data-testid': 'sans', className: 'font-sans' },
                },
              ],
            },
          ],
        },
        { freshDatabase: true }
      )

      // WHEN: The page is rendered
      await page.goto('/', { waitUntil: 'domcontentloaded' })

      // THEN: The title family still wins over the body family
      expect(await fontOf('heading')).toContain('Quayside Display')

      // AND: Declaring `body` did not redefine the sans-serif: a serif body
      // must not turn `font-sans` into a serif, and `sans` is the key that does
      expect(await fontOf('sans')).toContain('Geist')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-097: a heading carrying a step utility is set in the weight that step declares, heavier or lighter than the heading default',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: An app whose ladder gives `h1` a heavy weight, `h2` a light one,
      // and `h3` no weight at all, and one heading of each level carrying its
      // own step utility
      await startServerWithSchema({
        name: 'type-scale-weight-app',
        design: {
          typeScale: {
            steps: {
              h1: { size: '40px', lineHeight: 1.2, weight: 800 },
              h2: { size: '28px', lineHeight: 1.3, weight: 300 },
              h3: { size: '22px', lineHeight: 1.4 },
            },
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Harbour fees', description: 'Type scale weights' },
            components: [
              {
                type: 'text',
                element: 'h1',
                content: 'Harbour fees',
                props: { 'data-testid': 'h1', className: 'text-h1' },
              },
              {
                type: 'text',
                element: 'h2',
                content: 'Mooring by the night',
                props: { 'data-testid': 'h2', className: 'text-h2' },
              },
              {
                type: 'text',
                element: 'h3',
                content: 'Winter rates',
                props: { 'data-testid': 'h3', className: 'text-h3' },
              },
            ],
          },
        ],
      })

      // WHEN: The page is rendered
      await page.goto('/')

      // THEN: The step's size reaches each heading, so the utility is in the
      // stylesheet and applied (the positive control for the weight below)
      await expect(page.getByTestId('h1')).toHaveCSS('font-size', '40px')
      await expect(page.getByTestId('h2')).toHaveCSS('font-size', '28px')

      // AND: The `h1` is set in the 800 its step declares, not the heading
      // default of 600
      await expect(page.getByTestId('h1')).toHaveCSS('font-weight', '800')

      // AND: A step lighter than the default wins too, so the step's weight
      // replaces the default rather than only adding to it
      await expect(page.getByTestId('h2')).toHaveCSS('font-weight', '300')

      // AND: A step that declares no weight leaves the heading default alone
      await expect(page.getByTestId('h3')).toHaveCSS('font-size', '22px')
      await expect(page.getByTestId('h3')).toHaveCSS('font-weight', '600')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-098: a heading carrying a step utility is set in the letter spacing that step declares, wider or tighter than the heading default',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: An app whose ladder opens `h1` up to 0.05em, closes `h2` to
      // -0.05em, and gives `h3` no letter spacing at all, and one heading of
      // each level carrying its own step utility
      await startServerWithSchema({
        name: 'type-scale-tracking-app',
        design: {
          typeScale: {
            steps: {
              h1: { size: '40px', lineHeight: 1.2, letterSpacing: '0.05em' },
              h2: { size: '20px', lineHeight: 1.3, letterSpacing: '-0.05em' },
              h3: { size: '24px', lineHeight: 1.4 },
            },
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Harbour fees', description: 'Type scale tracking' },
            components: [
              {
                type: 'text',
                element: 'h1',
                content: 'HARBOUR FEES',
                props: { 'data-testid': 'h1', className: 'text-h1' },
              },
              {
                type: 'text',
                element: 'h2',
                content: 'Mooring by the night',
                props: { 'data-testid': 'h2', className: 'text-h2' },
              },
              {
                type: 'text',
                element: 'h3',
                content: 'Winter rates',
                props: { 'data-testid': 'h3', className: 'text-h3' },
              },
            ],
          },
        ],
      })

      // WHEN: The page is rendered
      await page.goto('/')

      // THEN: The step's size reaches each heading, so the utility is in the
      // stylesheet and applied (the positive control for the tracking below)
      await expect(page.getByTestId('h1')).toHaveCSS('font-size', '40px')
      await expect(page.getByTestId('h2')).toHaveCSS('font-size', '20px')

      // AND: The `h1` is set in the 0.05em (2px at 40px) its step declares,
      // not the heading default of -0.025em
      await expect(page.getByTestId('h1')).toHaveCSS('letter-spacing', '2px')

      // AND: A step tighter than the default wins too (-1px at 20px), so the
      // step's tracking replaces the default rather than only adding to it
      await expect(page.getByTestId('h2')).toHaveCSS('letter-spacing', '-1px')

      // AND: A step that declares no letter spacing keeps the heading's tight
      // default, -0.025em, which is -0.6px at 24px
      await expect(page.getByTestId('h3')).toHaveCSS('font-size', '24px')
      await expect(page.getByTestId('h3')).toHaveCSS('letter-spacing', '-0.6px')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-TYPOGRAPHY-REGRESSION: user can complete full fonts workflow',
    { tag: ['@regression', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // OPTIMIZATION: Consolidated from 12 startServerWithSchema calls to 3
      // Group 1 (Tests 001-003, 005, 007, 010): Comprehensive font system with all categories
      // Group 2 (Tests 004, 006, 012): Title font with italic/letterSpacing/transform variations
      // Group 3 (Tests 008, 009, 011): Font URL loading tests

      // Group 1: Comprehensive font system with multiple categories and elements
      await test.step('Setup: Start server with comprehensive font system', async () => {
        await startServerWithSchema({
          name: 'test-app',
          design: {
            typeScale: {
              families: {
                body: {
                  family: 'Inter',
                  fallback: 'system-ui, sans-serif',
                  weights: [300, 400, 500, 600, 700],
                  size: '16px',
                  lineHeight: '1.5',
                },
                title: {
                  family: 'Bely Display',
                  fallback: 'Georgia, serif',
                },
                label: {
                  family: 'Inter',
                  fallback: 'sans-serif',
                  transform: 'uppercase',
                },
                mono: {
                  family: 'JetBrains Mono',
                  fallback: 'monospace',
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
                // Test 003: Font weights
                {
                  type: 'container',
                  props: {
                    'data-testid': 'font-weights',
                    className: 'flex flex-col gap-4 p-5',
                  },
                  children: [
                    {
                      type: 'container',
                      props: { className: 'font-body font-light text-lg' },
                      children: ['Font Weight 300 - Light'],
                    },
                    {
                      type: 'container',
                      props: { className: 'font-body font-bold text-lg' },
                      children: ['Font Weight 700 - Bold'],
                    },
                  ],
                },
                // Test 007: Label with uppercase transform
                {
                  type: 'container',
                  props: {
                    'data-testid': 'label',
                    className: 'font-label text-sm p-2 uppercase',
                  },
                  children: ['Label Text'],
                },
                // Test 010: Typography heading
                {
                  type: 'text',
                  element: 'h1',
                  props: { 'data-testid': 'typography-heading' },
                  content: 'Typography System',
                },
              ],
            },
          ],
        })
        // domcontentloaded: a later setup in this regression test declares a
        // Google Fonts URL (fonts.googleapis.com) rendered as
        // <link rel="stylesheet">; the CI runner's default-deny egress makes
        // it unreachable, so the default `load` hangs past the 45s
        // navigationTimeout. Assertions read server-served /assets/output.css
        // and computed styles — domcontentloaded is sufficient.
        await page.goto('/', { waitUntil: 'domcontentloaded' })
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-025: Validate font family as required property', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--font-body: Inter')
        const body = page.locator('body')
        const fontFamily = await body.evaluate((el) => window.getComputedStyle(el).fontFamily)
        expect(fontFamily).toContain('Inter')
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-026: Validate graceful fallback for missing fonts', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--font-body: Inter, system-ui, sans-serif')
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-027: Validate weight values from 100-900', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--font-body: Inter')
        const light = page.locator('[data-testid="font-weights"] > div').nth(0)
        const bold = page.locator('[data-testid="font-weights"] > div').nth(1)
        const lightWeight = await light.evaluate((el) => window.getComputedStyle(el).fontWeight)
        const boldWeight = await bold.evaluate((el) => window.getComputedStyle(el).fontWeight)
        expect(lightWeight).toBe('300')
        expect(boldWeight).toBe('700')
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-029: Validate typography metrics for body text', async () => {
        const body = page.locator('body')
        const fontSize = await body.evaluate((el) => window.getComputedStyle(el).fontSize)
        const lineHeight = await body.evaluate((el) => window.getComputedStyle(el).lineHeight)
        expect(fontSize).toBe('16px')
        expect(lineHeight).toBe('24px')
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-031: Validate text transform', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--font-label: Inter, sans-serif')
        const label = page.locator('[data-testid="label"]')
        const textTransform = await label.evaluate(
          (el) => window.getComputedStyle(el).textTransform
        )
        expect(textTransform).toBe('uppercase')
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-034: Validate semantic font system', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--font-title: Bely Display, Georgia, serif')
        expect(css).toContain('--font-body: Inter, system-ui, sans-serif')
        expect(css).toContain('--font-mono: JetBrains Mono, monospace')
        const heading = page.locator('h1')
        // The text component declares element: 'h1' in the Group 1 setup, so the
        // heading is server-rendered — assert it reached the DOM.
        await expect(heading).toBeVisible()
      })

      // Group 2: Title font with specific styles (italic, letterSpacing, transform conflict with Group 1)
      await test.step('Setup: Start server with title font italic style', async () => {
        await startServerWithSchema({
          name: 'test-app',
          design: {
            typeScale: {
              families: {
                title: {
                  family: 'Georgia',
                  style: 'italic',
                  letterSpacing: '0.05em',
                  transform: 'lowercase',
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
                  type: 'text',
                  element: 'h1',
                  props: { 'data-testid': 'italic-heading' },
                  content: 'Italic Heading',
                },
              ],
            },
          ],
        })
        // domcontentloaded: see the first page.goto in this regression test.
        await page.goto('/', { waitUntil: 'domcontentloaded' })
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-028: Validate italic style', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--font-title: Georgia')
        const heading = page.locator('h1')
        const fontStyle = await heading.evaluate((el) => window.getComputedStyle(el).fontStyle)
        expect(fontStyle).toBe('italic')
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-030: Validate character spacing', async () => {
        const heading = page.locator('h1')
        const letterSpacing = await heading.evaluate(
          (el) => window.getComputedStyle(el).letterSpacing
        )
        expect(letterSpacing).not.toBe('normal')
        expect(letterSpacing).not.toBe('0px')
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-036: Render with title font and text transformation', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--font-title: Georgia')
        const heading = page.locator('h1')
        const textTransform = await heading.evaluate(
          (el) => window.getComputedStyle(el).textTransform
        )
        const letterSpacing = await heading.evaluate(
          (el) => window.getComputedStyle(el).letterSpacing
        )
        expect(textTransform).toBe('lowercase')
        expect(letterSpacing).not.toBe('normal')
      })

      // Group 3: Font URL loading tests
      await test.step('Setup: Start server with font URL configuration', async () => {
        await startServerWithSchema({
          name: 'test-app',
          design: {
            typeScale: {
              families: {
                body: {
                  family: 'Inter',
                  fallback: 'system-ui, sans-serif',
                  weights: [400, 700],
                  style: 'normal',
                  size: '16px',
                  lineHeight: '1.5',
                  letterSpacing: '0',
                  transform: 'none',
                  url: 'https://fonts.googleapis.com/css2?family=Inter:wght@300..700',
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
                  type: 'text',
                  element: 'p',
                  content: 'Body text',
                },
              ],
            },
          ],
        })
        // domcontentloaded: see the first page.goto in this regression test.
        await page.goto('/', { waitUntil: 'domcontentloaded' })
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-032: Validate font URL for remote loading', async () => {
        const linkTag = page.locator('link[href*="fonts.googleapis.com/css2"]')
        await expect(linkTag).toHaveAttribute('rel', 'stylesheet')
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-033: Validate comprehensive typography settings', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--font-body: Inter, system-ui, sans-serif')
        const linkTag = page.locator('link[href*="fonts.googleapis.com/css2"]')
        await expect(linkTag).toHaveAttribute('rel', 'stylesheet')
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-035: Render with body font and metrics', async () => {
        const cssResponse = await page.request.get('/assets/output.css')
        expect(cssResponse.ok()).toBeTruthy()
        const css = await cssResponse.text()
        expect(css).toContain('--font-body: Inter')
        const paragraph = page.locator('p')
        const fontFamily = await paragraph.evaluate((el) => window.getComputedStyle(el).fontFamily)
        const fontSize = await paragraph.evaluate((el) => window.getComputedStyle(el).fontSize)
        // 14px, the body rung (`text-sm`, DEC-1689 point 9) — see the
        // `@spec` arm for why the base layer joins `computeBodyClasses()` there
        // rather than holding 16px.
        expect(fontFamily).toContain('Inter')
        expect(fontSize).toBe('14px')
      })

      // Group 4: a type-scale step beside a text colour (reboot: its own ladder)
      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-093: a type-scale step survives beside a text colour, variants included', async () => {
        await startServerWithSchema({
          name: 'test-app',
          design: {
            typeScale: { steps: { h1: { size: '48px', lineHeight: 1.25, weight: 600 } } },
          },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Release notes', description: 'Type scale merge' },
              components: [
                {
                  type: 'text',
                  element: 'h1',
                  content: 'Release notes',
                  props: { 'data-testid': 'title', className: 'text-h1 text-foreground' },
                },
                {
                  type: 'text',
                  element: 'p',
                  content: 'Version 4 ships the new importer.',
                  props: {
                    'data-testid': 'lede',
                    className: 'md:text-h1 hover:text-body text-muted-foreground',
                  },
                },
              ],
            },
          ],
        })
        await page.goto('/')
        const title = page.getByTestId('title')
        await expect(title).toHaveClass(/(^|\s)text-h1(\s|$)/)
        await expect(title).toHaveClass(/(^|\s)text-foreground(\s|$)/)
        await expect(title).toHaveCSS('font-size', '48px')
        const lede = page.getByTestId('lede')
        await expect(lede).toHaveClass(/(^|\s)md:text-h1(\s|$)/)
        await expect(lede).toHaveClass(/(^|\s)hover:text-body(\s|$)/)
        await expect(lede).toHaveClass(/(^|\s)text-muted-foreground(\s|$)/)
      })

      await test.step("APP-DESIGN-SYSTEM-FOUNDATIONS-097: a heading carrying a step utility is set in that step's weight", async () => {
        await startServerWithSchema({
          name: 'type-scale-weight-app',
          design: {
            typeScale: {
              steps: {
                h1: { size: '40px', lineHeight: 1.2, weight: 800 },
                h2: { size: '28px', lineHeight: 1.3, weight: 300 },
                h3: { size: '22px', lineHeight: 1.4 },
              },
            },
          },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Harbour fees', description: 'Type scale weights' },
              components: [
                {
                  type: 'text',
                  element: 'h1',
                  content: 'Harbour fees',
                  props: { 'data-testid': 'h1', className: 'text-h1' },
                },
                {
                  type: 'text',
                  element: 'h2',
                  content: 'Mooring by the night',
                  props: { 'data-testid': 'h2', className: 'text-h2' },
                },
                {
                  type: 'text',
                  element: 'h3',
                  content: 'Winter rates',
                  props: { 'data-testid': 'h3', className: 'text-h3' },
                },
              ],
            },
          ],
        })
        await page.goto('/')
        await expect(page.getByTestId('h1')).toHaveCSS('font-size', '40px')
        await expect(page.getByTestId('h2')).toHaveCSS('font-size', '28px')
        await expect(page.getByTestId('h1')).toHaveCSS('font-weight', '800')
        await expect(page.getByTestId('h2')).toHaveCSS('font-weight', '300')
        await expect(page.getByTestId('h3')).toHaveCSS('font-size', '22px')
        await expect(page.getByTestId('h3')).toHaveCSS('font-weight', '600')
      })

      await test.step("APP-DESIGN-SYSTEM-FOUNDATIONS-098: a heading carrying a step utility is set in that step's letter spacing", async () => {
        await startServerWithSchema({
          name: 'type-scale-tracking-app',
          design: {
            typeScale: {
              steps: {
                h1: { size: '40px', lineHeight: 1.2, letterSpacing: '0.05em' },
                h2: { size: '20px', lineHeight: 1.3, letterSpacing: '-0.05em' },
                h3: { size: '24px', lineHeight: 1.4 },
              },
            },
          },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Harbour fees', description: 'Type scale tracking' },
              components: [
                {
                  type: 'text',
                  element: 'h1',
                  content: 'HARBOUR FEES',
                  props: { 'data-testid': 'h1', className: 'text-h1' },
                },
                {
                  type: 'text',
                  element: 'h2',
                  content: 'Mooring by the night',
                  props: { 'data-testid': 'h2', className: 'text-h2' },
                },
                {
                  type: 'text',
                  element: 'h3',
                  content: 'Winter rates',
                  props: { 'data-testid': 'h3', className: 'text-h3' },
                },
              ],
            },
          ],
        })
        await page.goto('/')
        await expect(page.getByTestId('h1')).toHaveCSS('font-size', '40px')
        await expect(page.getByTestId('h2')).toHaveCSS('font-size', '20px')
        await expect(page.getByTestId('h1')).toHaveCSS('letter-spacing', '2px')
        await expect(page.getByTestId('h2')).toHaveCSS('letter-spacing', '-1px')
        await expect(page.getByTestId('h3')).toHaveCSS('font-size', '24px')
        await expect(page.getByTestId('h3')).toHaveCSS('letter-spacing', '-0.6px')
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-096: a heading with no title face follows the body face', async () => {
        const body = { family: 'Quayside Text', fallback: 'serif' }
        const fontOf = (testId: string) =>
          page.getByTestId(testId).evaluate((el) => window.getComputedStyle(el).fontFamily)

        await startServerWithSchema(
          {
            name: 'test-app',
            design: { typeScale: { families: { body } } },
            pages: [homePage({ 'data-testid': 'paragraph' })],
          },
          { freshDatabase: true }
        )
        const fonts: string[] = []
        const recordFont = (request: Request) => {
          if (request.resourceType() === 'font') fonts.push(request.url())
        }
        page.on('request', recordFont)
        await page.goto('/')
        await page.evaluate(() => document.fonts.ready.then(() => undefined))
        page.off('request', recordFont)
        expect(await fontOf('paragraph')).toContain('Quayside Text')
        expect(await fontOf('heading')).toContain('Quayside Text')
        expect(fonts.filter((url) => /geist/i.test(url))).toEqual([])

        await startServerWithSchema(
          {
            name: 'test-app',
            design: {
              typeScale: { families: { body, title: { family: 'Quayside Display' } } },
            },
            pages: [homePage({ 'data-testid': 'sans', className: 'font-sans' })],
          },
          { freshDatabase: true }
        )
        await page.goto('/', { waitUntil: 'domcontentloaded' })
        expect(await fontOf('heading')).toContain('Quayside Display')
        expect(await fontOf('sans')).toContain('Geist')
      })
    }
  )
})
