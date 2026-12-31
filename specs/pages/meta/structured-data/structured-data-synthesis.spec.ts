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
import type { ServerFixtures } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for JSON-LD synthesis on content-directory pages
 *
 * User Story: US-PAGES-META-STRUCTURED-DATA-006
 * Source: src/presentation/render/markdown/markdown-page-resolver.ts,
 *         src/domain/models/app/pages/meta/index.ts (meta.structuredData)
 *
 * With `structuredData.enabled`,
 * `src/presentation/render/resolve/content-dir-structured-data-synthesis.ts` synthesizes a
 * TechArticle and a BreadcrumbList from frontmatter + nav. These specs lock that contract,
 * including the author-override and off-by-default behavior.
 */

const DOCS_CONTENT_DIR = 'specs/fixtures/content/docs'
// A ZONED collection: its `section: tables` frontmatter is owned by the `tables`
// zone tab the configs below DECLARE in `nav.tabs`
// (US-PAGES-LAYOUT-MARKDOWN-PAGES-018 — the engine ships no section→zone table),
// so the synthesised breadcrumb root becomes that tab
// (`APP-PAGES-STRUCTUREDDATA-016..018`). tables-overview (order 1) is the tab's
// first article; field-types (order 2) is a non-first article.
const DOCS_ZONED_DIR = 'specs/fixtures/content/docs-zoned'

/**
 * A docs site whose only variable is the synthesis toggle, written as the JSON
 * an author would put in a config file.
 */
const synthesisApp = (toggle: Readonly<Record<string, unknown>>) => ({
  name: 'acme-docs',
  pages: [
    {
      id: '1',
      name: 'docs',
      path: '/docs/:slug',
      components: [],
      contentDir: { directory: DOCS_CONTENT_DIR, slugFrom: 'filename' },
      markdown: { layout: 'docs' },
      meta: { title: '$frontmatter.title', structuredData: toggle },
    },
  ],
})

/**
 * The first `structuredData` property node under a `meta` object anywhere in
 * the published JSON Schema. Searched rather than addressed by path, so the
 * assertion survives a change in how the page definition is nested.
 */
const findStructuredDataNode = (node: unknown): unknown => {
  if (node === null || typeof node !== 'object') return undefined
  const record = node as Record<string, unknown>
  const properties = record['properties']
  if (
    properties !== null &&
    typeof properties === 'object' &&
    'structuredData' in properties &&
    'openGraph' in properties
  ) {
    return (properties as Record<string, unknown>)['structuredData']
  }
  for (const value of Object.values(record)) {
    const found = findStructuredDataNode(value)
    if (found !== undefined) return found
  }
  return undefined
}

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

const runSd016 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: a docs collection DECLARING a `tables` zone tab owning `section:
  // tables`, with synthesis + grouped nav enabled
  await startServerWithSchema({
    name: 'structdata-rootcrumb-zoned',
    pages: [
      {
        id: '1',
        name: 'docs',
        path: '/docs-zoned/:slug',
        components: [],
        contentDir: {
          directory: DOCS_ZONED_DIR,
          slugFrom: 'filename',
          sort: { field: 'order', direction: 'asc' },
          nav: {
            enabled: true,
            groupBy: 'section',
            labelFrom: 'title',
            tabs: [{ id: 'tables', label: 'Tables', sections: ['tables'] }],
          },
        },
        markdown: { layout: 'docs' },
        meta: { title: '$frontmatter.title', structuredData: { enabled: true } },
      },
    ],
  })

  // WHEN: a NON-first article of the tables zone is opened (so the zone root
  // links elsewhere — no self-link collapse)
  await page.goto('/docs-zoned/field-types')

  // THEN: the synthesized BreadcrumbList is rooted at the "Tables" zone tab
  // (name + linked item to the zone's first article), NOT "Home"
  const scripts = await page.locator('script[type="application/ld+json"]').allTextContents()
  const breadcrumbRaw = scripts.find((s) => s.includes('"BreadcrumbList"')) ?? '{}'
  const breadcrumb = JSON.parse(breadcrumbRaw) as {
    itemListElement?: { position?: number; name?: string; item?: string }[]
  }
  const items = breadcrumb.itemListElement ?? []
  const first = items.find((i) => i.position === 1)
  expect(first?.name).toBe('Tables')
  expect(first?.item).toContain('/docs-zoned/tables-overview')
  expect(items.map((i) => i.name)).not.toContain('Home')
}

/**
 * A guide collection grouped by its `section` frontmatter, whose sidebar
 * labels the `Guides` group "Developer guides". Its three articles are
 * overview (order 1), getting-started (order 2, `updated: 2026-07-11`) and
 * installation (order 3). Shared by APP-PAGES-STRUCTUREDDATA-024 and -025.
 */
