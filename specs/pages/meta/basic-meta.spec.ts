/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Basic Meta Tags & Custom Head Elements
 *
 * Source: src/domain/models/app/pages/meta/index.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (23 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

/**
 * A launch site whose pages say three different things to search engines:
 * `/launch` is withheld with `noindex: true` while its `robots` string still
 * asks crawlers to follow its links, `/preview` is withheld with `noindex`
 * alone, and `/about` asks to be indexed through `robots` and nothing else.
 */
const LAUNCH_SITE = {
  name: 'atelier-launch',
  pages: [
    {
      name: 'launch',
      path: '/launch',
      meta: {
        lang: 'en-GB',
        title: 'Spring collection',
        description: 'The spring collection, before it opens',
        noindex: true,
        robots: 'follow',
      },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Spring collection' }],
    },
    {
      name: 'preview',
      path: '/preview',
      meta: {
        lang: 'en-GB',
        title: 'Preview',
        description: 'A page for the team',
        noindex: true,
      },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Preview' }],
    },
    {
      name: 'about',
      path: '/about',
      meta: {
        lang: 'en-GB',
        title: 'About the atelier',
        description: 'Who we are',
        robots: 'index, follow',
      },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'About the atelier' }],
    },
  ],
}

/** The content of the one robots meta tag `path` renders. */
const expectRobotsTag = async (page: Page, path: string, content: string): Promise<void> => {
  await page.goto(path)
  const tag = page.locator('meta[name="robots"]')
  await expect(tag, `robots tags on ${path}`).toHaveCount(1)
  await expect(tag, `robots tag on ${path}`).toHaveAttribute('content', content)
}

/**
 * APP-PAGES-META-014: `noindex: true` wins over a `robots` string that does not
 * mention indexing — the tag carries `noindex` merged into the other directives
 * — and the tag and the sitemap agree on every page.
 */
const expectNoindexMergedIntoRobots = async (page: Page): Promise<void> => {
  // THEN: the page withheld beside `robots: follow` says noindex, and keeps follow
  await expectRobotsTag(page, '/launch', 'noindex, follow')

  // AND: the page withheld by `noindex` alone still says noindex (control)
  await expectRobotsTag(page, '/preview', 'noindex')

  // AND: the page that asks to be indexed keeps its own string (control)
  await expectRobotsTag(page, '/about', 'index, follow')

  // AND: the sitemap agrees with the tags — the two withheld pages are left
  // out, the indexed one is listed
  const sitemap = await (await page.request.get('/sitemap.xml')).text()
  expect(sitemap).toContain('/about</loc>')
  expect(sitemap).not.toContain('/launch</loc>')
  expect(sitemap).not.toContain('/preview</loc>')
}

/** The launch page with `noindex: true` beside a `robots` string that asks for indexing. */
const contradictoryLaunchPage = (robots: string) => ({
  name: 'atelier-launch',
  pages: [
    {
      name: 'launch',
      path: '/launch',
      meta: { title: 'Spring collection', noindex: true, robots },
      components: [{ type: 'text', content: 'Spring collection' }],
    },
  ],
})

/** What `sovrium validate` answers for `config`. */
const validateConfig = async (
  config: Record<string, unknown>
): Promise<{ readonly exitCode: number | null; readonly stderr: string }> => {
  const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const { exitCode, stderr } = await captureCliCommand('validate', [configPath])
    return { exitCode, stderr }
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/**
 * APP-PAGES-META-015: `noindex: true` beside a `robots` string asking for
 * indexing is refused when the config is validated, naming both keys.
 */
const expectContradictoryRobotsRefused = async (): Promise<void> => {
  // WHEN: `sovrium validate` reads `noindex: true` beside `robots: index, follow`
  const refused = await validateConfig(contradictoryLaunchPage('index, follow'))

  // THEN: it is refused, the message naming both keys and the page's meta
  expect(refused.exitCode).toBe(1)
  expect(refused.stderr).toContain('`noindex: true`')
  expect(refused.stderr).toContain('`robots: index, follow`')
  expect(refused.stderr).toContain('["pages"][0]["meta"]')

  // AND: `all` (index and follow) is refused the same way
  const all = await validateConfig(contradictoryLaunchPage('all'))
  expect(all.exitCode).toBe(1)
  expect(all.stderr).toContain('`robots: all`')

  // AND: the same page with `robots: follow` is accepted — the refusal is about
  // the contradiction, not about using both keys (control)
  const accepted = await validateConfig(contradictoryLaunchPage('follow'))
  expect(accepted.stderr).toBe('')
  expect(accepted.exitCode).toBe(0)
}

/** The public origin the translated-canonical specs declare through `BASE_URL`. */
const MAISON_ORIGIN = 'https://maison-lumen.example'

/**
 * A bilingual furniture shop whose language-agnostic `/about` page (served at
 * `/en/about` and `/fr/about`) writes its canonical as a `$t:` key followed by
 * the page path. `translations` and `canonical` are parameters so one shape
 * serves the resolved case, a key missing in French, and no canonical at all.
 * Shared by APP-PAGES-META-016..018.
 */
const maisonAboutApp = (options: {
  readonly translations: Readonly<Record<string, Readonly<Record<string, string>>>>
  readonly canonical: string | undefined
}) => ({
  name: 'maison-lumen',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
    ],
    translations: options.translations,
  },
  pages: [
    {
      name: 'about',
      path: '/about',
      meta: {
        title: 'About Maison Lumen',
        ...(options.canonical === undefined ? {} : { canonical: options.canonical }),
      },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Our workshop' }],
    },
  ],
})

