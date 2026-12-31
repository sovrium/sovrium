/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, freshOnFirstBoot } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * A company handbook in two sidebar groups (`section`), sorted by `order`.
 * The `order` values deliberately interleave the groups — Welcome (1),
 * Code of conduct (2), the draft Equipment request (3), Your first week (4),
 * Expenses (5) — so the sidebar order (Getting started: Welcome, Your first
 * week; Policies: Code of conduct, Expenses) differs from the flat `order`.
 */
const handbookSectionsApp = {
  name: 'handbook',
  pages: [
    {
      id: '1',
      name: 'handbook',
      path: '/handbook/:path*',
      components: [],
      contentDir: {
        directory: 'specs/fixtures/content/handbook-sections',
        slugFrom: 'filepath',
        filter: { draft: false },
        sort: { field: 'order', direction: 'asc' },
        nav: {
          enabled: true,
          groupBy: 'section',
          labelFrom: 'title',
          groupLabels: { 'getting-started': 'Getting started', policies: 'Policies' },
        },
      },
      markdown: { layout: 'docs' },
    },
  ],
} as const

/**
 * E2E Tests for content-directory navigation (docs sidebar + prev/next)
 *
 * Notes on test bodies:
 *   These specs target the collection navigation surface
 *   (US-PAGES-LAYOUT-MARKDOWN-PAGES-003, cluster 5). `contentDir.nav` (new
 *   schema: `src/domain/models/app/pages/content-dir.ts`) drives a grouped docs
 *   sidebar derived from the collection's markdown files via
 *   `content-dir-lister.ts` (Bun.Glob scan + frontmatter parse +
 *   include/filter/sort). The resolver attaches `previous`/`next`/`collectionNav`
 *   so `DocsSidebarNav`/`DocsPrevNext` render in the `docs` two-column layout.
 *   `markdown.layout: 'none'` (new literal) emits markdown HTML with no wrapper.
 *
 *   The collection scans real fixture files under `specs/fixtures/content/docs/`
 *   (the same directory convention the content-directory-collection.spec.ts
 *   file uses).
 *   These specs require the docs fixtures with frontmatter `title`, `category`,
 *   and `order`.
 *
 *   contentDir.index nav semantics (APP-PAGES-MARKDOWN-118/119, DEC-055): the index
 *   article's sidebar entry links to the collection BASE PATH (not its slugged
 *   URL) and is `aria-current` there; the article keeps its `contentDir.sort`
 *   position, so its prev/next neighbors link to/from the base-path href.
 *   These specs scan the dedicated `specs/fixtures/content/docs-index/`
 *   collection (introduction=1 / installation=2 / configuration=3 by `order`)
 *   so the shared docs fixture stays untouched.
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

const runMd118 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: an index-bearing docs collection with the nav sidebar enabled
  await startServerWithSchema({
    name: 'test-app',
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
          nav: { enabled: true, labelFrom: 'title' },
        },
        markdown: { layout: 'docs' },
      },
    ],
  })

  // WHEN: the collection base path renders
  await page.goto('/docs')

  // THEN: the Introduction sidebar entry links to the base path (not the
  // slugged URL) and is marked current there
  const nav = page.locator('[data-component="docs-sidebar-nav"], nav[aria-label="Documentation"]')
  const introLink = nav.getByRole('link', { name: 'Introduction' })
  await expect(introLink).toHaveAttribute('href', '/docs')
  await expect(introLink).toHaveAttribute('aria-current', 'page')

  // AND: on a sibling article the index entry is NOT current
  await page.goto('/docs/installation')
  await expect(nav.getByRole('link', { name: 'Introduction' })).not.toHaveAttribute(
    'aria-current',
    'page'
  )
}

const runMd119 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: an index-bearing docs collection ordered by `order`
  // (introduction=1, installation=2, configuration=3) — the index keeps
  // its contentDir.sort position (first)
  await startServerWithSchema({
    name: 'test-app',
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
          nav: { enabled: true, labelFrom: 'title' },
        },
        markdown: { layout: 'docs' },
      },
    ],
  })

  // WHEN: the base path renders (= the index article, first in sort order)
  await page.goto('/docs')

  // THEN: "Next" points at the second article by sort order
  const prevNext = page.locator('[data-component="docs-prev-next"]')
  await expect(prevNext.locator('a[rel="next"]')).toHaveAttribute('href', '/docs/installation')

  // AND: on the second article, "Previous" points back at the base path
  await page.goto('/docs/installation')
  await expect(prevNext.locator('a[rel="prev"]')).toHaveAttribute('href', '/docs')
}

const runMd129 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: a docs collection declaring a `tables` zone tab owning `section: tables`
  await startServerWithSchema({
    name: 'root-crumb-zoned',
    pages: [
      {
        id: '1',
        name: 'docs',
        path: '/docs-zoned/:slug',
        components: [],
        contentDir: {
          directory: 'specs/fixtures/content/docs-zoned',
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
      },
    ],
  })

  // WHEN: a NON-first article of the tables zone renders
  await page.goto('/docs-zoned/field-types')

  // THEN: the breadcrumb root is the "Tables" zone tab, linking to the zone's
  // first article (tables-overview) — self-healing, derived from the sidebar
  const crumbNav = page
    .locator('[data-component="docs-article-header"]')
    .getByRole('navigation', { name: /breadcrumb/i })
  const rootLink = crumbNav.getByRole('link', { name: 'Tables' })
  await expect(rootLink).toHaveAttribute('href', '/docs-zoned/tables-overview')
  // AND: the current page is the terminal crumb; the "Home" fallback is gone
  await expect(crumbNav.getByText('Field Types')).toBeVisible()
  await expect(crumbNav.getByRole('link', { name: /^home$/i })).toHaveCount(0)
}

const runMd130 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: the same zoned collection — the section group label ("Tables",
  // humanized from `section: tables`) equals the resolved zone tab ("Tables")
  await startServerWithSchema({
    name: 'root-crumb-redundant',
    pages: [
      {
        id: '1',
        name: 'docs',
        path: '/docs-zoned/:slug',
        components: [],
        contentDir: {
          directory: 'specs/fixtures/content/docs-zoned',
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
      },
    ],
  })

  // WHEN: a non-first tables article renders
  await page.goto('/docs-zoned/field-types')

  // THEN: "Tables" appears exactly ONCE in the breadcrumb (the root link) — the
  // duplicate middle section crumb is dropped so it never reads "Tables /
  // Tables / Field Types"
  const crumbNav = page
    .locator('[data-component="docs-article-header"]')
    .getByRole('navigation', { name: /breadcrumb/i })
  await expect(crumbNav.getByText('Tables', { exact: true })).toHaveCount(1)
}

const runMd131 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: an UNTABBED docs collection (no `nav.tabs` declared), so
  // `resolveDocsRootCrumb` returns undefined
  await startServerWithSchema({
    name: 'root-crumb-unzoned',
    pages: [
      {
        id: '1',
        name: 'docs',
        path: '/docs/:path*',
        components: [],
        contentDir: {
          directory: 'specs/fixtures/content/docs',
          slugFrom: 'filepath',
          nav: { enabled: true, groupBy: 'category', labelFrom: 'title' },
        },
        markdown: { layout: 'docs' },
      },
    ],
  })

  // WHEN: a non-zoned article renders
  await page.goto('/docs/getting-started')

  // THEN: the breadcrumb root falls back to the language-home "Home" link —
  // the non-zoned graceful degradation (preserves generic/non-Sovrium docs)
  const crumbNav = page
    .locator('[data-component="docs-article-header"]')
    .getByRole('navigation', { name: /breadcrumb/i })
  await expect(crumbNav.getByRole('link', { name: /^home$/i })).toBeVisible()
}

const runMd132 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: the zoned collection
  await startServerWithSchema({
    name: 'root-crumb-selflink',
    pages: [
      {
        id: '1',
        name: 'docs',
        path: '/docs-zoned/:slug',
        components: [],
        contentDir: {
          directory: 'specs/fixtures/content/docs-zoned',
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
      },
    ],
  })

  // WHEN: the zone's FIRST article renders (tables-overview IS the tables-zone
  // landing, so the zone root would self-link this very page)
  await page.goto('/docs-zoned/tables-overview')

  // THEN: the self-linking root is collapsed — there is NO breadcrumb link back
  // to the current page…
  const crumbNav = page
    .locator('[data-component="docs-article-header"]')
    .getByRole('navigation', { name: /breadcrumb/i })
  await expect(crumbNav.locator('a[href="/docs-zoned/tables-overview"]')).toHaveCount(0)
  // …and the current page is still shown as the terminal crumb
  await expect(crumbNav.getByText('Tables Overview')).toBeVisible()
}

/**
 * A contentDir whose `include` matches only the top level (APP-PAGES-MARKDOWN-170),
 * read by /docs, and the same folder with no `include`, read by /library: returns
 * what a reader sees on each, for the caller to assert.
 */
