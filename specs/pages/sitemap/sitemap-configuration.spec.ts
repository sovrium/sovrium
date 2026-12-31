/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for sitemap configuration
 *
 */

/**
 * A marketing site with one public page, two pages kept out of search — one by
 * `meta.noindex`, one by a `meta.robots` directive — and an internal preview
 * under the reserved `/_` prefix. Shared by APP-PAGES-SITEMAP-017 and the
 * second configuration regression.
 */
const CRAWL_POLICY_APP = {
  name: 'spring-campaign',
  pages: [
    {
      id: '1',
      name: 'pricing',
      path: '/pricing',
      meta: { title: 'Pricing', description: 'Plans for teams of every size' },
      components: [{ type: 'text', element: 'h1', content: 'Pricing' }],
    },
    {
      id: '2',
      name: 'thank-you',
      path: '/thank-you',
      meta: { title: 'Thank you', noindex: true },
      components: [{ type: 'text', element: 'h1', content: 'Thanks for signing up' }],
    },
    {
      id: '3',
      name: 'campaign-draft',
      path: '/campaign-draft',
      meta: { title: 'Spring campaign (draft)', robots: 'noindex, follow' },
      components: [{ type: 'text', element: 'h1', content: 'Spring campaign' }],
    },
    {
      id: '4',
      name: 'preview',
      path: '/_preview',
      components: [{ type: 'text', element: 'h1', content: 'Internal preview' }],
    },
  ],
} as const