const GUIDES_APP = {
  name: 'structdata-guides',
  pages: [
    {
      id: '1',
      name: 'guides',
      path: '/guides/:slug',
      components: [],
      contentDir: {
        directory: 'specs/fixtures/content/docs-chrome',
        slugFrom: 'filename' as const,
        sort: { field: 'order', direction: 'asc' as const },
        nav: {
          enabled: true,
          groupBy: 'section',
          labelFrom: 'title',
          groupLabels: { Guides: 'Developer guides' },
        },
      },
      markdown: { layout: 'docs' as const },
      meta: {
        title: '$frontmatter.title',
        structuredData: { enabled: true, type: 'TechArticle' as const, breadcrumbs: true },
      },
    },
  ],
}

/**
 * The zoned tables reference: a `Tables` zone tab owning the `tables` section,
 * whose sidebar labels come from `groupLabels`. Shared by
 * APP-PAGES-STRUCTUREDDATA-028 and -029, which differ only in that label.
 */
const zonedTablesApp = (groupLabels: Readonly<Record<string, string>>) => ({
  name: 'structdata-zone-section',
  pages: [
    {
      id: '1',
      name: 'docs',
      path: '/docs-zoned/:slug',
      components: [],
      contentDir: {
        directory: DOCS_ZONED_DIR,
        slugFrom: 'filename' as const,
        sort: { field: 'order', direction: 'asc' as const },
        nav: {
          enabled: true,
          groupBy: 'section',
          labelFrom: 'title',
          groupLabels,
          tabs: [{ id: 'tables', label: 'Tables', sections: ['tables'] }],
        },
      },
      markdown: { layout: 'docs' as const },
      meta: {
        title: '$frontmatter.title',
        structuredData: { enabled: true, type: 'Article' as const, breadcrumbs: true },
      },
    },
  ],
})

interface SynthesisedJsonLd {
  readonly article: Readonly<Record<string, unknown>>
  readonly breadcrumb: {
    readonly itemListElement?: readonly {
      readonly position?: number
      readonly name?: string
      readonly item?: string
    }[]
  }
}

/** The synthesised article and breadcrumb documents of the current page. */
const readSynthesisedJsonLd = async (page: Page): Promise<SynthesisedJsonLd> => {
  const documents = (
    await page.locator('script[type="application/ld+json"]').allTextContents()
  ).map((text) => JSON.parse(text) as Readonly<Record<string, unknown>>)
  const article = documents.find((d) => d['@type'] === 'TechArticle' || d['@type'] === 'Article')
  const breadcrumb = documents.find((d) => d['@type'] === 'BreadcrumbList')
  expect(article, 'a synthesised article').toBeDefined()
  expect(breadcrumb, 'a synthesised breadcrumb').toBeDefined()
  return {
    article: article ?? {},
    breadcrumb: (breadcrumb ?? {}) as SynthesisedJsonLd['breadcrumb'],
  }
}

const expectSd024 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: a guide collection grouped by `section: Guides`, whose sidebar
  //        labels that group "Developer guides"; overview is its first article
  await startServerWithSchema(GUIDES_APP)

  // WHEN: a search engine reads the getting-started guide
  await page.goto('/guides/getting-started')
  const { breadcrumb } = await readSynthesisedJsonLd(page)
  const section = breadcrumb.itemListElement?.find((item) => item.position === 2)

  // THEN: the section crumb reads the label the sidebar shows, not the raw value
  expect(section?.name).toBe('Developer guides')

  // AND: it links to the group's first article
  expect(new URL(section?.item ?? '', page.url()).pathname).toBe('/guides/overview')
}

const expectSd025 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: the guide collection, whose getting-started guide declares
  //        `updated: 2026-07-11` in its frontmatter
  await startServerWithSchema(GUIDES_APP)

  // WHEN: a search engine reads the guide
  await page.goto('/guides/getting-started')
  const { article } = await readSynthesisedJsonLd(page)

  // THEN: the article says when it was last modified, as the sitemap does
  expect(String(article['dateModified'] ?? '')).toMatch(/^2026-07-11/)

  // AND: it names the language of the document it describes
  const documentLanguage = await page.evaluate(() => document.documentElement.lang)
  expect(documentLanguage).not.toBe('')
  expect(article['inLanguage']).toBe(documentLanguage)
}

