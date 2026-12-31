/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { createTelemetryCollector } from '@/specs/fixtures/telemetry'
import type { AppEncoded } from '@/domain/models/app'
import type { OtlpSpan, TelemetryCollector } from '@/specs/fixtures/telemetry'
import type { Page, Request } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Collection Nav Tabs (config-driven docs information architecture)
 *
 * User Story: US-PAGES-LAYOUT-MARKDOWN-PAGES-018
 * Source: src/domain/models/app/pages/content-dir.ts (ContentDirNav — `tabs`)
 *
 * A docs collection declares its own zones in `nav.tabs`: which sections each tab owns, in which
 * order, under which label. The engine ships no section→zone table.
 *
 * Discriminating fixture design: `specs/fixtures/content/docs-tabs` groups by
 * `section` with the slugs `basics` / `recipes` / `endpoints` / `schemas` /
 * `appendix`. The engine knows none of those names, so a passing assertion below can ONLY mean the
 * declared `nav.tabs` were consumed: with no tabs, the sidebar is the flat expanded stack of all
 * five groups and no `data-docs-active-zone` is announced.
 *
 * Fixture sort order is `order: asc` → quickstart(1, basics) · deploy-recipe(2,
 * recipes) · endpoints-overview(3, endpoints) · schema-reference(4, schemas) ·
 * glossary(5, appendix). The `reference` tab below deliberately declares its
 * sections as `['schemas', 'endpoints']` — the REVERSE of that sort order — so
 * APP-PAGES-MARKDOWN-135 can prove group order follows the declaration rather
 * than the sort.
 */

/** The two-tab IA under test: `appendix` is deliberately claimed by NEITHER tab. */
const docsTabs = [
  { id: 'handbook', label: 'Handbook', sections: ['basics', 'recipes'] },
  // `href` points OUTSIDE the collection so it cannot be derived from any
  // sidebar entry — a passing breadcrumb assertion proves the override was read.
  { id: 'reference', label: 'Reference', href: '/reference', sections: ['schemas', 'endpoints'] },
]

/**
 * Page config for the tabbed docs collection. `tabs` omitted → untabbed control;
 * `collapsed` folds the sidebar groups into disclosures.
 */
const docsTabsPage = (tabs?: typeof docsTabs, collapsed?: boolean) => ({
  id: '1',
  name: 'docs',
  path: '/docs-tabs/:slug',
  components: [],
  contentDir: {
    directory: 'specs/fixtures/content/docs-tabs',
    slugFrom: 'filename' as const,
    sort: { field: 'order', direction: 'asc' as const },
    nav: {
      enabled: true,
      groupBy: 'section',
      labelFrom: 'title',
      ...(tabs ? { tabs } : {}),
      ...(collapsed === undefined ? {} : { collapsed }),
    },
  },
  markdown: { layout: 'docs' as const },
})

const sidebar = '[data-component="docs-sidebar-nav"]'

/**
 * The zone list and the search field the engine draws INSIDE the docs sidebar
 * (APP-PAGES-MARKDOWN-186..192), opted into with `nav.tabsPlacement: sidebar`
 * and `nav.search: sidebar`. The sidebar keeps shadcn's sidebar anatomy: the
 * search sits in the `sidebar-header` slot, each zone is a `sidebar-menu-item`
 * whose link is a `sidebar-menu-button`, and the active zone's link carries
 * `data-active` like any active sidebar entry.
 *
 * The active zone's link is `aria-current="true"`, not `"page"`: it points at
 * the zone's landing article, while the article being read already carries
 * `aria-current="page"` in the same navigation. Two "page" marks in one
 * landmark would announce two current pages.
 */
const ZONES = `${sidebar} [data-docs-zones]`
const zoneItem = (id: string) => `${ZONES} [data-docs-zone="${id}"]`
const SIDEBAR_SEARCH = `${sidebar} [data-slot="sidebar-header"] [data-island="search-input"]`

interface SidebarSlotOptions {
  readonly tabs?: typeof docsTabs
  readonly tabsPlacement?: 'header' | 'sidebar'
  readonly search?: 'sidebar'
  readonly collapsed?: boolean
}

/** The docs-tabs collection with the sidebar-slot keys under `nav`. */
const docsSlotPage = (options: SidebarSlotOptions) => {
  const base = docsTabsPage(options.tabs, options.collapsed)
  return {
    ...base,
    contentDir: {
      ...base.contentDir,
      nav: {
        ...base.contentDir.nav,
        ...(options.tabsPlacement === undefined ? {} : { tabsPlacement: options.tabsPlacement }),
        ...(options.search === undefined ? {} : { search: options.search }),
      },
    },
  }
}

/** A one-collection app carrying the sidebar-slot keys. */
const docsSlotApp = (name: string, options: SidebarSlotOptions): AppEncoded => ({
  name,
  pages: [docsSlotPage(options)],
})

/**
 * The same collection in two languages, as an app that localises its zone
 * labels writes it: one page per language, each declaring its tab labels in
 * that language (the `label` convention). The French page also opts into the
 * sidebar search, whose placeholder follows the request language.
 */
const bilingualSlotApp = (): AppEncoded => {
  const english = docsSlotPage({ tabs: docsTabs, tabsPlacement: 'sidebar', search: 'sidebar' })
  const french = docsSlotPage({
    tabs: [
      { id: 'handbook', label: 'Guide pratique', sections: ['basics', 'recipes'] },
      {
        id: 'reference',
        label: 'Référence',
        href: '/reference',
        sections: ['schemas', 'endpoints'],
      },
    ],
    tabsPlacement: 'sidebar',
    search: 'sidebar',
  })
  return {
    name: 'docs-tabs-sidebar-bilingual',
    languages: {
      default: 'en',
      supported: [
        { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
        { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
      ],
    },
    pages: [english, { ...french, id: '2', name: 'docs-fr', path: '/onglets/:slug' }],
  }
}

/**
 * The sidebar search's answers and its keyboard (APP-PAGES-MARKDOWN-193..199).
 *
 * The field the sidebar draws asks `GET /api/search/pages` on each settled
 * keystroke. The article index is kept between requests, so an answer stays quick on a large
 * manual; the field is driven from the keyboard and says when nothing matches; and results come
 * from this collection alone, never from another language's articles or plain pages.
 */
const PAGE_SEARCH_ROUTE = '**/api/search/pages**'

/** A Reference article of the bilingual collection, read in French. */
const FRENCH_ARTICLE = '/fr/onglets/schema-reference'

/** Whether a browser request is a page-search query. */
const isPageSearch = (request: Request): boolean => request.url().includes('/api/search/pages')

/**
 * The search endpoint's answers, held on demand: `hold()` keeps every later
 * answer back until `releaseAll()`, so a spec can read the field while a
 * query is pending.
 */
async function controlSearchAnswers(page: Page): Promise<{
  readonly hold: () => void
  readonly heldCount: () => number
  readonly releaseAll: () => void
}> {
  let holding = false
  const held: Array<() => void> = []
  await page.route(PAGE_SEARCH_ROUTE, async (route) => {
    if (holding) await new Promise<void>((resolve) => held.push(resolve))
    // A request the page aborted while it was held cannot be continued.
    await route.continue().catch(() => undefined)
  })
  return {
    hold: () => {
      holding = true
    },
    heldCount: () => held.length,
    releaseAll: () => {
      holding = false
      held.splice(0).forEach((release) => release())
    },
  }
}

/** One language's collection of `twoCollectionsApp`. */
const languageCollection = (id: string, lang: 'en' | 'fr') => ({
  id,
  name: `docs-${lang}`,
  path: `/${lang}/docs/:slug`,
  components: [],
  contentDir: {
    directory: `specs/fixtures/content/docs-i18n/${lang}`,
    slugFrom: 'filename' as const,
    sort: { field: 'order', direction: 'asc' as const },
    nav: { enabled: true, groupBy: 'category', labelFrom: 'title', search: 'sidebar' as const },
  },
  markdown: { layout: 'docs' as const },
})

/**
 * Two collections, one per language, each with its sidebar search, beside a
 * plain page whose heading holds the word both collections share
 * (« collection »). No `languages` block: `/en/` and `/fr/` are plain path
 * segments here, so every hit's URL is known in advance.
 */
const twoCollectionsApp = (): AppEncoded => ({
  name: 'docs-search-two-collections',
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      components: [{ type: 'text', element: 'h1', content: 'Every collection we publish' }],
    },
    languageCollection('2', 'en'),
    languageCollection('3', 'fr'),
  ],
})