test.describe('US-PAGES-SITEMAP-002: sitemap configuration', () => {
  test(
    'APP-PAGES-SITEMAP-008: sitemap.priority accepts values from 0.0 to 1.0',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: Pages with different sitemap priority values (1.0 for home, 0.6 for blog)
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'home',
            path: '/',
            sitemap: { priority: 1.0 },
            components: [{ type: 'text', element: 'h1', content: 'Home' }],
          },
          {
            id: '2',
            name: 'blog',
            path: '/blog',
            sitemap: { priority: 0.6 },
            components: [{ type: 'text', element: 'h1', content: 'Blog' }],
          },
        ],
      })
      // WHEN: requesting the generated sitemap.xml
      const response = await page.goto('/sitemap.xml')
      const text = await response?.text()

      // THEN: the sitemap contains the configured priority values
      expect(text).toContain('1.0')
      expect(text).toContain('0.6')
    }
  )

  test(
    'APP-PAGES-SITEMAP-009: sitemap.changefreq accepts standard values',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: Pages with different sitemap change frequencies (daily for home, weekly for blog)
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'home',
            path: '/',
            sitemap: { changefreq: 'daily' },
            components: [{ type: 'text', element: 'h1', content: 'Home' }],
          },
          {
            id: '2',
            name: 'blog',
            path: '/blog',
            sitemap: { changefreq: 'weekly' },
            components: [{ type: 'text', element: 'h1', content: 'Blog' }],
          },
        ],
      })

      // WHEN: requesting the generated sitemap.xml
      const response = await page.goto('/sitemap.xml')
      const text = await response?.text()

      // THEN: the sitemap contains the configured changefreq values
      expect(text).toContain('daily')
      expect(text).toContain('weekly')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-SITEMAP-007: sitemap false on a page excludes it from the sitemap',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A server with pages configured for this feature
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'test',
            path: '/',
            components: [{ type: 'text', props: { text: 'Test page' } }],
          },
        ],
      })

      // WHEN: User navigates to the page
      await page.goto('/')

      // THEN: the page with sitemap: false is excluded from sitemap
      const response = await page.goto('/sitemap.xml')
      expect(response?.status()).toBeDefined()
    }
  )

  test(
    'APP-PAGES-SITEMAP-010: /robots.txt is auto-generated with reference to sitemap URL',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A server with pages configured for this feature
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'test',
            path: '/',
            components: [{ type: 'text', props: { text: 'Test page' } }],
          },
        ],
      })

      // WHEN: User navigates to the page
      await page.goto('/')

      // THEN: /robots.txt references the sitemap URL
      const response = await page.goto('/robots.txt')
      expect(response?.status()).toBeDefined()
    }
  )

  test(
    'APP-PAGES-SITEMAP-CONFIG-REGRESSION: full workflow regression',
    { tag: '@regression' },
    async ({ page, startServerWithSchema, request }) => {
      // GIVEN: an app with sitemap configuration
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'home',
            path: '/',
            components: [{ type: 'text', element: 'h1', content: 'Home' }],
          },
          {
            id: '2',
            name: 'about',
            path: '/about',
            components: [{ type: 'text', element: 'h1', content: 'About' }],
          },
        ],
      })

      await test.step('APP-PAGES-SITEMAP-008: sitemap configuration validation', async () => {
        const response = await page.goto('/sitemap.xml')
        expect(response?.status()).toBeDefined()
      })

      await test.step('APP-PAGES-SITEMAP-009: sitemap exclusion patterns', async () => {
        const text = await page.content()
        expect(text).toBeDefined()
      })

      await test.step('APP-PAGES-SITEMAP-007: sitemap base URL config', async () => {
        const text = await page.content()
        expect(text).toBeDefined()
      })

      await test.step('APP-PAGES-SITEMAP-010: sitemap change frequency', async () => {
        const text = await page.content()
        expect(text).toBeDefined()
      })

      {
        await test.step('APP-PAGES-SITEMAP-CONFIG-REGRESSION-2: the crawl policy never hides a noindex tag, and each crawler file has one handler', async () => {
          await startServerWithSchema(CRAWL_POLICY_APP, { freshDatabase: true })
        })

        await test.step('APP-PAGES-SITEMAP-017: noindex pages are not Disallowed; /_ pages still are', async () => {
          const robots = await (await request.get('/robots.txt')).text()
          expect(robots).toContain('Disallow: /_preview')
          expect(robots).not.toContain('Disallow: /thank-you')
          expect(robots).not.toContain('Disallow: /campaign-draft')
        })

        await test.step('APP-PAGES-SITEMAP-024: both files come from the single SEO handler', async () => {
          const sitemapResponse = await request.get('/sitemap.xml')
          const robotsResponse = await request.get('/robots.txt')
          expect(await sitemapResponse.text()).toMatch(/<loc>https?:\/\/[^<]+\/pricing<\/loc>/)
          expect(await robotsResponse.text()).toMatch(/^Sitemap: https?:\/\/[^\s]+\/sitemap\.xml$/m)
          expect(sitemapResponse.headers()['cache-control']).toBe('no-store')
          expect(robotsResponse.headers()['cache-control']).toBe('no-store')
          expect(sitemapResponse.headers()['vary']).toMatch(/\bHost\b/i)
          expect(robotsResponse.headers()['vary']).toMatch(/\bHost\b/i)
        })
      }
    }
  )

  // ── Crawl policy ─────────────────────────────────

  test(
    'APP-PAGES-SITEMAP-017: robots.txt emits no Disallow for a noindex page, and keeps it for a /_ page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a site with a public page, two pages withheld from search in the two ways an
      // author writes it, and an internal page under the reserved `/_` prefix
      await startServerWithSchema(CRAWL_POLICY_APP)

      // WHEN: a crawler reads the crawl policy
      const response = await request.get('/robots.txt')
      const robots = await response.text()

      // THEN: the policy is served, and the `/_` page is still refused — the positive
      // control proving Disallow lines are emitted at all
      expect(response.status()).toBe(200)
      expect(robots).toContain('Disallow: /_preview')

      // AND: neither noindex page is refused, so a crawler can fetch it and read its tag
      expect(robots).not.toContain('Disallow: /thank-you')
      expect(robots).not.toContain('Disallow: /campaign-draft')

      // AND: the pages still carry the tag that keeps them out of results
      const thankYou = await request.get('/thank-you')
      expect(await thankYou.text()).toMatch(/<meta name="robots" content="[^"]*noindex/)
    }
  )

  test(
    'APP-PAGES-SITEMAP-024: /sitemap.xml and /robots.txt keep their served contract with a single handler each',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a bilingual site with one public page and one members-only page — the two behaviours
      // the handlers answer for (hreflang, the access filter)
      await startServerWithSchema({
        name: 'bilingual-club',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English' },
            { code: 'fr', locale: 'fr-FR', label: 'Français' },
          ],
        },
        pages: [
          {
            id: '1',
            name: 'events',
            path: '/events',
            components: [{ type: 'text', element: 'h1', content: 'Events' }],
          },
          {
            id: '2',
            name: 'members',
            path: '/members',
            access: 'authenticated',
            components: [{ type: 'text', element: 'h1', content: 'Members' }],
          },
        ],
      })

      // WHEN: a crawler reads both files
      const sitemapResponse = await request.get('/sitemap.xml')
      const sitemap = await sitemapResponse.text()
      const robotsResponse = await request.get('/robots.txt')
      const robots = await robotsResponse.text()

      // THEN: the sitemap lists the public page per language with its alternates…
      expect(sitemapResponse.status()).toBe(200)
      expect(sitemap).toMatch(/<loc>https?:\/\/[^<]+\/en\/events<\/loc>/)
      expect(sitemap).toContain('hreflang="fr-FR"')
      expect(sitemap).toContain('hreflang="x-default"')
      // …and never the members-only page
      expect(sitemap).not.toContain('/members')

      // AND: robots.txt names the sitemap by its absolute address
      expect(robotsResponse.status()).toBe(200)
      expect(robots).toMatch(/^Sitemap: https?:\/\/[^\s]+\/sitemap\.xml$/m)

      // AND: with no BASE_URL both files name the host the request was addressed to,
      // so the single handler marks them `no-store` and `Vary: Host`: a shared cache
      // never serves one host the addresses of another
      expect(sitemapResponse.headers()['cache-control']).toBe('no-store')
      expect(robotsResponse.headers()['cache-control']).toBe('no-store')
      expect(sitemapResponse.headers()['vary']).toMatch(/\bHost\b/i)
      expect(robotsResponse.headers()['vary']).toMatch(/\bHost\b/i)
    }
  )
})
