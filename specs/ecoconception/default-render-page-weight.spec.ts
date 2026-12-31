/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the DEFAULT-render page-weight budget.
 *
 * **Source story**: docs/user-stories/as-business-admin/ecoconception/default-render-page-weight.md
 * **Pattern**: docs/architecture/patterns/ecoconception.md
 * **Decision**: docs/architecture/decisions/023-performance-first-default-ecoconception-opt-in.md
 *
 * WHY THIS EXISTS
 * ---------------
 * `ADMIN-ECO-LOW-DATA-MODE-005` budgets the LOW-DATA variant, which is off by default
 * (`ECO_LOW_DATA_DEFAULT=off`, ADR 023). This file budgets the DEFAULT render: what every visitor
 * to every Sovrium app downloads.
 *
 * WHY A SPEC AND NOT A DRIFT CHECK
 * --------------------------------
 * Two build-artifact byte budgets exist: `Island Payload Budget` (the eager static-import closure
 * behind `island-entry.js`) and `Performance Budget Drift` (the island chunk corpus, the universal
 * client payload and cross-chunk duplication). Neither can see the number this file asserts.
 *
 * The figures differ in build too: `Island Payload Budget` builds MINIFIED with
 * `NODE_ENV=production` (as the shipped binary does), while the E2E server builds from source,
 * unminified and against React's development build. They are two builds of one closure.
 *
 * The eager-closure walk answers *"what does `island-entry.js` statically pull?"*. The browser
 * answers *"what does a visitor to this page actually download?"*, and those stay different
 * questions: the walk cannot see a runtime that fetches beyond its closure, nor a build served with
 * different flags than the one it measured. `check-performance-budget.ts` makes the adjacent
 * argument for reusing the real builder rather than re-deriving the bundler config — "a guard that
 * re-implements the bundler config measures an artifact that is not the one that ships". One step
 * further: an artifact measured on disk, in a build nobody serves, is not the payload measured on
 * the wire.
 *
 * So this needs a running server and a real browser resolving a real module
 * graph, which is a spec by definition.
 *
 * WHAT IS MEASURED — STATE THE BASIS OR THE NUMBER IS UNINTERPRETABLE
 * ------------------------------------------------------------------
 * {@link weighPageLoad} sums the **decoded response-body bytes** of the HTML
 * document plus **every sub-resource whose response arrived up to and including
 * the `load` event**. That basis, and why decoded rather than on-wire, is
 * documented once in `./_page-weight.ts` and imported by BOTH byte budgets —
 * this file and `ADMIN-ECO-LOW-DATA-MODE-005` — so the two numbers stay
 * comparable instead of each spec holding a private copy of the method.
 *
 * `ADMIN-ECO-PAGE-WEIGHT-002` reaches further: up to the later of `load` and
 * its island's mount (the shared weigher's `untilMounted` option, DEC-1269), so
 * it counts the bytes a visitor downloads before the island works rather than
 * the share of them that happens to land before `load`.
 *
 * Two further choices are specific to this file:
 *
 * - **A spec-owned config, not a business app.** A business app's weight moves with its content;
 *   the reasoning is in the user story under "Why not a business app".
 *
 * - **Two regimes, not one.** An island-free page and a one-island page differ several times over.
 *   A single ceiling covering both would have to sit above the larger, and would then pass a large
 *   regression on the smaller. For the config in {@link ONE_ISLAND_APP} `load` and `networkidle`
 *   happen to be identical (nothing arrives after `load`); the distinction the shared weigher draws
 *   is kept anyway so the number does not quietly change meaning when it stops being identical.
 *
 * THE CEILINGS DOCUMENT A NUMBER; THEY DO NOT ENDORSE IT
 * -----------------------------------------------------
 * {@link ONE_ISLAND_BUDGET_BYTES} should keep coming DOWN rather than be treated as the licensed
 * weight. A ratchet against further growth is what a budget can honestly provide; it is not a claim
 * that the current value is healthy.
 *
 * When the page gets lighter, the ceiling comes down in the same change: a budget left at the old
 * number converts a win into headroom.
 *
 * WHAT FAILS WHEN THERE IS NOTHING TO MEASURE
 * -------------------------------------------
 * `expect(totalBytes).toBeLessThan(CEILING)` is satisfied by zero. A listener
 * that never attaches, a `body()` that always throws, or a page that 404s all
 * produce a passing budget over an empty measurement. Every assertion below is
 * therefore paired with positive controls that fail in exactly those cases:
 * the document body must be non-trivial, a stylesheet must have been counted,
 * and the page's own content must be visible in the DOM.
 *
 * `ADMIN-ECO-PAGE-WEIGHT-002` additionally floors the island-chunk COUNT at 1
 * rather than flooring island BYTES. That distinction is the rule
 * `check-stale-red-claims.ts` states as NEVER FLOOR A POPULATION THAT SHRINKS
 * WHEN THE CHECK SUCCEEDS: if the bundle is split better, island bytes legitimately collapse and a
 * byte floor would fail the improvement. The COUNT does not move — a hydrating island must fetch at
 * least one chunk however well the bundle is split — so it catches a collapsed measurement without
 * punishing an improvement.
 */

import { test, expect } from '@/specs/fixtures'
import { weighPageLoad, type PageLoadWeight } from './_page-weight'
import type { APIRequestContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * Compile fresh: the fixture hands every server the suite's pre-compiled
 * default stylesheet through `SOVRIUM_CSS_FILE`, and that file is the generic
 * corpus — every recipe the binary ships, by contract, so the test fleet can
 * share one file. Emptying the variable (spread last) makes the server compile
 * the stylesheet from the component types this app declares, which is what a
 * deployment serves. Every byte budget in this file boots with it; a budget
 * measured against the generic file cannot see the narrowing it exists to hold.
 * `SOVRIUM_TAILWIND_CACHE` off makes it a compile in fact, not a read of the
 * run-shared compile cache, whose entry for this app may have been written by
 * any earlier boot.
 */
const FRESH_CSS = { env: { SOVRIUM_CSS_FILE: '', SOVRIUM_TAILWIND_CACHE: 'off' } } as const

/**
 * Ceiling for the island-free default render, in bytes.
 *
 * Compiled fresh, the page weighs **307,432 bytes** over 4 responses: the
 * document, the stylesheet at 261,166, the sans face at 29,400
 * (`geist-<hash>.woff2`) and `scroll-animation.js`. Zero island chunks. The
 * ceiling sits ~2% above.
 *
 * This regime is ~85% one CSS file. A regression here almost certainly means
 * the CSS compiler started emitting more than this page's component types need.
 */
const ISLAND_FREE_BUDGET_BYTES = 313_500

/**
 * Ceiling for the STYLESHEET ALONE on the island-free render, in bytes.
 *
 * The compiler's candidate list is the core set plus the recipes of the
 * component types the app declares (and the classes it authors), so a page of
 * text does not pay for every recipe the binary ships. The core set carries the
 * component types of the pages the engine draws itself (the default home, the
 * not-found page, the error page). Compiled fresh (`SOVRIUM_CSS_FILE` emptied,
 * so the suite's generic pre-compiled file is not what is weighed), the page
 * reads **261,166 bytes**; the ceiling sits ~2% above.
 *
 * Every byte budget boots with {@link FRESH_CSS}, the low-data one
 * (`LOW_DATA_BUDGET_BYTES`, `low-data-mode.spec.ts`) included, so each weighs
 * the stylesheet a deployment compiles.
 */
const STYLESHEET_ALONE_BUDGET_BYTES = 266_500

/**
 * Ceiling for a default render that mounts ONE interactive island.
 *
 * The island is `tabs` — chosen precisely because it is trivial. A tab strip has
 * no editor, no chart library, no calendar; whatever it costs is close to the
 * floor for "this page is interactive at all". The cost is mostly in crossing
 * the island boundary, not in which island crosses it.
 *
 * The E2E server builds unminified and against React's DEVELOPMENT build, which
 * a real deployment does not, so this figure is larger than the production
 * closure `Island Payload Budget` reads. They are two builds of one closure, and
 * this file budgets the one its browser is handed.
 *
 * Weighed up to the later of `load` and the `tabs` island's mount ({@link
 * ONE_ISLAND_WEIGHING}, DEC-1269 point 5), not up to `load` alone. Weighing to
 * `load` measures when bytes arrive as much as how many, and never counts the
 * chunks still in flight at `load`, which a visitor downloads before the tab
 * strip works. Compiled fresh, the page weighs
 * **1,652,108 bytes** over 53 responses — the document at 20,128, the stylesheet
 * at 163,166 and 48 `island-client-*` chunks. The ceiling sits ~2% above.
 */
const ONE_ISLAND_BUDGET_BYTES = 1_685_000

/**
 * How far `-002` weighs: up to the later of `load` and the `tabs` island's
 * mount (DEC-1269 point 5), so the ceiling counts the bytes a visitor downloads
 * before the tab strip works, whenever they arrive.
 */
const ONE_ISLAND_WEIGHING = { untilMounted: ['tabs'] } as const

/** Copy rendered by both app configs, used as the DOM control on both regimes. */
const PAGE_MARKER_TEXT = 'Weight probe page'

/**
 * Shared page shell. Both regimes render the same document, the same meta and
 * the same `text` component; the ONLY difference is whether an island is
 * mounted beside it. Holding the shell fixed is what makes the delta between
 * the two ceilings attributable to the island rather than to page chrome.
 */
const pageShell = (components: readonly unknown[]) =>
  ({
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'weight-probe',
        path: '/',
        meta: { lang: 'en-US', title: 'Weight probe', description: 'Weight probe' },
        components,
      },
    ],
  }) as const

