/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for /llms.txt configuration
 *
 * User Story: US-PAGES-LLMS-TXT-CONFIGURATION-001
 * Source: src/domain/models/app/llms/index.ts (`app.llms`)
 *
 * These tests lock the auto-derive default, the disable toggle, the
 * title/description overrides, and the route-over-static-file precedence.
 */

const DOCS_PAGE = {
  id: '1',
  name: 'docs',
  path: '/docs/:slug',
  components: [],
  contentDir: { directory: 'specs/fixtures/content/docs', slugFrom: 'filename' as const },
  markdown: { layout: 'docs' as const },
}

/**
 * A product site: its manual in a content directory, and the pages that answer
 * "what does it cost" and "who are you" declared in config (APP-PAGES-LLMS-023).
 *
 * `llms.includeConfigPages` is an opt-in: off unless set, and listing only a public config page
 * with no dynamic segment that declares a `meta.description`.
 */
const PRODUCT_SITE_WITH_CONFIG_PAGES = {
  name: 'acme-site',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  llms: { includeConfigPages: true },
  pages: [
    DOCS_PAGE,
    {
      id: '2',
      name: 'pricing',
      path: '/pricing',
      meta: {
        title: 'Pricing',
        description: 'What Acme costs, from the free plan to a dedicated server.',
      },
      components: [{ type: 'text', element: 'h1', content: 'Pricing' }],
    },
    {
      id: '3',
      name: 'about',
      path: '/about',
      meta: { title: 'About Acme' },
      components: [{ type: 'text', element: 'h1', content: 'About Acme' }],
    },
    {
      id: '4',
      name: 'account',
      path: '/account',
      access: 'authenticated',
      meta: { title: 'Your account', description: 'Your plan, invoices and team.' },
      components: [{ type: 'text', element: 'h1', content: 'Your account' }],
    },
    {
      id: '5',
      name: 'customer-story',
      path: '/customers/:slug',
      meta: { title: 'Customer story', description: 'How one customer runs on Acme.' },
      components: [{ type: 'text', element: 'h1', content: 'Customer story' }],
    },
    // Three described public pages the site keeps away from search engines,
    // each in its own words (APP-PAGES-LLMS-025): the sitemap lists none of them.
    {
      id: '6',
      name: 'signup-thanks',
      path: '/thanks',
      meta: {
        title: 'Thanks for signing up',
        description: 'Shown once a visitor has joined the waiting list.',
        noindex: true,
      },
      components: [{ type: 'text', element: 'h1', content: 'Thanks for signing up' }],
    },
    {
      id: '7',
      name: 'pricing-2024',
      path: '/pricing-2024',
      meta: {
        title: 'Pricing (2024)',
        description: 'The plans Acme sold in 2024, kept for existing customers.',
        robots: 'noindex, follow',
      },
      components: [{ type: 'text', element: 'h1', content: 'Pricing (2024)' }],
    },
    {
      id: '8',
      name: 'press-kit',
      path: '/press-kit',
      sitemap: false,
      meta: { title: 'Press kit', description: 'Logos and photos for journalists.' },
      components: [{ type: 'text', element: 'h1', content: 'Press kit' }],
    },
  ],
} as AppEncoded

/**
 * The same opt-in on a bilingual site: one pricing page per language, each
 * declaring its own description, beside each language's manual.
 */
const BILINGUAL_SITE_WITH_CONFIG_PAGES = {
  name: 'acme-site-bilingual',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    ],
  },
  llms: { includeConfigPages: true },
  pages: [
    {
      id: '1',
      name: 'docs-en',
      path: '/en/docs/:slug',
      components: [],
      contentDir: { directory: 'specs/fixtures/content/docs-i18n/en', slugFrom: 'filename' },
      markdown: { layout: 'docs' },
    },
    {
      id: '2',
      name: 'docs-fr',
      path: '/fr/docs/:slug',
      components: [],
      contentDir: { directory: 'specs/fixtures/content/docs-i18n/fr', slugFrom: 'filename' },
      markdown: { layout: 'docs' },
    },
    {
      id: '3',
      name: 'pricing-en',
      path: '/en/pricing',
      meta: { title: 'Pricing', description: 'What Acme costs, from free to dedicated.' },
      components: [{ type: 'text', element: 'h1', content: 'Pricing' }],
    },
    {
      id: '4',
      name: 'pricing-fr',
      path: '/fr/tarifs',
      meta: { title: 'Tarifs', description: 'Ce que coûte Acme, du gratuit au dédié.' },
      components: [{ type: 'text', element: 'h1', content: 'Tarifs' }],
    },
  ],
} as AppEncoded

