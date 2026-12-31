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
 * E2E Tests for language + content-directory sitemap URLs
 *
 * User Story: US-PAGES-SITEMAP-003
 * Source: src/application/use-cases/server/static-content-generators.ts
 *         (generateSitemapContent)
 *
 * The sitemap generator (a) fans out a `/:lang/:slug` content-directory page into one <url> per
 * markdown file per configured language, (b) writes a single language prefix, and (c) drops
 * un-resolved `:param` templates. `generateSitemapContent` takes `languages` + `hreflangConfig` and
 * handles both prefix shapes, so a language prefix never duplicates.
 *
 * contentDir.index (APP-PAGES-SITEMAP-014, DEC-055): an index-bearing collection lists its index
 * article at the collection BASE PATH <loc> (the page path minus its trailing dynamic segment) and
 * omits the slugged index URL — the sitemap only ever lists the single canonical URL. Uses the
 * dedicated `specs/fixtures/content/docs-index/` collection.
 */

/**
 * Bodies for the criteria listed below, hoisted to module scope so the
 * @regression test runs the SAME assertions as each @spec instead of a
 * paraphrase. Each boots its own schema, which is what a regression step is
 * allowed to do.
 */
interface SpecContext {
  readonly startServerWithSchema: ServerFixtures['startServerWithSchema']
  readonly page: Page
}

const runSitemap014 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: a docs collection whose `index` names the introduction article
  // (collection: introduction / installation / configuration)
  await startServerWithSchema({
    name: 'sitemap-index-canonical',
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

  // WHEN: the sitemap is requested
  const response = await page.goto('/sitemap.xml')
  const xml = (await response?.text()) ?? ''

  // THEN: the index article is listed at the collection base path <loc>…
  expect(response?.status()).toBe(200)
  expect(xml).toContain('/docs</loc>')
  // …the slugged index URL is omitted (single canonical URL)…
  expect(xml).not.toContain('/docs/introduction</loc>')
  // …and the non-index entries are unchanged (one <url> per article)
  expect(xml).toContain('/docs/installation</loc>')
  expect(xml).toContain('/docs/configuration</loc>')
}

/** One language's documentation collection, its own folder, its overview as index. */
const docsCollection = (id: string, lang: 'en' | 'fr') => ({
  id,
  name: `docs-${lang}`,
  path: `/${lang}/docs/:slug`,
  components: [],
  contentDir: {
    directory: `specs/fixtures/content/docs-i18n/${lang}`,
    slugFrom: 'filename' as const,
    index: 'overview',
    sort: { field: 'order', direction: 'asc' as const },
  },
  markdown: { layout: 'docs' as const },
})

/**
 * A bilingual documentation site written as one content-directory page per
 * language (`/en/docs/:slug`, `/fr/docs/:slug`), each with its overview as the
 * index served at `/en/docs` and `/fr/docs`, and each language declared with
 * its territory (`en-US`, `fr-FR`). Shared by APP-PAGES-SITEMAP-035 and -036.
 */
const BILINGUAL_DOCS_INDEX_APP = {
  name: 'sitemap-bilingual-docs',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
  },
  pages: [docsCollection('1', 'en'), docsCollection('2', 'fr')],
}

/** The `<url>` entry of the sitemap whose `<loc>` ends with `path`, or `''`. */
const sitemapEntry = (xml: string, path: string): string =>
  xml.split('<url>').find((entry) => entry.includes(`${path}</loc>`)) ?? ''

/** Every `hreflang` value an entry or a document spells, in order. */
const hreflangValues = (markup: string): readonly string[] =>
  [...markup.matchAll(/hreflang=["']([^"']+)["']/gi)].map((match) => match[1]!)

const expectSitemap035 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: a bilingual docs site declaring en-US and fr-FR, one collection per language
  await startServerWithSchema(BILINGUAL_DOCS_INDEX_APP)

  // WHEN: a search engine reads the English install article
  await page.goto('/en/docs/install')
  await expect(page.locator('h1')).toHaveText('Locale Install EN')
  const head = await page.locator('head').innerHTML()

  // THEN: its head names each language by its declared locale
  expect(hreflangValues(head)).toEqual(expect.arrayContaining(['en-US', 'fr-FR', 'x-default']))
  expect(hreflangValues(head)).not.toContain('en')
  expect(hreflangValues(head)).not.toContain('fr')

  // WHEN: it reads the sitemap entry of the same article
  const xml = (await (await page.goto('/sitemap.xml'))?.text()) ?? ''
  const entry = sitemapEntry(xml, '/en/docs/install')
  expect(entry).not.toBe('')

  // THEN: the sitemap spells exactly the same set of languages
  expect([...hreflangValues(entry)].sort()).toEqual([...hreflangValues(head)].sort())
}

