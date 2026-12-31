/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for content-directory page SEO meta
 *
 * User Story: US-PAGES-LAYOUT-MARKDOWN-PAGES-010
 * Source: src/presentation/render/markdown/markdown-page-resolver.ts,
 *         src/domain/models/app/pages/meta/index.ts
 *
 * Content-directory pages emit a canonical link, per-locale hreflang
 * alternates, and Open Graph tags derived from each file's frontmatter. These
 * tests lock that contract.
 *
 * contentDir.index SEO (APP-PAGES-MARKDOWN-123/124, DEC-055): when a collection declares `index`,
 * the base path is the index article's single canonical URL: the canonical link points at the base
 * path itself (never the slugged URL) and hreflang alternates pair the per-locale base paths. These
 * specs use the dedicated `specs/fixtures/content/docs-index/` collection.
 */

/**
 * Bodies for the APP-PAGES-MARKDOWN criteria listed below, hoisted to module scope so
 * the @regression test runs the SAME assertions as each @spec instead of a
 * paraphrase. Each boots its own schema, which is what a regression step is
 * allowed to do.
 */
interface SpecContext {
  readonly startServerWithSchema: ServerFixtures['startServerWithSchema']
  readonly page: Page
}

const runMd123 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: an index-bearing docs collection (index article = introduction)
  await startServerWithSchema({
    name: 'collection-index-canonical',
    pages: [
      {
        id: '1',
        name: 'docs',
        path: '/docs/:slug',
        components: [],
        contentDir: {
          directory: 'specs/fixtures/content/docs-index',
          slugFrom: 'filename',
          index: 'introduction',
          sort: { field: 'order', direction: 'asc' },
        },
        markdown: { layout: 'docs' },
      },
    ],
  })

  // WHEN: the collection base path is opened
  const response = await page.goto('/docs')
  const html = (await response?.text()) ?? ''

  // THEN: the canonical link points at the base path itself…
  expect(html).toMatch(/<link[^>]+rel=["']canonical["'][^>]+href=["'][^"']*\/docs["']/i)
  // …never at the index article's slugged URL
  expect(html).not.toMatch(
    /<link[^>]+rel=["']canonical["'][^>]+href=["'][^"']*\/docs\/introduction/i
  )
}

const runMd124 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: a bilingual index-bearing docs collection under a /:lang prefix
  await startServerWithSchema({
    name: 'collection-index-hreflang',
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
        name: 'docs',
        path: '/:lang/docs/:slug',
        components: [],
        contentDir: {
          directory: 'specs/fixtures/content/docs-index',
          slugFrom: 'filename',
          index: 'introduction',
          sort: { field: 'order', direction: 'asc' },
        },
        markdown: { layout: 'docs' },
      },
    ],
  })

  // WHEN: the English base path is opened
  const response = await page.goto('/en/docs')
  const html = (await response?.text()) ?? ''

  // THEN: the hreflang alternates pair the PER-LOCALE base paths (never
  // the slugged index URLs) — attribute order is not guaranteed, so match
  // each <link> via lookaheads
  expect(html).toMatch(
    /<link(?=[^>]*rel=["']alternate["'])(?=[^>]*hreflang=["']en-US["'])[^>]*href=["'][^"']*\/en\/docs["']/i
  )
  expect(html).toMatch(
    /<link(?=[^>]*rel=["']alternate["'])(?=[^>]*hreflang=["']fr-FR["'])[^>]*href=["'][^"']*\/fr\/docs["']/i
  )
  expect(html).not.toMatch(/hreflang=["'](?:en-US|fr-FR)["'][^>]*\/docs\/introduction/i)

  // AND: frontmatter-derived OG values apply at the base path
  expect(html).toMatch(/<meta[^>]+property=["']og:title["'][^>]+content=["'][^"']*Introduction/i)
}

/**
 * The `content` of every `<meta {attribute}="{name}">` in `html`, in document
 * order. Attribute order inside a tag is not guaranteed, so each tag is read
 * whole and its two attributes picked out separately.
 */
const metaContents = (html: string, attribute: 'property' | 'name', name: string): string[] =>
  [...html.matchAll(/<meta\b[^>]*>/gi)]
    .map(([tag]) => tag)
    .filter((tag) => new RegExp(`\\b${attribute}=["']${name}["']`, 'i').test(tag))
    .map((tag) => /\bcontent=["']([^"']*)["']/i.exec(tag)?.[1] ?? '')
    .map((content) => content.replace(/&amp;/g, '&').replace(/&#x27;|&#39;/g, "'"))

/** The first such `content`, or `undefined` when the tag is absent. */
const metaContent = (
  html: string,
  attribute: 'property' | 'name',
  name: string
): string | undefined => metaContents(html, attribute, name)[0]

/** The `href` of the page's `<link rel="canonical">`, or `undefined`. */
const canonicalHref = (html: string): string | undefined => {
  const tag = [...html.matchAll(/<link\b[^>]*>/gi)]
    .map(([link]) => link)
    .find((link) => /\brel=["']canonical["']/i.test(link))
  return tag === undefined ? undefined : /\bhref=["']([^"']*)["']/i.exec(tag)?.[1]
}

/**
 * Declared sharing cards that read the frontmatter (APP-PAGES-MARKDOWN-171..175):
 * two content directories, one whose articles declare a description and one
 * whose article does not, beside a static page whose cards are literal.
 */
const frontmatterCardMeta = {
  title: '$frontmatter.title | Acme Docs',
  description: '$frontmatter.description',
  openGraph: {
    title: '$frontmatter.title | Acme Docs',
    description: '$frontmatter.description',
    type: 'article',
  },
  twitter: {
    card: 'summary',
    title: '$frontmatter.title | Acme Docs',
    description: '$frontmatter.description',
  },
} as const

const declaredCardApp = {
  name: 'collection-declared-cards',
  pages: [
    {
      id: '1',
      name: 'notes',
      path: '/notes/:slug',
      components: [],
      contentDir: { directory: 'specs/fixtures/content/docs-i18n/en', slugFrom: 'filename' },
      markdown: { layout: 'prose' },
      meta: frontmatterCardMeta,
    },
    {
      id: '2',
      name: 'guides',
      path: '/guides/:slug',
      components: [],
      contentDir: { directory: 'specs/fixtures/content/docs', slugFrom: 'filename' },
      markdown: { layout: 'prose' },
      meta: frontmatterCardMeta,
    },
    {
      id: '3',
      name: 'about',
      path: '/about',
      components: [],
      meta: {
        title: 'About Acme',
        description: 'The team behind Acme Docs',
        openGraph: {
          title: 'About Acme',
          description: 'The team behind Acme Docs',
          type: 'website',
        },
        twitter: {
          card: 'summary',
          title: 'About Acme',
          description: 'The team behind Acme Docs',
        },
      },
    },
  ],
} as const

/**
 * A bilingual docs site with one content directory per language
 * (APP-PAGES-MARKDOWN-176/177), each page declaring a card with no `url` and
 * no `locale`, beside a release page that declares both.
 */
const perLanguageDocsApp = {
  name: 'collection-per-language-cards',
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
      name: 'docs-en',
      path: '/en/docs/:slug',
      components: [],
      contentDir: { directory: 'specs/fixtures/content/docs-i18n/en', slugFrom: 'filename' },
      markdown: { layout: 'docs' },
      meta: {
        title: '$frontmatter.title | Acme Docs',
        description: '$frontmatter.description',
        openGraph: { type: 'article', siteName: 'Acme Docs' },
      },
    },
    {
      id: '2',
      name: 'docs-fr',
      path: '/fr/docs/:slug',
      components: [],
      contentDir: { directory: 'specs/fixtures/content/docs-i18n/fr', slugFrom: 'filename' },
      markdown: { layout: 'docs' },
      meta: {
        title: '$frontmatter.title | Acme Docs',
        description: '$frontmatter.description',
        openGraph: { type: 'article', siteName: 'Acme Docs' },
      },
    },
    {
      id: '3',
      name: 'releases',
      path: '/releases/:slug',
      components: [],
      contentDir: { directory: 'specs/fixtures/content/docs-i18n/en', slugFrom: 'filename' },
      markdown: { layout: 'prose' },
      meta: {
        title: '$frontmatter.title | Acme Releases',
        openGraph: {
          type: 'article',
          url: 'https://acme.example/releases/latest',
          locale: 'en_GB',
        },
      },
    },
  ],
} as const

/**
 * Bodies of APP-PAGES-MARKDOWN-171..177, run after the caller has booted the
 * named app, so the @regression test runs the SAME assertions as each @spec
 * and one boot serves every step that shares a config.
 */
const fetchHead = async (page: Page, path: string): Promise<string> => {
  const response = await page.goto(path)
  return (await response?.text()) ?? ''
}

/** APP-PAGES-MARKDOWN-171 (boots {@link declaredCardApp}). */
const expectMd171 = async (page: Page): Promise<void> => {
  // WHEN: an article whose frontmatter declares a title and a description is opened
  const html = await fetchHead(page, '/notes/install')
  // THEN: og:title and og:description carry the article's resolved values
  expect(metaContent(html, 'property', 'og:title')).toBe('Locale Install EN | Acme Docs')
  expect(metaContent(html, 'property', 'og:description')).toBe('The English install article')
  // AND: no $frontmatter token reaches the head
  expect(html).not.toContain('$frontmatter')
}

/** APP-PAGES-MARKDOWN-172 (boots {@link declaredCardApp}). */
const expectMd172 = async (page: Page): Promise<void> => {
  // WHEN: an article whose frontmatter declares a title and a description is opened
  const html = await fetchHead(page, '/notes/install')
  // THEN: twitter:title and twitter:description carry the article's resolved values
  expect(metaContent(html, 'name', 'twitter:title')).toBe('Locale Install EN | Acme Docs')
  expect(metaContent(html, 'name', 'twitter:description')).toBe('The English install article')
}

/** APP-PAGES-MARKDOWN-173 (boots {@link declaredCardApp}). */
const expectMd173 = async (page: Page): Promise<void> => {
  // WHEN: an article whose frontmatter has no description is opened
  const html = await fetchHead(page, '/guides/getting-started')
  // THEN: the title still resolves on both cards
  expect(metaContent(html, 'property', 'og:title')).toBe('Getting Started | Acme Docs')
  expect(metaContent(html, 'name', 'twitter:title')).toBe('Getting Started | Acme Docs')
  // AND: the descriptions are left out, as the page description is
  expect(metaContent(html, 'property', 'og:description')).toBeUndefined()
  expect(metaContent(html, 'name', 'twitter:description')).toBeUndefined()
  expect(html).not.toContain('$frontmatter')
}

/** APP-PAGES-MARKDOWN-174 (boots {@link declaredCardApp}). */
const expectMd174 = async (page: Page): Promise<void> => {
  // WHEN: the static page is opened
  const html = await fetchHead(page, '/about')
  // THEN: its four declared values render unchanged
  expect(metaContent(html, 'property', 'og:title')).toBe('About Acme')
  expect(metaContent(html, 'property', 'og:description')).toBe('The team behind Acme Docs')
  expect(metaContent(html, 'name', 'twitter:title')).toBe('About Acme')
  expect(metaContent(html, 'name', 'twitter:description')).toBe('The team behind Acme Docs')
}

/** APP-PAGES-MARKDOWN-175 (boots {@link declaredCardApp}). */
const expectMd175 = async (page: Page): Promise<void> => {
  // WHEN: an article is opened
  const html = await fetchHead(page, '/notes/install')
  // THEN: og:url is the canonical link's own address
  const canonical = canonicalHref(html)
  expect(canonical).toMatch(/\/notes\/install$/)
  expect(metaContent(html, 'property', 'og:url')).toBe(canonical)
  // AND: an app that declares no languages gets no invented og:locale
  expect(metaContent(html, 'property', 'og:locale')).toBeUndefined()
}

/** APP-PAGES-MARKDOWN-176 (boots {@link perLanguageDocsApp}). */
const expectMd176 = async (page: Page): Promise<void> => {
  // WHEN: the French twin of an article is opened
  const html = await fetchHead(page, '/fr/docs/install')
  // THEN: og:locale is the served language's locale, the other language its only alternate
  expect(metaContent(html, 'property', 'og:locale')).toBe('fr_FR')
  expect(metaContents(html, 'property', 'og:locale:alternate')).toEqual(['en_US'])
  // AND: og:url is the canonical link's own address
  const canonical = canonicalHref(html)
  expect(canonical).toMatch(/\/fr\/docs\/install$/)
  expect(metaContent(html, 'property', 'og:url')).toBe(canonical)
}

/** APP-PAGES-MARKDOWN-177 (boots {@link perLanguageDocsApp}). */
const expectMd177 = async (page: Page): Promise<void> => {
  // WHEN: an article of the page that declares its own address and locale is opened
  const html = await fetchHead(page, '/releases/install')
  // THEN: the declared values are the ones rendered
  expect(metaContent(html, 'property', 'og:url')).toBe('https://acme.example/releases/latest')
  expect(metaContent(html, 'property', 'og:locale')).toBe('en_GB')
}

test.describe('US-PAGES-LAYOUT-MARKDOWN-PAGES-010: collection seo meta', () => {
  test(
    'APP-PAGES-MARKDOWN-092: a content-directory page emits a canonical link to its own resolved URL',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a content-directory docs page
      await startServerWithSchema({
        name: 'collection-canonical',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:slug',
            components: [],
            contentDir: { directory: 'specs/fixtures/content/docs', slugFrom: 'filename' },
            markdown: { layout: 'docs' },
          },
        ],
      })

      // WHEN: a generated markdown article is opened
      const response = await page.goto('/docs/getting-started')
      const html = (await response?.text()) ?? ''

      // THEN: a canonical link points at this page's own resolved URL
      expect(html).toMatch(
        /<link[^>]+rel=["']canonical["'][^>]+href=["'][^"']*\/docs\/getting-started["']/i
      )
    }
  )

  test(
    'APP-PAGES-MARKDOWN-093: a content-directory page emits hreflang alternates per configured locale',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a bilingual content-directory docs page
      await startServerWithSchema({
        name: 'collection-hreflang',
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
            name: 'docs',
            path: '/:lang/:slug',
            components: [],
            contentDir: { directory: 'specs/fixtures/content/docs', slugFrom: 'filename' },
            markdown: { layout: 'docs' },
          },
        ],
      })

      // WHEN: the English article is opened
      const response = await page.goto('/en/getting-started')
      const html = (await response?.text()) ?? ''

      // THEN: an hreflang alternate exists for each configured locale
      expect(html).toMatch(/<link[^>]+rel=["']alternate["'][^>]+hreflang=["']en-US["']/i)
      expect(html).toMatch(/<link[^>]+rel=["']alternate["'][^>]+hreflang=["']fr-FR["']/i)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-094: OG title/description/image are derived from the markdown frontmatter',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a content-directory docs page whose files carry frontmatter
      await startServerWithSchema({
        name: 'collection-og',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:slug',
            components: [],
            contentDir: { directory: 'specs/fixtures/content/docs', slugFrom: 'filename' },
            markdown: { layout: 'docs' },
          },
        ],
      })

      // WHEN: a generated markdown article is opened
      const response = await page.goto('/docs/getting-started')
      const html = (await response?.text()) ?? ''

      // THEN: the og:title is derived from the file's frontmatter title
      expect(html).toMatch(
        /<meta[^>]+property=["']og:title["'][^>]+content=["'][^"']*Getting Started/i
      )
    }
  )

  // ── contentDir.index: canonical + hreflang at the base path ──────────────

  test(
    'APP-PAGES-MARKDOWN-123: a base-path render emits a canonical link pointing at the base path itself',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an index-bearing docs collection (index article = introduction)
      // WHEN: the collection base path is opened
      // THEN: the canonical link points at the base path itself…
      await runMd123({ startServerWithSchema, page })
      // The workflow ends on the index URL that carries the canonical tag.
      await expect(page).toHaveURL(/\/docs\/?$/)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-124: hreflang alternates at the base path pair the per-locale base paths',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a bilingual index-bearing docs collection under a /:lang prefix
      // WHEN: the English base path is opened
      // THEN: the hreflang alternates pair the PER-LOCALE base paths (never
      await runMd124({ startServerWithSchema, page })
      // The workflow ends on the index URL that carries the canonical tag.
      await expect(page).toHaveURL(/\/docs\/?$/)
    }
  )

  // ── Declared sharing cards resolve `$frontmatter.*`; the synthesised card
  //    carries og:url and the served og:locale ─────────────────────────────

  test(
    'APP-PAGES-MARKDOWN-171: a declared Open Graph title and description resolve $frontmatter references',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a content-directory page whose declared card reads the frontmatter
      await startServerWithSchema(declaredCardApp)

      // WHEN: /notes/install is opened
      // THEN: og:title and og:description carry the frontmatter values, no token left
      await expectMd171(page)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-172: a declared Twitter title and description resolve $frontmatter references',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a content-directory page whose declared Twitter card reads the frontmatter
      await startServerWithSchema(declaredCardApp)

      // WHEN: /notes/install is opened
      // THEN: twitter:title and twitter:description carry the frontmatter values
      await expectMd172(page)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-173: a frontmatter key the article lacks leaves its sharing tag out, never the literal token',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the same declared cards, over an article whose frontmatter has no description
      await startServerWithSchema(declaredCardApp)

      // WHEN: /guides/getting-started (no description in its frontmatter) is opened
      // THEN: both titles resolve and both description tags are left out
      await expectMd173(page)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-174: a declared page without frontmatter renders its sharing cards as written',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the same app, with a static page declaring literal cards
      await startServerWithSchema(declaredCardApp)

      // WHEN: the static /about page is opened
      // THEN: its four declared card values render unchanged
      await expectMd174(page)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-175: a content-directory page carries an og:url equal to its canonical address',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a single-language app with a content-directory page
      await startServerWithSchema(declaredCardApp)

      // WHEN: /notes/install is opened
      // THEN: og:url equals the canonical href and no og:locale is invented
      await expectMd175(page)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-176: a per-language content-directory page names its served locale and its canonical address',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a bilingual docs site with one content directory per language
      await startServerWithSchema(perLanguageDocsApp)

      // WHEN: /fr/docs/install is opened
      // THEN: og:locale is fr_FR, en_US is the only alternate, og:url equals the canonical href
      await expectMd176(page)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-177: a declared openGraph url and locale win over the synthesised ones',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a content-directory page that declares its own sharing address and locale
      await startServerWithSchema(perLanguageDocsApp)

      // WHEN: /releases/install is opened
      // THEN: the declared og:url and og:locale are the ones rendered
      await expectMd177(page)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-MARKDOWN-COLLECTION-SEO-META-REGRESSION: canonical, hreflang, and OG on content-directory pages',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a bilingual content-directory docs page
      await startServerWithSchema({
        name: 'collection-seo-meta-regression',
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
            name: 'docs',
            path: '/:lang/:slug',
            components: [],
            contentDir: { directory: 'specs/fixtures/content/docs', slugFrom: 'filename' },
            markdown: { layout: 'docs' },
          },
        ],
      })

      const response = await page.goto('/en/getting-started')
      const html = (await response?.text()) ?? ''

      await test.step('APP-PAGES-MARKDOWN-092: canonical link to own resolved URL', async () => {
        expect(html).toMatch(
          /<link[^>]+rel=["']canonical["'][^>]+href=["'][^"']*\/en\/getting-started/i
        )
      })

      await test.step('APP-PAGES-MARKDOWN-093: hreflang alternates per locale', async () => {
        expect(html).toMatch(/hreflang=["']en-US["']/i)
        expect(html).toMatch(/hreflang=["']fr-FR["']/i)
      })

      await test.step('APP-PAGES-MARKDOWN-094: OG tags from frontmatter', async () => {
        expect(html).toMatch(/property=["']og:title["'][^>]+content=["'][^"']*Getting Started/i)
      })

      // contentDir.index SEO (DEC-055) is covered by its own @spec tests above:
      //   APP-PAGES-MARKDOWN-123 (canonical at the base path points at itself)
      //   APP-PAGES-MARKDOWN-124 (hreflang pairs the per-locale base paths)

      await test.step('APP-PAGES-MARKDOWN-123: the collection index canonical does not carry an index suffix', async () => {
        await runMd123({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-MARKDOWN-124: the collection index emits its canonical and social meta', async () => {
        await runMd124({ startServerWithSchema, page })
      })

      // Declared sharing cards (APP-PAGES-MARKDOWN-171..175): one boot serves
      // every step on this config.
      await startServerWithSchema(declaredCardApp)

      await test.step('APP-PAGES-MARKDOWN-171: a declared Open Graph title and description resolve $frontmatter references', async () => {
        await expectMd171(page)
      })

      await test.step('APP-PAGES-MARKDOWN-172: a declared Twitter title and description resolve $frontmatter references', async () => {
        await expectMd172(page)
      })

      await test.step('APP-PAGES-MARKDOWN-173: a frontmatter key the article lacks leaves its sharing tag out, never the literal token', async () => {
        await expectMd173(page)
      })

      await test.step('APP-PAGES-MARKDOWN-174: a declared page without frontmatter renders its sharing cards as written', async () => {
        await expectMd174(page)
      })

      await test.step('APP-PAGES-MARKDOWN-175: a content-directory page carries an og:url equal to its canonical address', async () => {
        await expectMd175(page)
      })

      // Per-language content directories (APP-PAGES-MARKDOWN-176/177): one
      // boot.
      await startServerWithSchema(perLanguageDocsApp)

      await test.step('APP-PAGES-MARKDOWN-176: a per-language content-directory page names its served locale and its canonical address', async () => {
        await expectMd176(page)
      })

      await test.step('APP-PAGES-MARKDOWN-177: a declared openGraph url and locale win over the synthesised ones', async () => {
        await expectMd177(page)
      })
    }
  )
})