const expectSd026 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: a documentation collection whose index is the introduction
  //        article, served at /docs, with synthesis and breadcrumbs on
  await startServerWithSchema({
    name: 'structdata-index-canonical',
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
        meta: { title: '$frontmatter.title', structuredData: { enabled: true } },
      },
    ],
  })

  // WHEN: a search engine reads the collection's base path
  await page.goto('/docs')
  await expect(page.locator('h1')).toHaveText('Introduction')
  const canonical = (await page.locator('link[rel="canonical"]').getAttribute('href')) ?? ''
  const { article, breadcrumb } = await readSynthesisedJsonLd(page)
  const pathOf = (address: string | undefined): string =>
    new URL(address ?? '', page.url()).pathname

  // THEN (control): the canonical is the base path
  expect(pathOf(canonical)).toBe('/docs')

  // AND: the article names the same address as its main entity
  const mainEntity = article['mainEntityOfPage'] as { readonly '@id'?: string } | undefined
  expect(pathOf(mainEntity?.['@id'])).toBe('/docs')

  // AND: so does the breadcrumb's last crumb
  const crumbs = breadcrumb.itemListElement ?? []
  expect(pathOf(crumbs.at(-1)?.item)).toBe('/docs')

  // AND: the slugged address that redirects to it is named nowhere
  const jsonLd = (await page.locator('script[type="application/ld+json"]').allTextContents()).join(
    '\n'
  )
  expect(jsonLd).not.toContain('/docs/introduction')
}

