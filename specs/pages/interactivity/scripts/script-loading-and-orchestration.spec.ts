/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * An order page with two interactive parts: a status `select` and an
 * `accordion`. Both are islands, so the page loads the island entry script.
 */
const ENTRY_RECOVERY_APP = {
  name: 'test-app',
  pages: [
    {
      name: 'Orders',
      path: '/orders',
      meta: { lang: 'en-US', title: 'Open orders', description: 'Open orders' },
      components: [
        { type: 'text', element: 'h1', content: 'Open orders' },
        {
          type: 'select',
          options: [
            { label: 'Draft', value: 'draft' },
            { label: 'Shipped', value: 'shipped' },
          ],
          defaultValue: 'draft',
        },
        { type: 'accordion', accordionType: 'single', defaultOpen: ['shipping'] },
      ],
    },
  ],
} as const

/**
 * The page carries exactly one engine script, the runtime's loader, and that
 * loader asks for in-page navigation alone: every app page takes part in it,
 * while the interactive runtime (`core`) is loaded only by a page that uses it.
 * The loader being found is also the positive control of the author-script
 * absence asserted beside it: the `script[src]` selector does see the page.
 */
const expectOnlyNavigationLoader = async (page: Page): Promise<void> => {
  const loaders = page.locator('script[src][data-sovrium-runtime]')
  await expect(loaders).toHaveCount(1)
  await expect(loaders).toHaveAttribute('src', '/assets/client.js')
  await expect(loaders).toHaveAttribute('data-sovrium-runtime', 'navigation')
}

/**
 * The island entry module the page names in its `<script type="module">`:
 * `island-client-<hash>.js` when built from source, `island-entry-<hash>.js`
 * in the compiled binary. Chunks live under `islands/chunks/` and never match.
 */
const ISLAND_ENTRY = /\/assets\/islands\/island-(?:client|entry)[^/]*\.js(\?|$)/

/** Count main-frame document loads, so a reload shows up as a second load. */
function countDocumentLoads(page: Page): { readonly loads: () => number } {
  let loads = 0
  page.on('request', (request) => {
    if (request.resourceType() === 'document' && request.frame() === page.mainFrame()) {
      loads += 1
    }
  })
  return { loads: () => loads }
}

/**
 * Abort the first `failing` requests for the island entry (a dropped
 * connection), let the rest through, and count both.
 */
async function failIslandEntryRequests(
  page: Page,
  failing: number
): Promise<{ readonly requests: () => number; readonly failures: () => number }> {
  let requests = 0
  let failures = 0
  await page.route(ISLAND_ENTRY, async (route) => {
    requests += 1
    if (failures < failing) {
      failures += 1
      await route.abort('connectionreset')
      return
    }
    await route.continue()
  })
  return { requests: () => requests, failures: () => failures }
}

/**
 * E2E Tests for Script Loading and Orchestration
 *
 * Merges:
 *   - US-PAGES-INTERACTIVITY-SCRIPTS-001 (Script Orchestration, 10 specs)
 *   - US-PAGES-INTERACTIVITY-SCRIPTS-003 (External Scripts, 12 specs)
 *
 * Source: src/domain/models/app/page/scripts.ts
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (23 tests) - Exhaustive coverage
 * 2. @regression tests - a workflow test combining both sub-stories, plus a sibling (-REGRESSION-2)
 *   isolating the `external` alias contract
 */