const observeMd170IncludeScope = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<{
  readonly docsSidebar: readonly string[]
  readonly docsNextHref: string | null
  readonly docsLinkStatuses: readonly (readonly [string, number])[]
  readonly librarySidebar: readonly string[]
}> => {
  // One docs folder holding two top-level articles (Getting Started, Draft
  // Feature) and two in guides/ (Setup, Configuration), read by two pages:
  // /docs with include '*.md' (top level only) and /library with the default
  // include (every .md file, recursively)
  await startServerWithSchema({
    name: 'include-scoped-docs',
    pages: [
      {
        id: '1',
        name: 'docs',
        path: '/docs/:slug',
        components: [],
        contentDir: {
          directory: 'specs/fixtures/content/docs',
          slugFrom: 'filename',
          include: '*.md',
          sort: { field: 'order', direction: 'asc' },
          nav: { enabled: true, labelFrom: 'title' },
        },
        markdown: { layout: 'docs' },
      },
      {
        id: '2',
        name: 'library',
        path: '/library/:path*',
        components: [],
        contentDir: {
          directory: 'specs/fixtures/content/docs',
          slugFrom: 'filepath',
          sort: { field: 'order', direction: 'asc' },
          nav: { enabled: true, labelFrom: 'title' },
        },
        markdown: { layout: 'docs' },
      },
    ],
  })
  const sidebarLinks = page.locator('[data-component="docs-sidebar-nav"]').first().locator('a')
  const sidebarLabels = async (): Promise<readonly string[]> =>
    (await sidebarLinks.allTextContents()).map((label) => label.trim())

  // the first article of /docs: its sidebar, its Next link, and the status
  // every sidebar link answers
  await page.goto('/docs/getting-started')
  const docsSidebar = await sidebarLabels()
  const docsNextHref = await page
    .locator('[data-component="docs-prev-next"] a[rel="next"]')
    .getAttribute('href')
  const hrefs = await sidebarLinks.evaluateAll((links) =>
    links.map((link) => link.getAttribute('href') ?? '')
  )
  const docsLinkStatuses: (readonly [string, number])[] = []
  for (const href of hrefs) {
    docsLinkStatuses.push([href, (await page.request.get(href)).status()])
  }

  // the control: the page reading the same folder with no include
  await page.goto('/library/getting-started')
  const librarySidebar = await sidebarLabels()

  return { docsSidebar, docsNextHref, docsLinkStatuses, librarySidebar }
}