test.describe('US-PAGES-META-STRUCTURED-DATA-006: structured data synthesis', () => {
  test(
    'APP-PAGES-STRUCTUREDDATA-011: structuredData.enabled synthesizes a TechArticle from frontmatter',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a content-directory page with synthesis enabled
      await startServerWithSchema({
        name: 'structdata-techarticle',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:slug',
            components: [],
            contentDir: { directory: DOCS_CONTENT_DIR, slugFrom: 'filename' },
            markdown: { layout: 'docs' },
            meta: { title: '$frontmatter.title', structuredData: { enabled: true } },
          },
        ],
      })

      // WHEN: a generated article is opened
      await page.goto('/docs/getting-started')

      // THEN: a TechArticle ld+json with headline/description from frontmatter is emitted
      const ld = await page.locator('script[type="application/ld+json"]').first().textContent()
      expect(ld).toContain('"@type":"TechArticle"')
      expect(ld).toContain('Getting Started')
    }
  )

  test(
    'APP-PAGES-STRUCTUREDDATA-012: a BreadcrumbList is synthesized from the nav section to page position',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a content-directory page with a grouped nav + synthesis enabled
      await startServerWithSchema({
        name: 'structdata-breadcrumb',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:slug',
            components: [],
            contentDir: {
              directory: DOCS_CONTENT_DIR,
              slugFrom: 'filename',
              nav: { enabled: true, groupBy: 'category' },
            },
            markdown: { layout: 'docs' },
            meta: { title: '$frontmatter.title', structuredData: { enabled: true } },
          },
        ],
      })

      // WHEN: a grouped article is opened
      await page.goto('/docs/getting-started')

      // THEN: a BreadcrumbList reflecting the nav section → page is emitted
      const scripts = await page.locator('script[type="application/ld+json"]').allTextContents()
      expect(scripts.join('\n')).toContain('"@type":"BreadcrumbList"')
    }
  )

  test(
    'APP-PAGES-STRUCTUREDDATA-013: an author-provided meta.schema wins over synthesis',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: synthesis enabled AND an explicit author-provided schema
      await startServerWithSchema({
        name: 'structdata-override',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:slug',
            components: [],
            contentDir: { directory: DOCS_CONTENT_DIR, slugFrom: 'filename' },
            markdown: { layout: 'docs' },
            meta: {
              title: '$frontmatter.title',
              structuredData: { enabled: true },
              schema: {
                article: {
                  '@context': 'https://schema.org',
                  '@type': 'Article',
                  headline: 'Author Wins',
                },
              },
            },
          },
        ],
      })

      // WHEN: the article is opened
      await page.goto('/docs/getting-started')

      // THEN: the author's Article wins; the synthesizer does not also emit a TechArticle
      const ld = (await page.locator('script[type="application/ld+json"]').allTextContents()).join(
        '\n'
      )
      expect(ld).toContain('Author Wins')
      expect(ld).not.toContain('"@type":"TechArticle"')
    }
  )

  test(
    'APP-PAGES-STRUCTUREDDATA-014: synthesis is off by default — no ld+json without structuredData.enabled',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a content-directory page with NO structuredData config and no meta.schema
      await startServerWithSchema({
        name: 'structdata-off-by-default',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:slug',
            components: [],
            contentDir: { directory: DOCS_CONTENT_DIR, slugFrom: 'filename' },
            markdown: { layout: 'docs' },
          },
        ],
      })

      // WHEN: the article is opened
      await page.goto('/docs/getting-started')

      // THEN: no synthesized ld+json is emitted
      await expect(page.locator('script[type="application/ld+json"]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-STRUCTUREDDATA-015: the emitted JSON-LD parses with both @context and @type',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a content-directory page with synthesis enabled
      await startServerWithSchema({
        name: 'structdata-parses',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:slug',
            components: [],
            contentDir: { directory: DOCS_CONTENT_DIR, slugFrom: 'filename' },
            markdown: { layout: 'docs' },
            meta: { title: '$frontmatter.title', structuredData: { enabled: true } },
          },
        ],
      })

      // WHEN: the article is opened
      await page.goto('/docs/getting-started')

      // THEN: the emitted JSON-LD is valid JSON carrying @context and @type
      const raw = await page.locator('script[type="application/ld+json"]').first().textContent()
      const parsed = JSON.parse(raw ?? '{}') as Record<string, unknown>
      expect(parsed['@context']).toBeDefined()
      expect(parsed['@type']).toBeDefined()
    }
  )

  // ── zone-tab breadcrumb root ────────────────────────────────────────
  //
  // The synthesised BreadcrumbList position-1 root takes an optional docs-zone override: when a
  // `contentDir.nav` page DECLARES `nav.tabs` and the current article's `section:` is owned by one
  // of them, the presentation resolver (`buildContentDirSynthesisedJsonLd` →
  // `buildContentDirStructuredData`) passes a `rootCrumb` { name: <zone tab label>, url: <tab's
  // landing article> } so position 1 becomes the zone tab (name + linked item) instead of the
  // nameless "Home". Untabbed collections keep the "Home" root. The pure override +
  // self-link/redundancy collapses are unit-tested in
  // src/domain/models/app/pages/content-dir-structured-data.test.ts; these E2E specs lock the
  // presentation WIRING (resolver computes + threads the rootCrumb).

  test(
    'APP-PAGES-STRUCTUREDDATA-016: a zoned page synthesizes a BreadcrumbList rooted at the zone tab (not "Home")',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs collection DECLARING a `tables` zone tab owning `section:
      // WHEN: a NON-first article of the tables zone is opened (so the zone root
      // THEN: the synthesized BreadcrumbList is rooted at the "Tables" zone tab
      await runSd016({ startServerWithSchema, page })
      // The workflow ends on a page still carrying its JSON-LD block.
      await expect(page.locator('script[type="application/ld+json"]').first()).toBeAttached()
    }
  )

  test(
    'APP-PAGES-STRUCTUREDDATA-017: a NON-zoned collection keeps the default nameless "Home" root',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an UNTABBED docs collection (no `nav.tabs` declared)
      await startServerWithSchema({
        name: 'structdata-rootcrumb-unzoned',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:slug',
            components: [],
            contentDir: {
              directory: DOCS_CONTENT_DIR,
              slugFrom: 'filename',
              nav: { enabled: true, groupBy: 'category' },
            },
            markdown: { layout: 'docs' },
            meta: { title: '$frontmatter.title', structuredData: { enabled: true } },
          },
        ],
      })

      // WHEN: a non-zoned article is opened
      await page.goto('/docs/getting-started')

      // THEN: the breadcrumb root is the nameless "Home" (no `item`) — proving the zone override
      // degrades gracefully for generic docs
      const scripts = await page.locator('script[type="application/ld+json"]').allTextContents()
      const breadcrumbRaw = scripts.find((s) => s.includes('"BreadcrumbList"')) ?? '{}'
      const breadcrumb = JSON.parse(breadcrumbRaw) as {
        itemListElement?: { position?: number; name?: string; item?: string }[]
      }
      const first = (breadcrumb.itemListElement ?? []).find((i) => i.position === 1)
      expect(first?.name).toBe('Home')
      expect(first?.item).toBeUndefined()
    }
  )

  test(
    'APP-PAGES-STRUCTUREDDATA-018: on the zone’s first article the self-linking root collapses (no position-1 item equal to the page)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the same zoned collection
      await startServerWithSchema({
        name: 'structdata-rootcrumb-selflink',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs-zoned/:slug',
            components: [],
            contentDir: {
              directory: DOCS_ZONED_DIR,
              slugFrom: 'filename',
              sort: { field: 'order', direction: 'asc' },
              nav: {
                enabled: true,
                groupBy: 'section',
                labelFrom: 'title',
                tabs: [{ id: 'tables', label: 'Tables', sections: ['tables'] }],
              },
            },
            markdown: { layout: 'docs' },
            meta: { title: '$frontmatter.title', structuredData: { enabled: true } },
          },
        ],
      })

      // WHEN: the zone's FIRST article opens — the zone root would point back at
      // this very page (tables-overview IS the tables-zone landing)
      await page.goto('/docs-zoned/tables-overview')

      // THEN: the self-linking root is collapsed — the ONLY crumb linking to the
      // current page is the terminal page crumb, never position 1
      const scripts = await page.locator('script[type="application/ld+json"]').allTextContents()
      const breadcrumbRaw = scripts.find((s) => s.includes('"BreadcrumbList"')) ?? '{}'
      const breadcrumb = JSON.parse(breadcrumbRaw) as {
        itemListElement?: { position?: number; name?: string; item?: string }[]
      }
      const items = breadcrumb.itemListElement ?? []
      const linkedToPage = items.filter((i) => i.item?.includes('/docs-zoned/tables-overview'))
      expect(linkedToPage).toHaveLength(1)
      expect(linkedToPage[0]?.position).toBe(2)
      // the zone-tab label is NOT re-emitted as a position-1 root
      expect(items.find((i) => i.position === 1)?.name).not.toBe('Tables')
    }
  )

  test(
    'APP-PAGES-STRUCTUREDDATA-024: the section crumb is named from nav.groupLabels and links to the first article of its group',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a guide collection whose sidebar labels its Guides group "Developer guides"
      // WHEN: a search engine reads the getting-started guide
      // THEN: the section crumb reads that label and links to the group's first article
      await expectSd024({ startServerWithSchema, page })
    }
  )

  test(
    'APP-PAGES-STRUCTUREDDATA-025: a synthesised article carries its frontmatter update date and the language the page is served in',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the guide collection, whose getting-started guide declares `updated: 2026-07-11`
      // WHEN: a search engine reads the guide
      // THEN: the article carries that date as dateModified and the page language as inLanguage
      await expectSd025({ startServerWithSchema, page })
    }
  )

  test(
    'APP-PAGES-STRUCTUREDDATA-026: on a collection index served at its base path, the article @id and the last crumb are that base path, never the slugged address it redirects from',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a documentation collection whose index is served at /docs
      // WHEN: a search engine reads /docs
      // THEN: the article  and the last crumb are /docs, never /docs/introduction
      await expectSd026({ startServerWithSchema, page })
    }
  )

  test(
    'APP-PAGES-STRUCTUREDDATA-028: a zone tab and a section crumb with the same label and address are named once',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a tables reference whose `Tables` zone tab owns the `tables`
      //        section, and whose sidebar labels that section `Tables` too, so
      //        the tab and the section are the same place under the same name
      await startServerWithSchema(zonedTablesApp({ tables: 'Tables' }))

      // WHEN: a search engine reads the field types article
      await page.goto('/docs-zoned/field-types')
      const crumbs = (await readSynthesisedJsonLd(page)).breadcrumb.itemListElement ?? []

      // THEN: the trail names the zone once, then the article
      expect(crumbs.map((crumb) => crumb.name)).toEqual(['Tables', 'Field Types'])
      expect(crumbs.map((crumb) => crumb.position)).toEqual([1, 2])
      expect(new URL(crumbs[0]?.item ?? '', page.url()).pathname).toBe(
        '/docs-zoned/tables-overview'
      )

      // AND: the breadcrumb drawn above the article names the zone once too
      const drawn = page.locator('[data-component-type="breadcrumb"]')
      await expect(drawn).toBeVisible()
      await expect(drawn.getByText('Tables', { exact: true })).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-STRUCTUREDDATA-029: a section crumb named differently from its zone tab stays, and never repeats the address of the crumb before it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the same tables reference with no sidebar label, so the
      //        section reads `tables` beside the `Tables` zone tab, while both
      //        lead to the zone's first article
      await startServerWithSchema(zonedTablesApp({}))

      // WHEN: a search engine reads the field types article
      await page.goto('/docs-zoned/field-types')
      const crumbs = (await readSynthesisedJsonLd(page)).breadcrumb.itemListElement ?? []

      // THEN: the zone tab and the section both remain, tab first, then the article
      expect(crumbs.map((crumb) => crumb.name)).toEqual(['Tables', 'tables', 'Field Types'])
      expect(crumbs.map((crumb) => crumb.position)).toEqual([1, 2, 3])

      // AND: no crumb links the same address as the crumb before it
      const items = crumbs.map((crumb) =>
        crumb.item === undefined ? undefined : new URL(crumb.item, page.url()).pathname
      )
      for (const [index, item] of items.entries()) {
        if (index === 0 || item === undefined) continue
        expect(item, `crumb ${index + 1} repeats crumb ${index}`).not.toBe(items[index - 1])
      }
      expect(items[0]).toBe('/docs-zoned/tables-overview')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  //
  // The zone-tab breadcrumb-root specs — 016, 017, 018 — run as their own @spec tests above.

  test(
    'APP-PAGES-STRUCTUREDDATA-SYNTHESIS-REGRESSION: auto-synthesized, override-aware JSON-LD on content-directory pages',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a content-directory page with synthesis enabled + grouped nav
      await startServerWithSchema({
        name: 'structdata-synthesis-regression',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:slug',
            components: [],
            contentDir: {
              directory: DOCS_CONTENT_DIR,
              slugFrom: 'filename',
              nav: { enabled: true, groupBy: 'category' },
            },
            markdown: { layout: 'docs' },
            meta: { title: '$frontmatter.title', structuredData: { enabled: true } },
          },
        ],
      })
      await page.goto('/docs/getting-started')

      await test.step('APP-PAGES-STRUCTUREDDATA-011: TechArticle synthesized from frontmatter', async () => {
        const ld = (
          await page.locator('script[type="application/ld+json"]').allTextContents()
        ).join('\n')
        expect(ld).toContain('"@type":"TechArticle"')
      })

      await test.step('APP-PAGES-STRUCTUREDDATA-012: BreadcrumbList synthesized from nav', async () => {
        const ld = (
          await page.locator('script[type="application/ld+json"]').allTextContents()
        ).join('\n')
        expect(ld).toContain('"@type":"BreadcrumbList"')
      })

      await test.step('APP-PAGES-STRUCTUREDDATA-015: emitted JSON-LD parses with @context/@type', async () => {
        const raw = await page.locator('script[type="application/ld+json"]').first().textContent()
        const parsed = JSON.parse(raw ?? '{}') as Record<string, unknown>
        expect(parsed['@context']).toBeDefined()
        expect(parsed['@type']).toBeDefined()
      })

      await test.step('APP-PAGES-STRUCTUREDDATA-014: off by default on a second page without the toggle', async () => {
        await startServerWithSchema({
          name: 'structdata-synthesis-regression-off',
          pages: [
            {
              id: '1',
              name: 'docs',
              path: '/docs/:slug',
              components: [],
              contentDir: { directory: DOCS_CONTENT_DIR, slugFrom: 'filename' },
              markdown: { layout: 'docs' },
            },
          ],
        })
        await page.goto('/docs/getting-started')
        await expect(page.locator('script[type="application/ld+json"]')).toHaveCount(0)
      })

      await test.step('APP-PAGES-STRUCTUREDDATA-013: author meta.schema wins over synthesis', async () => {
        await startServerWithSchema({
          name: 'structdata-synthesis-regression-override',
          pages: [
            {
              id: '1',
              name: 'docs',
              path: '/docs/:slug',
              components: [],
              contentDir: { directory: DOCS_CONTENT_DIR, slugFrom: 'filename' },
              markdown: { layout: 'docs' },
              meta: {
                title: '$frontmatter.title',
                structuredData: { enabled: true },
                schema: {
                  article: {
                    '@context': 'https://schema.org',
                    '@type': 'Article',
                    headline: 'Author Wins',
                  },
                },
              },
            },
          ],
        })
        await page.goto('/docs/getting-started')
        const ld = (
          await page.locator('script[type="application/ld+json"]').allTextContents()
        ).join('\n')
        expect(ld).toContain('Author Wins')
        expect(ld).not.toContain('"@type":"TechArticle"')
      })

      await test.step('APP-PAGES-STRUCTUREDDATA-017: a non-zoned collection keeps the default nameless "Home" breadcrumb root', async () => {
        await startServerWithSchema({
          name: 'structdata-synthesis-regression-unzoned',
          pages: [
            {
              id: '1',
              name: 'docs',
              path: '/docs/:slug',
              components: [],
              contentDir: {
                directory: DOCS_CONTENT_DIR,
                slugFrom: 'filename',
                nav: { enabled: true, groupBy: 'category' },
              },
              markdown: { layout: 'docs' },
              meta: { title: '$frontmatter.title', structuredData: { enabled: true } },
            },
          ],
        })
        await page.goto('/docs/getting-started')
        const scripts = await page.locator('script[type="application/ld+json"]').allTextContents()
        const breadcrumbRaw = scripts.find((s) => s.includes('"BreadcrumbList"')) ?? '{}'
        const breadcrumb = JSON.parse(breadcrumbRaw) as {
          itemListElement?: { position?: number; name?: string; item?: string }[]
        }
        const first = (breadcrumb.itemListElement ?? []).find((i) => i.position === 1)
        expect(first?.name).toBe('Home')
        expect(first?.item).toBeUndefined()
      })

      await test.step('APP-PAGES-STRUCTUREDDATA-018: on a zoned collection’s first article the self-linking breadcrumb root collapses', async () => {
        await startServerWithSchema({
          name: 'structdata-synthesis-regression-selflink',
          pages: [
            {
              id: '1',
              name: 'docs',
              path: '/docs-zoned/:slug',
              components: [],
              contentDir: {
                directory: DOCS_ZONED_DIR,
                slugFrom: 'filename',
                sort: { field: 'order', direction: 'asc' },
                nav: {
                  enabled: true,
                  groupBy: 'section',
                  labelFrom: 'title',
                  tabs: [{ id: 'tables', label: 'Tables', sections: ['tables'] }],
                },
              },
              markdown: { layout: 'docs' },
              meta: { title: '$frontmatter.title', structuredData: { enabled: true } },
            },
          ],
        })
        await page.goto('/docs-zoned/tables-overview')
        const scripts = await page.locator('script[type="application/ld+json"]').allTextContents()
        const breadcrumbRaw = scripts.find((s) => s.includes('"BreadcrumbList"')) ?? '{}'
        const breadcrumb = JSON.parse(breadcrumbRaw) as {
          itemListElement?: { position?: number; name?: string; item?: string }[]
        }
        const items = breadcrumb.itemListElement ?? []
        const linkedToPage = items.filter((i) => i.item?.includes('/docs-zoned/tables-overview'))
        expect(linkedToPage).toHaveLength(1)
        expect(linkedToPage[0]?.position).toBe(2)
        expect(items.find((i) => i.position === 1)?.name).not.toBe('Tables')
      })

      // APP-PAGES-STRUCTUREDDATA-016 (a zoned page roots the BreadcrumbList at the
      // zone tab) keeps its dedicated @spec test above; this regression exercises
      // the non-zoned "Home" fallback and the zone-first self-link collapse.

      await test.step('APP-PAGES-STRUCTUREDDATA-016: the synthesized breadcrumb omits the redundant home crumb', async () => {
        await runSd016({ startServerWithSchema, page })
      })

      {
        await test.step('APP-PAGES-STRUCTUREDDATA-SYNTHESIS-REGRESSION-2: a mistyped synthesis toggle fails validation instead of silently becoming a TechArticle — APP-PAGES-STRUCTUREDDATA-021: an unknown type is refused', async () => {
          const config = await createTempConfigFile(
            JSON.stringify(synthesisApp({ enabled: true, type: 'Book' })),
            'json'
          )
          try {
            const result = await captureCliCommand('validate', [config])
            expect(result.exitCode).toBe(1)
            expect(result.stderr).toContain('TechArticle')
          } finally {
            await cleanupTempConfigFile(config)
          }
        })

        await test.step('APP-PAGES-STRUCTUREDDATA-022: a string breadcrumbs is refused', async () => {
          const config = await createTempConfigFile(
            JSON.stringify(synthesisApp({ enabled: true, breadcrumbs: 'no' })),
            'json'
          )
          try {
            const result = await captureCliCommand('validate', [config])
            expect(result.exitCode).toBe(1)
            expect(result.stderr).toContain('breadcrumbs')
          } finally {
            await cleanupTempConfigFile(config)
          }
        })

        await test.step('APP-PAGES-STRUCTUREDDATA-023: the schema publishes the toggle', async () => {
          const result = await captureCliCommand('schema')
          const node = JSON.stringify(findStructuredDataNode(JSON.parse(result.stdout)) ?? {})
          expect(node).toContain('"TechArticle"')
        })
      }

      await test.step('APP-PAGES-STRUCTUREDDATA-028: a zone tab and a section crumb with the same label and address are named once', async () => {
        await startServerWithSchema(zonedTablesApp({ tables: 'Tables' }))
        await page.goto('/docs-zoned/field-types')
        const crumbs = (await readSynthesisedJsonLd(page)).breadcrumb.itemListElement ?? []
        expect(crumbs.map((crumb) => crumb.name)).toEqual(['Tables', 'Field Types'])
        expect(crumbs.map((crumb) => crumb.position)).toEqual([1, 2])
        expect(new URL(crumbs[0]?.item ?? '', page.url()).pathname).toBe(
          '/docs-zoned/tables-overview'
        )
        const drawn = page.locator('[data-component-type="breadcrumb"]')
        await expect(drawn).toBeVisible()
        await expect(drawn.getByText('Tables', { exact: true })).toHaveCount(1)
      })

      await test.step('APP-PAGES-STRUCTUREDDATA-029: a section crumb named differently from its zone tab stays, and never repeats the address of the crumb before it', async () => {
        await startServerWithSchema(zonedTablesApp({}))
        await page.goto('/docs-zoned/field-types')
        const crumbs = (await readSynthesisedJsonLd(page)).breadcrumb.itemListElement ?? []
        expect(crumbs.map((crumb) => crumb.name)).toEqual(['Tables', 'tables', 'Field Types'])
        expect(crumbs.map((crumb) => crumb.position)).toEqual([1, 2, 3])
        const items = crumbs.map((crumb) =>
          crumb.item === undefined ? undefined : new URL(crumb.item, page.url()).pathname
        )
        for (const [index, item] of items.entries()) {
          if (index === 0 || item === undefined) continue
          expect(item, `crumb ${index + 1} repeats crumb ${index}`).not.toBe(items[index - 1])
        }
        expect(items[0]).toBe('/docs-zoned/tables-overview')
      })

      await test.step('APP-PAGES-STRUCTUREDDATA-024: the section crumb is named from nav.groupLabels and links to its first article', async () => {
        await expectSd024({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-STRUCTUREDDATA-025: the article carries its update date and the served language', async () => {
        await expectSd025({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-STRUCTUREDDATA-026: on a collection index the article @id and last crumb are the base path', async () => {
        await expectSd026({ startServerWithSchema, page })
      })
    }
  )

  // ── The synthesis toggle in the schema ─────────────────────

  test(
    'APP-PAGES-STRUCTUREDDATA-021: sovrium validate refuses a synthesis toggle whose type is neither TechArticle nor Article',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: a docs site whose author asked for a Schema.org type the synthesiser does not
      // produce
      const bookConfig = await createTempConfigFile(
        JSON.stringify(synthesisApp({ enabled: true, type: 'Book', breadcrumbs: true })),
        'json'
      )
      // AND: the same site asking for `Article`, the positive control
      const articleConfig = await createTempConfigFile(
        JSON.stringify(synthesisApp({ enabled: true, type: 'Article', breadcrumbs: true })),
        'json'
      )

      try {
        // WHEN: both configs are validated
        const book = await captureCliCommand('validate', [bookConfig])
        const article = await captureCliCommand('validate', [articleConfig])

        // THEN: the accepted type passes, and the other is refused with both accepted values named
        expect(article.exitCode).toBe(0)
        expect(book.exitCode).toBe(1)
        expect(book.stderr).toContain('structuredData')
        expect(book.stderr).toContain('TechArticle')
        expect(book.stderr).toContain('Article')
      } finally {
        await cleanupTempConfigFile(bookConfig)
        await cleanupTempConfigFile(articleConfig)
      }
    }
  )

  test(
    'APP-PAGES-STRUCTUREDDATA-022: sovrium validate refuses a non-boolean breadcrumbs or a non-string organization',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: two mistyped toggles — `breadcrumbs: 'no'`, and a numeric organization
      const breadcrumbsConfig = await createTempConfigFile(
        JSON.stringify(synthesisApp({ enabled: true, breadcrumbs: 'no' })),
        'json'
      )
      const organizationConfig = await createTempConfigFile(
        JSON.stringify(synthesisApp({ enabled: true, organization: 2024 })),
        'json'
      )

      try {
        // WHEN: both are validated
        const breadcrumbs = await captureCliCommand('validate', [breadcrumbsConfig])
        const organization = await captureCliCommand('validate', [organizationConfig])

        // THEN: each is refused, naming the key it got wrong
        expect(breadcrumbs.exitCode).toBe(1)
        expect(breadcrumbs.stderr).toContain('breadcrumbs')
        expect(organization.exitCode).toBe(1)
        expect(organization.stderr).toContain('organization')
      } finally {
        await cleanupTempConfigFile(breadcrumbsConfig)
        await cleanupTempConfigFile(organizationConfig)
      }
    }
  )

  test(
    'APP-PAGES-STRUCTUREDDATA-023: sovrium schema publishes the four toggle keys and the two article types',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: an author whose editor completes config from the published JSON Schema
      // WHEN: the schema is printed
      const result = await captureCliCommand('schema')
      expect(result.exitCode).toBe(0)
      const schema = JSON.parse(result.stdout) as unknown

      // THEN: the page metadata's structuredData node describes the toggle's keys and values
      const node = JSON.stringify(findStructuredDataNode(schema) ?? {})
      for (const key of ['"enabled"', '"type"', '"breadcrumbs"', '"organization"']) {
        expect(node).toContain(key)
      }
      expect(node).toContain('"TechArticle"')
      expect(node).toContain('"Article"')
    }
  )
})
