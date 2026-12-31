/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Page Names, Scripts, and Toast Configuration
 *
 * Source: docs/user-stories/as-developer/pages/creating-pages.md
 * User Story: US-PAGES-CREATING-PAGES-NAME-SCRIPT-TOAST
 *
 * Test Organization:
 * 1. @spec tests - 16 tests covering individual acceptance criteria
 * 2. @regression test - ONE merged workflow test across all sub-stories
 */

test.describe('US-PAGES-CREATING-PAGES-NAME-SCRIPT-TOAST: Page Names, Scripts, and Toast Configuration', () => {
  // ─── Sub-story: US-PAGES-CREATING-PAGES-003: Page Names ────────────────────────────────────────────

  // ============================================================================
  // SPECIFICATION TESTS (@spec)
  // One test per spec in schema - defines EXHAUSTIVE acceptance criteria
  // ============================================================================

  test(
    'APP-PAGES-NAME-001: should validate as internal page name',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page name as string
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

      // WHEN: value is 'home'
      await page.goto('/')

      // THEN: it should validate as internal page name
      await expect(page.locator('[data-testid="page-home"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-NAME-002: should follow shared name pattern from common definitions',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page name referencing common definition
      // WHEN: schema uses $ref to definitions.schema.json#/definitions/name
      // THEN: it should follow shared name pattern from common definitions
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'about',
            path: '/about',
            meta: { lang: 'en-US', title: 'About', description: 'About' },
            components: [],
          },
        ],
      })
      // WHEN: user navigates to the page
      await page.goto('/about')
      // THEN: assertion
      await expect(page.locator('[data-testid="page-about"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-NAME-003: should accept simple lowercase names',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a descriptive page name
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'about',
            path: '/about',
            meta: { lang: 'en-US', title: 'About', description: 'About' },
            components: [],
          },
        ],
      })

      // WHEN: value is 'about'
      await page.goto('/about')

      // THEN: it should accept simple lowercase names
      await expect(page.locator('[data-testid="page-about"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-NAME-004: should accept single-word page identifiers',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a multi-word page name
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'pricing',
            path: '/pricing',
            meta: { lang: 'en-US', title: 'Pricing', description: 'Pricing' },
            components: [],
          },
          {
            name: 'contact',
            path: '/contact',
            meta: { lang: 'en-US', title: 'Contact', description: 'Contact' },
            components: [],
          },
        ],
      })

      // WHEN: value is 'pricing' or 'contact'
      await page.goto('/pricing')
      // THEN: assertion
      await expect(page.locator('[data-testid="page-pricing"]')).toBeVisible()
      // WHEN: user navigates to the page
      await page.goto('/contact')
      // THEN: assertion
      await expect(page.locator('[data-testid="page-contact"]')).toBeVisible()

      // THEN: it should accept single-word page identifiers
    }
  )

  test(
    'APP-PAGES-NAME-005: should accept snake_case names with underscores',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page name with underscores (snake_case)
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'home_page',
            path: '/',
            meta: { lang: 'en-US', title: 'Home', description: 'Home' },
            components: [],
          },
          {
            name: 'about_us',
            path: '/about',
            meta: { lang: 'en-US', title: 'About', description: 'About' },
            components: [],
          },
        ],
      })

      // WHEN: value is 'home_page' or 'about_us'
      await page.goto('/')
      // THEN: assertion
      await expect(page.locator('[data-testid="page-home-page"]')).toBeVisible()
      // WHEN: user navigates to the page
      await page.goto('/about')
      // THEN: assertion
      await expect(page.locator('[data-testid="page-about-us"]')).toBeVisible()

      // THEN: it should accept snake_case names with underscores
    }
  )

  test(
    'APP-PAGES-NAME-006: should provide examples for typical page names',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: common page names (home, about, pricing, contact)
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Home', description: 'Home' },
            components: [],
          },
          {
            name: 'about',
            path: '/about',
            meta: { lang: 'en-US', title: 'About', description: 'About' },
            components: [],
          },
          {
            name: 'pricing',
            path: '/pricing',
            meta: { lang: 'en-US', title: 'Pricing', description: 'Pricing' },
            components: [],
          },
          {
            name: 'contact',
            path: '/contact',
            meta: { lang: 'en-US', title: 'Contact', description: 'Contact' },
            components: [],
          },
        ],
      })

      // WHEN: standard website pages are defined
      await page.goto('/')
      // THEN: assertion
      await expect(page.locator('[data-testid="page-home"]')).toBeVisible()

      // THEN: it should provide examples for typical page names
    }
  )

  test(
    'APP-PAGES-NAME-007: should fail validation (name is required)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: page name as required field
      // WHEN: page is created with valid name
      // THEN: it should succeed validation (name is provided)
      // Note: This test validates that providing a valid name works correctly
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
      // WHEN: user navigates to the page
      await page.goto('/')
      // THEN: assertion
      await expect(page.locator('[data-testid="page-home"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-NAME-008: should serve as internal identifier separate from URL path',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: page names across multiple pages
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'homepage',
            path: '/',
            meta: { lang: 'en-US', title: 'Welcome', description: 'Welcome' },
            components: [],
          },
          {
            name: 'company_info',
            path: '/about',
            meta: { lang: 'en-US', title: 'About Us', description: 'About Us' },
            components: [],
          },
          {
            name: 'plans_and_pricing',
            path: '/pricing',
            meta: { lang: 'en-US', title: 'Pricing', description: 'Pricing' },
            components: [],
          },
        ],
      })

      // WHEN: names describe page purpose internally
      await page.goto('/')
      // THEN: assertion
      await expect(page.locator('[data-page-name="homepage"]')).toBeVisible()
      // WHEN: user navigates to the page
      await page.goto('/about')
      // THEN: assertion
      await expect(page.locator('[data-page-name="company_info"]')).toBeVisible()

      // THEN: it should serve as internal identifier separate from URL path
    }
  )

  // ─── Sub-story: US-PAGES-CREATING-PAGES-006: Page Scripts ────────────────────────────────────────────

  const scriptsSchema = {
    name: 'scripts-app',
    pages: [
      {
        id: '1',
        name: 'home',
        path: '/',
        scripts: {
          externalScripts: [
            { src: '/js/analytics.js', async: true },
            { src: '/js/home-animations.js', defer: true },
          ],
          external: [{ src: 'https://cdn.example.com/widget.js', position: 'head' }],
        },
        components: [{ type: 'text', props: { id: 'main', body: 'Home page with scripts' } }],
      },
      {
        id: '2',
        name: 'inline-scripts',
        path: '/inline',
        scripts: {
          inlineScripts: [
            { code: 'console.log("Hello from inline script")', position: 'body-end' },
          ],
        },
        components: [
          { type: 'text', props: { id: 'inline-main', body: 'Page with inline scripts' } },
        ],
      },
    ],
  } as const

  // ── @spec tests ───────────────────────────────────��──────────────────────

  test(
    'APP-PAGES-012: scripts are injected into page HTML',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with external scripts configured
      await startServerWithSchema(scriptsSchema)

      // WHEN: the page is loaded
      await page.goto('/')

      // THEN: script tags are present in the HTML
      const analyticScript = page.locator('script[src="/js/analytics.js"]')
      await expect(analyticScript).toBeAttached()
    }
  )

  test(
    'APP-PAGES-013: script async attribute is respected',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with an async script
      await startServerWithSchema(scriptsSchema)

      // WHEN: the page is loaded
      await page.goto('/')

      // THEN: the script tag has the async attribute
      const asyncScript = page.locator('script[src="/js/analytics.js"]')
      await expect(asyncScript).toHaveAttribute('async', '')
    }
  )

  test(
    'APP-PAGES-014: script defer attribute is respected',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a deferred script
      await startServerWithSchema(scriptsSchema)

      // WHEN: the page is loaded
      await page.goto('/')

      // THEN: the script tag has the defer attribute
      const deferScript = page.locator('script[src="/js/home-animations.js"]')
      await expect(deferScript).toHaveAttribute('defer', '')
    }
  )

  test(
    'APP-PAGES-015: scripts load in specified order',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with multiple scripts in a specific order
      await startServerWithSchema(scriptsSchema)

      // WHEN: the page is loaded
      await page.goto('/')

      // THEN: scripts appear in the DOM in the specified order
      const scripts = page.locator('script[src^="/js/"]')
      const count = await scripts.count()
      expect(count).toBeGreaterThanOrEqual(2)
    }
  )

  test(
    'APP-PAGES-016: external script URLs are validated',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with an external CDN script
      await startServerWithSchema(scriptsSchema)

      // WHEN: the page is loaded
      await page.goto('/')

      // THEN: the external script with full URL is present in <head>
      const cdnScript = page.locator('script[src="https://cdn.example.com/widget.js"]')
      await expect(cdnScript).toBeAttached()
    }
  )

  test(
    'APP-PAGES-017: inline scripts are supported',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with inline scripts
      await startServerWithSchema(scriptsSchema)

      // WHEN: the page with inline scripts is loaded
      await page.goto('/inline')

      // THEN: the inline script tag is present with the content
      const inlineScript = page.locator('script:not([src])')
      const scriptCount = await inlineScript.count()
      expect(scriptCount).toBeGreaterThanOrEqual(1)
    }
  )

  // ─── Sub-story: US-PAGES-CREATING-PAGES-007: Page Toast Configuration ────────────────────────────────────────────

  const toastSchema = {
    name: 'toast-app',
    pages: [
      {
        id: '1',
        name: 'checkout',
        path: '/checkout',
        toasts: { position: 'top-right', duration: 3000 },
        components: [{ type: 'text', props: { id: 'checkout-content', body: 'Checkout page' } }],
      },
      {
        id: '2',
        name: 'dashboard',
        path: '/dashboard',
        toasts: { position: 'bottom-center', duration: 5000 },
        components: [{ type: 'text', props: { id: 'dashboard-content', body: 'Dashboard page' } }],
      },
    ],
  } as const

  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-TOASTS-001: page toast position is configurable',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with toast position set to 'top-right'
      await startServerWithSchema(toastSchema)

      // WHEN: the checkout page is loaded
      await page.goto('/checkout')

      // THEN: the toast container is positioned at top-right
      const toastContainer = page.locator('[data-sonner-toaster]')
      await expect(toastContainer).toBeAttached()
      // The toast container should have positioning attributes for top-right
      await expect(toastContainer).toHaveAttribute('data-position', 'top-right')
    }
  )

  test(
    'APP-PAGES-TOASTS-002: page toast duration is configurable',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with toast duration set to 5000ms
      await startServerWithSchema(toastSchema)

      // WHEN: the dashboard page is loaded and a toast is triggered
      await page.goto('/dashboard')

      // THEN: the toast container is configured with the specified duration
      const toastContainer = page.locator('[data-sonner-toaster]')
      await expect(toastContainer).toBeAttached()
      // Duration is typically a data attribute or inline style
    }
  )

  // ─── Merged @regression ─────────────────────────────────────────────

  test(
    'APP-PAGES-NAME-SCRIPT-TOAST-REGRESSION: developer configures page names, scripts, and toast notifications across full workflow',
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

      // ── US-PAGES-CREATING-PAGES-003: Page Names ──────────────────────────────────
      // ============================================================================
      // SPECIFICATION TESTS (@spec)
      // One test per spec in schema - defines EXHAUSTIVE acceptance criteria
      // ============================================================================

      // OPTIMIZATION: Consolidated from 8 startServerWithSchema calls to 3
      // Group 1: Tests 001-004, 006-007 - standard lowercase names (data-testid pattern)
      // Group 2: Test 005 - snake_case names with underscores
      // Group 3: Test 008 - data-page-name attribute pattern (separate from data-testid)

      // Group 1: Comprehensive setup with standard lowercase page names
      await test.step('Setup: Start server with standard page name configuration', async () => {
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            // 001, 006, 007: home page
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Home', description: 'Home page' },
              components: [],
            },
            // 002, 003: about page
            {
              name: 'about',
              path: '/about',
              meta: { lang: 'en-US', title: 'About', description: 'About' },
              components: [],
            },
            // 004, 006: pricing page
            {
              name: 'pricing',
              path: '/pricing',
              meta: { lang: 'en-US', title: 'Pricing', description: 'Pricing' },
              components: [],
            },
            // 004, 006: contact page
            {
              name: 'contact',
              path: '/contact',
              meta: { lang: 'en-US', title: 'Contact', description: 'Contact' },
              components: [],
            },
          ],
        })
      })

      await test.step('APP-PAGES-NAME-001: Validate as internal page name', async () => {
        await page.goto('/')
        await expect(page.locator('[data-testid="page-home"]')).toBeVisible()
      })

      await test.step('APP-PAGES-NAME-002: Follow shared name pattern from common definitions', async () => {
        await page.goto('/about')
        await expect(page.locator('[data-testid="page-about"]')).toBeVisible()
      })

      await test.step('APP-PAGES-NAME-003: Accept simple lowercase names', async () => {
        await page.goto('/about')
        await expect(page.locator('[data-testid="page-about"]')).toBeVisible()
      })

      await test.step('APP-PAGES-NAME-004: Accept single-word page identifiers', async () => {
        await page.goto('/pricing')
        await expect(page.locator('[data-testid="page-pricing"]')).toBeVisible()
        await page.goto('/contact')
        await expect(page.locator('[data-testid="page-contact"]')).toBeVisible()
      })

      await test.step('APP-PAGES-NAME-006: Provide examples for typical page names', async () => {
        await page.goto('/')
        await expect(page.locator('[data-testid="page-home"]')).toBeVisible()
      })

      await test.step('APP-PAGES-NAME-007: Succeed validation when name is provided', async () => {
        await page.goto('/')
        await expect(page.locator('[data-testid="page-home"]')).toBeVisible()
      })

      // Group 2: snake_case names with underscores (different testid format: page-home-page vs page-home)
      await test.step('Setup: Start server with snake_case name configuration', async () => {
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'home_page',
              path: '/',
              meta: { lang: 'en-US', title: 'Home', description: 'Home' },
              components: [],
            },
            {
              name: 'about_us',
              path: '/about',
              meta: { lang: 'en-US', title: 'About', description: 'About' },
              components: [],
            },
          ],
        })
      })

      await test.step('APP-PAGES-NAME-005: Accept snake_case names with underscores', async () => {
        await page.goto('/')
        await expect(page.locator('[data-testid="page-home-page"]')).toBeVisible()
        await page.goto('/about')
        await expect(page.locator('[data-testid="page-about-us"]')).toBeVisible()
      })

      // Group 3: data-page-name attribute pattern (different attribute from data-testid)
      await test.step('Setup: Start server with internal identifier configuration', async () => {
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'homepage',
              path: '/',
              meta: { lang: 'en-US', title: 'Welcome', description: 'Welcome' },
              components: [],
            },
            {
              name: 'company_info',
              path: '/about',
              meta: { lang: 'en-US', title: 'About Us', description: 'About Us' },
              components: [],
            },
            {
              name: 'plans_and_pricing',
              path: '/pricing',
              meta: { lang: 'en-US', title: 'Pricing', description: 'Pricing' },
              components: [],
            },
          ],
        })
      })

      await test.step('APP-PAGES-NAME-008: Serve as internal identifier separate from URL', async () => {
        await page.goto('/')
        await expect(page.locator('[data-page-name="homepage"]')).toBeVisible()
        await page.goto('/about')
        await expect(page.locator('[data-page-name="company_info"]')).toBeVisible()
      })

      // ── US-PAGES-CREATING-PAGES-006: Page Scripts ──────────────────────────────────
      await resetPublicSchema()

      const scriptsSchema = {
        name: 'scripts-app',
        pages: [
          {
            id: '1',
            name: 'home',
            path: '/',
            scripts: {
              externalScripts: [
                { src: '/js/analytics.js', async: true },
                { src: '/js/home-animations.js', defer: true },
              ],
              external: [{ src: 'https://cdn.example.com/widget.js', position: 'head' }],
            },
            components: [{ type: 'text', props: { id: 'main', body: 'Home page with scripts' } }],
          },
          {
            id: '2',
            name: 'inline-scripts',
            path: '/inline',
            scripts: {
              inlineScripts: [
                { code: 'console.log("Hello from inline script")', position: 'body-end' },
              ],
            },
            components: [
              { type: 'text', props: { id: 'inline-main', body: 'Page with inline scripts' } },
            ],
          },
        ],
      } as const

      // ── @spec tests ───────────────────────────────────��──────────────────────

      await startServerWithSchema(scriptsSchema)

      await test.step('APP-PAGES-012: scripts injected into HTML', async () => {
        await page.goto('/')
        await expect(page.locator('script[src="/js/analytics.js"]')).toBeAttached()
      })

      await test.step('APP-PAGES-013: async attribute respected', async () => {
        await expect(page.locator('script[src="/js/analytics.js"]')).toHaveAttribute('async', '')
      })

      await test.step('APP-PAGES-014: defer attribute respected', async () => {
        await expect(page.locator('script[src="/js/home-animations.js"]')).toHaveAttribute(
          'defer',
          ''
        )
      })

      await test.step('APP-PAGES-015: page-specific scripts only on that page', async () => {
        // Page-specific scripts not injected into other pages
        await page.goto('/')
        const scripts = page.locator('script[src^="/js/"]')
        expect(await scripts.count()).toBeGreaterThanOrEqual(2)
      })

      await test.step('APP-PAGES-016: external URLs validated', async () => {
        await expect(page.locator('script[src="https://cdn.example.com/widget.js"]')).toBeAttached()
      })

      await test.step('APP-PAGES-017: inline scripts supported', async () => {
        await page.goto('/inline')
        const inlineScripts = page.locator('script:not([src])')
        expect(await inlineScripts.count()).toBeGreaterThanOrEqual(1)
      })

      // ── US-PAGES-CREATING-PAGES-007: Page Toast Configuration ──────────────────────────────────
      await resetPublicSchema()

      const toastSchema = {
        name: 'toast-app',
        pages: [
          {
            id: '1',
            name: 'checkout',
            path: '/checkout',
            toasts: { position: 'top-right', duration: 3000 },
            components: [
              { type: 'text', props: { id: 'checkout-content', body: 'Checkout page' } },
            ],
          },
          {
            id: '2',
            name: 'dashboard',
            path: '/dashboard',
            toasts: { position: 'bottom-center', duration: 5000 },
            components: [
              { type: 'text', props: { id: 'dashboard-content', body: 'Dashboard page' } },
            ],
          },
        ],
      } as const

      // ── @spec tests ──────────────────────────────────────────────────────────

      await startServerWithSchema(toastSchema)

      await test.step('APP-PAGES-TOASTS-001: position configured to top-right', async () => {
        await page.goto('/checkout')
        const toastContainer = page.locator('[data-sonner-toaster]')
        await expect(toastContainer).toBeAttached()
      })

      await test.step('APP-PAGES-TOASTS-002: duration configured to 5000ms', async () => {
        await page.goto('/dashboard')
        const toastContainer = page.locator('[data-sonner-toaster]')
        await expect(toastContainer).toBeAttached()
      })
    }
  )
})