/** The assertions of APP-PAGES-MARKDOWN-170, shared by its @spec and its regression step. */
const expectMd170IncludeScope = (
  observed: Awaited<ReturnType<typeof observeMd170IncludeScope>>
): void => {
  // the /docs sidebar lists only the two top-level articles, in order
  expect(observed.docsSidebar).toEqual(['Getting Started', 'Draft Feature'])
  // Next skips Setup (order 2, in guides/) and leads to Draft Feature
  expect(observed.docsNextHref).toBe('/docs/draft-feature')
  // every sidebar link answers 200
  expect(observed.docsLinkStatuses).toHaveLength(2)
  for (const [href, status] of observed.docsLinkStatuses) {
    expect(status, href).toBe(200)
  }
  // control: the page with no include still lists every article, guides/ included
  expect(observed.librarySidebar).toEqual([
    'Getting Started',
    'Setup',
    'Configuration',
    'Draft Feature',
  ])
}

/**
 * The docs navigation on a phone (APP-PAGES-MARKDOWN-159). Below `lg` the collection sidebar is out
 * of the layout, and the docs layout folds it into the same drawer the `sidebar` component's
 * `drawer` key draws — unconditionally, since the docs nav has no schema — behind a button named by
 * the docs chrome ("Menu" in English).
 *
 * "Out of the layout" is read as "no entry link is exposed": a role query
 * ignores an element hidden by `display: none`, so the closed drawer and the
 * hidden column read alike. `Expenses` is chosen because the welcome page links
 * it from nowhere else — not from previous / next, not from the breadcrumb.
 */
const runMd159 = async ({ startServerWithSchema, page }: SpecContext): Promise<void> => {
  // GIVEN: the two-group handbook, on a phone
  await startServerWithSchema(handbookSectionsApp)
  await page.setViewportSize({ width: 390, height: 844 })

  // WHEN: a reader opens the first page of the handbook
  await page.goto('/handbook/getting-started/welcome')
  await expect(page.locator('[data-component="docs-prev-next"] a[rel="next"]')).toBeVisible()

  // THEN: the documentation navigation is not in the layout
  await expect(page.getByRole('link', { name: 'Expenses' })).toHaveCount(0)

  // AND: a collapsed menu button offers it
  const button = page.getByRole('button', { name: 'Menu', exact: true })
  await expect(button).toBeVisible()
  await expect(button).toHaveAttribute('aria-expanded', 'false')

  // WHEN: the reader presses it
  await button.click()

  // THEN: a dialog opens holding the documentation navigation with both groups
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await expect(button).toHaveAttribute('aria-expanded', 'true')
  await expect(dialog.getByRole('navigation', { name: 'Documentation' })).toBeVisible()
  await expect(dialog.getByText('Getting started', { exact: true })).toBeVisible()
  await expect(dialog.getByText('Policies', { exact: true })).toBeVisible()
  await expect(dialog.getByRole('link', { name: 'Code of conduct' })).toBeVisible()
  await expect(dialog.getByRole('link', { name: 'Expenses' })).toBeVisible()
  await expect
    .poll(() => dialog.evaluate((element) => element.contains(document.activeElement)))
    .toBe(true)

  // WHEN: the reader dismisses it with Escape
  await page.keyboard.press('Escape')

  // THEN: it closes and focus returns to the menu button
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(button).toBeFocused()
}

/**
 * The Corvel handbook in three sidebar groups. The docs layout draws four
 * parts around each article — the sidebar, the outline, the breadcrumb and
 * the previous/next links — and each is a catalogued component type.
 */
const corvelHandbookApp = {
  name: 'corvel-handbook',
  pages: [
    {
      id: 'kb',
      name: 'kb',
      path: '/kb/:path*',
      components: [],
      contentDir: {
        directory: 'specs/fixtures/content/corvel-handbook',
        slugFrom: 'filepath',
        sort: { field: 'order', direction: 'asc' },
        nav: {
          enabled: true,
          groupBy: 'section',
          labelFrom: 'title',
          groupLabels: {
            'getting-started': 'Getting started',
            policies: 'Policies',
            managers: 'For managers',
          },
        },
      },
      // The handbook draws its outline beside the article, as the template does.
      markdown: { layout: 'docs', toc: { position: 'sidebar' } },
    },
  ],
} as const

/** The nearest named element around the Menu button, and its box. */
const menuBar = (page: Page) =>
  page.getByRole('button', { name: 'Menu', exact: true }).evaluate((button) => {
    const bar = button.parentElement?.closest('[data-component-type]')
    if (!bar) return null
    const box = bar.getBoundingClientRect()
    return {
      type: bar.getAttribute('data-component-type'),
      width: box.width,
      height: box.height,
      links: Array.from(bar.querySelectorAll('a')).filter(
        (a) => a.getBoundingClientRect().height > 0
      ).length,
    }
  })

