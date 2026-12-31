/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectTokenBound, expectTokenValue } from '@/specs/fixtures/token-contract'

/** The primary role: the `--color-*` theme variable first, the shadcn variable as fallback. */
const PRIMARY = ['--color-primary', '--primary'] as const

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Define Pages Array and Page Identifiers
 *
 * Source: docs/user-stories/as-developer/pages/creating-pages.md
 * User Story: US-PAGES-CREATING-PAGES-DEFINE-IDENT
 *
 * Test Organization:
 * 1. @spec tests - 16 tests covering individual acceptance criteria
 * 2. @regression test - ONE merged workflow test across all sub-stories
 */

test.describe('US-PAGES-CREATING-PAGES-DEFINE-IDENT: Define Pages Array and Page Identifiers', () => {
  // ─── Sub-story: US-PAGES-CREATING-PAGES-001: Define Pages Array ────────────────────────────────────────────

  // ============================================================================
  // SPECIFICATION TESTS (@spec)
  // One test per spec in schema - defines EXHAUSTIVE acceptance criteria
  // ============================================================================

  test(
    'APP-PAGES-001: should validate as pages array with minimum 1 item',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a pages array with single page
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Home Page', description: 'Home page description' },
            components: [],
          },
        ],
      })

      // WHEN: array contains one complete page configuration
      await page.goto('/')

      // THEN: it should validate as pages array with minimum 1 item
      await expect(page.locator('[data-testid="page-home"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-002: should validate with minimal configuration',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page with required properties only
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'about',
            path: '/about',
            meta: { lang: 'en-US', title: 'About Us', description: 'About us page' },
            components: [],
          },
        ],
      })

      // WHEN: page has name, path, meta, and sections
      await page.goto('/about')

      // THEN: it should validate with minimal configuration
      await expect(page).toHaveTitle('About Us')
      await expect(page.locator('[data-testid="page-about"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-003: should accept complete page configuration',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page with all optional properties
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: 'homepage',
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Welcome', description: 'Welcome page' },
            components: [],
            scripts: { features: { analytics: true } },
          },
        ],
      })

      // WHEN: page includes id and scripts
      await page.goto('/')

      // THEN: it should accept complete page configuration
      await expect(page.locator('[data-page-id="homepage"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-004: should accept root path for homepage',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page with home path
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Home', description: 'Home page' },
            components: [],
          },
        ],
      })

      // WHEN: path is '/'
      await page.goto('/')

      // THEN: it should accept root path for homepage
      await expect(page).toHaveURL(/\/$/)
      await expect(page).toHaveTitle('Home')
    }
  )

  test(
    'APP-PAGES-005: should accept nested URL paths',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page with nested path
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'pricing',
            path: '/products/pricing',
            meta: { lang: 'en-US', title: 'Pricing', description: 'Pricing page' },
            components: [],
          },
        ],
      })

      // WHEN: path is '/products/pricing'
      await page.goto('/products/pricing')

      // THEN: it should accept nested URL paths
      await expect(page).toHaveURL(/\/products\/pricing/)
      await expect(page).toHaveTitle('Pricing')
    }
  )

  test(
    'APP-PAGES-006: should support direct component definitions in sections',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page with sections containing direct components
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'simple_page',
            path: '/simple',
            meta: { lang: 'en-US', title: 'Simple', description: 'Simple page' },
            components: [
              {
                type: 'container',
                element: 'section',
                props: { id: 'hero' },
                children: [{ type: 'text', element: 'h1', props: {}, content: 'Welcome' }],
              },
            ],
          },
        ],
      })

      // WHEN: sections has type, props, and children
      await page.goto('/simple')

      // THEN: it should support direct component definitions in sections
      await expect(page.locator('section#hero h1')).toHaveText('Welcome')
    }
  )

  test(
    'APP-PAGES-007: should support component references with $variable syntax',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page with sections containing component references
      await startServerWithSchema({
        name: 'test-app',
        components: [
          {
            name: 'hero',
            type: 'container',
            element: 'section',
            props: { id: 'hero' },
            children: [{ type: 'text', element: 'h1', content: '$title' }],
          },
        ],
        pages: [
          {
            name: 'landing',
            path: '/landing',
            meta: { lang: 'en-US', title: 'Landing', description: 'Landing page' },
            components: [{ component: 'hero', vars: { title: 'Welcome to Our Platform' } }],
          },
        ],
      })

      // WHEN: sections references components with variable substitution
      await page.goto('/landing')

      // THEN: it should support component references with $variable syntax
      await expect(page.locator('section#hero h1')).toHaveText('Welcome to Our Platform')
    }
  )

  test(
    'APP-PAGES-009: should manage client-side scripts and features',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page with scripts configuration
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'interactive',
            path: '/interactive',
            meta: { lang: 'en-US', title: 'Interactive', description: 'Interactive page' },
            scripts: {
              features: { analytics: true, chatWidget: true },
              external: [{ src: 'https://cdn.example.com/script.js', async: true }],
            },
            components: [],
          },
        ],
      })

      // WHEN: scripts includes features, external scripts, and config
      await page.goto('/interactive')

      // THEN: it should manage client-side scripts and features
      await expect(page.locator('script[src="https://cdn.example.com/script.js"]')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-010: should support multiple page configurations',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: multiple pages in array
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Home', description: 'Home page' },
            components: [],
          },
          {
            name: 'about',
            path: '/about',
            meta: { lang: 'en-US', title: 'About', description: 'About page' },
            components: [],
          },
          {
            name: 'pricing',
            path: '/pricing',
            meta: { lang: 'en-US', title: 'Pricing', description: 'Pricing page' },
            components: [],
          },
          {
            name: 'contact',
            path: '/contact',
            meta: { lang: 'en-US', title: 'Contact', description: 'Contact page' },
            components: [],
          },
        ],
      })

      // WHEN: pages array contains [homepage, about, pricing, contact]
      await page.goto('/')
      // THEN: assertion
      await expect(page).toHaveTitle('Home')
      // WHEN: user navigates to the page
      await page.goto('/about')
      // THEN: assertion
      await expect(page).toHaveTitle('About')
      // WHEN: user navigates to the page
      await page.goto('/pricing')
      // THEN: assertion
      await expect(page).toHaveTitle('Pricing')

      // THEN: it should support multiple page configurations
    }
  )

  test(
    'APP-PAGES-011: should enable component reusability across pages via $ref',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page supporting reusable components
      await startServerWithSchema({
        name: 'test-app',
        components: [
          {
            name: 'cta',
            type: 'container',
            children: [{ type: 'button', children: ['$label'] }],
          },
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Home', description: 'Home page' },
            components: [{ component: 'cta', vars: { label: 'Get Started' } }],
          },
          {
            name: 'pricing',
            path: '/pricing',
            meta: { lang: 'en-US', title: 'Pricing', description: 'Pricing page' },
            components: [{ component: 'cta', vars: { label: 'Buy Now' } }],
          },
        ],
      })

      // WHEN: components are defined at app level and referenced in sections
      await page.goto('/')
      // THEN: assertion
      await expect(page.locator('button')).toHaveText('Get Started')
      // WHEN: user navigates to the page
      await page.goto('/pricing')
      // THEN: assertion
      await expect(page.locator('button')).toHaveText('Buy Now')

      // THEN: it should enable component reusability across pages via $ref
    }
  )

  // ─── Sub-story: US-PAGES-CREATING-PAGES-002: Page Identifiers ────────────────────────────────────────────

  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'APP-PAGES-ID-001: should validate as unique identifier',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page ID as string
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: 'home-page-123',
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Home', description: 'Home page description' },
            components: [],
          },
        ],
      })

      // WHEN: value is 'home-page-123'
      await page.goto('/')

      // THEN: it should validate as unique identifier
      await expect(page.locator('[data-page-id="home-page-123"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-ID-002: should follow shared ID pattern from common definitions',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page ID referencing common definition
      // WHEN: schema uses $ref to definitions.schema.json#/definitions/id
      // THEN: it should follow shared ID pattern from common definitions
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: 'page-1',
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Home', description: 'Home' },
            components: [],
          },
        ],
      })
      // WHEN: user navigates to the page
      await page.goto('/')
      // THEN: assertion
      await expect(page.locator('[data-page-id="page-1"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-ID-003: should allow auto-generated ID (ID is optional)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page without explicit ID
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Home', description: 'Home' },
            components: [],
          },
        ],
      })

      // WHEN: ID property is omitted
      await page.goto('/')

      // THEN: it should allow auto-generated ID (ID is optional)
      await expect(page.locator('[data-testid="page-home"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-ID-004: should accept UUID as identifier',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page ID with UUID format
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '550e8400-e29b-41d4-a716-446655440000',
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Home', description: 'Home' },
            components: [],
          },
        ],
      })

      // WHEN: value is '550e8400-e29b-41d4-a716-446655440000'
      await page.goto('/')

      // THEN: it should accept UUID as identifier
      await expect(
        page.locator('[data-page-id="550e8400-e29b-41d4-a716-446655440000"]')
      ).toBeVisible()
    }
  )

  test(
    'APP-PAGES-ID-005: should accept numeric string identifiers',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page ID with numeric string
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '12345',
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Home', description: 'Home' },
            components: [],
          },
        ],
      })

      // WHEN: value is '12345'
      await page.goto('/')

      // THEN: it should accept numeric string identifiers
      await expect(page.locator('[data-page-id="12345"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-ID-006: should ensure uniqueness across all pages in array',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: page IDs across multiple pages
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: 'page-1',
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Home', description: 'Home' },
            components: [],
          },
          {
            id: 'page-2',
            name: 'about',
            path: '/about',
            meta: { lang: 'en-US', title: 'About', description: 'About' },
            components: [],
          },
          {
            id: 'page-3',
            name: 'contact',
            path: '/contact',
            meta: { lang: 'en-US', title: 'Contact', description: 'Contact' },
            components: [],
          },
        ],
      })

      // WHEN: each page has unique ID
      await page.goto('/')
      // THEN: assertion
      await expect(page.locator('[data-page-id="page-1"]')).toBeVisible()
      // WHEN: user navigates to the page
      await page.goto('/about')
      // THEN: assertion
      await expect(page.locator('[data-page-id="page-2"]')).toBeVisible()
      // WHEN: user navigates to the page
      await page.goto('/contact')
      // THEN: assertion
      await expect(page.locator('[data-page-id="page-3"]')).toBeVisible()

      // THEN: it should ensure uniqueness across all pages in array
    }
  )

  // ─── Merged @regression ─────────────────────────────────────────────

  test(
    'APP-PAGES-DEFINE-IDENT-REGRESSION: developer defines pages array and unique page identifiers across full workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // 240_000 ms aligned with sibling pages/creating-pages regressions
      // — on a loaded CI runner the cumulative startServerWithSchema + page.goto cost passes the
      // 180s default. Same budget as the migrations/schema-evolution regressions.
      test.setTimeout(240_000)

      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'system' AND table_name = 'schema_checksum') THEN EXECUTE 'TRUNCATE system.schema_checksum'; END IF; END $$;`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      }

      // ── US-PAGES-CREATING-PAGES-001: Define Pages Array ──────────────────────────────────
      // ============================================================================
      // SPECIFICATION TESTS (@spec)
      // One test per spec in schema - defines EXHAUSTIVE acceptance criteria
      // ============================================================================

      // OPTIMIZATION: Consolidated from 17 startServerWithSchema calls to 3
      // Group 1: Comprehensive multi-page with scripts, metadata - covers 001-006, 009-010, 012, 016
      // Group 2: Components with multiple pages - covers 007, 011, 015
      // Group 3: Theme + Languages + Components (integration) - covers 013, 014, 017

      // ============================================================================
      // GROUP 1: Comprehensive multi-page configuration
      // Covers tests: 001, 002, 003, 004, 005, 006, 009, 010, 012, 016
      // ============================================================================
      await test.step('Setup: Start server with comprehensive multi-page configuration', async () => {
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            // 001, 004, 010: home page (root path)
            {
              id: 'homepage',
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Home', description: 'Home page description' },
              components: [],
              scripts: { features: { analytics: true } },
            },
            // 002, 010: about page
            {
              name: 'about',
              path: '/about',
              meta: { lang: 'en-US', title: 'About Us', description: 'About us page' },
              components: [],
            },
            // 005: nested path
            {
              name: 'pricing',
              path: '/products/pricing',
              meta: { lang: 'en-US', title: 'Pricing', description: 'Pricing page' },
              components: [],
            },
            // 010: contact page
            {
              name: 'contact',
              path: '/contact',
              meta: { lang: 'en-US', title: 'Contact', description: 'Contact page' },
              components: [],
            },
            // 006: direct sections with section#hero h1
            {
              name: 'simple_page',
              path: '/simple',
              meta: { lang: 'en-US', title: 'Simple', description: 'Simple page' },
              components: [
                {
                  type: 'container',
                  element: 'section',
                  props: { id: 'hero' },
                  children: [{ type: 'text', element: 'h1', props: {}, content: 'Welcome' }],
                },
              ],
            },
            // 009: scripts (external)
            {
              name: 'interactive',
              path: '/interactive',
              meta: { lang: 'en-US', title: 'Interactive', description: 'Interactive page' },
              scripts: {
                features: { analytics: true, chatWidget: true },
                external: [{ src: 'https://cdn.example.com/script.js', async: true }],
              },
              components: [],
            },
            // 012: complete metadata
            {
              name: 'product_page',
              path: '/product',
              meta: {
                lang: 'en-US',
                title: 'Amazing Product',
                description: 'The best product ever',
                openGraph: {
                  title: 'Amazing Product',
                  image: 'https://example.com/og-image.jpg',
                },
                twitterCard: {
                  card: 'summary_large_image',
                  image: 'https://example.com/twitter-image.jpg',
                },
                structuredData: {
                  '@type': 'Product',
                  name: 'Amazing Product',
                  offers: { price: '99.99', priceCurrency: 'USD' },
                },
                analytics: { googleAnalytics: { id: 'G-XXXXXXXXXX' } },
              },
              components: [],
            },
            // 016: responsive design
            {
              name: 'responsive',
              path: '/responsive',
              meta: { lang: 'en-US', title: 'Responsive', description: 'Responsive page' },
              components: [
                {
                  type: 'container',
                  element: 'section',
                  props: { className: 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4' },
                  children: [
                    {
                      type: 'container',
                      props: { className: 'text-sm md:text-base lg:text-lg' },
                      children: ['Responsive Text'],
                    },
                  ],
                },
              ],
            },
          ],
        })
      })

      await test.step('APP-PAGES-001: Validates as pages array with minimum 1 item', async () => {
        await page.goto('/')
        await expect(page.locator('[data-testid="page-home"]')).toBeVisible()
      })

      await test.step('APP-PAGES-002: Validates with minimal configuration', async () => {
        await page.goto('/about')
        await expect(page).toHaveTitle('About Us')
        await expect(page.locator('[data-testid="page-about"]')).toBeVisible()
      })

      await test.step('APP-PAGES-003: Accepts complete page configuration', async () => {
        await page.goto('/')
        await expect(page.locator('[data-page-id="homepage"]')).toBeVisible()
      })

      await test.step('APP-PAGES-004: Accepts root path for homepage', async () => {
        await page.goto('/')
        await expect(page).toHaveURL(/\/$/)
        await expect(page).toHaveTitle('Home')
      })

      await test.step('APP-PAGES-005: Accepts nested URL paths', async () => {
        await page.goto('/products/pricing')
        await expect(page).toHaveURL(/\/products\/pricing/)
        await expect(page).toHaveTitle('Pricing')
      })

      await test.step('APP-PAGES-006: Supports direct component definitions in sections', async () => {
        await page.goto('/simple')
        await expect(page.locator('section#hero h1')).toHaveText('Welcome')
      })

      await test.step('APP-PAGES-009: Manages client-side scripts and features', async () => {
        await page.goto('/interactive')
        await expect(page.locator('script[src="https://cdn.example.com/script.js"]')).toBeAttached()
      })

      await test.step('APP-PAGES-010: Supports multiple page configurations', async () => {
        await page.goto('/')
        await expect(page).toHaveTitle('Home')
        await page.goto('/about')
        await expect(page).toHaveTitle('About Us')
        await page.goto('/products/pricing')
        await expect(page).toHaveTitle('Pricing')
      })

      await test.step('APP-PAGES-018: Supports complete metadata configuration beyond basic SEO', async () => {
        await page.goto('/product')
        await expect(page).toHaveTitle('Amazing Product')
        await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
          'content',
          'Amazing Product'
        )
        await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute(
          'content',
          'summary_large_image'
        )
      })

      await test.step('APP-PAGES-019: Supports responsive design via className utilities', async () => {
        await page.goto('/responsive')
        const section = page.locator('section')
        await expect(section).toHaveClass(/grid/)
        await expect(section).toHaveClass(/grid-cols-1/)
        await expect(section).toHaveClass(/md:grid-cols-2/)
      })

      // ============================================================================
      // GROUP 2: Components with multiple pages
      // Covers tests: 007, 011, 015
      // ============================================================================
      await test.step('Setup: Start server with components configuration', async () => {
        await startServerWithSchema({
          name: 'test-app',
          components: [
            // 007: hero component with $variable
            {
              name: 'hero',
              type: 'container',
              element: 'section',
              props: { id: 'hero' },
              children: [
                { type: 'text', element: 'h1', content: '$title' },
                { type: 'button', children: ['$cta'] },
              ],
            },
            // 011: cta component
            {
              name: 'cta',
              type: 'container',
              children: [{ type: 'button', children: ['$label'] }],
            },
          ],
          pages: [
            // 007: landing page with hero component
            {
              name: 'landing',
              path: '/landing',
              meta: { lang: 'en-US', title: 'Landing', description: 'Landing page' },
              components: [
                {
                  component: 'hero',
                  vars: { title: 'Welcome to Our Platform', cta: 'Get Started' },
                },
              ],
            },
            // 011, 015: home with cta/hero components
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Home', description: 'Home page' },
              components: [
                { component: 'cta', vars: { label: 'Get Started' } },
                { component: 'hero', vars: { title: 'Welcome', cta: 'Get Started' } },
              ],
            },
            // 011, 015: pricing with cta/hero components
            {
              name: 'pricing',
              path: '/pricing',
              meta: { lang: 'en-US', title: 'Pricing', description: 'Pricing page' },
              components: [
                { component: 'cta', vars: { label: 'Buy Now' } },
                { component: 'hero', vars: { title: 'Pricing', cta: 'Buy Now' } },
              ],
            },
          ],
        })
      })

      await test.step('APP-PAGES-007: Supports component references with $variable syntax', async () => {
        await page.goto('/landing')
        await expect(page.locator('section#hero h1')).toHaveText('Welcome to Our Platform')
      })

      await test.step('APP-PAGES-011: Enables component reusability across pages via $ref', async () => {
        await page.goto('/')
        await expect(page.locator('button').first()).toHaveText('Get Started')
        await page.goto('/pricing')
        await expect(page.locator('button').first()).toHaveText('Buy Now')
      })

      await test.step('APP-PAGES-020: Composes pages from reusable components', async () => {
        await page.goto('/')
        await expect(page.locator('h1')).toHaveText('Welcome')
        await expect(page.locator('button').last()).toHaveText('Get Started')
        await page.goto('/pricing')
        await expect(page.locator('h1')).toHaveText('Pricing')
        await expect(page.locator('button').last()).toHaveText('Buy Now')
      })

      // ============================================================================
      // GROUP 3: Theme + Languages + Components (integration test)
      // Covers tests: 013, 014, 017
      // ============================================================================
      await test.step('Setup: Start server with theme, languages, and components', async () => {
        await startServerWithSchema({
          name: 'test-app',
          design: { colors: { primary: '#3B82F6', secondary: '#10B981' } },
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English' },
              { code: 'fr', locale: 'fr-FR', label: 'Français' },
            ],
            translations: { en: { 'hero.title': 'Welcome' }, fr: { 'hero.title': 'Bienvenue' } },
          },
          components: [
            {
              name: 'hero',
              type: 'container',
              element: 'section',
              props: { className: 'bg-primary text-white py-12 md:py-20' },
              children: [
                {
                  type: 'text',
                  element: 'h1',
                  props: { className: 'font-sans text-2xl md:text-4xl' },
                  content: '$title',
                },
              ],
            },
          ],
          pages: [
            // 013: theme colors - page with bg-primary section
            {
              name: 'themed_home',
              path: '/themed',
              meta: { lang: 'en-US', title: 'Home', description: 'Home page' },
              components: [
                {
                  type: 'container',
                  element: 'section',
                  props: { className: 'bg-primary text-white' },
                  children: [
                    {
                      type: 'text',
                      element: 'h1',
                      props: { className: 'font-sans' },
                      content: 'Welcome',
                    },
                  ],
                },
              ],
            },
            // 014, 017: Single home page; the framework derives the localized
            // route from the canonical prefixed URL (/fr/) rather than a
            // distinct page declared at bare /fr.
            {
              name: 'home_english',
              path: '/',
              meta: { title: 'Home', description: 'Home page' },
              components: [{ component: 'hero', vars: { title: '$t:hero.title' } }],
            },
          ],
        })
      })

      await test.step('APP-PAGES-021: Applies global theme to page elements', async () => {
        await page.goto('/themed')
        const section = page.locator('section')
        await expectTokenValue(section, PRIMARY, '#3B82F6')
        await expectTokenBound(section, 'background-color', PRIMARY)
      })

      await test.step('APP-PAGES-022: Adapts page content based on selected language', async () => {
        await page.goto('/')
        await expect(page.locator('h1')).toHaveText('Welcome')
        await page.goto('/fr/')
        await expect(page.locator('h1')).toHaveText('Bienvenue')
      })

      await test.step('APP-PAGES-023: Demonstrates end-to-end integration of all page-building features', async () => {
        await page.goto('/')
        await expectTokenBound(page.locator('section'), 'background-color', PRIMARY)
        await expect(page.locator('h1')).toHaveText('Welcome')
        await page.goto('/fr/')
        await expect(page.locator('h1')).toHaveText('Bienvenue')
      })

      // ── US-PAGES-CREATING-PAGES-002: Page Identifiers ──────────────────────────────────
      await resetPublicSchema()

      // ============================================================================
      // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
      // ============================================================================

      // OPTIMIZATION: Consolidated from 6 startServerWithSchema calls to 2
      // Group 1: Tests with explicit IDs (001, 002, 004, 005, 006) - all pages in one setup
      // Group 2: Test 003 - page WITHOUT explicit ID (conflicting schema)

      // Group 1: Comprehensive setup with all ID formats and multiple pages
      await test.step('Setup: Start server with comprehensive ID configuration', async () => {
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            // 001: Custom string ID
            {
              id: 'home-page-123',
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Home', description: 'Home page description' },
              components: [],
            },
            // 002: Common pattern ID (page-1 style)
            {
              id: 'page-1',
              name: 'page_one',
              path: '/page-one',
              meta: { lang: 'en-US', title: 'Page One', description: 'Page One' },
              components: [],
            },
            // 004: UUID format ID
            {
              id: '550e8400-e29b-41d4-a716-446655440000',
              name: 'uuid_page',
              path: '/uuid-page',
              meta: { lang: 'en-US', title: 'UUID Page', description: 'UUID Page' },
              components: [],
            },
            // 005: Numeric string ID
            {
              id: '12345',
              name: 'numeric_page',
              path: '/numeric-page',
              meta: { lang: 'en-US', title: 'Numeric Page', description: 'Numeric Page' },
              components: [],
            },
            // 006: Additional pages for uniqueness test
            {
              id: 'page-2',
              name: 'about',
              path: '/about',
              meta: { lang: 'en-US', title: 'About', description: 'About' },
              components: [],
            },
            {
              id: 'page-3',
              name: 'contact',
              path: '/contact',
              meta: { lang: 'en-US', title: 'Contact', description: 'Contact' },
              components: [],
            },
          ],
        })
      })

      await test.step('APP-PAGES-ID-001: Validate as unique identifier', async () => {
        await page.goto('/')
        await expect(page.locator('[data-page-id="home-page-123"]')).toBeVisible()
      })

      await test.step('APP-PAGES-ID-002: Follow shared ID pattern from common definitions', async () => {
        await page.goto('/page-one')
        await expect(page.locator('[data-page-id="page-1"]')).toBeVisible()
      })

      await test.step('APP-PAGES-ID-004: Accept UUID as identifier', async () => {
        await page.goto('/uuid-page')
        await expect(
          page.locator('[data-page-id="550e8400-e29b-41d4-a716-446655440000"]')
        ).toBeVisible()
      })

      await test.step('APP-PAGES-ID-005: Accept numeric string identifiers', async () => {
        await page.goto('/numeric-page')
        await expect(page.locator('[data-page-id="12345"]')).toBeVisible()
      })

      await test.step('APP-PAGES-ID-006: Ensure uniqueness across all pages', async () => {
        await page.goto('/')
        await expect(page.locator('[data-page-id="home-page-123"]')).toBeVisible()
        await page.goto('/about')
        await expect(page.locator('[data-page-id="page-2"]')).toBeVisible()
        await page.goto('/contact')
        await expect(page.locator('[data-page-id="page-3"]')).toBeVisible()
      })

      // Group 2: Test 003 requires page WITHOUT explicit ID (conflicting schema)
      await test.step('Setup: Start server with auto-generated ID configuration', async () => {
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Home', description: 'Home' },
              components: [],
            },
          ],
        })
      })

      await test.step('APP-PAGES-ID-003: Allow auto-generated ID (ID is optional)', async () => {
        await page.goto('/')
        await expect(page.locator('[data-testid="page-home"]')).toBeVisible()
      })
    }
  )
})