/** Regime A — server-rendered text only. No island mounts, no chunk is fetched. */
const ISLAND_FREE_APP = pageShell([{ type: 'text', content: PAGE_MARKER_TEXT }])

/** Regime B — the same shell plus the lightest interactive island in the catalogue. */
const ONE_ISLAND_APP = pageShell([
  { type: 'text', content: PAGE_MARKER_TEXT },
  {
    type: 'tabs',
    tabsOrientation: 'horizontal',
    defaultTab: 'first',
    panels: [
      { id: 'first', label: 'First', body: 'First panel body' },
      { id: 'second', label: 'Second', body: 'Second panel body' },
    ],
  },
])

/**
 * Regime C — the same shell plus the two islands of a marketing page's header:
 * a `navigation-menu` and a `dropdown-menu`.
 */
const TWO_ISLAND_APP = pageShell([
  { type: 'text', content: PAGE_MARKER_TEXT },
  {
    type: 'navigation-menu',
    navItems: [
      { label: 'Docs', href: '/docs' },
      { label: 'Pricing', href: '/pricing' },
    ],
  },
  {
    type: 'dropdown-menu',
    triggerLabel: 'Get started',
    menuItems: [
      { label: 'Start free trial', action: { type: 'navigate', path: '/signup' } },
      { label: 'Book a demo', action: { type: 'navigate', path: '/demo' } },
    ],
  },
])

/*
 * `-007` holds no request count (DEC-1270). The count is held where it can
 * only go down: the per-island chunk counts `Island Payload Budget` freezes.
 * The waterfall those requests form is `-008`'s.
 */

/**
 * TARGET for `-007`: the stylesheet a page mounting two islands is served.
 *
 * The target is what the page uses plus headroom for the classes its islands draw after hydration.
 * Compiled fresh, the page is served **155,283 B**, about 3% under it.
 *
 * The stylesheet is compiled at run time from the same source CSS in the source and the production
 * build, so the target holds for both.
 */
const TWO_ISLAND_STYLESHEET_TARGET_BYTES = 160_000

/** The island module chunk names the two islands of {@link TWO_ISLAND_APP} load as. */
const TWO_ISLAND_CHUNK_NAMES = /\/(?:nav-menu-island|menu-island)-[a-z0-9]+\.js$/

/**
 * The default sans face, served as its own content-hashed file. Matched on the
 * name and the `.woff2` suffix, never on the hash, which changes whenever the
 * face is re-subset.
 */
const SANS_FONT_URL = /\/assets\/fonts\/geist-[0-9a-f]+\.woff2(?:$|\?)/

/** Any request for the mono face, which an island-free text page never draws with. */
const MONO_FONT_PATH = '/assets/fonts/geist-mono'

/** The family name the default sans `@font-face` declares. */
const SANS_FONT_FAMILY = 'Geist Variable'

/**
 * Weigh the page exactly as {@link weighPageLoad} does, and additionally record
 * every response URL seen up to `load`. Recorded during the SAME load as the
 * weighing, because a second navigation would be served from the browser cache
 * and could fire no response event for the font at all.
 */
async function weighAndRecordUrls(
  page: Page,
  path: string
): Promise<{ readonly weight: PageLoadWeight; readonly urls: readonly string[] }> {
  const urls: string[] = []
  const onResponse = (response: { url: () => string }) => {
    urls.push(response.url())
  }
  page.on('response', onResponse)
  const weight = await weighPageLoad(page, path)
  page.off('response', onResponse)
  return { weight, urls }
}

/** ADMIN-ECO-PAGE-WEIGHT-003: the sans face is fetched as a file, the mono face is not fetched. */
function expectSansFetchedAndMonoNot(urls: readonly string[]): void {
  expect(urls.filter((url) => SANS_FONT_URL.test(url))).toHaveLength(1)
  expect(urls.filter((url) => url.includes(MONO_FONT_PATH))).toEqual([])
}

/** ADMIN-ECO-PAGE-WEIGHT-004: the preloaded sans URL answers as a long-lived immutable font. */
async function expectPreloadedSansCacheable(page: Page): Promise<void> {
  const preload = page.locator('link[rel="preload"][as="font"]')
  await expect(preload).toHaveCount(1)
  const href = await preload.getAttribute('href')
  expect(href).toMatch(SANS_FONT_URL)

  const response = await page.request.get(new URL(href!, page.url()).toString())
  expect(response.status()).toBe(200)
  const headers = response.headers()
  expect(headers['content-type']).toBe('font/woff2')
  expect(headers['cache-control']).toContain('immutable')
  expect(headers['cache-control']).toContain('max-age=31536000')
  // A non-trivial body: a 200 with an empty file would pass every header check.
  expect((await response.body()).length).toBeGreaterThan(1000)
}

/**
 * ADMIN-ECO-PAGE-WEIGHT-005: the face actually loads. `document.fonts.check`
 * alone is not enough — it also answers true for a family no `@font-face`
 * declares, since nothing needs loading — so the declared face must ALSO be
 * present in `document.fonts` with status `loaded`.
 */