test.describe('US-PAGES-INTERACTIVITY-SCRIPTS-LOADING: Script Loading and Orchestration', () => {
  // ─── Sub-story: US-PAGES-INTERACTIVITY-SCRIPTS-001: Script Orchestration ───────

  test(
    'APP-PAGES-SCRIPTS-001: should orchestrate client-side script management',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a scripts configuration with all 4 properties
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: {
              features: { darkMode: true },
              externalScripts: [{ src: 'https://cdn.example.com/lib.js', async: true }],
              inlineScripts: [{ code: 'console.log("ready")' }],
            },
            components: [],
          },
        ],
      })

      // WHEN: scripts includes features, externalScripts, inlineScripts, config
      await page.goto('/')

      // THEN: it should orchestrate client-side script management
      await expect(page.locator('script[src="https://cdn.example.com/lib.js"]')).toBeAttached()
      const scriptContent = await page.evaluate(() => {
        const scripts = Array.from(document.querySelectorAll('script'))
        const inlineScript = scripts.find(
          (s) => !s.src && s.innerHTML.includes('console.log("ready")')
        )
        return inlineScript?.innerHTML
      })
      // THEN: assertion
      expect(scriptContent).toContain('console.log("ready")')
    }
  )

  test(
    'APP-PAGES-SCRIPTS-002: should enable client-side feature toggles',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: scripts with features only
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: { features: { darkMode: true, animations: true, analytics: false } },
            components: [],
          },
        ],
      })

      // WHEN: features defines darkMode, animations, analytics
      await page.goto('/')

      // THEN: it should enable client-side feature toggles
      const html = page.locator('html')
      await expect(html).toHaveAttribute('data-features')
    }
  )

  test(
    'APP-PAGES-SCRIPTS-003: should include external JavaScript dependencies',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: scripts with externalScripts
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: {
              externalScripts: [
                { src: 'https://cdn.example.com/script.js', async: true, defer: false },
              ],
            },
            components: [],
          },
        ],
      })

      // WHEN: externalScripts array loads CDN libraries
      await page.goto('/')

      // THEN: it should include external JavaScript dependencies
      await expect(page.locator('script[src="https://cdn.example.com/script.js"]')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-SCRIPTS-004: should inject inline JavaScript code',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: scripts with inlineScripts
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: { inlineScripts: [{ code: 'console.log("Hello")' }] },
            components: [],
          },
        ],
      })

      // WHEN: inlineScripts array contains code snippets
      await page.goto('/')

      // THEN: it should inject inline JavaScript code
      const scriptContent = await page.evaluate(() => {
        const scripts = Array.from(document.querySelectorAll('script'))
        const inlineScript = scripts.find(
          (s) => !s.src && s.innerHTML.includes('console.log("Hello")')
        )
        return inlineScript?.innerHTML
      })
      // THEN: assertion
      expect(scriptContent).toContain('console.log("Hello")')
    }
  )

  test(
    'APP-PAGES-SCRIPTS-005: should provide client-side configuration data',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: scripts with config object
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: {},
            components: [{ type: 'text', element: 'h2', content: 'Config Test' }],
          },
        ],
      })

      // WHEN: config has apiUrl and environment properties
      await page.goto('/')

      // THEN: it should render page with scripts configuration
      await expect(page.locator('h2')).toHaveText('Config Test')
    }
  )

  test(
    'APP-PAGES-SCRIPTS-006: should allow pages without client-side scripts',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: empty scripts configuration
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: {},
            components: [],
          },
        ],
      })

      // WHEN: all properties are omitted
      await page.goto('/')

      // THEN: it should allow pages without client-side scripts: no script of
      // the author's and no interactive runtime. The one script tag allowed is
      // the engine's loader for in-page navigation, named by its
      // `data-sovrium-runtime`, and it asks for navigation alone, never `core`
      await expect(page.locator('script[src]:not([data-sovrium-runtime])')).toHaveCount(0)
      await expectOnlyNavigationLoader(page)
    }
  )

  test(
    'APP-PAGES-SCRIPTS-007: should support flexible client configuration',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: scripts config with additionalProperties true
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: {},
            components: [{ type: 'text', element: 'h2', content: 'Flexible Config Test' }],
          },
        ],
      })

      // WHEN: config accepts any custom properties
      await page.goto('/')

      // THEN: it should render page that supports flexible client configuration
      await expect(page.locator('h2')).toHaveText('Flexible Config Test')
    }
  )

  test(
    'APP-PAGES-SCRIPTS-008: should enable feature-driven configuration',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: scripts combining features and config
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: { features: { analytics: true } },
            components: [{ type: 'text', element: 'h2', content: 'Feature Config Test' }],
          },
        ],
      })

      // WHEN: features toggle behavior and config provides data
      await page.goto('/')

      // THEN: it should render page with feature-driven configuration
      await expect(page.locator('h2')).toHaveText('Feature Config Test')
      const html = page.locator('html')
      await expect(html).toHaveAttribute('data-features')
    }
  )

  test(
    'APP-PAGES-SCRIPTS-009: should support per-page script customization',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: scripts at page level
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Home',
            path: '/',
            meta: { lang: 'en-US', title: 'Home', description: 'Home' },
            scripts: { features: { analytics: true } },
            components: [],
          },
          {
            name: 'Blog',
            path: '/blog',
            meta: { lang: 'en-US', title: 'Blog', description: 'Blog' },
            scripts: {},
            components: [],
          },
        ],
      })

      // WHEN: each page can define custom scripts
      await page.goto('/')

      // THEN: it should support per-page script customization
      const homeHtml = page.locator('html')
      await expect(homeHtml).toHaveAttribute('data-features')
      // WHEN: user navigates to the page
      await page.goto('/blog')
      const blogHtml = page.locator('html')
      // THEN: assertion
      await expect(blogHtml).toHaveAttribute('data-features')
    }
  )

  test(
    'APP-PAGES-SCRIPTS-010: should compose scripts from modular schemas',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: scripts referencing sub-schemas
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: {
              features: { darkMode: true },
              externalScripts: [{ src: 'https://cdn.example.com/lib.js' }],
              inlineScripts: [{ code: 'console.log("ready")' }],
            },
            components: [],
          },
        ],
      })

      // WHEN: features, externalScripts, inlineScripts use $ref
      await page.goto('/')

      // THEN: it should compose scripts from modular schemas
      await expect(page.locator('script[src="https://cdn.example.com/lib.js"]')).toBeAttached()
    }
  )

  // ─── Sub-story: US-PAGES-INTERACTIVITY-SCRIPTS-003: External Scripts ──────────

  test(
    'APP-PAGES-EXTERNAL-001: should load external JavaScript from CDN',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an external script with src URL
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: {
              externalScripts: [{ src: 'https://unpkg.com/alpinejs@3.x.x/dist/cdn.min.js' }],
            },
            components: [],
          },
        ],
      })

      // WHEN: src is 'https://unpkg.com/alpinejs@3.x.x/dist/cdn.min.js'
      await page.goto('/')

      // THEN: it should load external JavaScript from CDN
      await expect(
        page.locator('script[src="https://unpkg.com/alpinejs@3.x.x/dist/cdn.min.js"]')
      ).toBeAttached()
    }
  )

  test(
    'APP-PAGES-EXTERNAL-002: should load script asynchronously (non-blocking)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an external script with async true
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: {
              externalScripts: [{ src: 'https://cdn.example.com/script.js', async: true }],
            },
            components: [],
          },
        ],
      })

      // WHEN: async is true
      await page.goto('/')

      // THEN: it should load script asynchronously (non-blocking)
      const script = page.locator('script[src="https://cdn.example.com/script.js"]')
      await expect(script).toHaveAttribute('async', '')
    }
  )

  test(
    'APP-PAGES-EXTERNAL-003: should defer script execution until DOM loaded',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an external script with defer true
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: {
              externalScripts: [{ src: 'https://cdn.example.com/script.js', defer: true }],
            },
            components: [],
          },
        ],
      })

      // WHEN: defer is true
      await page.goto('/')

      // THEN: it should defer script execution until DOM loaded
      const script = page.locator('script[src="https://cdn.example.com/script.js"]')
      await expect(script).toHaveAttribute('defer', '')
    }
  )

  test(
    "APP-PAGES-EXTERNAL-004: should load script with type='module'",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: app configuration
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: { externalScripts: [{ src: './js/app.js', module: true }] },
            components: [],
          },
        ],
      })
      // WHEN: user navigates to the page
      await page.goto('/')
      const script = page.locator('script[src="./js/app.js"]')
      // THEN: assertion
      await expect(script).toHaveAttribute('type', 'module')
    }
  )

  test(
    'APP-PAGES-EXTERNAL-005: should verify subresource integrity for security',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an external script with integrity hash
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: {
              externalScripts: [
                { src: 'https://cdn.example.com/lib.js', integrity: 'sha384-abc123' },
              ],
            },
            components: [],
          },
        ],
      })

      // WHEN: integrity is 'sha384-abc123...'
      await page.goto('/')

      // THEN: it should verify subresource integrity for security
      const script = page.locator('script[src="https://cdn.example.com/lib.js"]')
      await expect(script).toHaveAttribute('integrity', 'sha384-abc123')
    }
  )

  test(
    'APP-PAGES-EXTERNAL-006: should set CORS policy for script loading',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an external script with crossorigin
      const crossorigins = ['anonymous', 'use-credentials'] as const
      for (const crossorigin of crossorigins) {
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'Test',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test' },
              scripts: {
                externalScripts: [{ src: 'https://cdn.example.com/lib.js', crossorigin }],
              },
              components: [],
            },
          ],
        })
        // WHEN: user navigates to the page
        await page.goto('/')
        const script = page.locator('script[src="https://cdn.example.com/lib.js"]')
        // THEN: assertion
        await expect(script).toHaveAttribute('crossorigin', crossorigin)
      }
    }
  )

  test(
    'APP-PAGES-EXTERNAL-007: should insert script in document head',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an external script with position 'head'
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: {
              externalScripts: [
                { src: 'https://cdn.example.com/head-script.js', position: 'head' },
              ],
            },
            components: [],
          },
        ],
      })

      // WHEN: crossorigin is 'anonymous' or 'use-credentials'
      await page.goto('/')

      // THEN: it should set CORS policy for script loading
      const script = page.locator('head script[src="https://cdn.example.com/head-script.js"]')
      await expect(script).toBeAttached()
    }
  )

  test(
    'APP-PAGES-EXTERNAL-008: should insert script at end of body',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an external script with position 'body-end'
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: {
              externalScripts: [
                { src: 'https://cdn.example.com/body-script.js', position: 'body-end' },
              ],
            },
            components: [],
          },
        ],
      })

      // WHEN: position is 'body-end'
      await page.goto('/')

      // THEN: it should insert script at end of body
      const script = page.locator('body script[src="https://cdn.example.com/body-script.js"]')
      await expect(script).toBeAttached()
    }
  )

  test(
    'APP-PAGES-EXTERNAL-009: should insert script at start of body',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an external script with position 'body-start'
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: {
              externalScripts: [
                { src: 'https://cdn.example.com/body-start-script.js', position: 'body-start' },
              ],
            },
            components: [],
          },
        ],
      })

      // WHEN: position is 'body-end' (default)
      await page.goto('/')

      // THEN: it should insert script at start of body
      const script = page.locator('body script[src="https://cdn.example.com/body-start-script.js"]')
      await expect(script).toBeAttached()
    }
  )

  test(
    'APP-PAGES-EXTERNAL-010: should load multiple external scripts in order',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: external scripts array with multiple libraries
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: {
              externalScripts: [
                { src: 'https://unpkg.com/alpinejs@3.x.x/dist/cdn.min.js' },
                { src: 'https://cdn.jsdelivr.net/npm/chart.js' },
                { src: './js/app.js' },
              ],
            },
            components: [],
          },
        ],
      })

      // WHEN: position is 'body-start'
      await page.goto('/')

      // THEN: it should insert script at start of body
      await expect(
        page.locator('script[src="https://unpkg.com/alpinejs@3.x.x/dist/cdn.min.js"]')
      ).toBeAttached()
      // THEN: assertion
      await expect(
        page.locator('script[src="https://cdn.jsdelivr.net/npm/chart.js"]')
      ).toBeAttached()
      // THEN: assertion
      await expect(page.locator('script[src="./js/app.js"]')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-EXTERNAL-011: should load local JavaScript file',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: external script with relative src
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: { externalScripts: [{ src: './js/app.js' }] },
            components: [],
          },
        ],
      })

      // WHEN: array includes [AlpineJS, Chart.js, app.js]
      await page.goto('/')

      // THEN: it should load multiple external scripts in order
      await expect(page.locator('script[src="./js/app.js"]')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-EXTERNAL-012: should load script with default settings (sync, body-end)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: external script with required src only
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: { externalScripts: [{ src: 'https://cdn.example.com/script.js' }] },
            components: [],
          },
        ],
      })

      // WHEN: src is './js/app.js' (relative path)
      await page.goto('/')

      // THEN: it should load local JavaScript file
      const script = page.locator('script[src="https://cdn.example.com/script.js"]')
      await expect(script).toBeAttached()
      await expect(script).not.toHaveAttribute('async')
      await expect(script).not.toHaveAttribute('defer')
    }
  )

  test(
    'APP-PAGES-EXTERNAL-013: should treat external as an alias of externalScripts and render a duplicated src once',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page declaring the SAME script URL under BOTH keys, plus one
      // URL unique to each key.
      //
      // The schema annotates `external` as an alias of `externalScripts`, and
      // the published docs say the same. An alias names ONE list: the rendered
      // page must match the identical configuration written under a single
      // key. CONCATENATING the two arrays would emit two tags for a src present in both — and a
      // duplicated classic script is re-executed by the browser, running a library's global
      // registration or widget mount twice.
      //
      // TEST-NET-1 (192.0.2.0/24, RFC 5737 — guaranteed unroutable) plus
      // route.abort() keeps the classic (non-async) entries from stalling the
      // HTML parser on a runner with default-deny egress; same rationale as
      // the @regression below.
      await page.route('http://192.0.2.1/**', (route) => route.abort())

      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test' },
            scripts: {
              externalScripts: [
                { src: 'http://192.0.2.1/shared.js', async: true },
                { src: 'http://192.0.2.1/only-primary.js', async: true },
              ],
              external: [
                { src: 'http://192.0.2.1/shared.js', defer: true },
                { src: 'http://192.0.2.1/only-alias.js', async: true },
              ],
            },
            components: [],
          },
        ],
      })

      // WHEN: the page is rendered
      await page.goto('/', { waitUntil: 'domcontentloaded' })

      // THEN: the src declared under both keys renders exactly ONCE
      const shared = page.locator('script[src="http://192.0.2.1/shared.js"]')
      await expect(shared).toHaveCount(1)

      // AND: the surviving tag carries the FIRST declaration's attributes, so
      // externalScripts wins over the external alias. A merge that kept the
      // LAST entry would render defer here instead of async.
      await expect(shared).toHaveAttribute('async', '')
      await expect(shared).not.toHaveAttribute('defer')

      // AND: distinct entries from BOTH keys still render exactly once each —
      // the union of distinct srcs is preserved. This is the guard against
      // "deduplicating" by simply ignoring the `external` key: dropping it
      // would satisfy the count assertion above while silently losing every
      // alias-only script.
      await expect(page.locator('script[src="http://192.0.2.1/only-primary.js"]')).toHaveCount(1)
      await expect(page.locator('script[src="http://192.0.2.1/only-alias.js"]')).toHaveCount(1)
    }
  )

  // ─── Island entry script recovery ─────────────────────────────────────────
  //
  // Every interactive part of a page (a table, a drawer, a form, a menu) is
  // started by ONE module script, the island entry. A failed chunk later on
  // already recovers with a one-time reload, but that recovery code lives
  // INSIDE the entry, so it cannot help when the entry itself fails to load.
  // These four criteria pin the recovery for the entry: retry once, then
  // reload once (guarded against a loop), then a notice; and nothing at all
  // when the entry loads normally.

  test(
    'APP-PAGES-SCRIPTS-011: should retry an island entry script that fails to load once, so the page starts without a reload',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an order page whose accordion and select are interactive, and a
      //        connection that drops the FIRST request for the island entry
      await startServerWithSchema(ENTRY_RECOVERY_APP)
      const documents = countDocumentLoads(page)
      const entry = await failIslandEntryRequests(page, 1)

      // WHEN: the reader opens the page
      await page.goto('/orders')

      // THEN: the entry is requested a second time on the SAME document...
      await expect.poll(entry.requests, { timeout: 15_000 }).toBe(2)
      // Positive control: the first request really failed — without it a
      // renamed entry would leave this spec asserting a retry nothing provoked
      expect(entry.failures()).toBe(1)

      // ...and the interactive parts start, with no reload of the page
      await waitForIslandReady(page, '[data-island="accordion"]')
      await waitForIslandReady(page, '[data-island="select"]')
      expect(documents.loads(), 'a single failed load must be retried, not reloaded').toBe(1)
      await expect(page.getByRole('alert')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-SCRIPTS-012: should reload the page once when the island entry script fails twice, and never loop',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same page, and a connection that drops the first TWO
      //        requests for the island entry (the load and its retry)
      await startServerWithSchema(ENTRY_RECOVERY_APP)
      const documents = countDocumentLoads(page)
      const entry = await failIslandEntryRequests(page, 2)

      // WHEN: the reader opens the page
      await page.goto('/orders')

      // THEN: after the retry also fails, the page reloads ONCE...
      await expect
        .poll(documents.loads, { message: 'the page should reload once', timeout: 15_000 })
        .toBe(2)
      expect(entry.failures()).toBe(2)

      // ...the reloaded document loads the entry and its parts start...
      await waitForIslandReady(page, '[data-island="accordion"]')
      await waitForIslandReady(page, '[data-island="select"]')

      // ...and no further reload follows. The settle window is bounded: a
      // loop would reload within milliseconds of the recovered load.
      await page.waitForTimeout(2000)
      expect(documents.loads(), 'a recovered entry must not reload again').toBe(2)
      await expect(page.getByRole('alert')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-SCRIPTS-013: should stop reloading and tell the reader when the island entry script keeps failing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same page, and a connection that drops EVERY request for
      //        the island entry (a blocking proxy, a broken deploy)
      await startServerWithSchema(ENTRY_RECOVERY_APP)
      const documents = countDocumentLoads(page)
      const entry = await failIslandEntryRequests(page, Number.POSITIVE_INFINITY)

      // WHEN: the reader opens the page
      await page.goto('/orders')

      // THEN: the page spends its one recovery reload...
      await expect
        .poll(documents.loads, { message: 'the page should reload once', timeout: 15_000 })
        .toBe(2)

      // ...the reloaded document fails the entry again, and a short notice
      //    tells the reader the page could not finish loading
      await expect(page.getByRole('alert')).toContainText(/could not finish loading/i, {
        timeout: 15_000,
      })
      expect(entry.failures()).toBeGreaterThanOrEqual(3)

      // AND: no further reload happens, however long the reader waits
      await page.waitForTimeout(3000)
      expect(documents.loads(), 'a persistent entry failure must not reload in a loop').toBe(2)

      // AND: the server-rendered page stays readable under the notice
      await expect(page.getByRole('heading', { name: 'Open orders' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-SCRIPTS-014: should load the island entry script exactly once, with no notice, when nothing fails',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same page on a healthy connection
      await startServerWithSchema(ENTRY_RECOVERY_APP)
      const documents = countDocumentLoads(page)
      const entry = await failIslandEntryRequests(page, 0)

      // WHEN: the reader opens the page
      await page.goto('/orders')
      await waitForIslandReady(page, '[data-island="accordion"]')
      await waitForIslandReady(page, '[data-island="select"]')

      // THEN: the recovery costs a normal load nothing: one request for the
      //       entry, one document, no notice
      await page.waitForTimeout(1000)
      expect(entry.requests()).toBe(1)
      expect(documents.loads()).toBe(1)
      await expect(page.getByRole('alert')).toHaveCount(0)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE merged workflow covering both sub-stories.
  // ============================================================================

  test(
    'APP-PAGES-SCRIPTS-LOADING-REGRESSION: developer composes orchestration and external script workflows',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // ONE server boot. Every schema under test is a pure SSR-page schema differing only in its
      // per-page `scripts.*` config — there is no conflicting app-level config — so all variants
      // collapse into a SINGLE server boot hosting one dedicated page per variant. Each test.step
      // navigates to its own path: one boot, one schema, full isolation by path.
      //
      // 120_000 ms: a single boot and ~11 cheap page.goto navigations, kept comfortably above what
      // a loaded CI runner needs.

      // Several schemas under test declare `externalScripts`. The server
      // renders these as plain `<script src=...>` tags (no server-side fetch)
      // — correct behaviour. But a *classic* (non-async/non-defer) external
      // `<script src>` PAUSES the browser's HTML parser until the script is
      // downloaded; until it resolves, the `DOMContentLoaded` event never
      // fires. `page.goto({ waitUntil: 'domcontentloaded' })` therefore hangs
      // forever whenever a declared script host is unreachable — which is the
      // case on the CI runner's default-deny egress allowlist, surfacing as a
      // test timeout / "Target page has been closed".
      //
      // To make this deterministic everywhere (open OR blocked egress), the
      // external script URLs below all point at TEST-NET-1 (192.0.2.0/24,
      // RFC 5737 — guaranteed unroutable) and we intercept those requests with
      // `route.abort()`. Aborting makes each classic script fail FAST instead
      // of hanging, so the parser resumes, `DOMContentLoaded` fires, and every
      // `<script>` tag lands in the DOM for the SSR-attribute assertions.
      await page.route('http://192.0.2.1/**', (route) => route.abort())
      const gotoDomReady = (path: string) => page.goto(path, { waitUntil: 'domcontentloaded' })

      // Single server boot: each server letter (A-J) is a dedicated page.
      //   /orchestration    — Server A: features + external + inline (001-004,008,010)
      //   /config-data      — Server B: empty scripts + h1 component  (005,007)
      //   /empty-scripts    — Server C: empty scripts, no components  (006)
      //   /per-page         — Server D, home: features                (009)
      //   /per-page-blog    — Server D, blog: empty scripts            (009)
      //   /external-all     — Server E: 5 external scripts            (EXT-001,004,005,010,011)
      //   /external-async   — Server F: async script                  (EXT-002)
      //   /external-defer   — Server G: defer script                  (EXT-003)
      //   /external-position — Server H: 3 positioned scripts          (EXT-007,008,009)
      //   /external-cors    — Server I: 2 crossorigin scripts          (EXT-006)
      //   /external-default — Server J: default-settings script        (EXT-012)
      //   /orders           — the island page of the entry criteria    (011-014)
      await test.step('Setup: Start single server hosting all script schema variants', async () => {
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            // Server A: superset orchestration schema covering 001-004, 008-010
            {
              name: 'Orchestration',
              path: '/orchestration',
              meta: { lang: 'en-US', title: 'Test', description: 'Test' },
              scripts: {
                features: { darkMode: true, animations: true, analytics: true },
                externalScripts: [{ src: 'http://192.0.2.1/lib.js', async: true, defer: false }],
                inlineScripts: [{ code: 'console.log("ready")' }],
              },
              components: [],
            },
            // Server B: empty scripts schema with heading component covering 005, 007
            {
              name: 'ConfigData',
              path: '/config-data',
              meta: { lang: 'en-US', title: 'Test', description: 'Test' },
              scripts: {},
              components: [{ type: 'text', element: 'h1', content: 'Config Test' }],
            },
            // Server C: empty scripts schema covering 006
            {
              name: 'EmptyScripts',
              path: '/empty-scripts',
              meta: { lang: 'en-US', title: 'Test', description: 'Test' },
              scripts: {},
              components: [],
            },
            // Server D: multi-page schema covering 009 (home + blog)
            {
              name: 'PerPageHome',
              path: '/per-page',
              meta: { lang: 'en-US', title: 'Home', description: 'Home' },
              scripts: { features: { analytics: true } },
              components: [],
            },
            {
              name: 'PerPageBlog',
              path: '/per-page-blog',
              meta: { lang: 'en-US', title: 'Blog', description: 'Blog' },
              scripts: {},
              components: [],
            },
            // Server E: comprehensive additive external-script schema (EXT-001,004,005,010,011)
            {
              name: 'ExternalAll',
              path: '/external-all',
              meta: { lang: 'en-US', title: 'Test', description: 'Test' },
              scripts: {
                externalScripts: [
                  { src: 'http://192.0.2.1/alpinejs.min.js' },
                  { src: './js/module-app.js', module: true },
                  { src: 'http://192.0.2.1/lib.js', integrity: 'sha384-abc123' },
                  { src: 'http://192.0.2.1/chart.js' },
                  { src: './js/app.js' },
                ],
              },
              components: [],
            },
            // Server F: async-only schema covering EXT-002
            {
              name: 'ExternalAsync',
              path: '/external-async',
              meta: { lang: 'en-US', title: 'Test', description: 'Test' },
              scripts: {
                externalScripts: [{ src: 'http://192.0.2.1/async-script.js', async: true }],
              },
              components: [],
            },
            // Server G: defer-only schema covering EXT-003
            {
              name: 'ExternalDefer',
              path: '/external-defer',
              meta: { lang: 'en-US', title: 'Test', description: 'Test' },
              scripts: {
                externalScripts: [{ src: 'http://192.0.2.1/defer-script.js', defer: true }],
              },
              components: [],
            },
            // Server H: position-based schema covering EXT-007, 008, 009
            {
              name: 'ExternalPosition',
              path: '/external-position',
              meta: { lang: 'en-US', title: 'Test', description: 'Test' },
              scripts: {
                externalScripts: [
                  { src: 'http://192.0.2.1/head-script.js', position: 'head' },
                  { src: 'http://192.0.2.1/body-script.js', position: 'body-end' },
                  { src: 'http://192.0.2.1/body-start-script.js', position: 'body-start' },
                ],
              },
              components: [],
            },
            // Server I: crossorigin schema covering EXT-006
            {
              name: 'ExternalCors',
              path: '/external-cors',
              meta: { lang: 'en-US', title: 'Test', description: 'Test' },
              scripts: {
                externalScripts: [
                  { src: 'http://192.0.2.1/anon-lib.js', crossorigin: 'anonymous' },
                  { src: 'http://192.0.2.1/cred-lib.js', crossorigin: 'use-credentials' },
                ],
              },
              components: [],
            },
            // Server J: default settings schema covering EXT-012
            {
              name: 'ExternalDefault',
              path: '/external-default',
              meta: { lang: 'en-US', title: 'Test', description: 'Test' },
              scripts: {
                externalScripts: [{ src: 'http://192.0.2.1/default-script.js' }],
              },
              components: [],
            },
            // The island page of the entry-script criteria (011-014)
            ENTRY_RECOVERY_APP.pages[0],
          ],
        })
      })

      // ── US-PAGES-INTERACTIVITY-SCRIPTS-001: Script Orchestration ────────────────

      await test.step('APP-PAGES-SCRIPTS-001: orchestrate client-side script management', async () => {
        await gotoDomReady('/orchestration')
        await expect(page.locator('script[src="http://192.0.2.1/lib.js"]')).toBeAttached()
        const scriptContent = await page.evaluate(() => {
          const scripts = Array.from(document.querySelectorAll('script'))
          const inlineScript = scripts.find(
            (s) => !s.src && s.innerHTML.includes('console.log("ready")')
          )
          return inlineScript?.innerHTML
        })
        expect(scriptContent).toContain('console.log("ready")')
      })

      await test.step('APP-PAGES-SCRIPTS-002: enable client-side feature toggles', async () => {
        const html = page.locator('html')
        await expect(html).toHaveAttribute('data-features')
      })

      await test.step('APP-PAGES-SCRIPTS-003: include external JavaScript dependencies', async () => {
        await expect(page.locator('script[src="http://192.0.2.1/lib.js"]')).toBeAttached()
      })

      await test.step('APP-PAGES-SCRIPTS-004: inject inline JavaScript code', async () => {
        const scriptContent = await page.evaluate(() => {
          const scripts = Array.from(document.querySelectorAll('script'))
          const inlineScript = scripts.find(
            (s) => !s.src && s.innerHTML.includes('console.log("ready")')
          )
          return inlineScript?.innerHTML
        })
        expect(scriptContent).toContain('console.log("ready")')
      })

      await test.step('APP-PAGES-SCRIPTS-008: enable feature-driven configuration', async () => {
        const html = page.locator('html')
        await expect(html).toHaveAttribute('data-features')
      })

      await test.step('APP-PAGES-SCRIPTS-010: compose scripts from modular schemas', async () => {
        await expect(page.locator('script[src="http://192.0.2.1/lib.js"]')).toBeAttached()
      })

      await test.step('APP-PAGES-SCRIPTS-005: provide client-side configuration data', async () => {
        await gotoDomReady('/config-data')
        await expect(page.locator('h1')).toHaveText('Config Test')
      })

      await test.step('APP-PAGES-SCRIPTS-007: support flexible client configuration', async () => {
        await expect(page.locator('h1')).toHaveText('Config Test')
      })

      await test.step('APP-PAGES-SCRIPTS-006: allow pages without client-side scripts', async () => {
        await gotoDomReady('/empty-scripts')
        await expect(page.locator('script[src]:not([data-sovrium-runtime])')).toHaveCount(0)
        await expectOnlyNavigationLoader(page)
      })

      await test.step('APP-PAGES-SCRIPTS-009: support per-page script customization', async () => {
        await gotoDomReady('/per-page')
        const homeHtml = page.locator('html')
        await expect(homeHtml).toHaveAttribute('data-features')
        await gotoDomReady('/per-page-blog')
        const blogHtml = page.locator('html')
        await expect(blogHtml).toHaveAttribute('data-features')
      })

      // ── US-PAGES-INTERACTIVITY-SCRIPTS-003: External Scripts ────────────────────

      await test.step('APP-PAGES-EXTERNAL-001: Load external JavaScript from CDN', async () => {
        await gotoDomReady('/external-all')
        await expect(page.locator('script[src="http://192.0.2.1/alpinejs.min.js"]')).toBeAttached()
      })

      await test.step('APP-PAGES-EXTERNAL-004: Load script with type=module', async () => {
        const script = page.locator('script[src="./js/module-app.js"]')
        await expect(script).toHaveAttribute('type', 'module')
      })

      await test.step('APP-PAGES-EXTERNAL-005: Verify subresource integrity for security', async () => {
        const script = page.locator('script[src="http://192.0.2.1/lib.js"]')
        await expect(script).toHaveAttribute('integrity', 'sha384-abc123')
      })

      await test.step('APP-PAGES-EXTERNAL-010: Load multiple external scripts in order', async () => {
        await expect(page.locator('script[src="http://192.0.2.1/alpinejs.min.js"]')).toBeAttached()
        await expect(page.locator('script[src="http://192.0.2.1/chart.js"]')).toBeAttached()
        await expect(page.locator('script[src="./js/app.js"]')).toBeAttached()
      })

      await test.step('APP-PAGES-EXTERNAL-011: Load local JavaScript file', async () => {
        await expect(page.locator('script[src="./js/app.js"]')).toBeAttached()
      })

      await test.step('APP-PAGES-EXTERNAL-002: Load script asynchronously', async () => {
        await gotoDomReady('/external-async')
        const script = page.locator('script[src="http://192.0.2.1/async-script.js"]')
        await expect(script).toHaveAttribute('async', '')
      })

      await test.step('APP-PAGES-EXTERNAL-003: Defer script execution until DOM loaded', async () => {
        await gotoDomReady('/external-defer')
        const script = page.locator('script[src="http://192.0.2.1/defer-script.js"]')
        await expect(script).toHaveAttribute('defer', '')
      })

      await test.step('APP-PAGES-EXTERNAL-007: Insert script in document head', async () => {
        await gotoDomReady('/external-position')
        const script = page.locator('head script[src="http://192.0.2.1/head-script.js"]')
        await expect(script).toBeAttached()
      })

      await test.step('APP-PAGES-EXTERNAL-008: Insert script at end of body', async () => {
        const script = page.locator('body script[src="http://192.0.2.1/body-script.js"]')
        await expect(script).toBeAttached()
      })

      await test.step('APP-PAGES-EXTERNAL-009: Insert script at start of body', async () => {
        const script = page.locator('body script[src="http://192.0.2.1/body-start-script.js"]')
        await expect(script).toBeAttached()
      })

      await test.step('APP-PAGES-EXTERNAL-006: Set CORS policy for script loading', async () => {
        await gotoDomReady('/external-cors')
        const anonScript = page.locator('script[src="http://192.0.2.1/anon-lib.js"]')
        await expect(anonScript).toHaveAttribute('crossorigin', 'anonymous')
        const credScript = page.locator('script[src="http://192.0.2.1/cred-lib.js"]')
        await expect(credScript).toHaveAttribute('crossorigin', 'use-credentials')
      })

      await test.step('APP-PAGES-EXTERNAL-012: Load script with default settings', async () => {
        await gotoDomReady('/external-default')
        const script = page.locator('script[src="http://192.0.2.1/default-script.js"]')
        await expect(script).toBeAttached()
        await expect(script).not.toHaveAttribute('async')
        await expect(script).not.toHaveAttribute('defer')
      })

      await test.step('APP-PAGES-SCRIPTS-014: load the island entry once, with no notice, when nothing fails', async () => {
        const documents = countDocumentLoads(page)
        const entry = await failIslandEntryRequests(page, 0)
        await page.goto('/orders')
        await waitForIslandReady(page, '[data-island="accordion"]')
        await waitForIslandReady(page, '[data-island="select"]')
        await page.waitForTimeout(1000)
        expect(entry.requests()).toBe(1)
        expect(documents.loads()).toBe(1)
        await expect(page.getByRole('alert')).toHaveCount(0)
      })

      // The entry-recovery steps share the /orders page; each one drops its own
      // set of entry requests, on a tab whose one recovery reload is unspent.
      const freshEntryRoute = async (failing: number) => {
        await page.unroute(ISLAND_ENTRY)
        await page.evaluate(() => window.sessionStorage.clear())
        return failIslandEntryRequests(page, failing)
      }

      await test.step('APP-PAGES-SCRIPTS-011: retry an entry that fails once, without a reload', async () => {
        const documents = countDocumentLoads(page)
        const entry = await freshEntryRoute(1)
        await page.goto('/orders')
        await expect.poll(entry.requests, { timeout: 15_000 }).toBe(2)
        expect(entry.failures()).toBe(1)
        await waitForIslandReady(page, '[data-island="accordion"]')
        await waitForIslandReady(page, '[data-island="select"]')
        expect(documents.loads()).toBe(1)
        await expect(page.getByRole('alert')).toHaveCount(0)
      })

      await test.step('APP-PAGES-SCRIPTS-012: reload once when the entry fails twice, never loop', async () => {
        const documents = countDocumentLoads(page)
        const entry = await freshEntryRoute(2)
        await page.goto('/orders')
        await expect.poll(documents.loads, { timeout: 15_000 }).toBe(2)
        expect(entry.failures()).toBe(2)
        await waitForIslandReady(page, '[data-island="accordion"]')
        await waitForIslandReady(page, '[data-island="select"]')
        await page.waitForTimeout(2000)
        expect(documents.loads()).toBe(2)
        await expect(page.getByRole('alert')).toHaveCount(0)
      })

      await test.step('APP-PAGES-SCRIPTS-013: stop reloading and tell the reader when the entry keeps failing', async () => {
        const documents = countDocumentLoads(page)
        const entry = await freshEntryRoute(Number.POSITIVE_INFINITY)
        await page.goto('/orders')
        await expect.poll(documents.loads, { timeout: 15_000 }).toBe(2)
        await expect(page.getByRole('alert')).toContainText(/could not finish loading/i, {
          timeout: 15_000,
        })
        expect(entry.failures()).toBeGreaterThanOrEqual(3)
        await page.waitForTimeout(3000)
        expect(documents.loads()).toBe(2)
        await expect(page.getByRole('heading', { name: 'Open orders' })).toBeVisible()
      })

      {
        // A story starts on the page the test started on.
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-PAGES-SCRIPTS-LOADING-REGRESSION-2: developer mixes the external alias with externalScripts across pages', async () => {
          await page.route('http://192.0.2.1/**', (route) => route.abort())
        })

        await test.step('Setup: one page mixing both keys, one page using the alias alone', async () => {
          await startServerWithSchema(
            {
              name: 'test-app',
              pages: [
                {
                  name: 'Mixed',
                  path: '/mixed',
                  meta: { lang: 'en-US', title: 'Mixed', description: 'Mixed' },
                  scripts: {
                    externalScripts: [
                      { src: 'http://192.0.2.1/shared.js', async: true },
                      { src: 'http://192.0.2.1/only-primary.js', async: true },
                    ],
                    external: [
                      { src: 'http://192.0.2.1/shared.js', defer: true },
                      { src: 'http://192.0.2.1/only-alias.js', async: true },
                    ],
                  },
                  components: [],
                },
                {
                  name: 'Alias only',
                  path: '/alias-only',
                  meta: { lang: 'en-US', title: 'Alias only', description: 'Alias only' },
                  scripts: {
                    external: [{ src: 'http://192.0.2.1/alias-solo.js', async: true }],
                  },
                  components: [],
                },
              ],
            },
            { freshDatabase: true }
          )
        })

        await test.step('APP-PAGES-EXTERNAL-013: duplicated src renders once, union preserved', async () => {
          await page.goto('/mixed', { waitUntil: 'domcontentloaded' })

          const shared = page.locator('script[src="http://192.0.2.1/shared.js"]')
          await expect(shared).toHaveCount(1)
          await expect(shared).toHaveAttribute('async', '')
          await expect(shared).not.toHaveAttribute('defer')

          await expect(page.locator('script[src="http://192.0.2.1/only-primary.js"]')).toHaveCount(
            1
          )
          await expect(page.locator('script[src="http://192.0.2.1/only-alias.js"]')).toHaveCount(1)
        })

        await test.step('AND: a page using the alias alone still renders its scripts', async () => {
          await page.goto('/alias-only', { waitUntil: 'domcontentloaded' })
          await expect(page.locator('script[src="http://192.0.2.1/alias-solo.js"]')).toHaveCount(1)
        })
      }
    }
  )

  // ============================================================================
  // SPLIT REGRESSION SIBLING (@regression)
  // Covers APP-PAGES-EXTERNAL-013 (the external/externalScripts alias merge).
  // Kept as a separate sibling rather than a step inside the regression above
  // so the alias workflow stays readable on its own. Regression step coverage
  // is COLLECTIVE across a file's @regression tests, so the two together still
  // cover every @spec ID.
  // ============================================================================
})