const expectSitemap036 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: the bilingual docs site, whose overview articles are served
  //        at /en/docs and /fr/docs
  await startServerWithSchema(BILINGUAL_DOCS_INDEX_APP)

  // WHEN: a search engine reads the sitemap
  const xml = (await (await page.goto('/sitemap.xml'))?.text()) ?? ''

  // THEN (control): a non-index article carries its alternates
  expect(hreflangValues(sitemapEntry(xml, '/en/docs/install'))).toContain('fr-FR')

  // AND: the English index entry names its French sibling and a default
  const index = sitemapEntry(xml, '/en/docs')
  expect(index).not.toBe('')
  expect(index).toMatch(/hreflang=["']fr-FR["'][^>]*href=["'][^"']*\/fr\/docs["']/i)
  expect(index).toMatch(/hreflang=["']en-US["'][^>]*href=["'][^"']*\/en\/docs["']/i)
  expect(hreflangValues(index)).toContain('x-default')
}

test.describe('US-PAGES-SITEMAP-003: sitemap language and content dir urls', () => {
  test(
    'APP-PAGES-SITEMAP-011: language-prefixed page URLs carry exactly one language prefix',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a bilingual app with a language-prefixed static page
      await startServerWithSchema({
        name: 'sitemap-lang-prefix',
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
            name: 'about',
            path: '/:lang/about',
            components: [{ type: 'text', element: 'h1', content: 'About' }],
          },
        ],
      })

      // WHEN: the sitemap is requested
      const response = await page.goto('/sitemap.xml')
      const xml = (await response?.text()) ?? ''

      // THEN: each URL is prefixed by exactly one language code (never /en/en/)
      expect(response?.status()).toBe(200)
      expect(xml).not.toMatch(/\/(en|fr)\/(en|fr)\//)
      expect(xml).toContain('/en/about</loc>')
      expect(xml).toContain('/fr/about</loc>')
    }
  )

  test(
    'APP-PAGES-SITEMAP-012: a content-directory page fans out to one <url> per markdown file',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a content-directory page over the docs fixture (multiple .md files)
      await startServerWithSchema({
        name: 'sitemap-content-fanout',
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

      // WHEN: the sitemap is requested
      const response = await page.goto('/sitemap.xml')
      const xml = (await response?.text()) ?? ''

      // THEN: one <url> entry exists per markdown file (resolved slugs)
      expect(response?.status()).toBe(200)
      expect(xml).toContain('/docs/getting-started</loc>')
      expect(xml).toContain('/docs/draft-feature</loc>')
    }
  )

  test(
    'APP-PAGES-SITEMAP-013: the sitemap never contains a literal :slug/:param route template',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a content-directory page declared with a :slug template segment
      await startServerWithSchema({
        name: 'sitemap-no-param',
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

      // WHEN: the sitemap is requested
      const response = await page.goto('/sitemap.xml')
      const xml = (await response?.text()) ?? ''

      // THEN: no <loc> contains a colon-prefixed route template. The colon-port
      // in the origin (e.g. `localhost:56059`) is excluded by requiring a
      // letter/underscore after the colon — route params (`:slug`, `:lang`)
      // start with a letter, never a digit.
      expect(response?.status()).toBe(200)
      expect(xml).not.toContain(':slug')
      expect(xml).not.toMatch(/<loc>[^<]*:[a-zA-Z_]/)
    }
  )

  test(
    'APP-PAGES-SITEMAP-014: an index-bearing collection lists the base path and omits the slugged index URL',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs collection whose `index` names the introduction article
      // WHEN: the sitemap is requested
      // THEN: the index article is listed at the collection base path <loc>…
      await runSitemap014({ startServerWithSchema, page })
      // The workflow ends with the sitemap still listing the collection page.
      expect(await (await page.goto('/sitemap.xml'))?.text()).toContain('/docs/configuration</loc>')
    }
  )

  test(
    'APP-PAGES-SITEMAP-035: a content-directory article spells hreflang with the declared locale, identically in its head and in the sitemap',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a bilingual docs site declaring en-US and fr-FR, one collection per language
      // WHEN: a search engine reads an article and its sitemap entry
      // THEN: both spell hreflang with the declared locales, identically
      await expectSitemap035({ startServerWithSchema, page })
    }
  )

  test(
    'APP-PAGES-SITEMAP-036: the index article of a bilingual collection is listed in the sitemap with its sibling alternates',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the bilingual docs site, whose overview articles are its indexes
      // WHEN: a search engine reads the sitemap
      // THEN: the /en/docs entry names its /fr/docs sibling and a default
      await expectSitemap036({ startServerWithSchema, page })
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-SITEMAP-LANGUAGE-CONTENT-REGRESSION: clean language + content-directory sitemap URLs end-to-end',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a bilingual content-directory docs site
      await startServerWithSchema({
        name: 'sitemap-lang-content-regression',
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

      const response = await page.goto('/sitemap.xml')
      const xml = (await response?.text()) ?? ''

      await test.step('APP-PAGES-SITEMAP-011: single language prefix per URL', async () => {
        expect(xml).not.toMatch(/\/(en|fr)\/(en|fr)\//)
      })

      await test.step('APP-PAGES-SITEMAP-012: one <url> per markdown file per language', async () => {
        expect(xml).toContain('/en/getting-started</loc>')
        expect(xml).toContain('/fr/getting-started</loc>')
      })

      await test.step('APP-PAGES-SITEMAP-013: no :slug/:param template leaks', async () => {
        expect(xml).not.toContain(':slug')
        expect(xml).not.toContain(':lang')
      })

      // contentDir.index (DEC-055)

      await test.step('APP-PAGES-SITEMAP-014: the sitemap lists the collection base path, not its index file', async () => {
        await runSitemap014({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-SITEMAP-035: a content-directory article spells hreflang with the declared locale, in its head and in the sitemap', async () => {
        await expectSitemap035({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-SITEMAP-036: a bilingual collection index is listed with its sibling alternates', async () => {
        await expectSitemap036({ startServerWithSchema, page })
      })
    }
  )
})
