/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

declare global {
  interface Window {
    dataLayer: unknown[]
  }
}

/**
 * E2E Tests for Analytics Integration
 *
 * Source: src/domain/models/app/pages/meta/index.ts
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (12 tests) covering multi-provider
 *    analytics integration (script loading, init code, DNS prefetch, config).
 * 2. @regression test - ONE optimized integration test - multi-server scenarios:
 *    Scenario A: comprehensive analytics with all 6 providers enabled
 *    Scenario B: enable/disable toggle (conflicting config with A)
 */

test.describe('US-PAGES-META-PERFORMANCE-HINTS-ANALYTICS-INTEGRATION: Analytics Integration', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec)
  // One test per spec in schema - defines EXHAUSTIVE acceptance criteria
  // ============================================================================

  test(
    'APP-PAGES-ANALYTICS-001: should support multiple analytics providers',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: analytics with providers array
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Home',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test',
              description: 'Test',
              analytics: {
                providers: [
                  { name: 'plausible', enabled: true },
                  { name: 'google', enabled: true },
                ],
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: providers contains analytics configurations
      await page.goto('/')

      // THEN: it should support multiple analytics providers
      await expect(page.locator('[data-testid="analytics-plausible"]')).toBeAttached()
      await expect(page.locator('[data-testid="analytics-google"]')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-ANALYTICS-002: should support 6 analytics providers',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: analytics provider with name enum
      const providers = ['google', 'plausible', 'matomo', 'fathom', 'posthog', 'mixpanel']
      for (const provider of providers) {
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'Home',
              path: '/',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                analytics: { providers: [{ name: provider, enabled: true }] },
              },
              components: [],
            },
          ],
        })
        // WHEN: user navigates to the page
        await page.goto('/')
        // THEN: assertion
        await expect(page.locator(`[data-testid="analytics-${provider}"]`)).toBeAttached()
      }
    }
  )

  test(
    'APP-PAGES-ANALYTICS-003: should allow enabling/disabling provider',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: analytics provider with enabled toggle
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Home',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test',
              description: 'Test',
              analytics: {
                providers: [
                  { name: 'google', enabled: true },
                  { name: 'plausible', enabled: false },
                ],
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: name is one of: google, plausible, matomo, fathom, posthog, mixpanel
      await page.goto('/')

      // THEN: it should support 6 analytics providers
      await expect(page.locator('[data-testid="analytics-google"]')).toBeAttached()
      await expect(page.locator('[data-testid="analytics-plausible"]')).toBeHidden()
    }
  )

  test(
    'APP-PAGES-ANALYTICS-004: should load provider scripts',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: analytics provider with scripts array
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Home',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test',
              description: 'Test',
              analytics: {
                providers: [
                  {
                    name: 'plausible',
                    scripts: [{ src: 'https://plausible.io/js/script.js', async: true }],
                  },
                ],
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: enabled is true or false
      await page.goto('/')

      // THEN: it should allow enabling/disabling provider
      await expect(page.locator('script[src="https://plausible.io/js/script.js"]')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-ANALYTICS-005: should load script asynchronously',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: analytics provider script with async
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Home',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test',
              description: 'Test',
              analytics: {
                providers: [
                  {
                    name: 'plausible',
                    scripts: [{ src: 'https://plausible.io/js/script.js', async: true }],
                  },
                ],
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: scripts contains external script configurations
      await page.goto('/')

      // THEN: it should load provider scripts
      const script = page.locator('script[src="https://plausible.io/js/script.js"]')
      await expect(script).toHaveAttribute('async', '')
    }
  )

  test(
    'APP-PAGES-ANALYTICS-006: should execute provider initialization code',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: analytics provider with initScript
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Home',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test',
              description: 'Test',
              analytics: {
                providers: [
                  {
                    name: 'google',
                    initScript:
                      "window.dataLayer = window.dataLayer || []; function gtag(){dataLayer.push(arguments);} gtag('js', new Date()); gtag('config', 'G-XXXXX');",
                  },
                ],
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: async is true for non-blocking load
      await page.goto('/')

      // THEN: it should load script asynchronously
      const dataLayer = await page.evaluate(() => window.dataLayer)
      expect(dataLayer).toBeDefined()
    }
  )

  test(
    "APP-PAGES-ANALYTICS-007: should connect early to each provider's script origin, and to none for a provider without a script",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Google and Plausible loading their tags from two hosts, and Matomo with no script
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Home',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test',
              description: 'Test',
              analytics: {
                providers: [
                  {
                    name: 'google',
                    scripts: [
                      { src: 'https://www.googletagmanager.com/gtag/js?id=G-XXXXX', async: true },
                    ],
                  },
                  {
                    name: 'plausible',
                    scripts: [{ src: 'https://plausible.io/js/script.js', async: true }],
                  },
                  { name: 'matomo', initScript: 'window._paq = window._paq || []' },
                ],
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: a visitor opens the page
      await page.goto('/')

      // THEN: the head connects early to each script host once, and to nothing else
      await expect(
        page.locator('link[rel="preconnect"][href="https://www.googletagmanager.com"]')
      ).toHaveCount(1)
      await expect(page.locator('link[rel="preconnect"][href="https://plausible.io"]')).toHaveCount(
        1
      )
      await expect(page.locator('link[rel="preconnect"]')).toHaveCount(2)
    }
  )

  test(
    'APP-PAGES-ANALYTICS-008: should pass configuration to provider',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: analytics provider with config object
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'test',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test',
              description: 'Test',
              analytics: {
                providers: [
                  {
                    name: 'google',
                    enabled: true,
                    scripts: [
                      { src: 'https://www.googletagmanager.com/gtag/js?id=G-XXXXX', async: true },
                    ],
                  },
                ],
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: provider config includes tracking ID in script URL
      await page.goto('/')

      // THEN: it should pass configuration to provider via script URL
      const script = page.locator('script[src*="googletagmanager.com"][src*="G-XXXXX"]')
      await expect(script).toBeAttached()
    }
  )

  test(
    'APP-PAGES-ANALYTICS-009: should configure Google Analytics',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: analytics with Google Analytics provider
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'test',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test',
              description: 'Test',
              analytics: {
                providers: [
                  {
                    name: 'google',
                    enabled: true,
                    scripts: [
                      {
                        src: 'https://www.googletagmanager.com/gtag/js?id=G-XXXXXXXXXX',
                        async: true,
                      },
                    ],
                  },
                ],
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: config contains provider-specific settings
      await page.goto('/')

      // THEN: it should pass configuration to provider
      await expect(page.locator('script[src*="googletagmanager.com"]')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-ANALYTICS-010: should configure privacy-friendly Plausible analytics',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: analytics with Plausible provider
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Home',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test',
              description: 'Test',
              analytics: {
                providers: [
                  {
                    name: 'plausible',
                    enabled: true,
                    scripts: [{ src: 'https://plausible.io/js/script.js', async: true }],
                  },
                ],
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: name is 'google' with tracking ID in config
      await page.goto('/')

      // THEN: it should configure Google Analytics
      await expect(page.locator('script[src="https://plausible.io/js/script.js"]')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-ANALYTICS-011: should support multi-provider analytics',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: analytics with multiple providers
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Home',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test',
              description: 'Test',
              analytics: {
                providers: [
                  {
                    name: 'plausible',
                    enabled: true,
                    scripts: [{ src: 'https://plausible.io/js/script.js', async: true }],
                  },
                  {
                    name: 'google',
                    enabled: true,
                    scripts: [
                      { src: 'https://www.googletagmanager.com/gtag/js?id=G-XXXXX', async: true },
                    ],
                  },
                ],
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: name is 'plausible' with domain config
      await page.goto('/')

      // THEN: it should configure privacy-friendly Plausible analytics
      await expect(page.locator('script[src="https://plausible.io/js/script.js"]')).toBeAttached()
      await expect(page.locator('script[src*="googletagmanager.com"]')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-ANALYTICS-012: should configure event tracking and feature flags',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: analytics provider with PostHog
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'test',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test',
              description: 'Test',
              analytics: {
                providers: [
                  {
                    name: 'posthog',
                    enabled: true,
                    scripts: [{ src: 'https://app.posthog.com/static/array.js', async: true }],
                  },
                ],
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: providers array contains [plausible, google]
      await page.goto('/')

      // THEN: it should support multi-provider analytics
      await expect(page.locator('script[src*="posthog.com"]')).toBeAttached()
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // Multi-server: scenario A (comprehensive analytics with all 6 providers) +
  // scenario B (enable/disable toggle, conflicting with A) + scenario C (two
  // script hosts and a provider without a script, for the early connections). Reset the public
  // schema between server restarts to avoid auth/session bleed.
  // ============================================================================

  test(
    'APP-PAGES-META-ANALYTICS-INTEGRATION-REGRESSION: user can complete full analytics workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      test.setTimeout(180_000)

      // Two independent server processes cover (a) the comprehensive multi-provider
      // configuration (all 6 providers enabled with scripts and initScript)
      // and (b) the conflicting enable/disable toggle scenario. Reset the public
      // schema between restarts so checksum/auth state from scenario A does not leak.
      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `TRUNCATE system.schema_checksum`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      }

      // ── Scenario A: comprehensive analytics with all 6 providers ──

      await test.step('Setup A: Start server with comprehensive analytics configuration', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'analytics-regression-a',
          pages: [
            {
              name: 'Home',
              path: '/',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                analytics: {
                  providers: [
                    // Google Analytics (001, 002, 006, 008, 009, 011)
                    {
                      name: 'google',
                      enabled: true,
                      scripts: [
                        { src: 'https://www.googletagmanager.com/gtag/js?id=G-XXXXX', async: true },
                      ],
                      initScript:
                        "window.dataLayer = window.dataLayer || []; function gtag(){dataLayer.push(arguments);} gtag('js', new Date()); gtag('config', 'G-XXXXX');",
                    },
                    // Plausible (001, 002, 004, 005, 007, 010, 011)
                    {
                      name: 'plausible',
                      enabled: true,
                      scripts: [{ src: 'https://plausible.io/js/script.js', async: true }],
                    },
                    // Matomo (002)
                    {
                      name: 'matomo',
                      enabled: true,
                    },
                    // Fathom (002)
                    {
                      name: 'fathom',
                      enabled: true,
                    },
                    // PostHog (002, 012)
                    {
                      name: 'posthog',
                      enabled: true,
                      scripts: [{ src: 'https://app.posthog.com/static/array.js', async: true }],
                    },
                    // Mixpanel (002)
                    {
                      name: 'mixpanel',
                      enabled: true,
                    },
                  ],
                },
              },
              components: [],
            },
          ],
        })
        // domcontentloaded: this schema declares GTM / Plausible / PostHog
        // script hosts the CI runner's default-deny egress cannot reach, so
        // the default `load` hangs past the 45s navigationTimeout. The scripts
        // are async (do not block DOMContentLoaded) and window.dataLayer is
        // populated by an inline script — every assertion is on SSR HTML.
        await page.goto('/', { waitUntil: 'domcontentloaded' })
      })

      await test.step('APP-PAGES-ANALYTICS-001: Support multiple analytics providers', async () => {
        await expect(page.locator('[data-testid="analytics-plausible"]')).toBeAttached()
        // Google Analytics creates 2 scripts (loader + config), use .first() to avoid strict mode violation
        await expect(page.locator('[data-testid="analytics-google"]').first()).toBeAttached()
      })

      await test.step('APP-PAGES-ANALYTICS-002: Support 6 analytics providers', async () => {
        // All 6 providers are in the comprehensive setup
        const providers = ['google', 'plausible', 'matomo', 'fathom', 'posthog', 'mixpanel']
        for (const provider of providers) {
          // Google Analytics creates 2 scripts (loader + config), use .first() for strict mode
          const locator = page.locator(`[data-testid="analytics-${provider}"]`)
          await expect(provider === 'google' ? locator.first() : locator).toBeAttached()
        }
      })

      await test.step('APP-PAGES-ANALYTICS-004: Load provider scripts', async () => {
        await expect(page.locator('script[src="https://plausible.io/js/script.js"]')).toBeAttached()
      })

      await test.step('APP-PAGES-ANALYTICS-005: Load script asynchronously', async () => {
        const script = page.locator('script[src="https://plausible.io/js/script.js"]')
        await expect(script).toHaveAttribute('async', '')
      })

      await test.step('APP-PAGES-ANALYTICS-006: Execute provider initialization code', async () => {
        const dataLayer = await page.evaluate(() => window.dataLayer)
        expect(dataLayer).toBeDefined()
      })

      await test.step('APP-PAGES-ANALYTICS-008: Pass configuration to provider', async () => {
        const script = page.locator('script[src*="googletagmanager.com"][src*="G-XXXXX"]')
        await expect(script).toBeAttached()
      })

      await test.step('APP-PAGES-ANALYTICS-009: Configure Google Analytics', async () => {
        await expect(page.locator('script[src*="googletagmanager.com"]')).toBeAttached()
      })

      await test.step('APP-PAGES-ANALYTICS-010: Configure privacy-friendly Plausible analytics', async () => {
        await expect(page.locator('script[src="https://plausible.io/js/script.js"]')).toBeAttached()
      })

      await test.step('APP-PAGES-ANALYTICS-011: Support multi-provider analytics', async () => {
        await expect(page.locator('script[src="https://plausible.io/js/script.js"]')).toBeAttached()
        await expect(page.locator('script[src*="googletagmanager.com"]')).toBeAttached()
      })

      await test.step('APP-PAGES-ANALYTICS-012: Configure event tracking and feature flags', async () => {
        await expect(page.locator('script[src*="posthog.com"]')).toBeAttached()
      })

      // ── Scenario B: enable/disable toggle (conflicting with A) ──

      await test.step('Setup B: Start server with enable/disable toggle (conflicting config)', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'analytics-regression-b',
          pages: [
            {
              name: 'Home',
              path: '/',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                analytics: {
                  providers: [
                    { name: 'google', enabled: true },
                    { name: 'plausible', enabled: false },
                  ],
                },
              },
              components: [],
            },
          ],
        })
        // domcontentloaded: see the first page.goto in this regression test.
        await page.goto('/', { waitUntil: 'domcontentloaded' })
      })

      await test.step('APP-PAGES-ANALYTICS-003: Allow enabling/disabling provider', async () => {
        await expect(page.locator('[data-testid="analytics-google"]')).toBeAttached()
        await expect(page.locator('[data-testid="analytics-plausible"]')).toBeHidden()
      })

      // ── Scenario C: two script hosts and a provider without a script ──

      await test.step('Setup C: Start server with two script hosts and a script-less provider', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'analytics-regression-c',
          pages: [
            {
              name: 'Home',
              path: '/',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                analytics: {
                  providers: [
                    {
                      name: 'google',
                      scripts: [
                        { src: 'https://www.googletagmanager.com/gtag/js?id=G-XXXXX', async: true },
                      ],
                    },
                    {
                      name: 'plausible',
                      scripts: [{ src: 'https://plausible.io/js/script.js', async: true }],
                    },
                    { name: 'matomo', initScript: 'window._paq = window._paq || []' },
                  ],
                },
              },
              components: [],
            },
          ],
        })
        // domcontentloaded: see the first page.goto in this regression test.
        await page.goto('/', { waitUntil: 'domcontentloaded' })
      })

      await test.step("APP-PAGES-ANALYTICS-007: Connect early to each provider's script origin", async () => {
        await expect(
          page.locator('link[rel="preconnect"][href="https://www.googletagmanager.com"]')
        ).toHaveCount(1)
        await expect(
          page.locator('link[rel="preconnect"][href="https://plausible.io"]')
        ).toHaveCount(1)
        await expect(page.locator('link[rel="preconnect"]')).toHaveCount(2)
      })
    }
  )
})