async function expectSansFontLoaded(page: Page): Promise<void> {
  const state = await page.evaluate(async (family) => {
    await document.fonts.ready
    const faces = [...document.fonts].filter(
      (face) => face.family.replace(/^["']|["']$/g, '') === family
    )
    return {
      check: document.fonts.check(`16px '${family}'`),
      statuses: faces.map((face) => face.status),
    }
  }, SANS_FONT_FAMILY)
  expect(state.check).toBe(true)
  expect(state.statuses).toContain('loaded')
}

/** The `href` of every `<link rel="modulepreload">` in a server-rendered document's `<head>`. */
function modulePreloadHrefs(html: string): readonly string[] {
  const head = html.split(/<\/head>/i)[0] ?? ''
  return [...head.matchAll(/<link\b[^>]*>/gi)]
    .map((match) => match[0])
    .filter((tag) => /\brel=["']?modulepreload["']?/i.test(tag))
    .map((tag) => /\bhref=["']([^"']+)["']/i.exec(tag)?.[1])
    .filter((href): href is string => href !== undefined)
    .map((href) => new URL(href, 'http://origin.invalid').pathname)
}

/** Resolve a relative module specifier against the path of the module that names it. */
const resolveFrom = (from: string, specifier: string): string =>
  new URL(specifier, `http://origin.invalid${from}`).pathname

/**
 * The modules `entry` reaches through static `import`/`export … from` alone,
 * entry excluded: the eager closure a browser must fetch before evaluating the
 * entry. Read from each module's own source, as the payload gate reads the build.
 */
async function staticClosure(
  request: APIRequestContext,
  entry: string
): Promise<ReadonlySet<string>> {
  const seen = new Set<string>()
  const queue = [entry]
  while (queue.length > 0) {
    const path = queue.shift()!
    const source = await (await request.get(path)).text()
    for (const match of source.matchAll(
      /\b(?:import|export)\s*(?:[^'"();]*?\bfrom\s*)?["']([^"']+)["']/g
    )) {
      if (!match[1]?.startsWith('.')) continue
      const target = resolveFrom(path, match[1])
      if (target === entry || seen.has(target)) continue
      seen.add(target)
      queue.push(target)
    }
  }
  return seen
}

/** Both islands of {@link TWO_ISLAND_APP} have mounted. */
async function expectTwoIslandsMounted(page: Page): Promise<void> {
  await expect(
    page.locator('[data-island="navigation-menu"][data-island-mounted="true"]')
  ).toHaveCount(1)
  await expect(
    page.locator('[data-island="dropdown-menu"][data-island-mounted="true"]')
  ).toHaveCount(1)
}

/**
 * ADMIN-ECO-PAGE-WEIGHT-008, two-island half: the head's island preloads are
 * the entry's eager closure and the two rendered islands' own chunks, and
 * nothing else (DEC-1269 point 3 and its amendment); each answers 200. The
 * entry itself is left out: its own `<script type="module">` retries a stale
 * entry and then reloads the page, and a failed preload of the same file would
 * spend that first failure where the recovery cannot see it.
 */
async function expectNarrowedIslandPreloads(page: Page, html: string): Promise<void> {
  const islandPreloads = modulePreloadHrefs(html).filter((href) =>
    href.startsWith('/assets/islands/')
  )
  const fetched = await page.evaluate(() =>
    performance
      .getEntriesByType('resource')
      .map((entry) => new URL(entry.name).pathname)
      .filter((path) => path.startsWith('/assets/islands/') && path.endsWith('.js'))
  )

  // THE CONTROLS: the page rendered and dozens of island modules really were
  // fetched, so an empty preload list cannot pass for an empty page; the entry
  // is the document's own island script.
  await expect(page.getByText(PAGE_MARKER_TEXT)).toBeVisible()
  expect(fetched.length).toBeGreaterThan(10)
  const entries = [...html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/gi)]
    .map((match) => new URL(match[1] ?? '', 'http://origin.invalid').pathname)
    .filter((path) => path.startsWith('/assets/islands/'))
  expect(entries).toHaveLength(1)
  const entry = entries[0]!
  const islandChunks = fetched.filter((path) => TWO_ISLAND_CHUNK_NAMES.test(path))
  expect(islandChunks).toHaveLength(2)

  // THEN: the declared set is the entry's eager closure and the two chunks,
  // the entry itself excluded.
  const closure = await staticClosure(page.request, entry)
  expect(closure.size).toBeGreaterThan(0)
  const expected = [...new Set([...closure, ...islandChunks])].sort()
  expect([...islandPreloads].sort()).toEqual(expected)
  expect(islandPreloads).not.toContain(entry)

  // AND: every island preload answers 200.
  for (const href of islandPreloads) {
    expect((await page.request.get(href)).status(), href).toBe(200)
  }

  // AND: no preload names a chunk of an island type the page does not render.
  expect(
    islandPreloads.filter(
      (href) => /-island-[a-z0-9]+\.js$/.test(href) && !TWO_ISLAND_CHUNK_NAMES.test(href)
    )
  ).toEqual([])
}

/**
 * ADMIN-ECO-PAGE-WEIGHT-007: once both islands have mounted, the page has
 * loaded the chunks of the two islands it names and no other island's chunk,
 * and was served a stylesheet under {@link TWO_ISLAND_STYLESHEET_TARGET_BYTES}.
 */
async function expectTwoIslandChunksAndNarrowStylesheet(
  page: Page,
  weight: PageLoadWeight
): Promise<void> {
  // THE CONTROLS: the page rendered, one real stylesheet was counted, and the
  // dropdown answers a click, so the islands are working rather than absent.
  await expect(page.getByText(PAGE_MARKER_TEXT)).toBeVisible()
  expect(weight.stylesheetCount).toBe(1)
  expect(weight.stylesheetBytes).toBeGreaterThan(50_000)
  await page.getByRole('button', { name: 'Get started' }).click()
  await expect(page.getByRole('menuitem', { name: 'Book a demo' })).toBeVisible()

  // Every island module the document requested, read after both mounted, so
  // chunks that arrive after `load` are counted too.
  const islandModules = await page.evaluate(() =>
    performance
      .getEntriesByType('resource')
      .map((entry) => entry.name)
      .filter((name) => new URL(name).pathname.startsWith('/assets/islands/'))
  )
  const islandChunks = islandModules.filter((name) => /-island-[a-z0-9]+\.js$/.test(name))
  const measured =
    `${String(islandModules.length)} island module request(s), stylesheet ` +
    `${String(weight.stylesheetBytes)} B, island chunks ${JSON.stringify(islandChunks)}`

  // THEN: the page loads the chunks of the islands it names and no other
  // island's chunk.
  expect(islandChunks.length, measured).toBeGreaterThanOrEqual(2)
  expect(
    islandChunks.filter((name) => !TWO_ISLAND_CHUNK_NAMES.test(name)),
    measured
  ).toEqual([])

  // AND: the stylesheet carries what the page uses, not the whole kit.
  expect(weight.stylesheetBytes, measured).toBeLessThan(TWO_ISLAND_STYLESHEET_TARGET_BYTES)
}

/** ADMIN-ECO-PAGE-WEIGHT-008, island-free half: the document declares no island preload. */
function expectNoIslandPreloads(html: string): void {
  expect(html).toContain(PAGE_MARKER_TEXT)
  expect(modulePreloadHrefs(html).filter((href) => href.startsWith('/assets/islands/'))).toEqual([])
}

/*
 * ADMIN-ECO-PAGE-WEIGHT-009: a working screen rather than a probe. A sidebar
 * of 20 entries in three groups, six KPIs, a chart, a grid and a list of 25
 * over a 300-row table, answered to a visitor.
 *
 * The page is 105,861 decoded bytes and 12 `modulepreload` links (the island
 * entry's 9 eager modules and one chunk per island type drawn). The ceilings
 * sit a few percent above and only go down (DEC-1636).
 */
const DENSE_PAGE_DOCUMENT_CEILING_BYTES = 112_500
const DENSE_PAGE_MODULEPRELOAD_CEILING = 14
const DENSE_PAGE_MARKER = 'Pipeline today'
const DENSE_ROW_COUNT = 300

const denseNav = (group: string, count: number) =>
  Array.from({ length: count }, (_, i) => ({
    label: `${group} ${String(i + 1)}`,
    href: `/${group.toLowerCase().replace(/\s+/g, '-')}/${String(i + 1)}`,
  }))

const denseKpi = (
  label: string,
  kpiAggregate:
    { readonly function: 'count' } | { readonly function: 'sum'; readonly field: 'value' }
) => ({
  type: 'kpi' as const,
  label,
  dataSource: { table: 'deals' },
  kpiAggregate,
  kpiFormat: { type: 'number' as const },
})

const DENSE_APP = {
  name: 'pipeline-desk',
  tables: [
    {
      name: 'deals',
      permissions: { read: 'all' },
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'stage', type: 'single-line-text' },
        { name: 'value', type: 'decimal' },
      ],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'pipeline-today',
      path: '/',
      meta: { lang: 'en-US', title: 'Pipeline today', description: 'The pipeline at a glance' },
      components: [
        {
          type: 'sidebar',
          props: { id: 'app-sidebar' },
          groups: [
            { label: 'Today', items: denseNav('Today', 5) },
            { label: 'Clients', items: denseNav('Clients', 6) },
            { label: 'Back office', items: denseNav('Back office', 9) },
          ],
        },
        { type: 'text', element: 'h1', content: DENSE_PAGE_MARKER },
        denseKpi('Deals', { function: 'count' }),
        denseKpi('Pipeline value', { function: 'sum', field: 'value' }),
        denseKpi('Open deals', { function: 'count' }),
        denseKpi('Open value', { function: 'sum', field: 'value' }),
        denseKpi('Won deals', { function: 'count' }),
        denseKpi('Won value', { function: 'sum', field: 'value' }),
        {
          type: 'chart',
          dataSource: { table: 'deals' },
          chartType: 'bar',
          xAxis: { field: 'stage' },
          chartAggregate: { function: 'count', groupBy: 'stage' },
        },
        {
          type: 'table',
          dataSource: { table: 'deals' },
          columns: [
            { field: 'name', label: 'Deal' },
            { field: 'stage', label: 'Stage' },
            { field: 'value', label: 'Value' },
          ],
        },
        {
          type: 'list',
          dataSource: { table: 'deals', limit: 25 },
          listDisplay: { itemTemplate: { title: '$record.name', body: '$record.stage' } },
        },
      ],
    },
  ],
} as const

/** The body of a page that reads no record, so its tag holds between two reads (ADMIN-ECO-PAGE-WEIGHT-015). */
const PIPELINE_NOTES =
  'A deal moves from lead to won or lost once the client signs or declines. The board counts every open deal, sums its value, and lists the newest first.'

/** The GET webhook a wall dashboard pulls the pipeline's stage from (ADMIN-ECO-PAGE-WEIGHT-015). */
const PIPELINE_PULL_URL = '/api/automations/pipeline-pull/webhook'

/**
 * ADMIN-ECO-PAGE-WEIGHT-015: the pipeline screen plus a GET webhook whose
 * answer declares that it varies by language, so its revalidation is compared
 * on a `Vary` carrying both the route's own token and the engine's.
 */
const DENSE_APP_WITH_PULL = {
  ...DENSE_APP,
  pages: [
    ...DENSE_APP.pages,
    {
      id: '2',
      name: 'pipeline-notes',
      path: '/notes',
      meta: { lang: 'en-US', title: 'Pipeline notes', description: 'How the pipeline is read' },
      components: [
        { type: 'text', element: 'h1', content: 'Pipeline notes' },
        { type: 'text', content: PIPELINE_NOTES },
      ],
    },
  ],
  automations: [
    {
      name: 'pipeline-pull',
      trigger: { type: 'webhook', method: 'GET' },
      actions: [
        {
          name: 'answer',
          type: 'webhook',
          operator: 'response',
          props: {
            status: 200,
            headers: { Vary: 'Accept-Language' },
            body: { board: 'Pipeline today', stages: ['lead', 'won', 'lost'] },
          },
        },
      ],
    },
  ],
} as const

/** 300 deals across three stages, so every widget has real rows to draw. */
const SEED_DENSE_DEALS = `INSERT INTO deals (name, stage, value) VALUES ${Array.from(
  { length: DENSE_ROW_COUNT },
  (_, i) =>
    `('Deal ${String(i + 1)}', '${['lead', 'won', 'lost'][i % 3] ?? 'lead'}', ${String(((i % 10) + 1) * 100)})`
).join(', ')}`

/** ADMIN-ECO-PAGE-WEIGHT-009: the data-dense document holds both ceilings. */
async function expectDensePageWithinCeilings(page: Page): Promise<void> {
  const response = await page.request.get('/')
  const html = await response.text()
  const documentBytes = Buffer.byteLength(html)
  const preloads = modulePreloadHrefs(html).length
  const measured = `${String(documentBytes)} decoded bytes, ${String(preloads)} modulepreload link(s)`

  // THE CONTROLS: the page really drew its screen, with islands to preload.
  expect(response.status()).toBe(200)
  expect(html).toContain(DENSE_PAGE_MARKER)
  expect(html).toContain('Back office 9')
  expect(preloads, measured).toBeGreaterThan(0)

  // THEN: both ceilings hold.
  expect(documentBytes, measured).toBeLessThanOrEqual(DENSE_PAGE_DOCUMENT_CEILING_BYTES)
  expect(preloads, measured).toBeLessThanOrEqual(DENSE_PAGE_MODULEPRELOAD_CEILING)
}

/** The request headers of a client that accepts gzip, and of one that accepts no encoding. */
const ACCEPTS_GZIP = { 'Accept-Encoding': 'gzip' } as const
const ACCEPTS_NO_ENCODING = { 'Accept-Encoding': 'identity' } as const

/** The first `href`/`src` of the document matching `pattern`, as a path. */
function assetPath(html: string, pattern: RegExp): string {
  const match = pattern.exec(html)
  expect(match?.[1], `no asset matching ${String(pattern)} in the document`).toBeDefined()
  return new URL(match![1]!, 'http://origin.invalid').pathname
}

/** The tokens a `Vary` header names, lower-cased. */
const varyTokens = (vary: string | undefined): readonly string[] =>
  (vary ?? '')
    .split(',')
    .map((token) => token.trim().toLowerCase())
    .filter((token) => token !== '')

/**
 * ADMIN-ECO-PAGE-WEIGHT-010: `path` is answered gzip-encoded to a client that
 * accepts gzip, varies on `Accept-Encoding`, and (when `sameBytes`) decodes to
 * exactly what a client accepting no encoding receives unencoded. A page's
 * bytes differ per request (its nonce), so a page is compared on its marker.
 */
async function expectGzipEncoded(
  page: Page,
  path: string,
  options: { readonly sameBytes: boolean; readonly contains?: string }
): Promise<void> {
  const encoded = await page.request.get(path, { headers: ACCEPTS_GZIP })
  const plain = await page.request.get(path, { headers: ACCEPTS_NO_ENCODING })
  expect(encoded.status(), path).toBe(200)
  expect(plain.status(), path).toBe(200)
  expect(plain.headers()['content-encoding'], `${path} unencoded`).toBeUndefined()
  expect(encoded.headers()['content-encoding'], `${path} to a gzip client`).toBe('gzip')
  expect(varyTokens(encoded.headers()['vary']), path).toContain('accept-encoding')
  const decoded = await encoded.body()
  expect(decoded.length, path).toBeGreaterThan(1024)
  if (options.sameBytes) expect(decoded.equals(await plain.body()), path).toBe(true)
  if (options.contains !== undefined) expect(decoded.toString('utf8')).toContain(options.contains)
}

/**
 * ADMIN-ECO-PAGE-WEIGHT-010, for the regression: the data-dense page, a records
 * list, its island entry and its stylesheet each answer gzip-encoded.
 */
async function expectDenseAnswersGzipEncoded(page: Page): Promise<void> {
  const html = await (await page.request.get('/', { headers: ACCEPTS_NO_ENCODING })).text()
  const islandEntry = assetPath(
    html,
    /<script\b[^>]*\bsrc=["']([^"']*\/assets\/islands\/[^"']+)["']/i
  )
  const stylesheet = assetPath(
    html,
    /<link\b[^>]*rel=["']?stylesheet["']?[^>]*href=["']([^"']+\.css[^"']*)["']/i
  )
  await expectGzipEncoded(page, '/', { sameBytes: false, contains: DENSE_PAGE_MARKER })
  await expectGzipEncoded(page, '/api/tables/deals/records?limit=100', { sameBytes: true })
  await expectGzipEncoded(page, islandEntry, { sameBytes: true })
  await expectGzipEncoded(page, stylesheet, { sameBytes: true })
}

/**
 * ADMIN-ECO-PAGE-WEIGHT-011, for the regression: beside the gzip-encoded page,
 * the change stream, a small answer and a font file answer unencoded.
 */
async function expectStreamSmallAnswerAndFontUnencoded(page: Page): Promise<void> {
  await page.goto('/')
  const html = await (await page.request.get('/', { headers: ACCEPTS_NO_ENCODING })).text()
  const font = assetPath(html, /<link\b[^>]*href=["']([^"']+\.woff2)["']/i)
  const pageAnswer = await page.request.get('/', { headers: ACCEPTS_GZIP })
  expect(pageAnswer.headers()['content-encoding']).toBe('gzip')
  const stream = await page.evaluate(async () => {
    const abort = new AbortController()
    const response = await fetch('/api/tables/deals/subscribe', {
      headers: { Accept: 'text/event-stream' },
      signal: abort.signal,
    })
    const answer = {
      status: response.status,
      type: response.headers.get('content-type'),
      encoding: response.headers.get('content-encoding'),
    }
    abort.abort()
    return answer
  })
  expect(stream.status).toBe(200)
  expect(stream.type).toContain('text/event-stream')
  expect(stream.encoding).toBeNull()
  const health = await page.request.get('/api/health', { headers: ACCEPTS_GZIP })
  expect(health.status()).toBe(200)
  expect((await health.body()).length).toBeLessThan(1024)
  expect(health.headers()['content-encoding']).toBeUndefined()
  const fontAnswer = await page.request.get(font, { headers: ACCEPTS_GZIP })
  expect(fontAnswer.status()).toBe(200)
  expect(fontAnswer.headers()['content-encoding']).toBeUndefined()
}

/** ADMIN-ECO-PAGE-WEIGHT-012, for the regression: a gzip-encoded page revalidates to an empty 304. */
async function expectCompressedPageRevalidates(page: Page): Promise<void> {
  const first = await page.request.get('/', { headers: ACCEPTS_GZIP })
  expect(first.status()).toBe(200)
  expect(first.headers()['content-encoding']).toBe('gzip')
  const etag = first.headers()['etag']
  expect(etag).toBeDefined()
  const again = await page.request.get('/', {
    headers: { ...ACCEPTS_GZIP, 'If-None-Match': etag! },
  })
  expect(again.status()).toBe(304)
  expect(await again.body()).toHaveLength(0)
}

/**
 * ADMIN-ECO-PAGE-WEIGHT-015, for the regression: on the pipeline app with its
 * notes page and its GET webhook, each answer's 304 names the same `Vary`
 * tokens as its 200, `Accept-Encoding` and the webhook's own token included.
 */
async function expectRevalidationsNameTheSameVary(page: Page): Promise<void> {
  for (const path of ['/notes', '/api/tables/deals/records?limit=100', PIPELINE_PULL_URL]) {
    const first = await page.request.get(path, { headers: ACCEPTS_GZIP })
    expect(first.status(), path).toBe(200)
    const etag = first.headers()['etag']
    expect(etag, `${path} carries an ETag`).toBeDefined()
    const again = await page.request.get(path, {
      headers: { ...ACCEPTS_GZIP, 'If-None-Match': etag! },
    })
    expect(again.status(), path).toBe(304)
    expect(await again.body(), path).toHaveLength(0)
    const declared = varyTokens(first.headers()['vary'])
    expect(declared, path).toContain('accept-encoding')
    expect([...varyTokens(again.headers()['vary'])].sort(), path).toEqual([...declared].sort())
  }
  const pulled = await page.request.get(PIPELINE_PULL_URL, { headers: ACCEPTS_GZIP })
  expect(varyTokens(pulled.headers()['vary'])).toContain('accept-language')
}

/**
 * The `Sec-Fetch-*` headers a browser sends with a request, beside an
 * `Accept-Encoding` that accepts gzip. `page.request` sends none of its own,
 * so each case below says exactly where its request came from.
 */
const fetchedBy = (site: string, mode: string, dest: string): Readonly<Record<string, string>> => ({
  ...ACCEPTS_GZIP,
  'Sec-Fetch-Site': site,
  'Sec-Fetch-Mode': mode,
  'Sec-Fetch-Dest': dest,
})

/**
 * ADMIN-ECO-PAGE-WEIGHT-014: `path`, asked with `headers`, is answered 200
 * without a `Content-Encoding`, and is above 1 KB, so its size alone would
 * have had it compressed.
 */
async function expectAnsweredUncompressed(
  page: Page,
  path: string,
  headers: Readonly<Record<string, string>>,
  why: string
): Promise<void> {
  const answer = await page.request.get(path, { headers })
  expect(answer.status(), why).toBe(200)
  expect(answer.headers()['content-encoding'], why).toBeUndefined()
  expect((await answer.body()).length, why).toBeGreaterThan(1024)
}

/**
 * ADMIN-ECO-PAGE-WEIGHT-014, on the data-dense server: the app's own fetch and
 * a top-level arrival from another site are gzip-encoded; another site's
 * background fetch, another site's frame and a sibling subdomain's fetch are not.
 */
async function expectCrossSiteAnswersUncompressed(page: Page): Promise<void> {
  const records = '/api/tables/deals/records?limit=100'
  const ownFetch = await page.request.get(records, {
    headers: fetchedBy('same-origin', 'cors', 'empty'),
  })
  expect(ownFetch.status()).toBe(200)
  expect(ownFetch.headers()['content-encoding']).toBe('gzip')
  const arrival = await page.request.get('/', {
    headers: fetchedBy('cross-site', 'navigate', 'document'),
  })
  expect(arrival.status()).toBe(200)
  expect(arrival.headers()['content-encoding']).toBe('gzip')
  await expectAnsweredUncompressed(
    page,
    records,
    fetchedBy('cross-site', 'cors', 'empty'),
    'a background fetch from another site'
  )
  await expectAnsweredUncompressed(
    page,
    '/',
    fetchedBy('cross-site', 'navigate', 'iframe'),
    "a page in another site's frame"
  )
  await expectAnsweredUncompressed(
    page,
    records,
    fetchedBy('same-site', 'cors', 'empty'),
    'a background fetch from a sibling subdomain'
  )
}

test.describe('US-ECOCONCEPTION-DEFAULT-RENDER-PAGE-WEIGHT: empirical ceiling on the default render', () => {
  test(
    `ADMIN-ECO-PAGE-WEIGHT-001: an island-free default render stays under ${ISLAND_FREE_BUDGET_BYTES} decoded bytes to load`,
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app whose page body is server-rendered text and nothing else,
      // booted with no ECO_* override so the DEFAULT posture is what is weighed,
      // compiling its own stylesheet as a deployment does.
      await startServerWithSchema(ISLAND_FREE_APP, FRESH_CSS)

      // WHEN: a fresh client loads the page and every response up to `load` is
      // weighed by decoded body length.
      const weight = await weighPageLoad(page, '/')

      // THEN: the page actually rendered. Without this the byte assertion below
      // would be satisfied by a 404 or an error page.
      await expect(page.getByText(PAGE_MARKER_TEXT)).toBeVisible()

      // THEN: the measurement is real. A collapsed listener, an unreadable body
      // or a missing stylesheet route each drive the total toward zero, which a
      // ceiling alone would pass. These three controls fail instead.
      expect(weight.responseCount).toBeGreaterThanOrEqual(2)
      expect(weight.documentBytes).toBeGreaterThan(1000)
      expect(weight.stylesheetCount).toBeGreaterThanOrEqual(1)

      // THEN: no island chunk was fetched — this regime's whole point is that it
      // never crosses the island boundary. If it starts to, the number being
      // budgeted here has changed meaning and the failure should say so rather
      // than be absorbed as growth.
      expect(weight.islandChunkCount).toBe(0)

      // THEN: the empirical ceiling holds.
      expect(weight.totalBytes).toBeLessThan(ISLAND_FREE_BUDGET_BYTES)
    }
  )

  test(
    `ADMIN-ECO-PAGE-WEIGHT-002: a default render mounting one island stays under ${ONE_ISLAND_BUDGET_BYTES} decoded bytes until the island has mounted`,
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same page shell as ADMIN-ECO-PAGE-WEIGHT-001 plus one `tabs`
      // island, booted the same way, so the weight difference is attributable
      // to the island alone — including the recipes the island's type adds to
      // the stylesheet.
      await startServerWithSchema(ONE_ISLAND_APP, FRESH_CSS)

      // WHEN: a fresh client loads the page, and every response is weighed up to
      // the later of `load` and the moment the `tabs` island has mounted.
      const weight = await weighPageLoad(page, '/', ONE_ISLAND_WEIGHING)

      // THEN: the island genuinely hydrated. A page whose island silently failed
      // to mount would fetch fewer chunks and pass the ceiling while being
      // broken, so the interactive behaviour is asserted before the bytes.
      await expect(page.getByText(PAGE_MARKER_TEXT)).toBeVisible()
      await page.getByRole('tab', { name: 'Second' }).click()
      await expect(page.getByText('Second panel body')).toBeVisible()

      // THEN: the measurement is real (same three controls as -001).
      expect(weight.responseCount).toBeGreaterThanOrEqual(2)
      expect(weight.documentBytes).toBeGreaterThan(1000)
      expect(weight.stylesheetCount).toBeGreaterThanOrEqual(1)

      // THEN: at least one island chunk was counted. Floored on COUNT, never on
      // bytes: a better-split bundle would legitimately collapse island bytes, and a
      // byte floor would fail that improvement.
      expect(weight.islandChunkCount).toBeGreaterThanOrEqual(1)

      // THEN: the empirical ceiling holds.
      expect(weight.totalBytes).toBeLessThan(ONE_ISLAND_BUDGET_BYTES)
    }
  )

  test(
    'ADMIN-ECO-PAGE-WEIGHT-003: an island-free default render fetches the sans face as one woff2 file and never fetches the mono face',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the island-free app of ADMIN-ECO-PAGE-WEIGHT-001, default posture.
      await startServerWithSchema(ISLAND_FREE_APP)

      // WHEN: a fresh client loads the page, recording every response URL.
      const { urls } = await weighAndRecordUrls(page, '/')

      // THEN: the page rendered, so an empty URL list cannot pass by accident.
      await expect(page.getByText(PAGE_MARKER_TEXT)).toBeVisible()

      // THEN: exactly one `geist-<hash>.woff2` request, and no mono face — the
      // page draws no code text, so downloading that face would be pure waste.
      expectSansFetchedAndMonoNot(urls)
    }
  )

  test(
    'ADMIN-ECO-PAGE-WEIGHT-004: the preloaded sans face answers 200 as font/woff2 with a one-year immutable cache',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the island-free app, whose design declares no `sans`/`body` family,
      // so the engine preloads its own default face.
      await startServerWithSchema(ISLAND_FREE_APP)

      // WHEN: the page is loaded and the preload link's href is requested.
      await page.goto('/')

      // THEN: one font preload, pointing at the hashed sans file, served as a
      // long-lived immutable font — the property that lets a returning visitor
      // skip it after any stylesheet change.
      await expectPreloadedSansCacheable(page)
    }
  )

  test(
    'ADMIN-ECO-PAGE-WEIGHT-005: the default sans face actually loads in the browser',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the island-free app.
      await startServerWithSchema(ISLAND_FREE_APP)

      // WHEN: the page loads and the font set settles.
      await page.goto('/')
      await expect(page.getByText(PAGE_MARKER_TEXT)).toBeVisible()

      // THEN: `Geist Variable` is a declared face with status `loaded`, and
      // `document.fonts.check` agrees — the relative `url()` in the stylesheet
      // resolved to a file the browser could decode.
      await expectSansFontLoaded(page)
    }
  )

  test(
    `ADMIN-ECO-PAGE-WEIGHT-006: the stylesheet an island-free default render is served stays under ${STYLESHEET_ALONE_BUDGET_BYTES} decoded bytes on its own`,
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the island-free app, compiling its own stylesheet rather than
      // being handed the suite's generic pre-compiled one.
      await startServerWithSchema(ISLAND_FREE_APP, FRESH_CSS)

      // WHEN: a fresh client loads the page and every `text/css` response up to
      // `load` is weighed by decoded body length.
      const weight = await weighPageLoad(page, '/')

      // THEN: the page rendered, and exactly one stylesheet of real size was
      // counted — a missing or empty stylesheet route would drive the number
      // toward zero, which a ceiling alone would pass.
      await expect(page.getByText(PAGE_MARKER_TEXT)).toBeVisible()
      expect(weight.stylesheetCount).toBe(1)
      expect(weight.stylesheetBytes).toBeGreaterThan(100_000)

      // THEN: the stylesheet is sized for what this page declares — a heading
      // and a paragraph — not for every recipe the binary ships.
      expect(weight.stylesheetBytes).toBeLessThan(STYLESHEET_ALONE_BUDGET_BYTES)
    }
  )

  test(
    `ADMIN-ECO-PAGE-WEIGHT-007: a page mounting two islands loads no other island's chunk and is served a stylesheet under ${TWO_ISLAND_STYLESHEET_TARGET_BYTES} bytes`,
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the page shell with a navigation menu and a dropdown menu,
      // compiling its own stylesheet as a deployment does.
      await startServerWithSchema(TWO_ISLAND_APP, FRESH_CSS)

      // WHEN: a fresh client loads the page and both islands mount.
      const weight = await weighPageLoad(page, '/')
      await expectTwoIslandsMounted(page)

      // THEN: only the two islands' chunks, and a stylesheet under the target.
      await expectTwoIslandChunksAndNarrowStylesheet(page, weight)
    }
  )

  test(
    'ADMIN-ECO-PAGE-WEIGHT-008: a page mounting two islands declares in its head the island entry eager closure and the two islands own chunks and nothing else, the entry itself excluded, and an island-free page declares none',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the page shell with a navigation menu and a dropdown menu.
      await startServerWithSchema(TWO_ISLAND_APP)

      // WHEN: the server answers the document, and a fresh client then loads it
      // until both islands have mounted.
      const html = await (await page.request.get('/')).text()
      await page.goto('/')
      await expectTwoIslandsMounted(page)

      // THEN: the head declares exactly the narrowed set.
      await expectNarrowedIslandPreloads(page, html)

      // GIVEN: an island-free page.
      await startServerWithSchema(ISLAND_FREE_APP)

      // WHEN: the server answers its document.
      const islandFreeHtml = await (await page.request.get('/')).text()

      // THEN: it carries the page, and no island modulepreload at all.
      expectNoIslandPreloads(islandFreeHtml)
    }
  )

  test(
    `ADMIN-ECO-PAGE-WEIGHT-009: a data-dense page is answered with at most ${DENSE_PAGE_DOCUMENT_CEILING_BYTES} decoded bytes and ${DENSE_PAGE_MODULEPRELOAD_CEILING} modulepreload links`,
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a pipeline screen with a sidebar of 20 entries, six KPIs, a
      // chart, a grid and a list, over 300 deals
      await startServerWithSchema(DENSE_APP)
      await executeQuery(SEED_DENSE_DEALS)

      // WHEN: a visitor asks for it
      // THEN: the document and its preload list hold their ceilings
      await expectDensePageWithinCeilings(page)
    }
  )

  test(
    'ADMIN-ECO-PAGE-WEIGHT-010: a client accepting gzip gets a page, a records list, the island entry and the stylesheet gzip-encoded, each decoding to the unencoded bytes',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the pipeline screen over 300 deals, and the paths of its island
      // entry script and its stylesheet, read off the document
      await startServerWithSchema(DENSE_APP)
      await executeQuery(SEED_DENSE_DEALS)
      const html = await (await page.request.get('/', { headers: ACCEPTS_NO_ENCODING })).text()
      const islandEntry = assetPath(
        html,
        /<script\b[^>]*\bsrc=["']([^"']*\/assets\/islands\/[^"']+)["']/i
      )
      const stylesheet = assetPath(
        html,
        /<link\b[^>]*rel=["']?stylesheet["']?[^>]*href=["']([^"']+\.css[^"']*)["']/i
      )

      // WHEN: a client that accepts gzip asks for each, and so does one that accepts none
      // THEN: each is gzip-encoded for the first, varies on Accept-Encoding, and
      // decodes to what the second receives
      await expectGzipEncoded(page, '/', { sameBytes: false, contains: DENSE_PAGE_MARKER })
      await expectGzipEncoded(page, '/api/tables/deals/records?limit=100', { sameBytes: true })
      await expectGzipEncoded(page, islandEntry, { sameBytes: true })
      await expectGzipEncoded(page, stylesheet, { sameBytes: true })
    }
  )

  test(
    'ADMIN-ECO-PAGE-WEIGHT-011: beside a page answered gzip-encoded, an event stream, an answer under 1 KB and a font file are answered without an encoding',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the pipeline screen over 300 deals, open in the browser
      await startServerWithSchema(DENSE_APP)
      await executeQuery(SEED_DENSE_DEALS)
      await page.goto('/')
      const html = await (await page.request.get('/', { headers: ACCEPTS_NO_ENCODING })).text()
      const font = assetPath(html, /<link\b[^>]*href=["']([^"']+\.woff2)["']/i)

      // THEN (control): the page itself is gzip-encoded to a client accepting gzip
      const pageAnswer = await page.request.get('/', { headers: ACCEPTS_GZIP })
      expect(pageAnswer.headers()['content-encoding']).toBe('gzip')

      // WHEN: the browser (which accepts gzip) opens the deals' change stream
      const stream = await page.evaluate(async () => {
        const abort = new AbortController()
        const response = await fetch('/api/tables/deals/subscribe', {
          headers: { Accept: 'text/event-stream' },
          signal: abort.signal,
        })
        const answer = {
          status: response.status,
          type: response.headers.get('content-type'),
          encoding: response.headers.get('content-encoding'),
        }
        abort.abort()
        return answer
      })

      // THEN: the stream answers unencoded, so each event reaches the page as it is written
      expect(stream.status).toBe(200)
      expect(stream.type).toContain('text/event-stream')
      expect(stream.encoding).toBeNull()

      // AND: an answer under 1 KB and a font file are not encoded either
      const health = await page.request.get('/api/health', { headers: ACCEPTS_GZIP })
      expect(health.status()).toBe(200)
      expect((await health.body()).length).toBeLessThan(1024)
      expect(health.headers()['content-encoding']).toBeUndefined()
      const fontAnswer = await page.request.get(font, { headers: ACCEPTS_GZIP })
      expect(fontAnswer.status()).toBe(200)
      expect(fontAnswer.headers()['content-encoding']).toBeUndefined()
    }
  )

  test(
    'ADMIN-ECO-PAGE-WEIGHT-012: a page answered gzip-encoded carries an ETag that revalidates to 304 for the same client',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the island-free probe page, which a visitor is served from the page cache
      await startServerWithSchema(ISLAND_FREE_APP)

      // WHEN: a client accepting gzip asks for it
      const first = await page.request.get('/', { headers: ACCEPTS_GZIP })

      // THEN: it is gzip-encoded and carries an ETag
      expect(first.status()).toBe(200)
      expect(first.headers()['content-encoding']).toBe('gzip')
      const etag = first.headers()['etag']
      expect(etag).toBeDefined()

      // WHEN: the same client revalidates with that ETag
      const again = await page.request.get('/', {
        headers: { ...ACCEPTS_GZIP, 'If-None-Match': etag! },
      })

      // THEN: the page has not changed, so it answers 304 with no body
      expect(again.status()).toBe(304)
      expect(await again.body()).toHaveLength(0)
    }
  )

  test(
    'ADMIN-ECO-PAGE-WEIGHT-014: answers to cross-site requests that are not navigations are sent uncompressed, while the same answers to the app itself and to a cross-site navigation stay gzip-encoded',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the pipeline screen over 300 deals, its records list above 1 KB
      await startServerWithSchema(DENSE_APP)
      await executeQuery(SEED_DENSE_DEALS)
      const records = '/api/tables/deals/records?limit=100'

      // THEN (controls): asked by the app's own page, the records list is
      // gzip-encoded, and so is the page opened by a top-level navigation from
      // another site, so an uncompressed answer below is not a server that
      // compresses nothing
      const ownFetch = await page.request.get(records, {
        headers: fetchedBy('same-origin', 'cors', 'empty'),
      })
      expect(ownFetch.status()).toBe(200)
      expect(ownFetch.headers()['content-encoding']).toBe('gzip')
      const arrival = await page.request.get('/', {
        headers: fetchedBy('cross-site', 'navigate', 'document'),
      })
      expect(arrival.status()).toBe(200)
      expect(arrival.headers()['content-encoding']).toBe('gzip')
      expect(await arrival.text()).toContain(DENSE_PAGE_MARKER)

      // WHEN: another site's page fetches the records list in the background
      // THEN: it is answered uncompressed
      await expectAnsweredUncompressed(
        page,
        records,
        fetchedBy('cross-site', 'cors', 'empty'),
        'a background fetch from another site'
      )

      // WHEN: another site's page loads the app's page in a frame
      // THEN: it is answered uncompressed, a frame being a navigation but not a top-level one
      await expectAnsweredUncompressed(
        page,
        '/',
        fetchedBy('cross-site', 'navigate', 'iframe'),
        "a page in another site's frame"
      )

      // WHEN: a page on a sibling subdomain fetches the records list
      // THEN: it is answered uncompressed too, another origin of the same site
      // being another origin all the same
      await expectAnsweredUncompressed(
        page,
        records,
        fetchedBy('same-site', 'cors', 'empty'),
        'a background fetch from a sibling subdomain'
      )
    }
  )

  test(
    `ADMIN-ECO-PAGE-WEIGHT-013: on a server in its own process, a page mounting two islands loads no other island's chunk and is served a stylesheet under ${TWO_ISLAND_STYLESHEET_TARGET_BYTES} bytes`,
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the two-island page, started in its own process (the compiled
      // binary wherever the suite runs against one), compiling its stylesheet
      await startServerWithSchema(TWO_ISLAND_APP, { ...FRESH_CSS, mode: 'spawn' })

      // WHEN: a fresh client loads the page and both islands mount
      const weight = await weighPageLoad(page, '/')
      await expectTwoIslandsMounted(page)

      // THEN: only the two islands' chunks, and a stylesheet under the target
      await expectTwoIslandChunksAndNarrowStylesheet(page, weight)
    }
  )

  test(
    'ADMIN-ECO-PAGE-WEIGHT-015: the 304 that revalidates a page, a records list or a GET webhook names every Vary token its 200 names, Accept-Encoding included',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the pipeline app over 300 deals, with a notes page that reads no
      // record and a GET webhook a wall dashboard pulls, whose answer declares
      // that it varies by language
      await startServerWithSchema(DENSE_APP_WITH_PULL)
      await executeQuery(SEED_DENSE_DEALS)

      for (const path of ['/notes', '/api/tables/deals/records?limit=100', PIPELINE_PULL_URL]) {
        // WHEN: a client accepting gzip reads the answer, then revalidates it with its ETag
        const first = await page.request.get(path, { headers: ACCEPTS_GZIP })
        expect(first.status(), path).toBe(200)
        const etag = first.headers()['etag']
        expect(etag, `${path} carries an ETag`).toBeDefined()
        const again = await page.request.get(path, {
          headers: { ...ACCEPTS_GZIP, 'If-None-Match': etag! },
        })

        // THEN (control): the answer is unchanged, so it revalidates to an empty 304
        expect(again.status(), path).toBe(304)
        expect(await again.body(), path).toHaveLength(0)

        // AND: the 200 varies on Accept-Encoding, the encoding depending on the request
        const declared = varyTokens(first.headers()['vary'])
        expect(declared, path).toContain('accept-encoding')

        // AND: the 304 names the same Vary tokens as the 200 it stands for, so a
        // cache updating its stored copy from the 304 keeps the gzip and the
        // plain variants apart
        expect([...varyTokens(again.headers()['vary'])].sort(), path).toEqual([...declared].sort())
      }

      // AND (control): the webhook's own language Vary is among the tokens compared
      const pulled = await page.request.get(PIPELINE_PULL_URL, { headers: ACCEPTS_GZIP })
      expect(varyTokens(pulled.headers()['vary'])).toContain('accept-language')
    }
  )

  test(
    'ADMIN-ECO-PAGE-WEIGHT-REGRESSION: both default-render regimes hold their ceilings and remain distinguishable',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the two regimes are weighed in one journey so the separation
      // between them can be asserted, which neither @spec test can do alone.
      const weights: { islandFree?: PageLoadWeight; oneIsland?: PageLoadWeight } = {}
      const islandFreeUrls: string[] = []

      await test.step('ADMIN-ECO-PAGE-WEIGHT-001: island-free render holds its ceiling', async () => {
        await startServerWithSchema(ISLAND_FREE_APP, FRESH_CSS)
        const { weight, urls } = await weighAndRecordUrls(page, '/')
        weights.islandFree = weight
        islandFreeUrls.push(...urls)

        await expect(page.getByText(PAGE_MARKER_TEXT)).toBeVisible()
        expect(weight.responseCount).toBeGreaterThanOrEqual(2)
        expect(weight.documentBytes).toBeGreaterThan(1000)
        expect(weight.stylesheetCount).toBeGreaterThanOrEqual(1)
        expect(weight.islandChunkCount).toBe(0)
        expect(weight.totalBytes).toBeLessThan(ISLAND_FREE_BUDGET_BYTES)
      })

      await test.step('ADMIN-ECO-PAGE-WEIGHT-003: the same load fetched the sans woff2 and no mono face', async () => {
        // Read from the URLs recorded during the weighing load: a reload would
        // be served from cache and could fire no response for the font.
        expectSansFetchedAndMonoNot(islandFreeUrls)
      })

      await test.step('ADMIN-ECO-PAGE-WEIGHT-004: the preloaded sans face is an immutable one-year font', async () => {
        await expectPreloadedSansCacheable(page)
      })

      await test.step('ADMIN-ECO-PAGE-WEIGHT-005: the default sans face actually loads', async () => {
        await expectSansFontLoaded(page)
      })

      await test.step('ADMIN-ECO-PAGE-WEIGHT-006: the island-free stylesheet alone holds its ceiling', async () => {
        await startServerWithSchema(ISLAND_FREE_APP, { ...FRESH_CSS, reuseIfSame: true })
        const weight = await weighPageLoad(page, '/')
        await expect(page.getByText(PAGE_MARKER_TEXT)).toBeVisible()
        expect(weight.stylesheetCount).toBe(1)
        expect(weight.stylesheetBytes).toBeGreaterThan(100_000)
        expect(weight.stylesheetBytes).toBeLessThan(STYLESHEET_ALONE_BUDGET_BYTES)
      })

      await test.step('ADMIN-ECO-PAGE-WEIGHT-008: the island-free document declares no island preload', async () => {
        // The island-free server of the steps above is still the one answering.
        expectNoIslandPreloads(await (await page.request.get('/')).text())
      })

      await test.step('ADMIN-ECO-PAGE-WEIGHT-012: a gzip-encoded page carries an ETag that revalidates to 304', async () => {
        // The island-free server of the steps above, which serves its page from the page cache.
        await expectCompressedPageRevalidates(page)
      })

      await test.step('ADMIN-ECO-PAGE-WEIGHT-002: one-island render holds its ceiling', async () => {
        await startServerWithSchema(ONE_ISLAND_APP, FRESH_CSS)
        const weight = await weighPageLoad(page, '/', ONE_ISLAND_WEIGHING)
        weights.oneIsland = weight

        await expect(page.getByText(PAGE_MARKER_TEXT)).toBeVisible()
        await page.getByRole('tab', { name: 'Second' }).click()
        await expect(page.getByText('Second panel body')).toBeVisible()
        expect(weight.responseCount).toBeGreaterThanOrEqual(2)
        expect(weight.documentBytes).toBeGreaterThan(1000)
        expect(weight.stylesheetCount).toBeGreaterThanOrEqual(1)
        expect(weight.islandChunkCount).toBeGreaterThanOrEqual(1)
        expect(weight.totalBytes).toBeLessThan(ONE_ISLAND_BUDGET_BYTES)
      })

      await test.step('the two regimes are distinguishable, so neither ceiling is measuring the other', async () => {
        // Both ceilings could pass over one collapsed measurement repeated
        // twice. Asserting that mounting an island costs strictly more bytes
        // and strictly more requests proves the harness told the two renders
        // apart. Deliberately a RELATIVE assertion with no absolute floor on
        // the delta: shrinking that delta is the improvement this file wants.
        const islandFree = weights.islandFree
        const oneIsland = weights.oneIsland
        expect(islandFree).toBeDefined()
        expect(oneIsland).toBeDefined()
        expect(oneIsland!.totalBytes).toBeGreaterThan(islandFree!.totalBytes)
        expect(oneIsland!.responseCount).toBeGreaterThan(islandFree!.responseCount)
      })

      await test.step("ADMIN-ECO-PAGE-WEIGHT-007: the two-island page loads only its islands' chunks and a narrow stylesheet", async () => {
        await startServerWithSchema(TWO_ISLAND_APP, FRESH_CSS)
        const weight = await weighPageLoad(page, '/')
        await expectTwoIslandsMounted(page)
        await expectTwoIslandChunksAndNarrowStylesheet(page, weight)
      })

      await test.step('ADMIN-ECO-PAGE-WEIGHT-008: the two-island head declares the narrowed island preload set', async () => {
        // Same server as the step above: the preload set does not depend on how
        // the stylesheet was compiled.
        const html = await (await page.request.get('/')).text()
        await expectNarrowedIslandPreloads(page, html)
      })

      await test.step('ADMIN-ECO-PAGE-WEIGHT-013: the two-island figures hold on a server in its own process', async () => {
        await startServerWithSchema(TWO_ISLAND_APP, { ...FRESH_CSS, mode: 'spawn' })
        const weight = await weighPageLoad(page, '/')
        await expectTwoIslandsMounted(page)
        await expectTwoIslandChunksAndNarrowStylesheet(page, weight)
      })

      await test.step('ADMIN-ECO-PAGE-WEIGHT-009: a data-dense page holds its document and preload ceilings', async () => {
        // The pipeline app with its notes page and GET webhook, so the -015 step
        // below is served by this same boot; the dense page is unchanged by them.
        await startServerWithSchema(DENSE_APP_WITH_PULL)
        await executeQuery(SEED_DENSE_DEALS)
        await expectDensePageWithinCeilings(page)
      })

      await test.step('ADMIN-ECO-PAGE-WEIGHT-010: the page, a records list, the island entry and the stylesheet answer gzip-encoded', async () => {
        // The data-dense server of the step above.
        await expectDenseAnswersGzipEncoded(page)
      })

      await test.step('ADMIN-ECO-PAGE-WEIGHT-011: an event stream, a small answer and a font answer unencoded', async () => {
        await expectStreamSmallAnswerAndFontUnencoded(page)
      })

      await test.step("ADMIN-ECO-PAGE-WEIGHT-014: another site's background fetch, frame and a sibling's fetch answer uncompressed", async () => {
        await expectCrossSiteAnswersUncompressed(page)
      })

      await test.step('ADMIN-ECO-PAGE-WEIGHT-015: the 304 of a page, a records list and a GET webhook names every Vary token its 200 names', async () => {
        // The pipeline server booted at -009 above, notes page and webhook included.
        await expectRevalidationsNameTheSameVary(page)
      })
    }
  )
})