test.describe('US-PAGES-LAYOUT-MARKDOWN-PAGES-007: collection nav', () => {
  test(
    'APP-PAGES-MARKDOWN-080: contentDir.nav.enabled builds a sidebar of collection links',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs collection with the nav sidebar enabled
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:path*',
            components: [],
            contentDir: {
              directory: 'specs/fixtures/content/docs',
              slugFrom: 'filepath',
              nav: { enabled: true, labelFrom: 'title' },
            },
            markdown: { layout: 'docs' },
          },
        ],
      })

      // WHEN: a docs page renders
      await page.goto('/docs/getting-started')

      // THEN: a sidebar navigation lists links to other collection pages
      const nav = page.locator(
        '[data-component="docs-sidebar-nav"], nav[aria-label="Documentation"]'
      )
      await expect(nav).toBeVisible()
      await expect(nav.locator('a')).not.toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-081: contentDir.nav.groupBy buckets sidebar entries into sections',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs collection grouping the sidebar by the `category` frontmatter field
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:path*',
            components: [],
            contentDir: {
              directory: 'specs/fixtures/content/docs',
              slugFrom: 'filepath',
              nav: { enabled: true, groupBy: 'category', labelFrom: 'title' },
            },
            markdown: { layout: 'docs' },
          },
        ],
      })

      // WHEN: a docs page renders
      await page.goto('/docs/getting-started')

      // THEN: the sidebar renders grouped sections (one heading per category)
      const nav = page.locator(
        '[data-component="docs-sidebar-nav"], nav[aria-label="Documentation"]'
      )
      await expect(nav).toBeVisible()
      const groups = nav.locator('[data-nav-group]')
      await expect(groups.first()).toBeVisible()
      await expect(groups).not.toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-082: contentDir.nav.labelFrom uses the named frontmatter field as the link label',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs collection labeling sidebar links from the `title` frontmatter field
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:path*',
            components: [],
            contentDir: {
              directory: 'specs/fixtures/content/docs',
              slugFrom: 'filepath',
              nav: { enabled: true, labelFrom: 'title' },
            },
            markdown: { layout: 'docs' },
          },
        ],
      })

      // WHEN: a docs page renders
      await page.goto('/docs/getting-started')

      // THEN: at least one sidebar link is labeled with a page's frontmatter title
      // (rather than its raw slug) — the "Getting Started" fixture title.
      const nav = page.locator(
        '[data-component="docs-sidebar-nav"], nav[aria-label="Documentation"]'
      )
      await expect(nav.getByRole('link', { name: 'Getting Started' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-083: $contentDir.previous/$contentDir.next resolve to adjacent pages',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs collection ordered by `order`, with prev/next chrome
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:path*',
            components: [],
            contentDir: {
              directory: 'specs/fixtures/content/docs',
              slugFrom: 'filepath',
              sort: { field: 'order', direction: 'asc' },
              nav: { enabled: true, labelFrom: 'title' },
            },
            markdown: { layout: 'docs' },
          },
        ],
      })

      // WHEN: a middle docs page renders
      await page.goto('/docs/guides/setup')

      // THEN: prev/next navigation links to the adjacent pages in collection order
      const prevNext = page.locator('[data-component="docs-prev-next"]')
      await expect(prevNext).toBeVisible()
      await expect(prevNext.locator('a')).not.toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-084: sidebar and prev/next ordering follows contentDir.sort',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs collection sorted ascending by the `order` frontmatter field
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:path*',
            components: [],
            contentDir: {
              directory: 'specs/fixtures/content/docs',
              slugFrom: 'filepath',
              sort: { field: 'order', direction: 'asc' },
              nav: { enabled: true, labelFrom: 'title' },
            },
            markdown: { layout: 'docs' },
          },
        ],
      })

      // WHEN: the first docs page renders
      await page.goto('/docs/getting-started')

      // THEN: the first sidebar link is the lowest-`order` page (Getting Started),
      // proving the nav respects contentDir.sort.
      const nav = page.locator(
        '[data-component="docs-sidebar-nav"], nav[aria-label="Documentation"]'
      )
      await expect(nav.locator('a').first()).toHaveText('Getting Started')
    }
  )

  test(
    'APP-PAGES-MARKDOWN-085: draft files excluded by filter do not appear in the sidebar',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs collection that filters out drafts
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:path*',
            components: [],
            contentDir: {
              directory: 'specs/fixtures/content/docs',
              slugFrom: 'filepath',
              filter: { draft: false },
              nav: { enabled: true, labelFrom: 'title' },
            },
            markdown: { layout: 'docs' },
          },
        ],
      })

      // WHEN: a docs page renders
      await page.goto('/docs/getting-started')

      // THEN: the draft fixture (frontmatter draft: true) is absent from the sidebar
      const nav = page.locator(
        '[data-component="docs-sidebar-nav"], nav[aria-label="Documentation"]'
      )
      await expect(nav).toBeVisible()
      await expect(nav.getByRole('link', { name: /draft/i })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-086: markdown.layout none emits markdown HTML with no article wrapper',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a markdown page using the `none` layout
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'embed',
            path: '/embed',
            components: [],
            markdown: {
              content: '# Embed\n\nRaw output, no wrapper styling.\n',
              layout: 'none',
            },
          },
        ],
      })

      // WHEN: the page renders
      await page.goto('/embed')

      // THEN: the markdown HTML is emitted with no prose/article wrapper classes —
      // the container carries the `none` layout marker and the heading renders.
      const container = page.locator('[data-component="markdown"][data-layout="none"]')
      await expect(container).toBeAttached()
      await expect(page.getByRole('heading', { name: 'Embed' })).toBeVisible()
      // The raw mode applies neither the article wrapper nor the Typeset prose styling
      // the reading layouts use.
      await expect(page.locator('article, .typeset')).toHaveCount(0)
    }
  )

  // ── contentDir.index: sidebar + prev/next at the base path ───────────────

  test(
    'APP-PAGES-MARKDOWN-118: the index article sidebar entry links to the base path and is current there',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an index-bearing docs collection with the nav sidebar enabled
      // WHEN: the collection base path renders
      // THEN: the Introduction sidebar entry links to the base path (not the
      await runMd118({ startServerWithSchema, page })
      // The workflow ends with the index entry rendered in the sidebar nav.
      await expect(page.locator('nav').first()).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-119: prev/next around the index article use the base-path href',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an index-bearing docs collection ordered by `order`
      // WHEN: the base path renders (= the index article, first in sort order)
      // THEN: "Next" points at the second article by sort order
      await runMd119({ startServerWithSchema, page })
      // The workflow ends with the prev/next pager wired to the index.
      await expect(page.locator('a[rel="prev"], a[rel="next"]').first()).toBeVisible()
    }
  )

  // ── docs-article breadcrumb root = the active ZONE TAB (A1) ──────────────
  //
  // The docs-article-header breadcrumb (renderDocsArticleHeader in
  // markdown-article.tsx) roots at the ACTIVE ZONE TAB (label + link) instead of
  // "Home". The active tab is the one whose `sections` own the current entry's
  // group; the tab LABEL is its configured `label`; the tab LANDING HREF is its
  // configured `href`, else DERIVED from the first sidebar entry (sorted order)
  // belonging to it (self-heals on restructure). A pure
  // `resolveDocsRootCrumb(sidebar, current, tabs)` returns `{ name, href } |
  // undefined` — undefined when the collection declares NO `nav.tabs`, so
  // untabbed docs degrade to the "Home" fallback.
  //
  // The zoned fixture `specs/fixtures/content/docs-zoned` has `section: tables`;
  // the configs below declare the matching one-tab IA (`tables` → "Tables"), and
  // tables-overview (order 1) is that tab's first entry. Zoning is CONFIG-driven
  // (US-PAGES-LAYOUT-MARKDOWN-PAGES-018) — the engine ships no section→zone table.

  test(
    'APP-PAGES-MARKDOWN-129: on a zoned docs collection the breadcrumb root is the zone tab (label + first-entry href), not "Home"',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs collection declaring a `tables` zone tab owning `section: tables`
      // WHEN: a NON-first article of the tables zone renders
      // THEN: the breadcrumb root is the "Tables" zone tab, linking to the zone's
      await runMd129({ startServerWithSchema, page })
      // The workflow ends on a breadcrumb trail with no self-referencing home link.
      await expect(page.getByRole('navigation', { name: /breadcrumb/i })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-130: the redundant middle section crumb collapses when the section label equals the zone tab',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the same zoned collection — the section group label ("Tables",
      // WHEN: a non-first tables article renders
      // THEN: "Tables" appears exactly ONCE in the breadcrumb (the root link) — the
      await runMd130({ startServerWithSchema, page })
      // The workflow ends with the segment named exactly once in the trail.
      await expect(page.getByRole('navigation', { name: /breadcrumb/i })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-131: a NON-zoned collection falls back to the "Home" breadcrumb root (generic docs degrade gracefully)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an UNTABBED docs collection (no `nav.tabs` declared), so
      // WHEN: a non-zoned article renders
      // THEN: the breadcrumb root falls back to the language-home "Home" link —
      await runMd131({ startServerWithSchema, page })
      // The workflow ends with the home crumb reachable from a nested page.
      await expect(page.getByRole('navigation', { name: /breadcrumb/i })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-132: on the zone’s first article the self-linking root collapses (no breadcrumb link back to the current page)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the zoned collection
      // WHEN: the zone's FIRST article renders (tables-overview IS the tables-zone
      // THEN: the self-linking root is collapsed — there is NO breadcrumb link back
      await runMd132({ startServerWithSchema, page })
      // The workflow ends with the leaf crumb naming the current page.
      await expect(page.getByRole('navigation', { name: /breadcrumb/i })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-155: Next on the last page of a sidebar group leads to the first page of the next group',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a handbook in two sidebar groups whose `order` values interleave:
      // Welcome (1, getting started), Code of conduct (2, policies),
      // Your first week (4, getting started), Expenses (5, policies)
      await startServerWithSchema(handbookSectionsApp)

      // WHEN: a reader finishes the last page of the Getting started group
      await page.goto('/handbook/getting-started/first-week')
      const sidebar = page.locator('[data-component="docs-sidebar-nav"]')
      await expect(sidebar.locator('[data-nav-group="policies"] a').first()).toHaveText(
        'Code of conduct'
      )

      // THEN: Next leads to the first page of the Policies group, as the
      // sidebar lists it, not to the next file in `order`
      const next = page.locator('[data-component="docs-prev-next"] a[rel="next"]')
      await expect(next).toHaveAttribute('href', '/handbook/policies/code-of-conduct')
      await expect(next).toContainText('Code of conduct')
    }
  )

  test(
    'APP-PAGES-MARKDOWN-156: Previous on the first page of a sidebar group leads to the last page of the group before it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the same two-group handbook
      await startServerWithSchema(handbookSectionsApp)

      // WHEN: a reader opens the first page of the Policies group
      await page.goto('/handbook/policies/code-of-conduct')

      // THEN: Previous leads back to the last page of Getting started, as the
      // sidebar lists it, not to the previous file in `order`
      const previous = page.locator('[data-component="docs-prev-next"] a[rel="prev"]')
      await expect(previous).toHaveAttribute('href', '/handbook/getting-started/first-week')
      await expect(previous).toContainText('Your first week')
    }
  )

  test(
    'APP-PAGES-MARKDOWN-157: previous and next skip a page the sidebar excludes',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the handbook filters out drafts, and the draft Equipment request
      // page sits between Welcome and Your first week in `order`
      await startServerWithSchema(handbookSectionsApp)

      // WHEN: a reader opens the first page of Getting started
      await page.goto('/handbook/getting-started/welcome')
      const sidebar = page.locator('[data-component="docs-sidebar-nav"]')
      await expect(sidebar).not.toContainText('Equipment request')

      // THEN: Next skips the draft and leads to the next page the sidebar lists
      // in the same group
      const next = page.locator('[data-component="docs-prev-next"] a[rel="next"]')
      await expect(next).toHaveAttribute('href', '/handbook/getting-started/first-week')
      await expect(next).not.toContainText('Equipment request')
    }
  )

  test(
    'APP-PAGES-MARKDOWN-158: the first page has no Previous and the last page has no Next (control)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the two-group handbook
      await startServerWithSchema(handbookSectionsApp)

      // WHEN: a reader opens the first page of the whole handbook
      await page.goto('/handbook/getting-started/welcome')

      // THEN: it offers a Next link but no Previous link
      const prevNext = page.locator('[data-component="docs-prev-next"]')
      await expect(prevNext.locator('a[rel="next"]')).toHaveCount(1)
      await expect(prevNext.locator('a[rel="prev"]')).toHaveCount(0)

      // WHEN: a reader opens the last page of the last group
      await page.goto('/handbook/policies/expenses')

      // THEN: it offers a Previous link but no Next link
      await expect(prevNext.locator('a[rel="prev"]')).toHaveCount(1)
      await expect(prevNext.locator('a[rel="next"]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-159: on a phone a docs page shows a menu button that opens the documentation navigation as a drawer',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the two-group handbook, read on a phone 390 pixels wide
      // WHEN: the reader opens a docs page and presses the menu button
      // THEN: the documentation navigation opens as a drawer with both groups,
      // focus inside, and Escape hands focus back to the button
      await runMd159({ startServerWithSchema, page })
      // The workflow ends with the drawer closed and focus back on its button.
      await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeFocused()
    }
  )

  // ── contentDir.include scopes the sidebar ────────────────────────────────
  // One file set — the files `include` matches — decides the article route,
  // the sidebar, previous/next and what a bundle carries, so a bundled app
  // shows the sidebar its source shows (the bundle half is CLI-BUNDLE-025).

  test(
    'APP-PAGES-MARKDOWN-170: the sidebar and previous/next of a contentDir with include list only the files include matches, while a contentDir with no include still lists every file recursively',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: one docs folder holding two top-level articles and two in
      // guides/, read by /docs with include '*.md' and by /library with no include
      // WHEN: a reader opens the first article of /docs, then of /library
      const observed = await observeMd170IncludeScope({ startServerWithSchema, page })

      // THEN: the /docs sidebar lists only the two top-level articles, in order;
      // Next skips Setup (order 2, in guides/) and leads to Draft Feature; every
      // sidebar link answers 200; and (control) the /library sidebar still lists
      // every article, guides/ included
      expectMd170IncludeScope(observed)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-MARKDOWN-COLLECTION-NAV-REGRESSION: docs sidebar, grouping, labels, prev/next, sort, draft exclusion, and none layout end-to-end',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `TRUNCATE system.schema_checksum`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      }

      // ── Server 1: docs collection with full nav config ─────────────────
      await resetPublicSchema()
      await startServerWithSchema({
        name: 'collection-nav-docs',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:path*',
            components: [],
            contentDir: {
              directory: 'specs/fixtures/content/docs',
              slugFrom: 'filepath',
              filter: { draft: false },
              sort: { field: 'order', direction: 'asc' },
              nav: { enabled: true, groupBy: 'category', labelFrom: 'title' },
            },
            markdown: { layout: 'docs' },
          },
        ],
      })

      const navSelector = '[data-component="docs-sidebar-nav"], nav[aria-label="Documentation"]'

      await test.step('APP-PAGES-MARKDOWN-080: nav.enabled builds a sidebar of links', async () => {
        await page.goto('/docs/getting-started')
        const nav = page.locator(navSelector)
        await expect(nav).toBeVisible()
        await expect(nav.locator('a')).not.toHaveCount(0)
      })

      await test.step('APP-PAGES-MARKDOWN-081: groupBy buckets entries into sections', async () => {
        const groups = page.locator(navSelector).locator('[data-nav-group]')
        await expect(groups.first()).toBeVisible()
      })

      await test.step('APP-PAGES-MARKDOWN-082: labelFrom uses the title frontmatter field', async () => {
        await expect(
          page.locator(navSelector).getByRole('link', { name: 'Getting Started' })
        ).toBeVisible()
      })

      await test.step('APP-PAGES-MARKDOWN-083: $contentDir.previous/next resolve to adjacent pages', async () => {
        await page.goto('/docs/guides/setup')
        const prevNext = page.locator('[data-component="docs-prev-next"]')
        await expect(prevNext).toBeVisible()
        await expect(prevNext.locator('a')).not.toHaveCount(0)
      })

      await test.step('APP-PAGES-MARKDOWN-084: ordering follows contentDir.sort', async () => {
        await page.goto('/docs/getting-started')
        await expect(page.locator(navSelector).locator('a').first()).toHaveText('Getting Started')
      })

      await test.step('APP-PAGES-MARKDOWN-085: draft files excluded from the sidebar', async () => {
        await expect(page.locator(navSelector).getByRole('link', { name: /draft/i })).toHaveCount(0)
      })

      // ── Server 2: none layout (raw output) ─────────────────────────────
      await test.step('APP-PAGES-MARKDOWN-086: none layout emits HTML with no wrapper', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'collection-nav-none',
          pages: [
            {
              id: '1',
              name: 'embed',
              path: '/embed',
              components: [],
              markdown: { content: '# Embed\n\nRaw output.\n', layout: 'none' },
            },
          ],
        })
        await page.goto('/embed')
        await expect(page.locator('[data-component="markdown"][data-layout="none"]')).toBeAttached()
        await expect(page.getByRole('heading', { name: 'Embed' })).toBeVisible()
        await expect(page.locator('article, .typeset')).toHaveCount(0)
      })

      // contentDir.index nav semantics (DEC-055) and the zone-tab breadcrumb root
      // (A1). The steps immediately below cover 118, 119, 129, 130, 131 and 132.

      await test.step('APP-PAGES-MARKDOWN-118: the collection index takes its own place in the sidebar nav', async () => {
        await runMd118({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-MARKDOWN-119: the prev/next pager threads through the collection index', async () => {
        await runMd119({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-MARKDOWN-129: the breadcrumb trail on the index does not link to itself', async () => {
        await runMd129({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-MARKDOWN-130: a path segment appears exactly once in the breadcrumb trail', async () => {
        await runMd130({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-MARKDOWN-131: a nested page keeps a reachable home crumb', async () => {
        await runMd131({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-MARKDOWN-132: the leaf crumb names the current page', async () => {
        await runMd132({ startServerWithSchema, page })
      })

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })

        const { prevNext } =
          await test.step('APP-PAGES-MARKDOWN-COLLECTION-ORDER-REGRESSION: previous and next walk the sidebar order across groups end-to-end', async () => {
            // GIVEN: a handbook in two sidebar groups whose `order` values interleave,
            // with a filtered-out draft between two pages of the first group
            await startServerWithSchema(handbookSectionsApp, { freshDatabase: true })
            const prevNext = page.locator('[data-component="docs-prev-next"]')

            return { prevNext }
          })

        await test.step('APP-PAGES-MARKDOWN-155: Next on the last page of a sidebar group leads to the first page of the next group', async () => {
          await page.goto('/handbook/getting-started/first-week')
          await expect(prevNext.locator('a[rel="next"]')).toHaveAttribute(
            'href',
            '/handbook/policies/code-of-conduct'
          )
        })

        await test.step('APP-PAGES-MARKDOWN-156: Previous on the first page of a sidebar group leads to the last page of the group before it', async () => {
          await page.goto('/handbook/policies/code-of-conduct')
          await expect(prevNext.locator('a[rel="prev"]')).toHaveAttribute(
            'href',
            '/handbook/getting-started/first-week'
          )
        })

        await test.step('APP-PAGES-MARKDOWN-157: previous and next skip a page the sidebar excludes', async () => {
          await page.goto('/handbook/getting-started/welcome')
          await expect(prevNext.locator('a[rel="next"]')).toHaveAttribute(
            'href',
            '/handbook/getting-started/first-week'
          )
        })

        await test.step('APP-PAGES-MARKDOWN-158: the first page has no Previous and the last page has no Next', async () => {
          await page.goto('/handbook/getting-started/welcome')
          await expect(prevNext.locator('a[rel="prev"]')).toHaveCount(0)
          await page.goto('/handbook/policies/expenses')
          await expect(prevNext.locator('a[rel="next"]')).toHaveCount(0)
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })

        await test.step('APP-PAGES-MARKDOWN-DRAWER-REGRESSION: a reader on a phone opens the docs navigation from its menu button — APP-PAGES-MARKDOWN-159: on a phone a docs page shows a menu button that opens the documentation navigation as a drawer', async () => {
          await runMd159({ startServerWithSchema: freshOnFirstBoot(startServerWithSchema), page })
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })

        await test.step('APP-PAGES-MARKDOWN-DOCS-STAMPS-REGRESSION: a structure report finds the four parts of a docs page by their types', async () => {
          await startServerWithSchema(corvelHandbookApp, { freshDatabase: true })
          await page.goto('/kb/policies/expense-policy')
        })

        await test.step('APP-PAGES-MARKDOWN-160: sidebar, toc, breadcrumb and pagination are stamped', async () => {
          for (const type of ['sidebar', 'toc', 'breadcrumb', 'pagination']) {
            await expect(page.locator(`[data-component-type="${type}"]`)).toHaveCount(1)
          }
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })

        await test.step('APP-PAGES-MARKDOWN-DOCS-STAMPS-REGRESSION-2: on a phone a structure report finds the docs navigation fold by its type', async () => {
          await startServerWithSchema(handbookSectionsApp, { freshDatabase: true })
          await page.setViewportSize({ width: 390, height: 844 })
          await page.goto('/handbook/getting-started/welcome')
        })

        await test.step('APP-PAGES-MARKDOWN-164: the navigation fold is named `sheet` on its host', async () => {
          await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeEnabled()
          await expect(
            page.locator('[data-island="sidebar-drawer"][data-component-type="sheet"]')
          ).toHaveCount(1)
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })

        await test.step('APP-PAGES-MARKDOWN-DOCS-STAMPS-REGRESSION-3: on a phone a structure report finds the docs fold bar by its type', async () => {
          await startServerWithSchema(handbookSectionsApp, { freshDatabase: true })
          await page.setViewportSize({ width: 390, height: 844 })
          await page.goto('/handbook/getting-started/welcome')
        })

        await test.step('APP-PAGES-MARKDOWN-165: the fold bar is a `container` holding the `button`', async () => {
          await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeEnabled()
          expect((await menuBar(page))?.type ?? null).toBe('container')
        })
      }

      await test.step('APP-PAGES-MARKDOWN-170: a contentDir with include lists only the files include matches in its sidebar and previous/next', async () => {
        await page.setViewportSize({ width: 1280, height: 720 })
        expectMd170IncludeScope(
          await observeMd170IncludeScope({
            startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
            page,
          })
        )
      })
    }
  )

  test(
    'APP-PAGES-MARKDOWN-160: the docs layout stamps its sidebar, outline, breadcrumb and previous-next links with their component types',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the handbook, drawn in the docs layout
      await startServerWithSchema(corvelHandbookApp)

      // WHEN: a reader opens the expense policy
      await page.goto('/kb/policies/expense-policy')
      await expect(page.getByRole('heading', { level: 1, name: 'Expense policy' })).toBeVisible()

      // THEN: the sidebar is stamped `sidebar` and lists the handbook
      const sidebar = page.locator('[data-component-type="sidebar"]')
      await expect(sidebar).toHaveCount(1)
      await expect(sidebar.getByRole('link', { name: 'Your first week' })).toBeVisible()

      // AND: the outline is stamped `toc` and links the article's sections
      const toc = page.locator('[data-component-type="toc"]')
      await expect(toc).toHaveCount(1)
      // (the outline is hidden below the widest breakpoint, so it is counted, not seen)
      await expect(toc.locator('a', { hasText: 'Receipts' })).toHaveCount(1)

      // AND: the breadcrumb is stamped `breadcrumb`
      await expect(page.locator('[data-component-type="breadcrumb"]')).toHaveCount(1)

      // AND: the previous/next links are stamped `pagination`
      const pager = page.locator('[data-component-type="pagination"]')
      await expect(pager).toHaveCount(1)
      await expect(pager.getByRole('link', { name: /Your first week/ })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-164: the drawer the docs navigation folds into on a phone names its type on its island host',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the two-group handbook, read on a phone, where the docs layout
      // folds its navigation behind a menu button
      await startServerWithSchema(handbookSectionsApp)
      await page.setViewportSize({ width: 390, height: 844 })

      // WHEN: a reader opens the first page and the fold mounts
      await page.goto('/handbook/getting-started/welcome')
      await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeEnabled()

      // THEN (control): the navigation is named `sidebar`, once
      await expect(page.locator('[data-component-type="sidebar"]')).toHaveCount(1)

      // AND: the fold's island host names the type `sheet`, and it is the only
      // sheet on the page
      await expect(
        page.locator('[data-island="sidebar-drawer"][data-component-type="sheet"]')
      ).toHaveCount(1)
      await expect(page.locator('[data-component-type="sheet"]')).toHaveCount(1)
    }
  )

  // ─────────────────────────────────────────────────────────────────────────
  // The docs fold's phone bar is named like the app shell's (165)
  //
  // The Menu button is named `button` (shadcn/ui's ghost button, 32 px tall, `h-8`) and stands in a
  // bar named `container`, as the `sidebar` component's fold names its own
  // (APP-DESIGN-SYSTEM-ISLAND-HOST-065).
  // ─────────────────────────────────────────────────────────────────────────

  test(
    'APP-PAGES-MARKDOWN-165: on a phone the docs navigation fold draws a bar across the column, named a container, holding the menu button',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the two-group handbook, read on a phone 390 pixels wide
      await startServerWithSchema(handbookSectionsApp)
      await page.setViewportSize({ width: 390, height: 844 })

      // WHEN: a reader opens the first page and the fold mounts
      await page.goto('/handbook/getting-started/welcome')
      const menu = page.getByRole('button', { name: 'Menu', exact: true })
      await expect(menu).toBeEnabled()

      // THEN (control): the menu button is named `button` at 32 px (shadcn/ui's
      // ghost button, `h-8`), and the
      // fold's marker keeps its `sheet` name and draws no box
      await expect(menu).toHaveAttribute('data-component-type', 'button')
      expect(Math.round((await menu.boundingBox())?.height ?? 0)).toBe(32)
      const marker = page.locator('[data-island="sidebar-drawer"]')
      await expect(marker).toHaveAttribute('data-component-type', 'sheet')
      expect((await marker.boundingBox())?.height ?? 0).toBe(0)

      // THEN: the element holding the menu button is a bar named `container`,
      // as wide as the docs column and as tall as one row
      const bar = await menuBar(page)
      expect(bar?.type ?? null).toBe('container')
      expect(bar?.width ?? 0).toBeGreaterThanOrEqual(350)
      expect(bar?.height ?? 0).toBeGreaterThanOrEqual(32)
      expect(bar?.height ?? 0).toBeLessThan(60)

      // AND: the bar holds the button, not the navigation it opens
      expect(bar?.links ?? -1).toBe(0)

      // WHEN: the same page is read on a desktop
      await page.setViewportSize({ width: 1280, height: 900 })

      // THEN (control): the menu button is gone and the navigation is the column again
      await expect(menu).toBeHidden()
      await expect(page.getByRole('navigation', { name: 'Documentation' })).toBeVisible()
    }
  )
})