/** The boot env that exports every span of the server to a collector (read at boot: spawn). */
const tracedEnv = (collectorUrl: string) => ({
  OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: collectorUrl,
  OTEL_TRACES_SAMPLER: 'always_on',
  OTEL_BSP_SCHEDULE_DELAY: '500',
})

/** Every exported span with this name, across every batch the collector received. */
const spansNamed = (collector: TelemetryCollector, name: string): readonly OtlpSpan[] =>
  collector.requests
    .filter((received) => received.path === '/v1/traces')
    .flatMap((received) => collector.parseOtlpTraces(received.body).spans)
    .filter((span) => span.name === name)

test.describe('US-PAGES-LAYOUT-MARKDOWN-PAGES-018: Collection Nav Tabs', () => {
  test(
    'APP-PAGES-MARKDOWN-133: nav.tabs filter the docs sidebar to the active tab’s sections',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs collection declaring a two-tab IA in config
      await startServerWithSchema({
        name: 'docs-tabs-filter',
        pages: [docsTabsPage(docsTabs)],
      })

      // WHEN: an article in the `endpoints` section (owned by the Reference tab) renders
      await page.goto('/docs-tabs/endpoints-overview')

      // THEN: ONLY the Reference tab's sections are in the sidebar…
      await expect(page.locator(`${sidebar} [data-nav-group="endpoints"]`)).toBeVisible()
      await expect(page.locator(`${sidebar} [data-nav-group="schemas"]`)).toBeVisible()
      // …and the OTHER tab's sections are filtered out entirely
      await expect(page.locator(`${sidebar} [data-nav-group="basics"]`)).toHaveCount(0)
      await expect(page.locator(`${sidebar} [data-nav-group="recipes"]`)).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-134: the active tab is announced as data-docs-active-zone for the app’s tab strip',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the same config-declared two-tab IA
      await startServerWithSchema({
        name: 'docs-tabs-announce',
        pages: [docsTabsPage(docsTabs)],
      })

      // WHEN: an article owned by the Reference tab renders
      await page.goto('/docs-tabs/schema-reference')

      // THEN: the sidebar announces that tab's `id` verbatim, which is the hook the
      // app's own tab-strip markup matches to mark itself aria-current
      await expect(page.locator(sidebar)).toHaveAttribute('data-docs-active-zone', 'reference')

      // WHEN: an article owned by the OTHER tab renders
      await page.goto('/docs-tabs/deploy-recipe')

      // THEN: the announcement follows the article's own tab
      await expect(page.locator(sidebar)).toHaveAttribute('data-docs-active-zone', 'handbook')
    }
  )

  test(
    'APP-PAGES-MARKDOWN-135: the declared sections order drives sidebar group order within a tab',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the Reference tab declares ['schemas', 'endpoints'] — the REVERSE of
      // the collection sort order (endpoints=3 sorts before schemas=4)
      await startServerWithSchema({
        name: 'docs-tabs-order',
        pages: [docsTabsPage(docsTabs)],
      })

      // WHEN: a Reference-tab article renders
      await page.goto('/docs-tabs/endpoints-overview')

      // THEN: the groups appear in the DECLARED order, not the sort order — making
      // the IA explicit instead of an accident of contiguous `order:` frontmatter
      await expect(page.locator(`${sidebar} [data-nav-group]`).first()).toHaveAttribute(
        'data-nav-group',
        'schemas'
      )
      // AND: `sort` still orders the LINKS inside each group (the two concerns stay
      // orthogonal) — Schema Reference is the sole entry of the first group
      await expect(
        page.locator(`${sidebar} [data-nav-group="schemas"]`).getByRole('link')
      ).toHaveText(['Schema Reference'])
    }
  )

  test(
    'APP-PAGES-MARKDOWN-136: a section claimed by no tab falls back to the first tab instead of disappearing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: `appendix` is deliberately absent from BOTH tabs' sections
      await startServerWithSchema({
        name: 'docs-tabs-fallback',
        pages: [docsTabsPage(docsTabs)],
      })

      // WHEN: the unclaimed section's article renders
      await page.goto('/docs-tabs/glossary')

      // THEN: it is adopted by the FIRST declared tab rather than vanishing — no
      // article is ever made unreachable through the sidebar by an IA gap
      await expect(page.locator(sidebar)).toHaveAttribute('data-docs-active-zone', 'handbook')
      await expect(page.locator(`${sidebar} [data-nav-group="appendix"]`)).toBeVisible()
      // AND: it sits AFTER that tab's declared sections (declared first, adopted last)
      await expect(page.locator(`${sidebar} [data-nav-group]`).first()).toHaveAttribute(
        'data-nav-group',
        'basics'
      )
    }
  )

  test(
    'APP-PAGES-MARKDOWN-137: the docs breadcrumb roots at the active tab’s label and href',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the Reference tab carries an explicit `href` OUTSIDE the collection,
      // so it cannot be derived from any sidebar entry
      await startServerWithSchema({
        name: 'docs-tabs-crumb',
        pages: [docsTabsPage(docsTabs)],
      })

      // WHEN: a Reference-tab article renders
      await page.goto('/docs-tabs/schema-reference')

      // THEN: the breadcrumb roots at that tab — configured label, configured href —
      // replacing the generic "Home" root a non-tabbed collection keeps
      const crumbNav = page
        .locator('[data-component="docs-article-header"]')
        .getByRole('navigation', { name: /breadcrumb/i })
      await expect(crumbNav.getByRole('link', { name: 'Reference' })).toHaveAttribute(
        'href',
        '/reference'
      )
      await expect(crumbNav.getByRole('link', { name: /^home$/i })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-138: omitting nav.tabs preserves the untabbed flat sidebar (no behaviour change)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the SAME collection with `nav.tabs` omitted entirely
      await startServerWithSchema({
        name: 'docs-tabs-absent',
        pages: [docsTabsPage()],
      })

      // WHEN: any article renders
      await page.goto('/docs-tabs/endpoints-overview')

      // THEN: every group renders as one flat expanded stack — tabs are opt-in, so
      // an app that declares none is untouched by this feature
      await expect(page.locator(`${sidebar} [data-nav-group="basics"]`)).toBeVisible()
      await expect(page.locator(`${sidebar} [data-nav-group="recipes"]`)).toBeVisible()
      await expect(page.locator(`${sidebar} [data-nav-group="endpoints"]`)).toBeVisible()
      await expect(page.locator(`${sidebar} [data-nav-group="schemas"]`)).toBeVisible()
      await expect(page.locator(`${sidebar} [data-nav-group="appendix"]`)).toBeVisible()
      // AND: no zone is announced (there is no IA to announce)…
      await expect(page.locator(sidebar)).not.toHaveAttribute('data-docs-active-zone', /.*/)
      // …and the breadcrumb keeps its "Home" root
      await expect(
        page
          .locator('[data-component="docs-article-header"]')
          .getByRole('navigation', { name: /breadcrumb/i })
          .getByRole('link', { name: /^home$/i })
      ).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-139: duplicate tab ids are rejected at decode time (startup fails)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: two tabs sharing one id — `data-docs-active-zone` could then match
      // two tab-strip links, so the IA is ambiguous
      // WHEN: the server attempts to start
      // THEN: startup fails with a validation error naming the duplicate id.
      // Startup rejection IS the readback.
      await expect(
        startServerWithSchema({
          name: 'docs-tabs-dup-id',
          pages: [
            docsTabsPage([
              { id: 'handbook', label: 'Handbook', sections: ['basics'] },
              { id: 'handbook', label: 'Handbook Again', sections: ['recipes'] },
            ]),
          ],
        })
      ).rejects.toThrow(/duplicate nav tab id "handbook"/)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-140: a section claimed by two tabs is rejected at decode time (startup fails)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: `basics` claimed by BOTH tabs — "which tab is active?" has no answer
      // WHEN: the server attempts to start
      // THEN: startup fails with a validation error naming the contested section.
      // Startup rejection IS the readback.
      await expect(
        startServerWithSchema({
          name: 'docs-tabs-dup-section',
          pages: [
            docsTabsPage([
              { id: 'handbook', label: 'Handbook', sections: ['basics', 'recipes'] },
              { id: 'reference', label: 'Reference', sections: ['basics', 'schemas'] },
            ]),
          ],
        })
      ).rejects.toThrow(/section "basics" is claimed by more than one nav tab/)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-184: collapsed groups keep the tab filter — the sidebar lists only the active tab’s sections, each one a disclosure',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the two-tab IA with `nav.collapsed: true` — the two presentation
      // options are documented separately and must compose
      await startServerWithSchema({
        name: 'docs-tabs-collapsed',
        pages: [docsTabsPage(docsTabs, true)],
      })

      // WHEN: an article in the `endpoints` section (owned by the Reference tab) renders
      await page.goto('/docs-tabs/endpoints-overview')

      // THEN: the sidebar still announces the Reference tab…
      await expect(page.locator(sidebar)).toHaveAttribute('data-docs-active-zone', 'reference')
      // …lists only that tab's sections…
      await expect(page.locator(`${sidebar} [data-nav-group="endpoints"]`)).toBeVisible()
      await expect(page.locator(`${sidebar} [data-nav-group="schemas"]`)).toBeVisible()
      // …and drops the Handbook tab's
      await expect(page.locator(`${sidebar} [data-nav-group="basics"]`)).toHaveCount(0)
      await expect(page.locator(`${sidebar} [data-nav-group="recipes"]`)).toHaveCount(0)
      await expect(page.locator(`${sidebar} [data-nav-group="appendix"]`)).toHaveCount(0)

      // AND: the groups are collapsed — the current article's group is open, the
      // other one is folded until the reader opens it
      const endpoints = page.locator(`${sidebar} [data-nav-group="endpoints"]`)
      const schemas = page.locator(`${sidebar} [data-nav-group="schemas"]`)
      await expect(endpoints.getByRole('link', { name: 'Endpoints Overview' })).toBeVisible()
      await expect(schemas.getByRole('link', { name: 'Schema Reference' })).toBeHidden()

      // WHEN: the reader opens the Schemas group
      await schemas.getByText('Schemas', { exact: true }).click()

      // THEN: its article is listed
      await expect(schemas.getByRole('link', { name: 'Schema Reference' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-185: with collapsed groups the previous and next links still walk the articles in the tabs’ order',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the two-tab IA with `nav.collapsed: true`. Walked tab by tab, the
      // articles read quickstart → deploy-recipe → glossary (adopted by the first
      // tab) → schema-reference → endpoints-overview (the Reference tab declares
      // schemas before endpoints). The sort order alone would read
      // quickstart → deploy-recipe → endpoints-overview → schema-reference → glossary.
      await startServerWithSchema({
        name: 'docs-tabs-collapsed-pager',
        pages: [docsTabsPage(docsTabs, true)],
      })

      // WHEN: the Schema Reference article renders
      await page.goto('/docs-tabs/schema-reference')

      // THEN: "Previous" leads back to the last article of the Handbook tab…
      const prevNext = page.locator('[data-component="docs-prev-next"]')
      await expect(prevNext.locator('a[rel="prev"]')).toHaveAttribute('href', '/docs-tabs/glossary')
      await expect(prevNext.locator('a[rel="prev"]')).toContainText('Glossary')

      // AND: "Next" follows the Reference tab's declared order, to the endpoints
      await expect(prevNext.locator('a[rel="next"]')).toHaveAttribute(
        'href',
        '/docs-tabs/endpoints-overview'
      )
      await expect(prevNext.locator('a[rel="next"]')).toContainText('Endpoints Overview')
    }
  )

  test(
    'APP-PAGES-MARKDOWN-186: with tabsPlacement sidebar the top of the sidebar lists every zone, the active one marked and expanded with its groups',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the two-tab IA, with the zones drawn inside the sidebar
      await startServerWithSchema(
        docsSlotApp('docs-tabs-sidebar-zones', { tabs: docsTabs, tabsPlacement: 'sidebar' })
      )

      // WHEN: an article of the Reference zone renders
      await page.goto('/docs-tabs/endpoints-overview')

      // THEN: the sidebar lists both zones, in declared order, as sidebar menu items
      const zones = page.locator(ZONES)
      await expect(zones).toHaveAttribute('data-slot', 'sidebar-menu')
      await expect(zones.locator('[data-docs-zone]')).toHaveCount(2)
      await expect(zones.locator('[data-docs-zone]').first()).toHaveAttribute(
        'data-docs-zone',
        'handbook'
      )
      await expect(page.locator(zoneItem('reference'))).toHaveAttribute(
        'data-slot',
        'sidebar-menu-item'
      )

      // AND: each zone link leads to its landing: the declared href, else the
      // zone's first article
      const handbookLink = page
        .locator(zoneItem('handbook'))
        .getByRole('link', { name: 'Handbook' })
      const referenceLink = page
        .locator(zoneItem('reference'))
        .getByRole('link', { name: 'Reference', exact: true })
      await expect(handbookLink).toHaveAttribute('href', '/docs-tabs/quickstart')
      await expect(referenceLink).toHaveAttribute('href', '/reference')
      await expect(referenceLink).toHaveAttribute('data-slot', 'sidebar-menu-button')

      // AND: the zone list is at the top of the sidebar: its first link is a zone
      await expect(page.locator(sidebar).getByRole('link').first()).toHaveText('Handbook')

      // AND: the active zone is marked, the other is not
      await expect(referenceLink).toHaveAttribute('aria-current', 'true')
      await expect(referenceLink).toHaveAttribute('data-active', '')
      await expect(handbookLink).not.toHaveAttribute('aria-current', /.*/)

      // AND: only the active zone is expanded, holding its groups in declared order
      const referenceGroups = page.locator(`${zoneItem('reference')} [data-nav-group]`)
      await expect(referenceGroups).toHaveCount(2)
      await expect(referenceGroups.first()).toHaveAttribute('data-nav-group', 'schemas')
      await expect(page.locator(`${zoneItem('handbook')} [data-nav-group]`)).toHaveCount(0)
      await expect(page.locator(`${sidebar} [data-nav-group="basics"]`)).toHaveCount(0)

      // AND: the article being read keeps its own aria-current="page" inside the zone
      await expect(
        page.locator(zoneItem('reference')).getByRole('link', { name: 'Endpoints Overview' })
      ).toHaveAttribute('aria-current', 'page')

      // AND: the active zone is still announced for an app's own markup
      await expect(page.locator(sidebar)).toHaveAttribute('data-docs-active-zone', 'reference')

      // WHEN: an article of the other zone renders
      await page.goto('/docs-tabs/deploy-recipe')

      // THEN: the expansion follows it, the unclaimed appendix still adopted by the first zone
      await expect(handbookLink).toHaveAttribute('aria-current', 'true')
      await expect(referenceLink).not.toHaveAttribute('aria-current', /.*/)
      await expect(page.locator(`${zoneItem('handbook')} [data-nav-group]`)).toHaveCount(3)
      await expect(
        page.locator(`${zoneItem('handbook')} [data-nav-group="appendix"]`)
      ).toBeVisible()
      await expect(page.locator(`${zoneItem('reference')} [data-nav-group]`)).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-187: with tabsPlacement header, or no tabsPlacement, the sidebar draws no zone list',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the two-tab IA with the zones explicitly left to the app's header
      await startServerWithSchema(
        docsSlotApp('docs-tabs-header-zones', { tabs: docsTabs, tabsPlacement: 'header' })
      )

      // WHEN: an article of the Reference zone renders
      await page.goto('/docs-tabs/endpoints-overview')

      // THEN: the sidebar draws no zone list, no zone link…
      await expect(page.locator(ZONES)).toHaveCount(0)
      await expect(page.locator(sidebar).getByRole('link', { name: 'Handbook' })).toHaveCount(0)
      // …the active zone's groups only, the first of them leading the sidebar…
      await expect(page.locator(sidebar).getByRole('link').first()).toHaveText('Schema Reference')
      await expect(page.locator(`${sidebar} [data-nav-group="basics"]`)).toHaveCount(0)
      // …and the announcement the app's header strip reads
      await expect(page.locator(sidebar)).toHaveAttribute('data-docs-active-zone', 'reference')

      // WHEN: the same collection omits tabsPlacement altogether
      await startServerWithSchema(docsSlotApp('docs-tabs-default-zones', { tabs: docsTabs }))
      await page.goto('/docs-tabs/endpoints-overview')

      // THEN: the default is the header: no zone list in the sidebar
      await expect(page.locator(ZONES)).toHaveCount(0)
      await expect(page.locator(sidebar)).toHaveAttribute('data-docs-active-zone', 'reference')
    }
  )

  test(
    'APP-PAGES-MARKDOWN-188: with search sidebar the docs search field heads the sidebar and finds the collection’s articles',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an untabbed docs collection asking for the search in its sidebar.
      // No page declares a search-input component: the field exists only because
      // the sidebar asked for it. It must reach the collection's articles, which
      // the prebuilt public index does not hold, so it answers like a
      // `search-input` with `index: session` (per request, article access applied).
      await startServerWithSchema(docsSlotApp('docs-tabs-sidebar-search', { search: 'sidebar' }))

      // WHEN: an article renders
      await page.goto('/docs-tabs/quickstart')

      // THEN: the sidebar header holds the docs search field, the existing
      // page search rather than a second search component
      const search = page.locator(SIDEBAR_SEARCH)
      await expect(search).toHaveCount(1)
      await expect(page.locator('[data-island="search-input"]')).toHaveCount(1)
      const field = search.locator('input[type="search"]')
      await expect(field).toHaveAttribute('placeholder', 'Search the docs')

      // AND: it heads the sidebar, above the first group
      const header = page.locator(`${sidebar} [data-slot="sidebar-header"]`)
      await expect(header.locator('[data-nav-group]')).toHaveCount(0)
      const groupFollowsHeader = await header.evaluate((element) => {
        const firstGroup = element.closest('nav')?.querySelector('[data-nav-group]')
        if (!firstGroup) return false
        return (
          (element.compareDocumentPosition(firstGroup) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
        )
      })
      expect(groupFollowsHeader).toBe(true)

      // WHEN: the reader types a word that only one article of the collection holds
      await waitForIslandReady(page, SIDEBAR_SEARCH)
      await field.fill('payload')

      // THEN: the results list that article
      const results = search.locator('[role="option"]')
      await expect(results.first()).toBeVisible()
      await expect(results.first()).toContainText('Schema Reference')
    }
  )

  test(
    'APP-PAGES-MARKDOWN-189: on a phone the zone list and the search are inside the navigation drawer',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: zones and search both drawn in the sidebar, read on a phone
      await startServerWithSchema(
        docsSlotApp('docs-tabs-sidebar-drawer', {
          tabs: docsTabs,
          tabsPlacement: 'sidebar',
          search: 'sidebar',
        })
      )
      await page.setViewportSize({ width: 390, height: 844 })

      // WHEN: an article of the Reference zone renders
      await page.goto('/docs-tabs/schema-reference')

      // THEN: neither the zones nor the search are in the layout until the menu opens
      await expect(page.getByRole('link', { name: 'Handbook' })).toHaveCount(0)
      await expect(page.locator('input[type="search"]')).toBeHidden()

      // WHEN: the reader opens the menu
      await page.getByRole('button', { name: 'Menu', exact: true }).click()

      // THEN: the drawer holds the search field and both zone links, the active
      // zone expanded with its groups
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()
      await expect(dialog.locator('input[type="search"]')).toBeVisible()
      await expect(dialog.getByRole('link', { name: 'Handbook' })).toBeVisible()
      await expect(dialog.getByRole('link', { name: 'Reference', exact: true })).toHaveAttribute(
        'aria-current',
        'true'
      )
      await expect(dialog.getByRole('link', { name: 'Endpoints Overview' })).toBeVisible()
      await expect(dialog.getByRole('link', { name: 'Quickstart' })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-190: the zone labels follow each language’s tab labels and the search speaks the request language',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the collection in English and in French, each page declaring its
      // tab labels in its own language, zones and search in the sidebar
      await startServerWithSchema(bilingualSlotApp())

      // WHEN: a Reference article renders in French
      await page.goto('/fr/onglets/schema-reference')

      // THEN: the zone links carry the French labels, the same words the breadcrumb roots at
      await expect(page.locator(zoneItem('handbook')).getByRole('link').first()).toHaveText(
        'Guide pratique'
      )
      await expect(page.locator(zoneItem('reference')).getByRole('link').first()).toHaveText(
        'Référence'
      )
      await expect(
        page
          .locator('[data-component="docs-article-header"]')
          .getByRole('navigation', { name: 'Fil d’Ariane' })
          .getByRole('link', { name: 'Référence' })
      ).toBeVisible()
      // AND: the search field's placeholder is in French, short enough for the sidebar
      await expect(page.locator(`${SIDEBAR_SEARCH} input[type="search"]`)).toHaveAttribute(
        'placeholder',
        'Rechercher'
      )

      // WHEN: the same article renders in English
      await page.goto('/en/docs-tabs/schema-reference')

      // THEN: the zone links and the placeholder are the English ones
      await expect(page.locator(zoneItem('handbook')).getByRole('link').first()).toHaveText(
        'Handbook'
      )
      await expect(page.locator(zoneItem('reference')).getByRole('link').first()).toHaveText(
        'Reference'
      )
      await expect(page.locator(`${SIDEBAR_SEARCH} input[type="search"]`)).toHaveAttribute(
        'placeholder',
        'Search the docs'
      )
    }
  )

  test(
    'APP-PAGES-MARKDOWN-191: zones in the sidebar compose with collapsed groups, and previous and next still walk tab by tab',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: zones in the sidebar AND collapsed groups
      await startServerWithSchema(
        docsSlotApp('docs-tabs-sidebar-collapsed', {
          tabs: docsTabs,
          tabsPlacement: 'sidebar',
          collapsed: true,
        })
      )

      // WHEN: the Schema Reference article renders
      await page.goto('/docs-tabs/schema-reference')

      // THEN: the active zone holds its groups as disclosures: the current
      // article's group open, the other folded
      const schemas = page.locator(`${zoneItem('reference')} [data-nav-group="schemas"]`)
      const endpoints = page.locator(`${zoneItem('reference')} [data-nav-group="endpoints"]`)
      await expect(schemas.getByRole('link', { name: 'Schema Reference' })).toBeVisible()
      await expect(endpoints.getByRole('link', { name: 'Endpoints Overview' })).toBeHidden()
      // AND: the other zone holds no group at all
      await expect(page.locator(`${zoneItem('handbook')} [data-nav-group]`)).toHaveCount(0)
      await expect(page.locator(`${sidebar} [data-nav-group="appendix"]`)).toHaveCount(0)

      // AND: previous and next walk the articles zone by zone, as without the zone list
      const prevNext = page.locator('[data-component="docs-prev-next"]')
      await expect(prevNext.locator('a[rel="prev"]')).toHaveAttribute('href', '/docs-tabs/glossary')
      await expect(prevNext.locator('a[rel="next"]')).toHaveAttribute(
        'href',
        '/docs-tabs/endpoints-overview'
      )

      // WHEN: the reader opens the folded group
      await endpoints.getByText('Endpoints', { exact: true }).click()

      // THEN: its article is listed
      await expect(endpoints.getByRole('link', { name: 'Endpoints Overview' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-192: tabsPlacement sidebar without nav.tabs is refused at load, naming the missing tabs',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a collection asking for zones in its sidebar while declaring no zones
      const app = docsSlotApp('docs-tabs-placement-without-tabs', { tabsPlacement: 'sidebar' })

      // WHEN: the server boots it
      // THEN: the configuration is refused, the message saying what it needs
      await expect(startServerWithSchema(app)).rejects.toThrow(
        /tabsPlacement "sidebar" needs nav\.tabs/
      )
    }
  )

  test(
    'APP-PAGES-MARKDOWN-193: the sidebar search builds its article index once, not again on every query',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      test.setTimeout(60_000)
      // GIVEN: a collection with its sidebar search, on a server whose spans
      // are exported to a collector
      const collector = await createTelemetryCollector()
      try {
        await startServerWithSchema(
          docsSlotApp('docs-tabs-search-index-once', { search: 'sidebar' }),
          { mode: 'spawn', env: tracedEnv(collector.url) }
        )

        // WHEN: a word no article holds is searched twice, then a word one article holds
        for (const query of ['zzqx', 'zzqx']) {
          const missed = await request.get(`/api/search/pages?q=${query}`)
          expect(missed.status()).toBe(200)
          expect(await missed.json()).toEqual([])
        }
        const found = await request.get('/api/search/pages?q=payload')
        expect(found.status()).toBe(200)
        expect(JSON.stringify(await found.json())).toContain('Schema Reference')

        // THEN (control): all three searches were traced
        await expect
          .poll(() => spansNamed(collector, 'pages.search-readable-pages').length, {
            timeout: 15_000,
          })
          .toBe(3)

        // AND: the index of the collection's articles was built exactly once
        // for the three of them, rather than once per query
        expect(spansNamed(collector, 'pages.build-search-index')).toHaveLength(1)
      } finally {
        await collector.close()
      }
    }
  )

  test(
    'APP-PAGES-MARKDOWN-194: while the reader types, the sidebar search keeps at most one query pending',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a collection with its sidebar search, whose server takes 600 ms
      // to answer a query, as a busy host does
      await startServerWithSchema(
        docsSlotApp('docs-tabs-search-one-pending', { search: 'sidebar' })
      )
      await page.route(PAGE_SEARCH_ROUTE, async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 600))
        await route.continue().catch(() => undefined)
      })
      const pending = new Set<Request>()
      let mostPending = 0
      page.on('request', (sent) => {
        if (!isPageSearch(sent)) return
        pending.add(sent)
        mostPending = Math.max(mostPending, pending.size)
      })
      page.on('requestfinished', (settled) => pending.delete(settled))
      page.on('requestfailed', (settled) => pending.delete(settled))
      await page.goto('/docs-tabs/quickstart')
      await waitForIslandReady(page, SIDEBAR_SEARCH)
      const search = page.locator(SIDEBAR_SEARCH)

      // WHEN: the reader types a word, one key every 250 ms
      await search.locator('input[type="search"]').pressSequentially('endpoint', { delay: 250 })

      // THEN: the results of the whole word arrive
      await expect(search.locator('[role="option"]').first()).toContainText('Endpoints Overview')

      // AND: at no moment were two queries pending at once — a query the next
      // keystroke made stale was cancelled, or never sent
      expect(mostPending).toBe(1)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-195: a query that matches nothing opens the panel and says so, naming the query, in the page language',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the bilingual collection with its sidebar search, read in French
      await startServerWithSchema(bilingualSlotApp())
      await page.goto(FRENCH_ARTICLE)
      await waitForIslandReady(page, SIDEBAR_SEARCH)
      const search = page.locator(SIDEBAR_SEARCH)
      const field = search.locator('input[type="search"]')

      // WHEN: the reader types a word no article holds
      await field.fill('zzqx')

      // THEN: the panel opens and says, in French, that nothing matched that word
      await expect(search.getByText('Aucun résultat pour « zzqx »')).toBeVisible()
      await expect(field).toHaveAttribute('aria-expanded', 'true')
      await expect(search.locator('[role="option"]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-196: while a query is pending the panel says it is searching and keeps the previous results until the answer arrives',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the French docs page, its search listing the article that holds « payload »
      await startServerWithSchema(bilingualSlotApp())
      const answers = await controlSearchAnswers(page)
      await page.goto(FRENCH_ARTICLE)
      await waitForIslandReady(page, SIDEBAR_SEARCH)
      const search = page.locator(SIDEBAR_SEARCH)
      const field = search.locator('input[type="search"]')
      await field.fill('payload')
      await expect(search.locator('[role="option"]').first()).toContainText('Schema Reference')

      // WHEN: the reader adds a letter and the server has not answered yet
      answers.hold()
      await field.press('End')
      await field.pressSequentially('s')
      await expect.poll(answers.heldCount).toBeGreaterThan(0)

      // THEN: the panel says it is searching, and the previous result stays listed
      await expect(search.getByText('Recherche en cours…')).toBeVisible()
      await expect(search.locator('[role="option"]').first()).toContainText('Schema Reference')

      // WHEN: the answer arrives
      answers.releaseAll()

      // THEN: the panel stops searching and shows the new answer: nothing matched
      await expect(search.getByText('Aucun résultat pour « payloads »')).toBeVisible()
      await expect(search.getByText('Recherche en cours…')).toHaveCount(0)
      await expect(search.locator('[role="option"]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-197: the arrow keys move a highlighted result the field names, Enter opens it and Escape closes the panel',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the French docs page, its search listing the two articles that hold « endpoint »
      await startServerWithSchema(bilingualSlotApp())
      await page.goto(FRENCH_ARTICLE)
      await waitForIslandReady(page, SIDEBAR_SEARCH)
      const search = page.locator(SIDEBAR_SEARCH)
      const field = search.locator('input[type="search"]')
      const options = search.locator('[role="option"]')
      await field.fill('endpoint')
      await expect(options.nth(1)).toBeVisible()

      // WHEN: the reader presses the down arrow
      await field.press('ArrowDown')

      // THEN: the first result is highlighted, and the field, which keeps the
      // focus, names it as its active descendant
      await expect(options.nth(0)).toHaveAttribute('aria-selected', 'true')
      await expect(options.nth(0)).toHaveAttribute('id', /\S/)
      const firstId = (await options.nth(0).getAttribute('id')) ?? ''
      await expect(field).toHaveAttribute('aria-activedescendant', firstId)
      await expect(field).toBeFocused()

      // WHEN: the reader presses down, then up
      await field.press('ArrowDown')

      // THEN: the highlight moves to the second result, then back to the first
      await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true')
      await expect(options.nth(0)).toHaveAttribute('aria-selected', 'false')
      await expect(options.nth(1)).toHaveAttribute('id', /\S/)
      await expect(options.nth(1)).not.toHaveAttribute('id', firstId)
      const secondId = (await options.nth(1).getAttribute('id')) ?? ''
      await expect(field).toHaveAttribute('aria-activedescendant', secondId)
      await field.press('ArrowUp')
      await expect(options.nth(0)).toHaveAttribute('aria-selected', 'true')
      await expect(field).toHaveAttribute('aria-activedescendant', firstId)

      // WHEN: the reader presses Escape
      await field.press('Escape')

      // THEN: the panel closes and the focus stays in the field
      await expect(search.locator('[role="listbox"]')).toHaveCount(0)
      await expect(field).toHaveAttribute('aria-expanded', 'false')
      await expect(field).toBeFocused()

      // WHEN: the reader searches again, moves to the second result and presses Enter
      await field.fill('endpoints')
      await field.fill('endpoint')
      await expect(options.nth(1)).toBeVisible()
      await field.press('ArrowDown')
      await field.press('ArrowDown')
      await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true')
      await expect(options.nth(1).locator('a')).toHaveAttribute('href', /^\//)
      const target = (await options.nth(1).locator('a').getAttribute('href')) ?? ''
      await field.press('Enter')

      // THEN: the highlighted result opens, not the first one
      await expect.poll(() => new URL(page.url()).pathname).toBe(target)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-198: a polite status announces how many results the panel lists, in the page language',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the French docs page with its sidebar search
      await startServerWithSchema(bilingualSlotApp())
      await page.goto(FRENCH_ARTICLE)
      await waitForIslandReady(page, SIDEBAR_SEARCH)
      const search = page.locator(SIDEBAR_SEARCH)
      const field = search.locator('input[type="search"]')
      const status = search.getByRole('status')

      // WHEN: the reader types a word two articles of the collection hold
      await field.fill('endpoint')

      // THEN: the status, which a screen reader reads without moving the
      // focus, says how many results are listed, in French
      await expect(status).toHaveText('2 résultats')
      await expect(search.locator('[role="option"]')).toHaveCount(2)

      // WHEN: the reader types a word one article holds
      await field.fill('payload')

      // THEN: the status follows the new count, in the singular
      await expect(status).toHaveText('1 résultat')
    }
  )

  test(
    'APP-PAGES-MARKDOWN-199: the sidebar search lists only its own collection’s articles, not another collection’s nor a plain page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an English and a French collection, each with its sidebar
      // search, and a plain page; all three hold the word « collection »
      await startServerWithSchema(twoCollectionsApp())
      await page.goto('/fr/docs/overview')
      await waitForIslandReady(page, SIDEBAR_SEARCH)
      const search = page.locator(SIDEBAR_SEARCH)

      // WHEN: the reader searches the French sidebar for « collection »
      await search.locator('input[type="search"]').fill('collection')

      // THEN: only the two French articles are listed — neither English
      // article, nor the home page
      const options = search.locator('[role="option"]')
      await expect(options).toHaveCount(2)
      await expect(options.nth(0)).toContainText('Aperçu Localisé FR')
      await expect(options.nth(1)).toContainText('Installation Localisée FR')
      const targets = await options
        .locator('a')
        .evaluateAll((links) => links.map((link) => link.getAttribute('href')))
      expect(targets).toEqual(['/fr/docs/overview', '/fr/docs/install'])
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-MARKDOWN-COLLECTION-NAV-TABS-REGRESSION: an app declares its own docs IA in config — filtering, announcement, order, fallback, breadcrumb, collapsed groups, opt-out, and validation',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, request }) => {
      // Spawned and traced, so it boots before the in-process boots below can
      // leave their environment behind for it.
      await test.step('APP-PAGES-MARKDOWN-193: the sidebar search builds its article index once, not on every query', async () => {
        const collector = await createTelemetryCollector()
        try {
          await startServerWithSchema(
            docsSlotApp('docs-tabs-regression-search-index-once', { search: 'sidebar' }),
            { mode: 'spawn', env: tracedEnv(collector.url) }
          )
          for (const query of ['zzqx', 'zzqx']) {
            expect(await (await request.get(`/api/search/pages?q=${query}`)).json()).toEqual([])
          }
          const found = await request.get('/api/search/pages?q=payload')
          expect(JSON.stringify(await found.json())).toContain('Schema Reference')
          await expect
            .poll(() => spansNamed(collector, 'pages.search-readable-pages').length, {
              timeout: 15_000,
            })
            .toBe(3)
          expect(spansNamed(collector, 'pages.build-search-index')).toHaveLength(1)
        } finally {
          await collector.close()
        }
      })

      // GIVEN: a docs collection declaring a two-tab IA whose section slugs the
      // engine cannot know (proving the config drives this)
      await startServerWithSchema({
        name: 'docs-tabs-regression',
        pages: [docsTabsPage(docsTabs)],
      })

      await test.step('APP-PAGES-MARKDOWN-133: tabs filter the sidebar to the active tab’s sections', async () => {
        await page.goto('/docs-tabs/endpoints-overview')
        await expect(page.locator(`${sidebar} [data-nav-group="endpoints"]`)).toBeVisible()
        await expect(page.locator(`${sidebar} [data-nav-group="schemas"]`)).toBeVisible()
        await expect(page.locator(`${sidebar} [data-nav-group="basics"]`)).toHaveCount(0)
        await expect(page.locator(`${sidebar} [data-nav-group="recipes"]`)).toHaveCount(0)
      })

      await test.step('APP-PAGES-MARKDOWN-135: the declared sections order drives group order within the tab', async () => {
        await expect(page.locator(`${sidebar} [data-nav-group]`).first()).toHaveAttribute(
          'data-nav-group',
          'schemas'
        )
      })

      await test.step('APP-PAGES-MARKDOWN-134: the active tab is announced as data-docs-active-zone', async () => {
        await expect(page.locator(sidebar)).toHaveAttribute('data-docs-active-zone', 'reference')
        await page.goto('/docs-tabs/deploy-recipe')
        await expect(page.locator(sidebar)).toHaveAttribute('data-docs-active-zone', 'handbook')
      })

      await test.step('APP-PAGES-MARKDOWN-136: a section claimed by no tab falls back to the first tab', async () => {
        await page.goto('/docs-tabs/glossary')
        await expect(page.locator(sidebar)).toHaveAttribute('data-docs-active-zone', 'handbook')
        await expect(page.locator(`${sidebar} [data-nav-group="appendix"]`)).toBeVisible()
      })

      await test.step('APP-PAGES-MARKDOWN-137: the breadcrumb roots at the active tab’s label and href', async () => {
        await page.goto('/docs-tabs/schema-reference')
        const crumbNav = page
          .locator('[data-component="docs-article-header"]')
          .getByRole('navigation', { name: /breadcrumb/i })
        await expect(crumbNav.getByRole('link', { name: 'Reference' })).toHaveAttribute(
          'href',
          '/reference'
        )
      })

      await test.step('APP-PAGES-MARKDOWN-184: collapsed groups keep the tab filter, each section a disclosure', async () => {
        await startServerWithSchema({
          name: 'docs-tabs-regression-collapsed',
          pages: [docsTabsPage(docsTabs, true)],
        })
        await page.goto('/docs-tabs/endpoints-overview')
        await expect(page.locator(sidebar)).toHaveAttribute('data-docs-active-zone', 'reference')
        await expect(page.locator(`${sidebar} [data-nav-group="basics"]`)).toHaveCount(0)
        await expect(page.locator(`${sidebar} [data-nav-group="appendix"]`)).toHaveCount(0)
        const schemas = page.locator(`${sidebar} [data-nav-group="schemas"]`)
        await expect(
          page
            .locator(`${sidebar} [data-nav-group="endpoints"]`)
            .getByRole('link', { name: 'Endpoints Overview' })
        ).toBeVisible()
        await expect(schemas.getByRole('link', { name: 'Schema Reference' })).toBeHidden()
        await schemas.getByText('Schemas', { exact: true }).click()
        await expect(schemas.getByRole('link', { name: 'Schema Reference' })).toBeVisible()
      })

      await test.step('APP-PAGES-MARKDOWN-185: with collapsed groups previous and next still walk the tabs’ order', async () => {
        await page.goto('/docs-tabs/schema-reference')
        const prevNext = page.locator('[data-component="docs-prev-next"]')
        await expect(prevNext.locator('a[rel="prev"]')).toHaveAttribute(
          'href',
          '/docs-tabs/glossary'
        )
        await expect(prevNext.locator('a[rel="next"]')).toHaveAttribute(
          'href',
          '/docs-tabs/endpoints-overview'
        )
      })

      await test.step('APP-PAGES-MARKDOWN-186: with tabsPlacement sidebar the sidebar lists every zone, the active one marked and expanded', async () => {
        await startServerWithSchema(
          docsSlotApp('docs-tabs-regression-sidebar-zones', {
            tabs: docsTabs,
            tabsPlacement: 'sidebar',
          })
        )
        await page.goto('/docs-tabs/endpoints-overview')
        await expect(page.locator(ZONES)).toHaveAttribute('data-slot', 'sidebar-menu')
        await expect(page.locator(`${ZONES} [data-docs-zone]`)).toHaveCount(2)
        const handbookLink = page
          .locator(zoneItem('handbook'))
          .getByRole('link', { name: 'Handbook' })
        const referenceLink = page
          .locator(zoneItem('reference'))
          .getByRole('link', { name: 'Reference', exact: true })
        await expect(handbookLink).toHaveAttribute('href', '/docs-tabs/quickstart')
        await expect(referenceLink).toHaveAttribute('href', '/reference')
        await expect(page.locator(sidebar).getByRole('link').first()).toHaveText('Handbook')
        await expect(referenceLink).toHaveAttribute('aria-current', 'true')
        await expect(referenceLink).toHaveAttribute('data-active', '')
        await expect(handbookLink).not.toHaveAttribute('aria-current', /.*/)
        await expect(page.locator(`${zoneItem('reference')} [data-nav-group]`)).toHaveCount(2)
        await expect(page.locator(`${zoneItem('handbook')} [data-nav-group]`)).toHaveCount(0)
        await expect(
          page.locator(zoneItem('reference')).getByRole('link', { name: 'Endpoints Overview' })
        ).toHaveAttribute('aria-current', 'page')
        await expect(page.locator(sidebar)).toHaveAttribute('data-docs-active-zone', 'reference')
      })

      await test.step('APP-PAGES-MARKDOWN-187: with tabsPlacement header, or none, the sidebar draws no zone list', async () => {
        await startServerWithSchema(
          docsSlotApp('docs-tabs-regression-header-zones', {
            tabs: docsTabs,
            tabsPlacement: 'header',
          })
        )
        await page.goto('/docs-tabs/endpoints-overview')
        await expect(page.locator(ZONES)).toHaveCount(0)
        await expect(page.locator(sidebar).getByRole('link').first()).toHaveText('Schema Reference')
        await expect(page.locator(sidebar)).toHaveAttribute('data-docs-active-zone', 'reference')
        await startServerWithSchema(
          docsSlotApp('docs-tabs-regression-default-zones', { tabs: docsTabs })
        )
        await page.goto('/docs-tabs/endpoints-overview')
        await expect(page.locator(ZONES)).toHaveCount(0)
      })

      await test.step('APP-PAGES-MARKDOWN-188: with search sidebar the docs search heads the sidebar and finds the articles', async () => {
        await startServerWithSchema(
          docsSlotApp('docs-tabs-regression-sidebar-search', { search: 'sidebar' })
        )
        await page.goto('/docs-tabs/quickstart')
        const search = page.locator(SIDEBAR_SEARCH)
        await expect(search).toHaveCount(1)
        await expect(page.locator('[data-island="search-input"]')).toHaveCount(1)
        const field = search.locator('input[type="search"]')
        await expect(field).toHaveAttribute('placeholder', 'Search the docs')
        await waitForIslandReady(page, SIDEBAR_SEARCH)
        await field.fill('payload')
        await expect(search.locator('[role="option"]').first()).toContainText('Schema Reference')
      })

      await test.step('APP-PAGES-MARKDOWN-189: on a phone the zone list and the search are inside the drawer', async () => {
        await startServerWithSchema(
          docsSlotApp('docs-tabs-regression-sidebar-drawer', {
            tabs: docsTabs,
            tabsPlacement: 'sidebar',
            search: 'sidebar',
          })
        )
        const viewport = page.viewportSize()
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto('/docs-tabs/schema-reference')
        await expect(page.getByRole('link', { name: 'Handbook' })).toHaveCount(0)
        await expect(page.locator('input[type="search"]')).toBeHidden()
        await page.getByRole('button', { name: 'Menu', exact: true }).click()
        const dialog = page.getByRole('dialog')
        await expect(dialog.locator('input[type="search"]')).toBeVisible()
        await expect(dialog.getByRole('link', { name: 'Handbook' })).toBeVisible()
        await expect(dialog.getByRole('link', { name: 'Reference', exact: true })).toHaveAttribute(
          'aria-current',
          'true'
        )
        await expect(dialog.getByRole('link', { name: 'Endpoints Overview' })).toBeVisible()
        if (viewport) await page.setViewportSize(viewport)
      })

      await test.step('APP-PAGES-MARKDOWN-190: the zone labels and the search placeholder follow the request language', async () => {
        await startServerWithSchema(bilingualSlotApp())
        await page.goto('/fr/onglets/schema-reference')
        await expect(page.locator(zoneItem('reference')).getByRole('link').first()).toHaveText(
          'Référence'
        )
        await expect(page.locator(`${SIDEBAR_SEARCH} input[type="search"]`)).toHaveAttribute(
          'placeholder',
          'Rechercher'
        )
        await page.goto('/en/docs-tabs/schema-reference')
        await expect(page.locator(zoneItem('reference')).getByRole('link').first()).toHaveText(
          'Reference'
        )
        await expect(page.locator(`${SIDEBAR_SEARCH} input[type="search"]`)).toHaveAttribute(
          'placeholder',
          'Search the docs'
        )
      })

      await test.step('APP-PAGES-MARKDOWN-194: while the reader types, the sidebar search keeps at most one query pending', async () => {
        await page.route(PAGE_SEARCH_ROUTE, async (route) => {
          await new Promise((resolve) => setTimeout(resolve, 600))
          await route.continue().catch(() => undefined)
        })
        const pending = new Set<Request>()
        let mostPending = 0
        page.on('request', (sent) => {
          if (!isPageSearch(sent)) return
          pending.add(sent)
          mostPending = Math.max(mostPending, pending.size)
        })
        page.on('requestfinished', (settled) => pending.delete(settled))
        page.on('requestfailed', (settled) => pending.delete(settled))
        await page.goto('/en/docs-tabs/quickstart')
        await waitForIslandReady(page, SIDEBAR_SEARCH)
        const search = page.locator(SIDEBAR_SEARCH)
        await search.locator('input[type="search"]').pressSequentially('endpoint', { delay: 250 })
        await expect(search.locator('[role="option"]').first()).toContainText('Endpoints Overview')
        expect(mostPending).toBe(1)
        await page.unroute(PAGE_SEARCH_ROUTE)
      })

      await test.step('APP-PAGES-MARKDOWN-195: a query that matches nothing opens the panel and says so, in the page language', async () => {
        await page.goto(FRENCH_ARTICLE)
        await waitForIslandReady(page, SIDEBAR_SEARCH)
        const search = page.locator(SIDEBAR_SEARCH)
        const field = search.locator('input[type="search"]')
        await field.fill('zzqx')
        await expect(search.getByText('Aucun résultat pour « zzqx »')).toBeVisible()
        await expect(field).toHaveAttribute('aria-expanded', 'true')
        await expect(search.locator('[role="option"]')).toHaveCount(0)
      })

      await test.step('APP-PAGES-MARKDOWN-196: a pending query says it is searching and keeps the previous results', async () => {
        const answers = await controlSearchAnswers(page)
        await page.goto(FRENCH_ARTICLE)
        await waitForIslandReady(page, SIDEBAR_SEARCH)
        const search = page.locator(SIDEBAR_SEARCH)
        const field = search.locator('input[type="search"]')
        await field.fill('payload')
        await expect(search.locator('[role="option"]').first()).toContainText('Schema Reference')
        answers.hold()
        await field.press('End')
        await field.pressSequentially('s')
        await expect.poll(answers.heldCount).toBeGreaterThan(0)
        await expect(search.getByText('Recherche en cours…')).toBeVisible()
        await expect(search.locator('[role="option"]').first()).toContainText('Schema Reference')
        answers.releaseAll()
        await expect(search.getByText('Aucun résultat pour « payloads »')).toBeVisible()
        await expect(search.getByText('Recherche en cours…')).toHaveCount(0)
        await page.unroute(PAGE_SEARCH_ROUTE)
      })

      await test.step('APP-PAGES-MARKDOWN-197: the arrow keys move a highlighted result, Enter opens it and Escape closes the panel', async () => {
        await page.goto(FRENCH_ARTICLE)
        await waitForIslandReady(page, SIDEBAR_SEARCH)
        const search = page.locator(SIDEBAR_SEARCH)
        const field = search.locator('input[type="search"]')
        const options = search.locator('[role="option"]')
        await field.fill('endpoint')
        await expect(options.nth(1)).toBeVisible()
        await field.press('ArrowDown')
        await expect(options.nth(0)).toHaveAttribute('aria-selected', 'true')
        const firstId = (await options.nth(0).getAttribute('id')) ?? ''
        await expect(field).toHaveAttribute('aria-activedescendant', firstId)
        await field.press('ArrowDown')
        await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true')
        await field.press('ArrowUp')
        await expect(field).toHaveAttribute('aria-activedescendant', firstId)
        await field.press('Escape')
        await expect(search.locator('[role="listbox"]')).toHaveCount(0)
        await expect(field).toHaveAttribute('aria-expanded', 'false')
        await expect(field).toBeFocused()
        await field.fill('endpoints')
        await field.fill('endpoint')
        await expect(options.nth(1)).toBeVisible()
        await field.press('ArrowDown')
        await field.press('ArrowDown')
        await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true')
        const target = (await options.nth(1).locator('a').getAttribute('href')) ?? ''
        await field.press('Enter')
        await expect.poll(() => new URL(page.url()).pathname).toBe(target)
      })

      await test.step('APP-PAGES-MARKDOWN-198: a polite status announces how many results the panel lists, in the page language', async () => {
        await page.goto(FRENCH_ARTICLE)
        await waitForIslandReady(page, SIDEBAR_SEARCH)
        const search = page.locator(SIDEBAR_SEARCH)
        const field = search.locator('input[type="search"]')
        await field.fill('endpoint')
        await expect(search.getByRole('status')).toHaveText('2 résultats')
        await field.fill('payload')
        await expect(search.getByRole('status')).toHaveText('1 résultat')
      })

      await test.step('APP-PAGES-MARKDOWN-199: the sidebar search lists only its own collection’s articles', async () => {
        await startServerWithSchema(twoCollectionsApp())
        await page.goto('/fr/docs/overview')
        await waitForIslandReady(page, SIDEBAR_SEARCH)
        const search = page.locator(SIDEBAR_SEARCH)
        await search.locator('input[type="search"]').fill('collection')
        const options = search.locator('[role="option"]')
        await expect(options).toHaveCount(2)
        const targets = await options
          .locator('a')
          .evaluateAll((links) => links.map((link) => link.getAttribute('href')))
        expect(targets).toEqual(['/fr/docs/overview', '/fr/docs/install'])
      })

      await test.step('APP-PAGES-MARKDOWN-191: zones in the sidebar compose with collapsed groups and previous / next', async () => {
        await startServerWithSchema(
          docsSlotApp('docs-tabs-regression-sidebar-collapsed', {
            tabs: docsTabs,
            tabsPlacement: 'sidebar',
            collapsed: true,
          })
        )
        await page.goto('/docs-tabs/schema-reference')
        const endpoints = page.locator(`${zoneItem('reference')} [data-nav-group="endpoints"]`)
        await expect(
          page
            .locator(`${zoneItem('reference')} [data-nav-group="schemas"]`)
            .getByRole('link', { name: 'Schema Reference' })
        ).toBeVisible()
        await expect(endpoints.getByRole('link', { name: 'Endpoints Overview' })).toBeHidden()
        await expect(page.locator(`${zoneItem('handbook')} [data-nav-group]`)).toHaveCount(0)
        const prevNext = page.locator('[data-component="docs-prev-next"]')
        await expect(prevNext.locator('a[rel="prev"]')).toHaveAttribute(
          'href',
          '/docs-tabs/glossary'
        )
        await expect(prevNext.locator('a[rel="next"]')).toHaveAttribute(
          'href',
          '/docs-tabs/endpoints-overview'
        )
        await endpoints.getByText('Endpoints', { exact: true }).click()
        await expect(endpoints.getByRole('link', { name: 'Endpoints Overview' })).toBeVisible()
      })

      await test.step('APP-PAGES-MARKDOWN-192: tabsPlacement sidebar without nav.tabs is refused at load', async () => {
        await expect(
          startServerWithSchema(
            docsSlotApp('docs-tabs-regression-placement-without-tabs', {
              tabsPlacement: 'sidebar',
            })
          )
        ).rejects.toThrow(/tabsPlacement "sidebar" needs nav\.tabs/)
      })

      await test.step('APP-PAGES-MARKDOWN-138: omitting nav.tabs preserves the untabbed flat sidebar', async () => {
        await startServerWithSchema({
          name: 'docs-tabs-regression-optout',
          pages: [docsTabsPage()],
        })
        await page.goto('/docs-tabs/endpoints-overview')
        await expect(page.locator(`${sidebar} [data-nav-group="basics"]`)).toBeVisible()
        await expect(page.locator(`${sidebar} [data-nav-group="appendix"]`)).toBeVisible()
        await expect(page.locator(sidebar)).not.toHaveAttribute('data-docs-active-zone', /.*/)
      })

      await test.step('APP-PAGES-MARKDOWN-139 / APP-PAGES-MARKDOWN-140: an incoherent IA is rejected at decode time', async () => {
        await expect(
          startServerWithSchema({
            name: 'docs-tabs-regression-dup-id',
            pages: [
              docsTabsPage([
                { id: 'handbook', label: 'Handbook', sections: ['basics'] },
                { id: 'handbook', label: 'Handbook Again', sections: ['recipes'] },
              ]),
            ],
          })
        ).rejects.toThrow(/duplicate nav tab id "handbook"/)

        await expect(
          startServerWithSchema({
            name: 'docs-tabs-regression-dup-section',
            pages: [
              docsTabsPage([
                { id: 'handbook', label: 'Handbook', sections: ['basics'] },
                { id: 'reference', label: 'Reference', sections: ['basics'] },
              ]),
            ],
          })
        ).rejects.toThrow(/section "basics" is claimed by more than one nav tab/)
      })
    }
  )
})