/** The `seo.base` key, one address per language. */
const MAISON_SEO_BASE = {
  en: { 'seo.base': `${MAISON_ORIGIN}/en` },
  fr: { 'seo.base': `${MAISON_ORIGIN}/fr` },
} as const

/**
 * A claims casebook whose canonicals are written against the address the site
 * is served at: `$app.origin` on a case page (a collection page, where the
 * record fills in the slug) and on static pages, `$app.path` and
 * `$app.basePath` beside it, and one canonical that resolves to neither a full
 * address nor a site path. Shared by APP-PAGES-META-019.
 */
const CASEBOOK_APP = {
  name: 'casebook',
  tables: [
    {
      id: 1,
      name: 'cases',
      permissions: { read: 'all' as const },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'slug', type: 'single-line-text' as const, unique: true },
      ],
    },
  ],
  pages: [
    {
      name: 'case',
      path: '/cases/:slug',
      collection: { table: 'cases', slugField: 'slug' },
      meta: {
        title: '$record.title',
        description: 'Served at $app.origin',
        canonical: '$app.origin/cases/$record.slug',
      },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.title' }],
    },
    {
      name: 'home',
      path: '/',
      meta: { title: 'Casebook', canonical: '$app.origin/' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Casebook' }],
    },
    {
      name: 'about',
      path: '/about',
      meta: { title: 'About the casebook', canonical: '$app.origin$app.path' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'About' }],
    },
    {
      name: 'team',
      path: '/team',
      meta: { title: 'Our adjusters', canonical: '$app.origin$app.basePath/team' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Our adjusters' }],
    },
    {
      name: 'press',
      path: '/press',
      meta: { title: 'Press', canonical: '$app.name/press' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Press' }],
    },
  ],
}

const CASEBOOK_SEED =
  "INSERT INTO cases (title, slug) VALUES ('Water damage at 12 rue de la Salamandre Bleue', 'rue-salamandre')"

/** The page at `path` renders and declares `expected` as its canonical address. */
const expectCanonical = async (page: Page, path: string, expected: string): Promise<void> => {
  await page.goto(path)
  await expect(page.locator('h1')).toHaveText('Our workshop')
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', expected)
}

test.describe('US-PAGES-META-BASIC-META: Basic Page Metadata & Custom Head Elements', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec) - Basic Page Metadata
  // One test per spec in schema - defines EXHAUSTIVE acceptance criteria
  // ============================================================================

  test(
    'APP-PAGES-META-001: should validate minimal metadata configuration',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: page metadata with required properties
      await startServerWithSchema({
        name: 'test_app',
        pages: [
          {
            name: 'test',
            path: '/',
            meta: { lang: 'en-US', title: 'My Page', description: 'Page description' },
            components: [],
          },
        ],
      })

      // WHEN: lang is 'en-US', title is 'My Page', description is 'Page description'
      await page.goto('/')

      // THEN: it should validate minimal metadata configuration
      await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')
      await expect(page).toHaveTitle('My Page')
      await expect(page.locator('meta[name="description"]')).toHaveAttribute(
        'content',
        'Page description'
      )
    }
  )

  test(
    'APP-PAGES-META-002: should enforce title length constraint',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: page metadata with title maxLength
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Short Page Title for SEO - Fits in Search Results',
              description: 'Description',
            },
            components: [],
          },
        ],
      })

      // WHEN: title has 60 characters max for optimal SEO display
      await page.goto('/')

      // THEN: it should enforce title length constraint
      const title = await page.title()
      expect(title.length).toBeLessThanOrEqual(60)
    }
  )

  test(
    'APP-PAGES-META-003: should enforce description length constraint',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: page metadata with description maxLength
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test',
              description:
                'This is a compelling page description that fits within the 160 character limit recommended for optimal display in search engine result snippets.',
            },
            components: [],
          },
        ],
      })

      // WHEN: description has 160 characters max for SEO snippets
      await page.goto('/')

      // THEN: it should enforce description length constraint
      const description = await page.locator('meta[name="description"]').getAttribute('content')
      expect(description?.length).toBeLessThanOrEqual(160)
    }
  )

  test(
    'APP-PAGES-META-004: should accept keyword string',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: page metadata with keywords
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test',
              description: 'Test',
              keywords: 'web development, react, typescript, seo optimization, page builder',
            },
            components: [],
          },
        ],
      })

      // WHEN: keywords is comma-separated list for SEO
      await page.goto('/')

      // THEN: it should accept keyword string
      await expect(page.locator('meta[name="keywords"]')).toHaveAttribute(
        'content',
        'web development, react, typescript, seo optimization, page builder'
      )
    }
  )

  test(
    'APP-PAGES-META-005: should define canonical URL',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: page metadata with canonical URL
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test',
              description: 'Test',
              canonical: 'https://example.com/products/widget',
            },
            components: [],
          },
        ],
      })

      // WHEN: canonical prevents duplicate content issues
      await page.goto('/')

      // THEN: it should define canonical URL
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
        'href',
        'https://example.com/products/widget'
      )
    }
  )

  test(
    'APP-PAGES-META-006: should support both single and multi-favicon configurations',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: page metadata with favicon and favicons
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test',
              description: 'Test',
              favicons: {
                icon: '/icon.svg',
                appleTouchIcon: '/apple-touch-icon.png',
                sizes: [{ size: '32x32', href: '/favicon-32x32.png' }],
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: favicon is simple icon, favicons is complete set
      await page.goto('/')

      // THEN: it should support both single and multi-favicon configurations
      await expect(page.locator('link[rel="icon"][type="image/svg+xml"]')).toHaveAttribute(
        'href',
        '/icon.svg'
      )
      // THEN: assertion
      await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute(
        'href',
        '/apple-touch-icon.png'
      )
    }
  )

  test(
    'APP-PAGES-META-007: should include CSS and font resources',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: page metadata with stylesheet and googleFonts
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test',
              description: 'Test',
              stylesheet: '/styles/main.css',
              googleFonts:
                'https://fonts.googleapis.com/css2?family=Inter:wght@400;700&display=swap',
            },
            components: [],
          },
        ],
      })

      // WHEN: stylesheet and font URLs are provided
      await page.goto('/')

      // THEN: it should include CSS and font resources
      await expect(page.locator('link[rel="stylesheet"][href="/styles/main.css"]')).toBeAttached()
      await expect(
        page.locator('link[rel="preconnect"][href="https://fonts.googleapis.com"]')
      ).toBeAttached()
    }
  )

  test(
    'APP-PAGES-META-008: should enable rich social sharing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: page metadata with social media integration
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test',
              description: 'Test',
              openGraph: {
                title: 'Amazing Product Launch',
                description: 'Revolutionary new product',
                image: 'https://example.com/og-image.jpg',
                url: 'https://example.com/products/new',
              },
              twitter: {
                card: 'summary_large_image',
                title: 'Amazing Product Launch',
                description: 'Revolutionary new product',
                image: 'https://example.com/twitter-image.jpg',
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: openGraph and twitter properties are configured
      await page.goto('/')

      // THEN: it should enable rich social sharing
      await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
        'content',
        'Amazing Product Launch'
      )
      // THEN: assertion
      await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute(
        'content',
        'summary_large_image'
      )
    }
  )

  test(
    'APP-PAGES-META-009: should provide search engine understanding',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: page metadata with structured data
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test',
              description: 'Test',
              schema: {
                '@context': 'https://schema.org',
                '@type': 'Organization',
                name: 'Acme Inc',
                url: 'https://example.com',
                logo: 'https://example.com/logo.png',
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: schema property contains Schema.org markup
      await page.goto('/')

      // THEN: it should provide search engine understanding
      const jsonLd = await page.locator('script[type="application/ld+json"]').textContent()
      expect(jsonLd).toContain('"@type":"Organization"')
      expect(jsonLd).toContain('"name":"Acme Inc"')
    }
  )

  test(
    'APP-PAGES-META-010: should preload the font the page draws with, with no hint declared in its meta',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: page metadata declaring a title and a description, and no load hint
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test',
              description: 'Test',
            },
            components: [],
          },
        ],
      })

      // WHEN: a visitor opens the page
      await page.goto('/')

      // THEN: the engine preloads the font file the page draws with, once
      await expect(
        page.locator('link[rel="preload"][as="font"][href^="/assets/fonts/geist-"]')
      ).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-META-011: should enable visitor analytics',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: page metadata with analytics
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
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
                    initScript:
                      "window.dataLayer = window.dataLayer || []; function gtag(){dataLayer.push(arguments);} gtag('js', new Date()); gtag('config', 'G-XXXXXXXXXX');",
                  },
                ],
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: analytics property configures tracking providers
      await page.goto('/')

      // THEN: it should enable visitor analytics
      await expect(page.locator('script[src*="googletagmanager.com"]')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-META-012: should provide comprehensive page metadata management',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: page metadata orchestrating all sub-schemas
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Test',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Complete Page Metadata Example',
              description:
                'Comprehensive metadata with SEO, social, structured data, performance, and analytics.',
              keywords: 'metadata, seo, social media, structured data',
              canonical: 'https://example.com/complete',
              favicons: { icon: '/icon.svg' },
              openGraph: { title: 'Complete Page Metadata Example' },
              twitter: { card: 'summary' },
              schema: { '@type': 'WebPage' },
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
                    initScript:
                      "window.dataLayer = window.dataLayer || []; function gtag(){dataLayer.push(arguments);} gtag('js', new Date()); gtag('config', 'G-XXXXXXXXXX');",
                  },
                ],
              },
            },
            components: [],
          },
        ],
      })

      // WHEN: metadata includes SEO, social, structured data, performance, analytics
      await page.goto('/')

      // THEN: it should provide comprehensive page metadata management
      await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')
      await expect(page).toHaveTitle('Complete Page Metadata Example')
      await expect(page.locator('link[rel="canonical"]')).toBeAttached()
      await expect(page.locator('meta[property="og:title"]')).toBeAttached()
      await expect(page.locator('meta[name="twitter:card"]')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-META-013: should emit ABSOLUTE hreflang alternates on a generic multi-language page (host-consistent with canonical)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a bilingual app with a regular (non-markdown, non-contentDir)
      // component page whose author-provided canonical is an ABSOLUTE URL with a
      // path segment (`https://example.com/products`). Google/Lighthouse reject
      // relative hreflang alternates and require the hreflang host to match the
      // canonical host, so the in-<head> alternates must be absolute too.
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
          ],
        },
        pages: [
          {
            name: 'products',
            path: '/products',
            meta: {
              lang: 'en-US',
              title: 'Products',
              description: 'Our products',
              canonical: 'https://example.com/products',
            },
            components: [{ type: 'text', element: 'h1', content: 'Products' }],
          },
        ],
      })

      // WHEN: the language-prefixed page is server-rendered
      const response = await page.goto('/en/products')
      const html = (await response?.text()) ?? ''

      // THEN: each rel="alternate" hreflang link carries an ABSOLUTE href sharing
      // the canonical's origin (https://example.com) — not a relative
      // `/en/products` form. The full-locale hreflang value (en-US / fr-FR) is
      // preserved.
      //
      // NO TRAILING SLASH (DEC-079). `/en/products/` 301s to `/en/products`, and Google requires an
      // hreflang alternate to be non-redirecting or it discards the annotation — so the advertised
      // URL is the canonical form the normalizer redirects TO. The language ROOT (`/en/`) is the
      // one exception and keeps its slash, because that is its own canonical form; it is exercised
      // by the homepage, not here.
      const canonicalTag = html.match(/<link[^>]*rel=["']canonical["'][^>]*>/i)?.[0] ?? ''
      const enAlt = html.match(/<link[^>]*hreflang=["']en-US["'][^>]*>/i)?.[0] ?? ''
      const frAlt = html.match(/<link[^>]*hreflang=["']fr-FR["'][^>]*>/i)?.[0] ?? ''
      const xDefaultAlt = html.match(/<link[^>]*hreflang=["']x-default["'][^>]*>/i)?.[0] ?? ''

      // Canonical is absolute (author-provided) — the origin hreflang must match.
      expect(canonicalTag).toMatch(/href=["']https:\/\/example\.com\/products["']/i)

      // en-US alternate is absolute and origin-consistent with the canonical.
      expect(enAlt).toMatch(/href=["']https:\/\/example\.com\/en\/products["']/i)
      // fr-FR alternate is absolute and origin-consistent with the canonical.
      expect(frAlt).toMatch(/href=["']https:\/\/example\.com\/fr\/products["']/i)
      // x-default alternate is absolute too (points at the default language).
      expect(xDefaultAlt).toMatch(/href=["']https:\/\/example\.com\/en\/products["']/i)
    }
  )

  test(
    'APP-PAGES-META-014: should add noindex to the robots directives when a page sets noindex beside a robots string, so the tag and the sitemap agree',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a launch page withheld with `noindex: true` while its `robots`
      // string asks crawlers to follow its links, beside a page withheld by
      // `noindex` alone and a page indexed through `robots`
      await startServerWithSchema(LAUNCH_SITE)

      // WHEN: each page and the sitemap are fetched
      // THEN: the withheld launch page says `noindex, follow`, and the sitemap
      // leaves out exactly the pages whose tag says noindex
      await expectNoindexMergedIntoRobots(page)
    }
  )

  test(
    'APP-PAGES-META-015: should refuse noindex beside a robots string asking for indexing when the config is validated, naming both keys',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: a launch page written with `noindex: true` and `robots: index, follow`
      // WHEN: `sovrium validate` reads it, then the same page with `all`, then with `follow`
      // THEN: the two contradictions are refused naming both keys; `follow` is accepted
      await expectContradictoryRobotsRefused()
    }
  )

  // ── Translated canonical ─────────────────────────────────────

  test(
    'APP-PAGES-META-016: should resolve a $t: key in meta.canonical to each language address',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a language-agnostic about page whose canonical is `$t:seo.base/about`,
      // with a `seo.base` address per language
      await startServerWithSchema(
        maisonAboutApp({ translations: MAISON_SEO_BASE, canonical: '$t:seo.base/about' }),
        { env: { BASE_URL: MAISON_ORIGIN } }
      )

      // WHEN: a crawler reads the English and the French page
      // THEN: each declares its own address as canonical, the key resolved and the path kept
      await expectCanonical(page, '/en/about', `${MAISON_ORIGIN}/en/about`)
      await expectCanonical(page, '/fr/about', `${MAISON_ORIGIN}/fr/about`)
    }
  )

  test(
    'APP-PAGES-META-017: should fall back to the default language when a canonical $t: key is missing in one language, never printing the key',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same canonical key, translated in English only
      await startServerWithSchema(
        maisonAboutApp({
          translations: { en: MAISON_SEO_BASE.en, fr: { 'about.title': 'Notre atelier' } },
          canonical: '$t:seo.base/about',
        }),
        { env: { BASE_URL: MAISON_ORIGIN } }
      )

      // WHEN: a crawler reads the French page
      // THEN: the canonical follows the documented fallback (the default language's value)…
      await expectCanonical(page, '/fr/about', `${MAISON_ORIGIN}/en/about`)
      // …and the literal key never reaches the page
      expect(await page.content()).not.toContain('$t:seo.base')
    }
  )

  test(
    'APP-PAGES-META-018: should give a language-agnostic page with no canonical a self-referencing canonical per language when BASE_URL is set',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the about page with no canonical, on a site that declares its public origin
      await startServerWithSchema(maisonAboutApp({ translations: {}, canonical: undefined }), {
        env: { BASE_URL: MAISON_ORIGIN },
      })

      // WHEN: a crawler reads the page in each language
      // THEN: each language names its own address, so neither is declared a duplicate of the other
      await expectCanonical(page, '/fr/about', `${MAISON_ORIGIN}/fr/about`)
      await expectCanonical(page, '/en/about', `${MAISON_ORIGIN}/en/about`)
    }
  )

  test(
    'APP-PAGES-META-019: should resolve $app.origin and the other $app references in meta.canonical, on a collection page and a static page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a casebook whose canonicals start with `$app.origin`, and one case
      await startServerWithSchema(CASEBOOK_APP)
      await executeQuery(CASEBOOK_SEED)

      // WHEN: a crawler reads the case page
      await page.goto('/cases/rue-salamandre')
      await expect(page.locator('h1')).toHaveText('Water damage at 12 rue de la Salamandre Bleue')
      const origin = new URL(page.url()).origin

      // THEN (control): the same token already resolves in the description
      await expect(page.locator('meta[name="description"]')).toHaveAttribute(
        'content',
        `Served at ${origin}`
      )

      // AND: the canonical names the case on the origin the request arrived on,
      //      the record's slug filled in
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
        'href',
        `${origin}/cases/rue-salamandre`
      )

      // WHEN: it reads the home page, a static page
      await page.goto('/')
      await expect(page.locator('h1')).toHaveText('Casebook')

      // THEN: its canonical is the origin followed by `/`
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `${origin}/`)

      // WHEN: it reads the pages whose canonicals add `$app.path` and `$app.basePath`
      // THEN: each resolves as it does in a title, to the page's own address
      await page.goto('/about')
      await expect(page.locator('h1')).toHaveText('About')
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `${origin}/about`)
      await page.goto('/team')
      await expect(page.locator('h1')).toHaveText('Our adjusters')
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `${origin}/team`)

      // WHEN: it reads the page whose canonical resolves to `casebook/press`,
      //       neither a full address nor a site path
      await page.goto('/press')
      await expect(page.locator('h1')).toHaveText('Press')

      // THEN: no canonical is emitted, the token is not printed, and the rest
      //       of the head is unchanged
      await expect(page.locator('link[rel="canonical"]')).toHaveCount(0)
      expect(await page.content()).not.toContain('$app.')
      await expect(page).toHaveTitle('Press')
    }
  )

  // ============================================================================
  // SPECIFICATION TESTS (@spec) - Custom Head Elements
  // ============================================================================

  test(
    'APP-PAGES-CUSTOM-001: should add custom meta tag to head',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: custom element with type meta
      await startServerWithSchema({
        name: 'test_app',
        pages: [
          {
            name: 'test_page',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test',
              description: 'Test',
              customElements: [
                { type: 'meta', attrs: { name: 'theme-color', content: '#FFAF00' } },
              ],
            },
            components: [],
          },
        ],
      })

      // WHEN: type is 'meta' with attrs for name and content
      await page.goto('/')

      // THEN: it should add custom meta tag to head
      await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#FFAF00')
    }
  )

  test(
    'APP-PAGES-CUSTOM-002: should add custom link element to head',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: custom element with type link
      await startServerWithSchema({
        name: 'test_app',
        pages: [
          {
            name: 'test_page',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test',
              description: 'Test',
              customElements: [
                { type: 'link', attrs: { rel: 'preconnect', href: 'https://fonts.gstatic.com' } },
              ],
            },
            components: [],
          },
        ],
      })

      // WHEN: type is 'link' with attrs for rel and href
      await page.goto('/')

      // THEN: it should add custom link element to head
      await expect(
        page.locator('link[rel="preconnect"][href="https://fonts.gstatic.com"]')
      ).toBeAttached()
    }
  )

  test(
    'APP-PAGES-CUSTOM-003: should add custom script to head',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: custom element with type script
      await startServerWithSchema({
        name: 'test_app',
        pages: [
          {
            name: 'test_page',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test',
              description: 'Test',
              customElements: [
                { type: 'script', attrs: { src: 'https://example.com/script.js', async: 'true' } },
              ],
            },
            components: [],
          },
        ],
      })

      // WHEN: type is 'script' with src or content
      await page.goto('/')

      // THEN: it should add custom script to head
      await expect(page.locator('script[src="https://example.com/script.js"]')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-CUSTOM-004: should add inline style to head',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: custom element with type style
      await startServerWithSchema({
        name: 'test_app',
        pages: [
          {
            name: 'test_page',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test',
              description: 'Test',
              customElements: [{ type: 'style', content: 'body { background-color: red; }' }],
            },
            components: [],
          },
        ],
      })

      // WHEN: type is 'style' with CSS content
      await page.goto('/')

      // THEN: it should add inline style to head
      const styleContent = await page.locator('style').first().textContent()
      expect(styleContent).toContain('body { background-color: red; }')
    }
  )

  test(
    'APP-PAGES-CUSTOM-005: should apply attributes to element',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: custom element with attrs object
      await startServerWithSchema({
        name: 'test_app',
        pages: [
          {
            name: 'test_page',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test',
              description: 'Test',
              customElements: [
                {
                  type: 'meta',
                  attrs: {
                    name: 'robots',
                    content: 'noindex, nofollow',
                    'data-testid': 'robots-meta',
                  },
                },
              ],
            },
            components: [],
          },
        ],
      })

      // WHEN: attrs contains element attributes with kebab-case names
      await page.goto('/')

      // THEN: it should apply attributes to element
      await expect(page.locator('[data-testid="robots-meta"]')).toHaveAttribute('name', 'robots')
      await expect(page.locator('[data-testid="robots-meta"]')).toHaveAttribute(
        'content',
        'noindex, nofollow'
      )
    }
  )

  test(
    'APP-PAGES-CUSTOM-006: should set element inner content',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: custom element with content property
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'test_page',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test',
              description: 'Test',
              customElements: [
                { type: 'script', content: 'console.log("Hello from inline script");' },
              ],
            },
            components: [],
          },
        ],
      })

      // WHEN: content contains inner HTML for script/style
      await page.goto('/')

      // THEN: it should set element inner content
      // (located by its content: the engine emits its own inline scripts in <head>
      // too, so the author's script is not necessarily the first one)
      const inlineScripts = await page
        .locator('head script:not([src])')
        .evaluateAll((scripts) => scripts.map((script) => script.textContent ?? ''))
      expect(
        inlineScripts.filter((content) =>
          content.includes('console.log("Hello from inline script");')
        )
      ).toHaveLength(1)
    }
  )

  test(
    'APP-PAGES-CUSTOM-007: should customize browser chrome color',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: custom elements for theme-color meta
      await startServerWithSchema({
        name: 'test_app',
        pages: [
          {
            name: 'test_page',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test',
              description: 'Test',
              customElements: [
                { type: 'meta', attrs: { name: 'theme-color', content: '#4285f4' } },
              ],
            },
            components: [],
          },
        ],
      })

      // WHEN: meta element sets theme-color for browser UI
      await page.goto('/')

      // THEN: it should customize browser chrome color
      await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#4285f4')
    }
  )

  test(
    'APP-PAGES-CUSTOM-008: should configure mobile viewport',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: custom elements for viewport meta
      await startServerWithSchema({
        name: 'test_app',
        pages: [
          {
            name: 'test_page',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Test',
              description: 'Test',
              customElements: [
                {
                  type: 'meta',
                  attrs: { name: 'viewport', content: 'width=device-width, initial-scale=1' },
                },
              ],
            },
            components: [],
          },
        ],
      })

      // WHEN: meta element sets viewport for responsive design
      await page.goto('/')

      // THEN: it should configure mobile viewport
      await expect(page.locator('meta[name="viewport"]')).toHaveAttribute(
        'content',
        'width=device-width, initial-scale=1'
      )
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // Multi-server: basic metadata scenario + custom-elements scenario.
  // Reset the public schema between server restarts to avoid auth/session bleed.
  // ============================================================================

  test(
    'APP-PAGES-META-BASIC-META-REGRESSION: user completes full metadata + custom-elements workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      test.setTimeout(180_000)

      // Two independent server processes cover (a) comprehensive basic metadata
      // configuration and (b) custom head elements. Reset the public schema
      // between restarts so checksum/auth state from scenario A does not leak
      // into scenario B.
      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `TRUNCATE system.schema_checksum`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      }

      // ── Scenario A: comprehensive basic metadata (covers 001-012) ──

      await test.step('Setup A: comprehensive basic metadata configuration', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'basic-meta-regression-a',
          pages: [
            {
              name: 'Test',
              path: '/',
              meta: {
                lang: 'en-US',
                title: 'Short Page Title for SEO - Fits in Search',
                description:
                  'This is a compelling page description that fits within the 160 character limit recommended for optimal display in search engine result snippets.',
                keywords: 'web development, react, typescript, seo optimization, page builder',
                canonical: 'https://example.com/products/widget',
                favicons: {
                  icon: '/icon.svg',
                  appleTouchIcon: '/apple-touch-icon.png',
                  sizes: [{ size: '32x32', href: '/favicon-32x32.png' }],
                },
                stylesheet: '/styles/main.css',
                googleFonts:
                  'https://fonts.googleapis.com/css2?family=Inter:wght@400;700&display=swap',
                openGraph: {
                  title: 'Amazing Product Launch',
                  description: 'Revolutionary new product',
                  image: 'https://example.com/og-image.jpg',
                  url: 'https://example.com/products/new',
                },
                twitter: {
                  card: 'summary_large_image',
                  title: 'Amazing Product Launch',
                  description: 'Revolutionary new product',
                  image: 'https://example.com/twitter-image.jpg',
                },
                schema: {
                  '@context': 'https://schema.org',
                  '@type': 'Organization',
                  name: 'Acme Inc',
                  url: 'https://example.com',
                  logo: 'https://example.com/logo.png',
                },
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
                      initScript:
                        "window.dataLayer = window.dataLayer || []; function gtag(){dataLayer.push(arguments);} gtag('js', new Date()); gtag('config', 'G-XXXXXXXXXX');",
                    },
                  ],
                },
              },
              components: [],
            },
          ],
        })
        // domcontentloaded: this schema references external hosts (Google
        // Fonts, googletagmanager.com) that the CI runner's default-deny
        // egress cannot reach, so the `load` event never fires within the
        // 45s navigationTimeout. Every assertion below reads static SSR HTML.
        await page.goto('/', { waitUntil: 'domcontentloaded' })
      })

      await test.step('APP-PAGES-META-001: validate minimal metadata configuration', async () => {
        await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')
        await expect(page).toHaveTitle('Short Page Title for SEO - Fits in Search')
        await expect(page.locator('meta[name="description"]')).toHaveAttribute(
          'content',
          'This is a compelling page description that fits within the 160 character limit recommended for optimal display in search engine result snippets.'
        )
      })

      await test.step('APP-PAGES-META-002: enforce title length constraint', async () => {
        const title = await page.title()
        expect(title.length).toBeLessThanOrEqual(60)
      })

      await test.step('APP-PAGES-META-003: enforce description length constraint', async () => {
        const description = await page.locator('meta[name="description"]').getAttribute('content')
        expect(description?.length).toBeLessThanOrEqual(160)
      })

      await test.step('APP-PAGES-META-004: accept keyword string', async () => {
        await expect(page.locator('meta[name="keywords"]')).toHaveAttribute(
          'content',
          'web development, react, typescript, seo optimization, page builder'
        )
      })

      await test.step('APP-PAGES-META-005: define canonical URL', async () => {
        await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
          'href',
          'https://example.com/products/widget'
        )
      })

      await test.step('APP-PAGES-META-006: support single and multi-favicon configurations', async () => {
        await expect(page.locator('link[rel="icon"][type="image/svg+xml"]')).toHaveAttribute(
          'href',
          '/icon.svg'
        )
        await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute(
          'href',
          '/apple-touch-icon.png'
        )
      })

      await test.step('APP-PAGES-META-007: include CSS and font resources', async () => {
        await expect(page.locator('link[rel="stylesheet"][href="/styles/main.css"]')).toBeAttached()
        await expect(
          page.locator('link[rel="preconnect"][href="https://fonts.googleapis.com"]')
        ).toBeAttached()
      })

      await test.step('APP-PAGES-META-008: enable rich social sharing', async () => {
        await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
          'content',
          'Amazing Product Launch'
        )
        await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute(
          'content',
          'summary_large_image'
        )
      })

      await test.step('APP-PAGES-META-009: provide search engine understanding', async () => {
        const jsonLd = await page.locator('script[type="application/ld+json"]').textContent()
        expect(jsonLd).toContain('"@type":"Organization"')
        expect(jsonLd).toContain('"name":"Acme Inc"')
      })

      await test.step('APP-PAGES-META-010: the font the page draws with is preloaded', async () => {
        await expect(
          page.locator('link[rel="preload"][as="font"][href^="/assets/fonts/geist-"]')
        ).toHaveCount(1)
      })

      await test.step('APP-PAGES-META-011: enable visitor analytics', async () => {
        await expect(page.locator('script[src*="googletagmanager.com"]')).toBeAttached()
      })

      await test.step('APP-PAGES-META-012: comprehensive page metadata management', async () => {
        await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')
        await expect(page.locator('link[rel="canonical"]')).toBeAttached()
        await expect(page.locator('meta[property="og:title"]')).toBeAttached()
        await expect(page.locator('meta[name="twitter:card"]')).toBeAttached()
      })

      // ── Scenario A2: absolute hreflang alternates on a multi-language page ──

      await test.step('APP-PAGES-META-013: should emit ABSOLUTE hreflang alternates on a generic multi-language page (host-consistent with canonical)', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'basic-meta-regression-hreflang',
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
            ],
          },
          pages: [
            {
              name: 'products',
              path: '/products',
              meta: {
                lang: 'en-US',
                title: 'Products',
                description: 'Our products',
                canonical: 'https://example.com/products',
              },
              components: [{ type: 'text', element: 'h1', content: 'Products' }],
            },
          ],
        })
        const response = await page.goto('/en/products')
        const html = (await response?.text()) ?? ''
        const canonicalTag = html.match(/<link[^>]*rel=["']canonical["'][^>]*>/i)?.[0] ?? ''
        const enAlt = html.match(/<link[^>]*hreflang=["']en-US["'][^>]*>/i)?.[0] ?? ''
        const frAlt = html.match(/<link[^>]*hreflang=["']fr-FR["'][^>]*>/i)?.[0] ?? ''
        const xDefaultAlt = html.match(/<link[^>]*hreflang=["']x-default["'][^>]*>/i)?.[0] ?? ''
        // Canonical is absolute (author-provided) — the origin hreflang must match.
        // No trailing slash on a non-root alternate (DEC-079) — see the @spec.
        expect(canonicalTag).toMatch(/href=["']https:\/\/example\.com\/products["']/i)
        expect(enAlt).toMatch(/href=["']https:\/\/example\.com\/en\/products["']/i)
        expect(frAlt).toMatch(/href=["']https:\/\/example\.com\/fr\/products["']/i)
        expect(xDefaultAlt).toMatch(/href=["']https:\/\/example\.com\/en\/products["']/i)
      })

      // ── Scenario B: custom head elements (covers CUSTOM-001..008) ──

      await test.step('Setup B: comprehensive custom head elements configuration', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'basic-meta-regression-b',
          pages: [
            {
              name: 'test_page',
              path: '/',
              meta: {
                lang: 'en-US',
                title: 'Test',
                description: 'Test',
                customElements: [
                  { type: 'meta', attrs: { name: 'theme-color', content: '#FFAF00' } },
                  { type: 'link', attrs: { rel: 'preconnect', href: 'https://fonts.gstatic.com' } },
                  {
                    type: 'script',
                    attrs: { src: 'https://example.com/script.js', async: 'true' },
                  },
                  { type: 'style', content: 'body { background-color: red; }' },
                  {
                    type: 'meta',
                    attrs: {
                      name: 'robots',
                      content: 'noindex, nofollow',
                      'data-testid': 'robots-meta',
                    },
                  },
                  { type: 'script', content: 'console.log("Hello from inline script");' },
                  {
                    type: 'meta',
                    attrs: { name: 'viewport', content: 'width=device-width, initial-scale=1' },
                  },
                ],
              },
              components: [],
            },
          ],
        })
        // domcontentloaded: avoid hanging on the egress-blocked external
        // resources; see the first page.goto in this regression test.
        await page.goto('/', { waitUntil: 'domcontentloaded' })
      })

      await test.step('APP-PAGES-CUSTOM-001: add custom meta tag to head', async () => {
        await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#FFAF00')
      })

      await test.step('APP-PAGES-CUSTOM-002: add custom link element to head', async () => {
        await expect(
          page.locator('link[rel="preconnect"][href="https://fonts.gstatic.com"]')
        ).toBeAttached()
      })

      await test.step('APP-PAGES-CUSTOM-003: add custom script to head', async () => {
        await expect(page.locator('script[src="https://example.com/script.js"]')).toBeAttached()
      })

      await test.step('APP-PAGES-CUSTOM-004: add inline style to head', async () => {
        const styleContent = await page.locator('style').first().textContent()
        expect(styleContent).toContain('body { background-color: red; }')
      })

      await test.step('APP-PAGES-CUSTOM-005: apply attributes to element', async () => {
        await expect(page.locator('[data-testid="robots-meta"]')).toHaveAttribute('name', 'robots')
        await expect(page.locator('[data-testid="robots-meta"]')).toHaveAttribute(
          'content',
          'noindex, nofollow'
        )
      })

      await test.step('APP-PAGES-CUSTOM-006: set element inner content', async () => {
        const inlineScripts = await page
          .locator('head script:not([src])')
          .evaluateAll((scripts) => scripts.map((script) => script.textContent ?? ''))
        expect(
          inlineScripts.filter((content) =>
            content.includes('console.log("Hello from inline script");')
          )
        ).toHaveLength(1)
      })

      await test.step('APP-PAGES-CUSTOM-007: customize browser chrome color', async () => {
        await expect(page.locator('meta[name="theme-color"]')).toBeAttached()
      })

      await test.step('APP-PAGES-CUSTOM-008: configure mobile viewport', async () => {
        await expect(page.locator('meta[name="viewport"]')).toHaveAttribute(
          'content',
          'width=device-width, initial-scale=1'
        )
      })

      await test.step('APP-PAGES-META-015: noindex beside an indexing robots string is refused at validation', async () => {
        await expectContradictoryRobotsRefused()
      })

      await test.step('setup: a launch site with withheld and indexed pages', async () => {
        await resetPublicSchema()
        await startServerWithSchema(LAUNCH_SITE)
      })

      await test.step('APP-PAGES-META-BASIC-META-REGRESSION-2 + APP-PAGES-META-014: noindex is merged into the robots directives and the sitemap agrees', async () => {
        await expectNoindexMergedIntoRobots(page)
      })

      await test.step('APP-PAGES-META-019: $app.origin and the other $app references resolve in meta.canonical', async () => {
        await resetPublicSchema()
        await startServerWithSchema(CASEBOOK_APP)
        await executeQuery(CASEBOOK_SEED)
        await page.goto('/cases/rue-salamandre')
        await expect(page.locator('h1')).toHaveText('Water damage at 12 rue de la Salamandre Bleue')
        const origin = new URL(page.url()).origin
        await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
          'href',
          `${origin}/cases/rue-salamandre`
        )
        const staticPages: readonly (readonly [string, string])[] = [
          ['/', 'Casebook'],
          ['/about', 'About'],
          ['/team', 'Our adjusters'],
        ]
        for (const [path, heading] of staticPages) {
          await page.goto(path)
          await expect(page.locator('h1')).toHaveText(heading)
          await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
            'href',
            `${origin}${path}`
          )
        }
        await page.goto('/press')
        await expect(page.locator('h1')).toHaveText('Press')
        await expect(page.locator('link[rel="canonical"]')).toHaveCount(0)
        expect(await page.content()).not.toContain('$app.')
      })

      await test.step('APP-PAGES-META-016: a $t: key in meta.canonical resolves to each language address', async () => {
        await resetPublicSchema()
        await startServerWithSchema(
          maisonAboutApp({ translations: MAISON_SEO_BASE, canonical: '$t:seo.base/about' }),
          { env: { BASE_URL: MAISON_ORIGIN } }
        )
        await expectCanonical(page, '/en/about', `${MAISON_ORIGIN}/en/about`)
        await expectCanonical(page, '/fr/about', `${MAISON_ORIGIN}/fr/about`)
      })

      await test.step('APP-PAGES-META-017: a canonical key missing in one language falls back, never printed', async () => {
        await resetPublicSchema()
        await startServerWithSchema(
          maisonAboutApp({
            translations: { en: MAISON_SEO_BASE.en, fr: { 'about.title': 'Notre atelier' } },
            canonical: '$t:seo.base/about',
          }),
          { env: { BASE_URL: MAISON_ORIGIN } }
        )
        await expectCanonical(page, '/fr/about', `${MAISON_ORIGIN}/en/about`)
        expect(await page.content()).not.toContain('$t:seo.base')
      })

      await test.step('APP-PAGES-META-018: a language-agnostic page with no canonical names its own address per language', async () => {
        await resetPublicSchema()
        await startServerWithSchema(maisonAboutApp({ translations: {}, canonical: undefined }), {
          env: { BASE_URL: MAISON_ORIGIN },
        })
        await expectCanonical(page, '/fr/about', `${MAISON_ORIGIN}/fr/about`)
        await expectCanonical(page, '/en/about', `${MAISON_ORIGIN}/en/about`)
      })
    }
  )
})