test.describe('US-PAGES-LLMS-TXT-CONFIGURATION-001: llms txt configuration', () => {
  test(
    'APP-PAGES-LLMS-005: /llms.txt is auto-derived when content-directory pages exist and app.llms is omitted',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an app with content-directory pages and NO app.llms block
      await startServerWithSchema({ name: 'llms-auto-derive', pages: [DOCS_PAGE] })

      // WHEN: /llms.txt is requested
      const response = await page.goto('/llms.txt')

      // THEN: it is auto-derived and served (no config required)
      expect(response?.status()).toBe(200)
      expect((await response?.text()) ?? '').toMatch(/^# .+/m)
    }
  )

  test(
    'APP-PAGES-LLMS-006: llms.enabled: false disables the route',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an app that explicitly disables llms.txt
      const config: AppEncoded = {
        name: 'llms-disabled',
        llms: { enabled: false },
        pages: [DOCS_PAGE],
      } as AppEncoded
      await startServerWithSchema(config)

      // WHEN: /llms.txt is requested
      const response = await page.goto('/llms.txt')

      // THEN: the route is disabled and returns 404
      expect(response?.status()).toBe(404)
    }
  )

  test(
    'APP-PAGES-LLMS-007: llms.title / llms.description override the auto-derived heading and blockquote',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an app with explicit llms title + description overrides
      const config: AppEncoded = {
        name: 'llms-overrides',
        llms: {
          enabled: true,
          title: 'Sovrium Docs',
          description: 'The official Sovrium documentation',
        },
        pages: [DOCS_PAGE],
      } as AppEncoded
      await startServerWithSchema(config)

      // WHEN: /llms.txt is requested
      const response = await page.goto('/llms.txt')
      const body = (await response?.text()) ?? ''

      // THEN: the overrides drive the H1 title and blockquote description
      expect(body).toContain('# Sovrium Docs')
      expect(body).toContain('> The official Sovrium documentation')
    }
  )

  test(
    'APP-PAGES-LLMS-008: the generated /llms.txt route wins over a same-named public-directory file',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an app with content-directory pages (generated /llms.txt) — a
      // public-dir sentinel file at the same path must NOT shadow it.
      const config: AppEncoded = {
        name: 'llms-route-precedence',
        llms: { enabled: true, title: 'Generated Wins' },
        pages: [DOCS_PAGE],
      } as AppEncoded
      await startServerWithSchema(config)

      // WHEN: /llms.txt is requested
      const response = await page.goto('/llms.txt')
      const body = (await response?.text()) ?? ''

      // THEN: the generated route content is served (not a static sentinel)
      expect(response?.status()).toBe(200)
      expect(body).toContain('# Generated Wins')
      expect(body).not.toContain('STATIC FILE LLMS SENTINEL')
    }
  )

  test(
    'APP-PAGES-LLMS-023: with the config-pages opt-in, /llms.txt also lists each public config page that declares a meta description',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a product site that opts in, with a pricing page that declares a
      // description, an about page that declares none, and a signed-in account page
      await startServerWithSchema(PRODUCT_SITE_WITH_CONFIG_PAGES)

      // WHEN: an agent reads /llms.txt
      const response = await page.goto('/llms.txt')
      const body = (await response?.text()) ?? ''

      // THEN: the manual is still listed (the positive control)…
      expect(response?.status()).toBe(200)
      expect(body).toContain('- [Getting Started](/docs/getting-started)')
      // …the described public page is listed with its meta title and description…
      expect(body).toContain(
        '- [Pricing](/pricing): What Acme costs, from the free plan to a dedicated server.'
      )
      // …a page with no description is not, neither is a page that needs a
      // session, nor one whose address depends on a row
      expect(body).not.toContain('](/about)')
      expect(body).not.toContain('](/account)')
      expect(body).not.toContain('Your plan, invoices and team.')
      expect(body).not.toContain('/customers/')
      expect(body).not.toContain('How one customer runs on Acme.')
    }
  )

  test(
    'APP-PAGES-LLMS-024: with the config-pages opt-in, each language route lists the config pages of its own language',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a bilingual site that opts in, with one pricing page per language
      await startServerWithSchema(BILINGUAL_SITE_WITH_CONFIG_PAGES)

      // WHEN: an agent reads the French index
      const french = await page.goto('/fr/llms.txt')
      const frenchBody = (await french?.text()) ?? ''

      // THEN: the French pricing page is listed with its French description…
      expect(french?.status()).toBe(200)
      expect(frenchBody).toContain(
        '- [Tarifs](/fr/tarifs): Ce que coûte Acme, du gratuit au dédié.'
      )
      // …and the English one is not
      expect(frenchBody).not.toContain('](/en/pricing)')

      // WHEN: the same agent reads the root index, the default language
      const root = (await (await page.goto('/llms.txt'))?.text()) ?? ''

      // THEN: the English pricing page is listed, the French one is not
      expect(root).toContain('- [Pricing](/en/pricing): What Acme costs, from free to dedicated.')
      expect(root).not.toContain('](/fr/tarifs)')
    }
  )

  test(
    'APP-PAGES-LLMS-025: with the config-pages opt-in, /llms.txt leaves out every config page the sitemap leaves out: meta.noindex, a noindex robots directive, or sitemap: false',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the product site that opts in, whose thank-you page is marked
      // noindex, whose 2024 price list carries a noindex robots directive, and
      // whose press kit opts out of the sitemap; all three are public and described
      await startServerWithSchema(PRODUCT_SITE_WITH_CONFIG_PAGES)

      // WHEN: a search engine reads the sitemap
      const sitemap = (await (await page.goto('/sitemap.xml'))?.text()) ?? ''

      // THEN (control): the sitemap lists the pricing page and none of the three
      expect(sitemap).toContain('/pricing</loc>')
      expect(sitemap).not.toContain('/thanks</loc>')
      expect(sitemap).not.toContain('/pricing-2024</loc>')
      expect(sitemap).not.toContain('/press-kit</loc>')

      // WHEN: an agent reads /llms.txt
      const response = await page.goto('/llms.txt')
      const body = (await response?.text()) ?? ''

      // THEN: the pricing page is still listed (the positive control)…
      expect(response?.status()).toBe(200)
      expect(body).toContain(
        '- [Pricing](/pricing): What Acme costs, from the free plan to a dedicated server.'
      )

      // …and none of the pages the sitemap leaves out is offered to the agent,
      // neither by its address nor by its description
      expect(body).not.toContain('](/thanks)')
      expect(body).not.toContain('Shown once a visitor has joined the waiting list.')
      expect(body).not.toContain('](/pricing-2024)')
      expect(body).not.toContain('The plans Acme sold in 2024, kept for existing customers.')
      expect(body).not.toContain('](/press-kit)')
      expect(body).not.toContain('Logos and photos for journalists.')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-LLMS-CONFIGURATION-REGRESSION: derive, disable, override, and precedence-test /llms.txt',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await test.step('APP-PAGES-LLMS-005: auto-derived without app.llms', async () => {
        await startServerWithSchema({ name: 'llms-cfg-regression-derive', pages: [DOCS_PAGE] })
        const response = await page.goto('/llms.txt')
        expect(response?.status()).toBe(200)
      })

      await test.step('APP-PAGES-LLMS-006: disabled returns 404', async () => {
        await startServerWithSchema({
          name: 'llms-cfg-regression-disabled',
          llms: { enabled: false },
          pages: [DOCS_PAGE],
        } as AppEncoded)
        const response = await page.goto('/llms.txt')
        expect(response?.status()).toBe(404)
      })

      await test.step('APP-PAGES-LLMS-007: title/description overrides applied', async () => {
        await startServerWithSchema({
          name: 'llms-cfg-regression-overrides',
          llms: { enabled: true, title: 'Sovrium Docs', description: 'Docs' },
          pages: [DOCS_PAGE],
        } as AppEncoded)
        const body = (await (await page.goto('/llms.txt'))?.text()) ?? ''
        expect(body).toContain('# Sovrium Docs')
      })

      await test.step('APP-PAGES-LLMS-008: generated route wins over static file', async () => {
        await startServerWithSchema({
          name: 'llms-cfg-regression-precedence',
          llms: { enabled: true, title: 'Generated Wins' },
          pages: [DOCS_PAGE],
        } as AppEncoded)
        const body = (await (await page.goto('/llms.txt'))?.text()) ?? ''
        expect(body).toContain('# Generated Wins')
      })

      await test.step('APP-PAGES-LLMS-023: opt-in lists described public config pages', async () => {
        await startServerWithSchema(PRODUCT_SITE_WITH_CONFIG_PAGES)
        const body = (await (await page.goto('/llms.txt'))?.text()) ?? ''
        expect(body).toContain(
          '- [Pricing](/pricing): What Acme costs, from the free plan to a dedicated server.'
        )
        expect(body).not.toContain('](/about)')
        expect(body).not.toContain('](/account)')
        expect(body).not.toContain('/customers/')
      })

      await test.step('APP-PAGES-LLMS-025: pages the sitemap leaves out stay out', async () => {
        const body = (await (await page.goto('/llms.txt'))?.text()) ?? ''
        expect(body).not.toContain('](/thanks)')
        expect(body).not.toContain('](/pricing-2024)')
        expect(body).not.toContain('](/press-kit)')
      })

      await test.step('APP-PAGES-LLMS-024: config pages scoped to their language', async () => {
        await startServerWithSchema(BILINGUAL_SITE_WITH_CONFIG_PAGES)
        const french = (await (await page.goto('/fr/llms.txt'))?.text()) ?? ''
        expect(french).toContain('- [Tarifs](/fr/tarifs): Ce que coûte Acme, du gratuit au dédié.')
        expect(french).not.toContain('](/en/pricing)')
        const root = (await (await page.goto('/llms.txt'))?.text()) ?? ''
        expect(root).toContain('- [Pricing](/en/pricing): What Acme costs, from free to dedicated.')
        expect(root).not.toContain('](/fr/tarifs)')
      })
    }
  )
})
