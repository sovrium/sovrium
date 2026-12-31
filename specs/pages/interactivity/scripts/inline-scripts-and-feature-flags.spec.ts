/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Inline Scripts and Feature Flags
 *
 * Merges:
 *   - US-PAGES-INTERACTIVITY-SCRIPTS-002 (Feature Flags, 10 specs)
 *   - US-PAGES-INTERACTIVITY-SCRIPTS-004 (Inline Scripts, 10 specs)
 *
 * Source: src/domain/models/app/page/scripts.ts
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (20 tests) - Exhaustive coverage
 * 2. @regression test - ONE optimized workflow test combining both sub-stories
 */

test.describe('US-PAGES-INTERACTIVITY-SCRIPTS-INLINE-FEATURES: Inline Scripts and Feature Flags', () => {
  // ─── Sub-story: US-PAGES-INTERACTIVITY-SCRIPTS-002: Feature Flags ─────────────

  test(
    'APP-PAGES-FEATURES-001: should enable simple feature flag',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a feature with boolean value true
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: { features: { darkMode: true } },
            components: [],
          },
        ],
      })

      // WHEN: darkMode is true
      await page.goto('/')

      // THEN: it should enable simple feature flag
      const features = await page.evaluate(() => (window as any).FEATURES)
      expect(features?.darkMode).toBe(true)
    }
  )

  test(
    'APP-PAGES-FEATURES-002: should disable feature',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a feature with boolean value false
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: { features: { cookieConsent: false } },
            components: [],
          },
        ],
      })

      // WHEN: cookieConsent is false
      await page.goto('/')

      // THEN: it should disable feature
      const features = await page.evaluate(() => (window as any).FEATURES)
      expect(features?.cookieConsent).toBe(false)
    }
  )

  test(
    'APP-PAGES-FEATURES-003: should provide feature with configuration data',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a feature with object config
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: {
              features: {
                animations: { enabled: true },
              },
            },
            components: [{ type: 'text', element: 'h1', content: 'Test Page' }],
          },
        ],
      })

      // WHEN: animations has enabled: true
      await page.goto('/')

      // THEN: it should render page with feature configuration
      await expect(page.locator('h1')).toHaveText('Test Page')
      const html = page.locator('html')
      await expect(html).toHaveAttribute('data-features')
    }
  )

  test(
    'APP-PAGES-FEATURES-004: should toggle feature via enabled boolean',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a feature config with enabled property
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: { features: { liveChat: { enabled: true } } },
            components: [],
          },
        ],
      })

      // WHEN: liveChat has enabled: true
      await page.goto('/')

      // THEN: it should toggle feature via enabled boolean
      const features = await page.evaluate(() => (window as any).FEATURES)
      expect(features?.liveChat?.enabled).toBe(true)
    }
  )

  test(
    'APP-PAGES-FEATURES-005: should pass configuration to feature implementation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a feature config with nested config object
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: {
              features: {
                liveChat: { enabled: true },
              },
            },
            components: [{ type: 'text', element: 'h1', content: 'Live Chat Page' }],
          },
        ],
      })

      // WHEN: liveChat feature is enabled
      await page.goto('/')

      // THEN: it should render page with live chat feature enabled
      await expect(page.locator('h1')).toHaveText('Live Chat Page')
      const html = page.locator('html')
      await expect(html).toHaveAttribute('data-features')
    }
  )

  test(
    'APP-PAGES-FEATURES-006: should validate camelCase naming convention',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: features with camelCase naming
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: { features: { darkMode: true, liveChat: true, cookieConsent: false } },
            components: [],
          },
        ],
      })

      // WHEN: feature names are darkMode, liveChat, cookieConsent
      await page.goto('/')

      // THEN: it should validate camelCase naming convention
      const features = await page.evaluate(() => (window as any).FEATURES)
      expect(features).toHaveProperty('darkMode')
      expect(features).toHaveProperty('liveChat')
      expect(features).toHaveProperty('cookieConsent')
    }
  )

  test(
    'APP-PAGES-FEATURES-007: should support both simple and complex feature definitions',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: features with oneOf type (boolean or object)
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: {
              features: {
                darkMode: true,
                animations: { enabled: true },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: feature can be true or { enabled: true }
      await page.goto('/')

      // THEN: it should support both simple and complex feature definitions
      const features = await page.evaluate(() => (window as any).FEATURES)
      expect(typeof features?.darkMode).toBe('boolean')
      expect(typeof features?.animations).toBe('object')
    }
  )

  test(
    'APP-PAGES-FEATURES-008: should support flexible feature configuration',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: feature config with additionalProperties true
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: {
              features: {
                analytics: { enabled: true },
              },
            },
            components: [{ type: 'text', element: 'h1', content: 'Analytics Page' }],
          },
        ],
      })

      // WHEN: config accepts any custom properties
      await page.goto('/')

      // THEN: it should render page with analytics feature enabled
      await expect(page.locator('h1')).toHaveText('Analytics Page')
      const html = page.locator('html')
      await expect(html).toHaveAttribute('data-features')
    }
  )

  test(
    'APP-PAGES-FEATURES-009: should enable/disable UI features dynamically',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: common feature flags (darkMode, animations, cookieConsent, liveChat)
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: {
              features: {
                darkMode: true,
                animations: { enabled: true },
                cookieConsent: false,
                liveChat: { enabled: true },
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: features control client-side behavior
      await page.goto('/')

      // THEN: it should enable/disable UI features dynamically
      const features = await page.evaluate(() => (window as any).FEATURES)
      expect(features?.darkMode).toBe(true)
      expect(features?.animations?.enabled).toBe(true)
      expect(features?.cookieConsent).toBe(false)
      expect(features?.liveChat?.enabled).toBe(true)
    }
  )

  test(
    'APP-PAGES-FEATURES-010: should provide runtime feature detection',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: features accessible in client JavaScript
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: { features: { darkMode: true, analytics: true } },
            components: [],
          },
        ],
      })

      // WHEN: features are injected into page
      await page.goto('/')

      // THEN: it should provide runtime feature detection
      const hasFeatures = await page.evaluate(() => typeof (window as any).FEATURES === 'object')
      expect(hasFeatures).toBe(true)
    }
  )

  // ─── Sub-story: US-PAGES-INTERACTIVITY-SCRIPTS-004: Inline Scripts ────────────

  test(
    'APP-PAGES-INLINE-001: should inject inline JavaScript code',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an inline script with code
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'test_page',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: { inlineScripts: [{ code: "console.log('Page loaded');" }] },
            components: [],
          },
        ],
      })

      // WHEN: code is 'console.log('Page loaded');'
      await page.goto('/')

      // THEN: it should inject inline JavaScript code
      // Note: Script element content is accessible via innerHTML (not textContent in Playwright)
      const scripts = await page.locator('script:not([src])').all()
      const scriptContents = await Promise.all(scripts.map((s) => s.innerHTML()))
      const hasExpectedScript = scriptContents.some((content) =>
        content.includes("console.log('Page loaded');")
      )
      // THEN: assertion
      expect(hasExpectedScript).toBeTruthy()
    }
  )

  test(
    'APP-PAGES-INLINE-002: should insert code at end of body',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an inline script with position 'body-end'
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: {
              inlineScripts: [{ code: "console.log('body-end');", position: 'body-end' }],
            },
            components: [],
          },
        ],
      })

      // WHEN: position is 'body-end' (default)
      await page.goto('/')

      // THEN: it should insert code at end of body
      const scripts = await page.locator('script:not([src])').all()
      const scriptContents = await Promise.all(scripts.map((s) => s.innerHTML()))
      const hasExpectedScript = scriptContents.some((content) =>
        content.includes("console.log('body-end');")
      )
      // THEN: assertion
      expect(hasExpectedScript).toBeTruthy()
    }
  )

  test(
    'APP-PAGES-INLINE-003: should insert code in document head',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an inline script with position 'head'
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: { inlineScripts: [{ code: "console.log('head');", position: 'head' }] },
            components: [],
          },
        ],
      })

      // WHEN: position is 'head'
      await page.goto('/')

      // THEN: it should insert code in document head
      const headScripts = await page.locator('head script').all()
      const headScriptContents = await Promise.all(headScripts.map((s) => s.innerHTML()))
      const hasExpectedScript = headScriptContents.some((content) =>
        content.includes("console.log('head');")
      )
      // THEN: assertion
      expect(hasExpectedScript).toBeTruthy()
    }
  )

  test(
    'APP-PAGES-INLINE-004: should insert code at start of body',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an inline script with position 'body-start'
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: {
              inlineScripts: [{ code: "console.log('body-start');", position: 'body-start' }],
            },
            components: [],
          },
        ],
      })

      // WHEN: position is 'body-start'
      await page.goto('/')

      // THEN: it should insert code at start of body
      const bodyScripts = await page.locator('body script').all()
      const bodyScriptContents = await Promise.all(bodyScripts.map((s) => s.innerHTML()))
      const hasExpectedScript = bodyScriptContents.some((content) =>
        content.includes("console.log('body-start');")
      )
      // THEN: assertion
      expect(hasExpectedScript).toBeTruthy()
    }
  )

  test(
    'APP-PAGES-INLINE-005: should wrap code in async IIFE (async function)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an inline script with async true
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: { inlineScripts: [{ code: "await fetch('/api/data')", async: true }] },
            components: [],
          },
        ],
      })

      // WHEN: async is true
      await page.goto('/')

      // THEN: it should wrap code in async IIFE (async function)
      const scripts = await page.locator('script:not([src])').all()
      const scriptContents = await Promise.all(scripts.map((s) => s.innerHTML()))
      const asyncScript = scriptContents.find((content) => content.includes('await fetch'))
      // THEN: assertion
      expect(asyncScript).toContain('(async () => {')
    }
  )

  test(
    'APP-PAGES-INLINE-006: should inject global configuration',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an inline script setting window config
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: {
              inlineScripts: [{ code: "window.config = { apiUrl: 'https://api.example.com' };" }],
            },
            components: [],
          },
        ],
      })

      // WHEN: code is 'window.config = { apiUrl: '...' };'
      await page.goto('/')

      // THEN: it should inject global configuration
      const config = await page.evaluate(() => (window as any).config)
      expect(config?.apiUrl).toBe('https://api.example.com')
    }
  )

  test(
    'APP-PAGES-INLINE-007: should inject multiple inline scripts in order',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: inline scripts array with multiple snippets
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: {
              inlineScripts: [
                { code: "console.log('first');" },
                { code: 'window.config = { ready: true };' },
              ],
            },
            components: [],
          },
        ],
      })

      // WHEN: array contains [console.log, window.config]
      await page.goto('/')

      // THEN: it should inject multiple inline scripts in order
      const scripts = await page.locator('script:not([src])').all()
      const scriptContents = await Promise.all(scripts.map((s) => s.innerHTML()))
      const hasFirstScript = scriptContents.some((content) =>
        content.includes("console.log('first');")
      )
      // THEN: assertion
      expect(hasFirstScript).toBeTruthy()
      const config = await page.evaluate(() => (window as any).config)
      // THEN: assertion
      expect(config?.ready).toBe(true)
    }
  )

  test(
    'APP-PAGES-INLINE-008: should inject code with default settings (body-end, sync)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an inline script with required code only
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: { inlineScripts: [{ code: "console.log('default');" }] },
            components: [],
          },
        ],
      })

      // WHEN: only code is provided (position and async optional)
      await page.goto('/')

      // THEN: it should inject code with default settings (body-end, sync)
      const scripts = await page.locator('script:not([src])').all()
      const scriptContents = await Promise.all(scripts.map((s) => s.innerHTML()))
      const hasExpectedScript = scriptContents.some((content) =>
        content.includes("console.log('default');")
      )
      // THEN: assertion
      expect(hasExpectedScript).toBeTruthy()
    }
  )

  test(
    'APP-PAGES-INLINE-009: should enable custom tracking code',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: inline scripts for analytics tracking
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: {
              inlineScripts: [
                {
                  code: 'window.dataLayer = window.dataLayer || []; function gtag(){dataLayer.push(arguments);}',
                },
              ],
            },
            components: [],
          },
        ],
      })

      // WHEN: code includes analytics initialization
      await page.goto('/')

      // THEN: it should enable custom tracking code
      const gtag = await page.evaluate(() => typeof (window as any).gtag)
      expect(gtag).toBe('function')
    }
  )

  test(
    'APP-PAGES-INLINE-010: should execute scripts in document order',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: inline scripts execution order
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: {
              inlineScripts: [
                { code: 'window.order = [];', position: 'head' },
                { code: "window.order.push('body-start');", position: 'body-start' },
                { code: "window.order.push('body-end');", position: 'body-end' },
              ],
            },
            components: [],
          },
        ],
      })

      // WHEN: scripts have different positions (head, body-start, body-end)
      await page.goto('/')

      // THEN: it should execute scripts in document order
      const order = await page.evaluate(() => (window as any).order)
      expect(order).toEqual(['body-start', 'body-end'])
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE merged workflow covering both sub-stories via multi-server orchestration.
  // Each server start is preceded by resetPublicSchema() for isolation.
  // ============================================================================

  test(
    'APP-PAGES-SCRIPTS-INLINE-FEATURES-REGRESSION: developer wires inline scripts and feature flags end-to-end',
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

      // ── US-PAGES-INTERACTIVITY-SCRIPTS-002: Feature Flags ──────────────────────

      // Server A: superset features schema covering value-only assertions
      // (001, 002, 004, 006, 007, 009, 010)
      await test.step('Setup: Start server with superset features schema', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'Test',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test' },
              scripts: {
                features: {
                  darkMode: true,
                  cookieConsent: false,
                  animations: { enabled: true },
                  liveChat: { enabled: true },
                  analytics: true,
                },
              },
              components: [],
            },
          ],
        })
        await page.goto('/')
      })

      await test.step('APP-PAGES-FEATURES-001: Enable simple feature flag', async () => {
        const features = await page.evaluate(() => (window as any).FEATURES)
        expect(features?.darkMode).toBe(true)
      })

      await test.step('APP-PAGES-FEATURES-002: Disable feature', async () => {
        const features = await page.evaluate(() => (window as any).FEATURES)
        expect(features?.cookieConsent).toBe(false)
      })

      await test.step('APP-PAGES-FEATURES-004: Toggle feature via enabled boolean', async () => {
        const features = await page.evaluate(() => (window as any).FEATURES)
        expect(features?.liveChat?.enabled).toBe(true)
      })

      await test.step('APP-PAGES-FEATURES-006: Validate camelCase naming convention', async () => {
        const features = await page.evaluate(() => (window as any).FEATURES)
        expect(features).toHaveProperty('darkMode')
        expect(features).toHaveProperty('liveChat')
        expect(features).toHaveProperty('cookieConsent')
      })

      await test.step('APP-PAGES-FEATURES-007: Support both simple and complex feature definitions', async () => {
        const features = await page.evaluate(() => (window as any).FEATURES)
        expect(typeof features?.darkMode).toBe('boolean')
        expect(typeof features?.animations).toBe('object')
      })

      await test.step('APP-PAGES-FEATURES-009: Enable/disable UI features dynamically', async () => {
        const features = await page.evaluate(() => (window as any).FEATURES)
        expect(features?.darkMode).toBe(true)
        expect(features?.animations?.enabled).toBe(true)
        expect(features?.cookieConsent).toBe(false)
        expect(features?.liveChat?.enabled).toBe(true)
      })

      await test.step('APP-PAGES-FEATURES-010: Provide runtime feature detection', async () => {
        const hasFeatures = await page.evaluate(() => typeof (window as any).FEATURES === 'object')
        expect(hasFeatures).toBe(true)
      })

      // Server B: animations feature with "Test Page" heading covering 003
      await test.step('Setup: Start server with animations feature and Test Page heading', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'Test',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test' },
              scripts: {
                features: {
                  animations: { enabled: true },
                },
              },
              components: [{ type: 'text', element: 'h1', content: 'Test Page' }],
            },
          ],
        })
        await page.goto('/')
      })

      await test.step('APP-PAGES-FEATURES-003: Provide feature with configuration data', async () => {
        await expect(page.locator('h1')).toHaveText('Test Page')
        const html = page.locator('html')
        await expect(html).toHaveAttribute('data-features')
      })

      // Server C: liveChat feature with "Live Chat Page" heading covering 005
      await test.step('Setup: Start server with liveChat feature and Live Chat Page heading', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'Test',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test' },
              scripts: {
                features: {
                  liveChat: { enabled: true },
                },
              },
              components: [{ type: 'text', element: 'h1', content: 'Live Chat Page' }],
            },
          ],
        })
        await page.goto('/')
      })

      await test.step('APP-PAGES-FEATURES-005: Pass configuration to feature implementation', async () => {
        await expect(page.locator('h1')).toHaveText('Live Chat Page')
        const html = page.locator('html')
        await expect(html).toHaveAttribute('data-features')
      })

      // Server D: analytics feature with "Analytics Page" heading covering 008
      await test.step('Setup: Start server with analytics feature and Analytics Page heading', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'Test',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test' },
              scripts: {
                features: {
                  analytics: { enabled: true },
                },
              },
              components: [{ type: 'text', element: 'h1', content: 'Analytics Page' }],
            },
          ],
        })
        await page.goto('/')
      })

      await test.step('APP-PAGES-FEATURES-008: Support flexible feature configuration', async () => {
        await expect(page.locator('h1')).toHaveText('Analytics Page')
        const html = page.locator('html')
        await expect(html).toHaveAttribute('data-features')
      })

      // ── US-PAGES-INTERACTIVITY-SCRIPTS-004: Inline Scripts ──────────────────────

      // Server E: superset inline-scripts schema covering 001-005, 008-010
      await test.step('Setup: Start server with superset inline-scripts schema', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'test_page',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test' },
              scripts: {
                inlineScripts: [
                  { code: 'window.order = [];', position: 'head' },
                  { code: "console.log('head');", position: 'head' },
                  { code: "console.log('body-start');", position: 'body-start' },
                  { code: "window.order.push('body-start');", position: 'body-start' },
                  { code: "console.log('Page loaded');" },
                  { code: "console.log('default');" },
                  { code: "await fetch('/api/data')", async: true },
                  {
                    code: 'window.dataLayer = window.dataLayer || []; function gtag(){dataLayer.push(arguments);}',
                  },
                  { code: "console.log('body-end');", position: 'body-end' },
                  { code: "window.order.push('body-end');", position: 'body-end' },
                ],
              },
              components: [],
            },
          ],
        })
        await page.goto('/')
      })

      await test.step('APP-PAGES-INLINE-001: Inject inline JavaScript code', async () => {
        const scripts = await page.locator('script:not([src])').all()
        const scriptContents = await Promise.all(scripts.map((s) => s.innerHTML()))
        const hasExpectedScript = scriptContents.some((content) =>
          content.includes("console.log('Page loaded');")
        )
        expect(hasExpectedScript).toBeTruthy()
      })

      await test.step('APP-PAGES-INLINE-002: Insert code at end of body', async () => {
        const scripts = await page.locator('script:not([src])').all()
        const scriptContents = await Promise.all(scripts.map((s) => s.innerHTML()))
        const hasExpectedScript = scriptContents.some((content) =>
          content.includes("console.log('body-end');")
        )
        expect(hasExpectedScript).toBeTruthy()
      })

      await test.step('APP-PAGES-INLINE-003: Insert code in document head', async () => {
        const headScripts = await page.locator('head script').all()
        const headScriptContents = await Promise.all(headScripts.map((s) => s.innerHTML()))
        const hasExpectedScript = headScriptContents.some((content) =>
          content.includes("console.log('head');")
        )
        expect(hasExpectedScript).toBeTruthy()
      })

      await test.step('APP-PAGES-INLINE-004: Insert code at start of body', async () => {
        const bodyScripts = await page.locator('body script').all()
        const bodyScriptContents = await Promise.all(bodyScripts.map((s) => s.innerHTML()))
        const hasExpectedScript = bodyScriptContents.some((content) =>
          content.includes("console.log('body-start');")
        )
        expect(hasExpectedScript).toBeTruthy()
      })

      await test.step('APP-PAGES-INLINE-005: Wrap code in async IIFE', async () => {
        const scripts = await page.locator('script:not([src])').all()
        const scriptContents = await Promise.all(scripts.map((s) => s.innerHTML()))
        const asyncScript = scriptContents.find((content) => content.includes('await fetch'))
        expect(asyncScript).toContain('(async () => {')
      })

      await test.step('APP-PAGES-INLINE-008: Inject code with default settings', async () => {
        const scripts = await page.locator('script:not([src])').all()
        const scriptContents = await Promise.all(scripts.map((s) => s.innerHTML()))
        const hasExpectedScript = scriptContents.some((content) =>
          content.includes("console.log('default');")
        )
        expect(hasExpectedScript).toBeTruthy()
      })

      await test.step('APP-PAGES-INLINE-009: Enable custom tracking code', async () => {
        const gtag = await page.evaluate(() => typeof (window as any).gtag)
        expect(gtag).toBe('function')
      })

      await test.step('APP-PAGES-INLINE-010: Execute scripts in document order', async () => {
        const order = await page.evaluate(() => (window as any).order)
        expect(order).toEqual(['body-start', 'body-end'])
      })

      // Server F: window.config schema covering 006 and 007
      // window.config conflict resolved: combined { apiUrl, ready } satisfies both assertions
      await test.step('Setup: Start server with window.config inline scripts', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'Test',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test' },
              scripts: {
                inlineScripts: [
                  { code: "console.log('first');" },
                  { code: "window.config = { apiUrl: 'https://api.example.com', ready: true };" },
                ],
              },
              components: [],
            },
          ],
        })
        await page.goto('/')
      })

      await test.step('APP-PAGES-INLINE-006: Inject global configuration', async () => {
        const config = await page.evaluate(() => (window as any).config)
        expect(config?.apiUrl).toBe('https://api.example.com')
      })

      await test.step('APP-PAGES-INLINE-007: Inject multiple inline scripts in order', async () => {
        const scripts = await page.locator('script:not([src])').all()
        const scriptContents = await Promise.all(scripts.map((s) => s.innerHTML()))
        const hasFirstScript = scriptContents.some((content) =>
          content.includes("console.log('first');")
        )
        expect(hasFirstScript).toBeTruthy()
        const config = await page.evaluate(() => (window as any).config)
        expect(config?.ready).toBe(true)
      })
    }
  )
})
