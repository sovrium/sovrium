/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, freshOnFirstBoot } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'
import type { TabPanelSchema } from '@/domain/models/app/pages/components/component-types/display/tabs'
import type { ServerFixtures } from '@/specs/fixtures'
import type { BrowserContext, Page } from '@playwright/test'
import type { Schema } from 'effect'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for tab container
 *
 * NOTE: the tab STRIP is data on the parent — `tabs.panels[]`, one entry per
 * tab, each carrying `id` / `label` / `description` / `disabled` / `body` at its
 * own top level (per `buildTabsItems` in island-form-components.tsx). The panel
 * BODY is either that entry's own `body` string or the INDEX-ALIGNED entry of
 * the parent's `children`: `panels[i]` names the tab that shows `children[i]`.
 * `defaultTab` lives at the top level on the `tabs` component (sibling of
 * `props`/`children`) and references a panel id, not an index.
 *
 * There is no `tab-panel` component type: writing one is refused by name at decode, with a message
 * naming `tabs.panels[]`. Declaring a different number of `panels` and `children` is refused too —
 * that is APP-PAGES-TABS-020.
 *
 * A caption may be a `$t:` translation reference; `buildTabsItems` resolves it
 * against the active language, and derives a missing `id` from the translation
 * KEY so the id never moves with the locale (APP-PAGES-TABS-013).
 *
 * What reaches the reader, and where:
 *
 *   - APP-PAGES-TABS-012: the default panel's real content is server-rendered, because crawlers and
 *   the public search index read the SSR HTML.
 *   - APP-PAGES-TABS-011: code inside a tab is highlighted by Shiki, like code anywhere else on a
 *   page.
 *
 * It relies on the config `code` component's own Shiki markup (APP-PAGES-CONTENT-029..033) and on
 * its copy button (APP-PAGES-CONTENT-042).
 *
 * How often a panel is carried:
 *
 *   - APP-PAGES-TABS-024: the addressed panel reaches the document even when its body is an island
 *   host — region, prose and island skeleton alike. `ADMIN-DASHBOARD-ORGANISATION-018` is the
 *   app-level witness of
 *     the same contract; this is its general form.
 *   - APP-PAGES-TABS-023: the addressed panel's markup is carried ONCE, in the document and never
 *   also in the island props.
 *   - APP-PAGES-TABS-025: a lens nobody addressed does not travel in the first response at all, and
 *   is fetched on activation.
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
  readonly context: BrowserContext
}

const runTabs011 = async ({
  startServerWithSchema,
  page,
  context,
}: Pick<SpecContext, 'startServerWithSchema' | 'page' | 'context'>): Promise<void> => {
  // GIVEN: clipboard permission and a feature-to-config panel set — the
  // shape that pairs a described feature with the YAML that configures it
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await startServerWithSchema({
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'features',
        path: '/features',
        components: [
          {
            type: 'tabs',
            defaultTab: 'tables',
            // Two component bodies, so both panels take a `children` slot and
            // the two arrays are the same length.
            panels: [
              { id: 'tables', label: 'Tables' },
              { id: 'automations', label: 'Automations' },
            ],
            children: [
              {
                type: 'code',
                props: { language: 'yaml' },
                content: 'tables:\n  - name: invoices\n',
              },
              {
                type: 'code',
                props: { language: 'yaml' },
                content: 'automations:\n  - name: chase-overdue\n',
              },
            ],
          },
        ],
      },
    ],
  })

  // WHEN: the reader activates the second tab — a panel that mounts AFTER
  // hydration, which is exactly the case a one-shot mount loop misses
  await page.goto('/features')
  await page.getByRole('tab', { name: /automations/i }).click()

  // The panel is addressed BY NAME rather than as "the tabpanel". Base UI
  // keeps the outgoing panel mounted while its exit transition settles,
  // marking it `inert` — which Playwright's role engine does not honour — so
  // an unscoped `getByRole('tabpanel')` intermittently resolves to two
  // elements mid-switch. Naming it also says what this test actually means:
  // the panel that was just ACTIVATED, not whichever panel happens to be in
  // the DOM. The name comes from the tab via `aria-labelledby`.
  const panel = page.getByRole('tabpanel', { name: /automations/i })
  await expect(panel).toContainText('chase-overdue')

  // THEN: the code in the newly activated panel is Shiki-highlighted.
  await expect(panel.locator('pre.shiki')).toBeVisible()
  await expect(panel.locator('pre code span[class*="tok-"]').first()).toBeVisible()

  // AND: its copy button works in the freshly mounted panel, proving the copy
  // handler is event-delegated rather than bound once at hydration
  await panel.getByRole('button', { name: /copy/i }).click()
  const clipboard = await page.evaluate(() => navigator.clipboard.readText())
  expect(clipboard).toContain('chase-overdue')
}

const runTabs012 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: a tabbed hero — the shape a marketing page uses to showcase demo
  // apps, where the default panel carries the page's primary message
  await startServerWithSchema({
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'home',
        path: '/',
        components: [
          {
            type: 'tabs',
            defaultTab: 'invoicing',
            // Both bodies are strings, so this tab set needs no `children` at
            // all — the length rule only bites once a body is a component.
            panels: [
              {
                id: 'invoicing',
                label: 'Invoicing',
                body: 'Send an invoice, chase it, and reconcile the payment.',
              },
              {
                id: 'recruiting',
                label: 'Recruiting',
                body: 'Track candidates from first contact to signed offer.',
              },
            ],
          },
        ],
      },
    ],
  })

  // WHEN: the raw server response is read — no browser, no hydration
  const rawHtml = await (await page.request.get('/')).text()

  // Strip the serialised island payload before asserting. Without this the
  // test passes vacuously: the content could be in the response only escaped inside
  // `data-island-props`, where no crawler and no SSR-built search index will ever read it as text.
  const renderedHtml = rawHtml.replace(/data-island-props="[^"]*"/g, '')

  // THEN: the default panel's label and body are present as real rendered
  // markup, so the page says something to a visitor without JavaScript
  expect(renderedHtml).toContain('Invoicing')
  expect(renderedHtml).toContain('Send an invoice, chase it, and reconcile the payment.')

  // AND: the default panel is not represented by a pulse skeleton. A
  // skeleton is a loading state; shipping one as the crawlable
  // representation of a hero means the hero has no content at all.
  await page.goto('/')
  const defaultPanel = page.getByRole('tabpanel')
  await expect(defaultPanel).toContainText('Send an invoice, chase it, and reconcile the payment.')
  await expect(defaultPanel.locator('.animate-pulse')).toHaveCount(0)
}

const runTabs014 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: a feature section — the shape this capability exists for: a
  // column of features, each naming itself and then saying what it does,
  // with the matching config in the panel beside it. Three panels carry a
  // description; the fourth carries NONE, which is the control that keeps
  // the capability opt-in.
  await startServerWithSchema({
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'features',
        path: '/features',
        meta: { title: 'Features', description: 'What one config file gives you' },
        components: [
          {
            type: 'tabs',
            tabsOrientation: 'vertical',
            defaultTab: 'tables',
            panels: [
              {
                id: 'tables',
                label: 'Tables',
                description: 'Typed columns, relations and permissions, declared once.',
                body: 'tables:\n  - name: invoices',
              },
              {
                id: 'automations',
                label: 'Automations',
                description: 'React to a record event and act, with no glue code.',
                body: 'automations:\n  - name: chase-overdue',
              },
              {
                id: 'auth',
                label: 'Authentication',
                description: 'Email, OAuth and role-based access, switched on in config.',
                body: 'auth:\n  emailAndPassword: true',
              },
              { id: 'billing', label: 'Billing', body: 'billing:\n  provider: stripe' },
            ],
          },
        ],
      },
    ],
  })

  // WHEN: the page renders
  await page.goto('/features')

  // THEN: the trigger shows the caption AND its description
  const tablesTab = page.getByRole('tab', { name: 'Tables', exact: true })
  await expect(tablesTab).toBeVisible()
  await expect(tablesTab).toContainText('Typed columns, relations and permissions, declared once.')

  // AND: the description sits on its OWN line BENEATH the label. A subtitle
  // that runs on into the caption's line is not a two-line trigger — it is a
  // longer caption, and it reads as one run-on sentence at a glance.
  const labelBox = await tablesTab.getByText('Tables', { exact: true }).boundingBox()
  const descriptionBox = await tablesTab
    .getByText('Typed columns, relations and permissions, declared once.')
    .boundingBox()
  expect(labelBox).not.toBeNull()
  expect(descriptionBox).not.toBeNull()
  expect(descriptionBox!.y).toBeGreaterThanOrEqual(labelBox!.y + labelBox!.height - 2)

  // AND: a panel that is neither the first nor the default one is described
  // too. Descriptions are read per entry of `panels[]`, so an implementation
  // that only decorated the active trigger would pass the assertion above and
  // fail this one.
  await expect(page.getByRole('tab', { name: 'Authentication', exact: true })).toContainText(
    'Email, OAuth and role-based access, switched on in config.'
  )

  // AND: a panel that declares no description renders a caption and nothing
  // else. This is the control that keeps the capability opt-in — a tab set that omits `description`
  // may not grow a second line, an empty element, or extra height.
  await expect(page.getByRole('tab', { name: 'Billing', exact: true })).toHaveText('Billing')
}

const runTabs015 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: a tabbed hero whose triggers carry a subtitle.
  //
  // The obvious implementation — putting the description inside the trigger and letting it fall
  // into the accessible name — silently breaks EVERY `getByRole('tab', { name })` in the suite and
  // in every consumer config, the moment an author adds a subtitle. The breakage is invisible to a
  // substring matcher (`{ name: 'Projects' }` still matches "Projects Plan the work…"), which is
  // exactly why the assertions below use `exact: true`.
  await startServerWithSchema({
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'home',
        path: '/',
        meta: { title: 'Home', description: 'One file, one app' },
        components: [
          {
            type: 'tabs',
            defaultTab: 'projects',
            panels: [
              {
                id: 'projects',
                label: 'Projects',
                description: 'Plan the work, then watch it move.',
                body: 'Every project, every task, one board.',
              },
              {
                id: 'crm',
                label: 'CRM',
                description: 'Every conversation, on the record it belongs to.',
                body: 'Contacts, deals and the notes between them.',
              },
            ],
          },
        ],
      },
    ],
  })

  // WHEN: the page renders
  await page.goto('/')

  // THEN: the description IS rendered inside the trigger. Asserting this
  // FIRST is what makes the name assertions below mean something: without
  // it they would pass vacuously if no description rendered at all.
  const projectsTab = page.getByRole('tab', { name: 'Projects', exact: true })
  await expect(projectsTab.getByText('Plan the work, then watch it move.')).toBeVisible()

  // AND: the trigger's accessible name is STILL the label alone — the
  // locator above already proves it, since `exact: true` would not have
  // resolved a trigger named "Projects Plan the work, then watch it move."
  await expect(projectsTab).toHaveAccessibleName('Projects')
  await expect(page.getByRole('tab', { name: 'CRM', exact: true })).toHaveAccessibleName('CRM')

  // AND: no tab is addressable by its description text
  await expect(page.getByRole('tab', { name: /Plan the work/i })).toHaveCount(0)

  // AND: the description is associated with the trigger for assistive tech,
  // rather than merely sitting next to it — a subtitle a screen reader never
  // announces is decoration, not information.
  await expect(projectsTab).toHaveAttribute('aria-describedby', /\S/)
  const describedBy = await projectsTab.getAttribute('aria-describedby')
  await expect(page.locator(`[id="${describedBy}"]`)).toHaveText(
    'Plan the work, then watch it move.'
  )

  // AND: the panel is still named by its tab, so `getByRole('tabpanel', {
  // name })` — the locator APP-PAGES-TABS-011 and -013 depend on — resolves.
  await expect(page.getByRole('tabpanel', { name: 'Projects', exact: true })).toContainText(
    'Every project, every task, one board.'
  )
}

// Extracted so the @regression can cover it as its LAST step. The positional
// refusal cannot sit mid-workflow: it boots twice, and the second boot is meant
// to fail, so running it before the rendered steps would leave them without a
// server. Placed last, the reboot costs nothing that follows it.
const runTabs020 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN — the positive control first. The same shape with the two arrays the
  // SAME length boots and renders, so the refusal below is attributable to the
  // length mismatch rather than to anything else about the fixture.
  await startServerWithSchema({
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'docs',
        path: '/docs',
        components: [
          {
            type: 'tabs',
            defaultTab: 'install',
            panels: [
              { id: 'install', label: 'Install' },
              { id: 'configure', label: 'Configure' },
            ],
            children: [
              { type: 'text', content: 'Download the binary.' },
              { type: 'text', content: 'Write one config file.' },
            ],
          },
        ],
      },
    ],
  })
  await page.goto('/docs')
  await expect(page.getByRole('tabpanel', { name: 'Install' })).toContainText(
    'Download the binary.'
  )

  // WHEN: a third tab is added and its body is not — the off-by-one an author
  // actually makes, and the one a rendered page cannot show them, because every
  // tab after the mistake would display the body belonging to the tab before it.
  //
  // THEN: the boot is refused, and the message names BOTH keys.
  await expect(
    startServerWithSchema({
      name: 'test-app',
      pages: [
        {
          id: '1',
          name: 'docs',
          path: '/docs',
          components: [
            {
              type: 'tabs',
              defaultTab: 'install',
              panels: [
                { id: 'install', label: 'Install' },
                { id: 'configure', label: 'Configure' },
                { id: 'deploy', label: 'Deploy' },
              ],
              children: [
                { type: 'text', content: 'Download the binary.' },
                { type: 'text', content: 'Write one config file.' },
              ],
            },
          ],
        },
      ],
    })
  ).rejects.toThrow(/panels[\s\S]*children|children[\s\S]*panels/)
}

/**
 * ─── THE PANEL-PAYLOAD FIXTURE (APP-PAGES-TABS-023 / -024) ─────────────────
 *
 * Three lenses on one tab set, addressed by `?tab=`, reduced from an operator console page
 * (`src/admin/config/pages/data/organisation.ts` — findings, matrix, map):
 *
 *  - `prose`   — a large body of known size. The byte quantum.
 *  - `summary` — markup the server COMPOSES, carrying no island. The positive control for -024.
 *  - `map` — the same composition with an island (`chart`) inside it. The case of `-024`: the
 *   island host AND the server-composed prose around it reach the document.
 *
 * `summary` composes markup rather than binding a data source DELIBERATELY. The
 * axis -024 turns on is whether a panel body carries `data-island`; a
 * server-side read would add a second failure mode, and a control that can fail for a second reason
 * is not a control.
 *
 * Every marker below is plain ASCII with no quotes, so it reads the SAME in the
 * document and inside the JSON- and HTML-escaped island props. That is what
 * makes an occurrence COUNT a meaningful oracle: a marker that escaped
 * differently in the two places would read 1 in each and say nothing about
 * whether the panel was paid for twice.
 */
const PROSE_SENTINEL = 'tabs-payload-prose-sentinel'
const SUMMARY_TESTID = 'tabs-payload-summary'
const MAP_TESTID = 'tabs-payload-map'
const SUMMARY_BLURB = 'The same grants, read as text.'
const MAP_BLURB = 'The same grants, drawn as a figure.'

/** The chart lens reads this client-side; nothing server-side ever calls it. */
const REACH_ENDPOINT = '/api/test/tabs-payload-reach'

/**
 * ~116 KB of panel body in which the sentinel appears EXACTLY ONCE.
 *
 * Both properties are load-bearing and neither is decoration. The bulk makes a
 * second copy unmissable in a byte count; the single sentinel makes the
 * occurrence count read 1 per rendered copy, so a count of 2 means "carried
 * twice" and cannot mean anything else.
 */
const PROSE_FILLER = 'Every lens on this page is one panel of one tab set. '.repeat(2200)
const PROSE_BODY = `${PROSE_SENTINEL}. ${PROSE_FILLER}`

/** Occurrences of a literal — `String.split` rather than a built regex, so a marker is never a pattern. */
const countOccurrences = (haystack: string, needle: string): number =>
  haystack.split(needle).length - 1

/**
 * The response with every serialised island payload removed, so what is left is
 * the DOCUMENT: markup a reader without scripting, and a crawler, actually get.
 */
const stripIslandProps = (html: string): string => html.replace(/data-island-props="[^"]*"/g, '')

/**
 * The mirror image — every serialised island payload and nothing else.
 *
 * Every blob on the page rather than the tabs host alone, deliberately: the
 * criterion is that NO island payload carries a panel's rendered markup, and
 * matching the tabs host specifically would tie the assertion to the order
 * React happens to emit two attributes in.
 */
const allIslandPropsBlobs = (html: string): string =>
  (html.match(/data-island-props="[^"]*"/g) ?? []).join('\n')

/**
 * One page, three lenses, deep-linked by `?tab=` — the console shape: `query`
 * opens the parameter with a closed enum and `defaultTab` reads it, so the
 * address is resolved SERVER-side and one boot serves all three lenses.
 */
const buildLensApp = () => ({
  name: 'tabs-payload-app',
  pages: [
    {
      id: '1',
      name: 'lenses',
      path: '/lenses',
      meta: { lang: 'en-US', title: 'Lenses', description: 'Three lenses on one tab set' },
      query: { tab: { default: 'prose', enum: ['prose', 'summary', 'map'] } },
      components: [
        {
          type: 'tabs',
          defaultTab: '$query.tab',
          props: { 'aria-label': 'Lenses' },
          panels: [
            { id: 'prose', label: 'Prose' },
            { id: 'summary', label: 'Summary' },
            { id: 'map', label: 'Map' },
          ],
          children: [
            { type: 'text', element: 'p', content: PROSE_BODY },
            {
              type: 'container',
              element: 'section',
              props: { 'data-testid': SUMMARY_TESTID, 'aria-label': 'Summary' },
              children: [
                { type: 'text', element: 'p', content: SUMMARY_BLURB },
                { type: 'text', element: 'p', content: 'Engineer: read, create, update.' },
              ],
            },
            {
              type: 'container',
              element: 'section',
              props: { 'data-testid': MAP_TESTID, 'aria-label': 'Map' },
              children: [
                { type: 'text', element: 'p', content: MAP_BLURB },
                {
                  type: 'chart',
                  props: { 'aria-label': 'Reach by grant source' },
                  dataSource: { system: { endpoint: REACH_ENDPOINT, rowsKey: 'rows' } },
                  chartType: 'bar',
                  xAxis: { field: 'source' },
                  series: [{ field: 'reach', label: 'Reach' }],
                  emptyMessage: 'Nothing to draw.',
                },
              ],
            },
          ],
        },
      ],
    },
  ],
})

const runTabs023 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: three lenses on one tab set, the first of them addressed and large.
  await startServerWithSchema(buildLensApp())

  // WHEN: the FIRST response is read — no browser, no hydration. These are the
  // bytes every visitor pays before anything has decided it needs anything.
  const rawHtml = await (await page.request.get('/lenses')).text()
  const documentHtml = stripIslandProps(rawHtml)
  const blobs = allIslandPropsBlobs(rawHtml)
  const bytes = Buffer.byteLength(rawHtml, 'utf8')

  const counts = {
    prose: countOccurrences(rawHtml, PROSE_SENTINEL),
    summary: countOccurrences(rawHtml, SUMMARY_TESTID),
    map: countOccurrences(rawHtml, MAP_TESTID),
  }
  const measured =
    `first response ${String(bytes)} B, panel body ${String(PROSE_BODY.length)} B, ` +
    `island props ${String(blobs.length)} B, marker occurrences ` +
    `prose=${String(counts.prose)} summary=${String(counts.summary)} map=${String(counts.map)}`

  // THE CONTROLS, first and in this order, because half the assertions below are
  // ABSENCES and each one passes trivially against a page that rendered no tab
  // set at all.
  expect(rawHtml).toContain('data-island="tabs"')
  expect(blobs).toContain('defaultTab')

  // THEN: the addressed lens is in the DOCUMENT, exactly once — markup a reader
  // without scripting, and a crawler, actually get. "At most once" is satisfied
  // by zero, and zero is a lens that went missing.
  expect(countOccurrences(documentHtml, PROSE_SENTINEL), measured).toBe(1)

  // AND it is NOT also in the island props. The one lens the visitor is reading is paid for ONCE,
  // as markup they can read, never a second time escaped inside an attribute nobody can.
  expect(blobs, measured).not.toContain(PROSE_SENTINEL)

  // AND the lenses nobody addressed are NOT in the document. Server-rendering them alongside the
  // addressed one is the exact thing `ADMIN-DASHBOARD-ORGANISATION-008` denies ("a page that ships
  // BOTH panels and lets the client hide one"). This is that denial in its platform form, asserted
  // here rather than assumed there.
  expect(documentHtml, measured).not.toContain(SUMMARY_TESTID)
  expect(documentHtml, measured).not.toContain(MAP_TESTID)

  // AND the addressed lens is carried EXACTLY once across the whole response:
  // one copy, in one place. A marker occurs once per rendered copy, so 2 is a lens paid for twice
  // and 0 is a lens that went missing, which `toBeLessThanOrEqual(1)` would have allowed.
  expect(counts.prose, measured).toBe(1)

  // AND the lenses nobody addressed are carried ZERO times: they are fetched on activation, which
  // APP-PAGES-TABS-025 asserts.
  expect(counts.summary, measured).toBe(0)
  expect(counts.map, measured).toBe(0)

  // AND the consequence the bound exists for: a response under TWICE the
  // addressed panel, i.e. bounded by the panels summed once plus chrome. A page
  // carrying that panel once cannot reach the bound whatever the rest of it
  // weighs — the two small lenses and the whole of the page chrome together are
  // a rounding error against 116 KB — and a page carrying it twice cannot stay
  // under it. The bound is design-neutral: it says nothing about WHERE a lens
  // is carried, only that none of them is carried a second time.
  expect(bytes, measured).toBeLessThan(PROSE_BODY.length * 2)
}

/**
 * A lens nobody addressed is not in the first response AT ALL, and arrives when it is asked for.
 */
const runTabs025 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: three lenses on one tab set, the first of them addressed.
  await startServerWithSchema(buildLensApp())

  // WHEN: the first response is read on the default address.
  const rawHtml = await (await page.request.get('/lenses')).text()

  // THE CONTROLS: the tab set is on the page, and the lens that WAS addressed
  // is in it. Both absences below hold trivially on a page with no tab set.
  expect(rawHtml).toContain('data-island="tabs"')
  expect(countOccurrences(stripIslandProps(rawHtml), PROSE_SENTINEL)).toBe(1)

  // THEN: neither unaddressed lens is anywhere in the response — not in the
  // document, and not escaped in the island props either. A visitor reading one
  // lens pays for one lens.
  expect(rawHtml).not.toContain(SUMMARY_TESTID)
  expect(rawHtml).not.toContain(MAP_TESTID)

  // AND asking for one produces it, so the deferral above is a fetch rather
  // than a loss. Without this the two absences are satisfied by a tab set whose
  // other lenses simply do not work.
  await page.goto('/lenses')
  await page.getByRole('tab', { name: 'Summary' }).click()
  await expect(page.getByTestId(SUMMARY_TESTID)).toBeVisible()
  await expect(page.getByTestId(SUMMARY_TESTID)).toContainText(SUMMARY_BLURB)
}

const runTabs024 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: the same three lenses, each one addressable.
  await startServerWithSchema(buildLensApp())

  // THE POSITIVE CONTROL, in the same run: the sibling lens whose body the server COMPOSES is in
  // the document, so a failure further down is about an island-hosted panel and not about the
  // marker or the address.
  const summaryHtml = await (await page.request.get('/lenses?tab=summary')).text()
  expect(stripIslandProps(summaryHtml)).toContain(`data-testid="${SUMMARY_TESTID}"`)
  expect(stripIslandProps(summaryHtml)).toContain(SUMMARY_BLURB)

  // AND the ADDRESS is what chose it: two addresses that resolved client-side
  // would hand back byte-identical documents.
  const bareHtml = await (await page.request.get('/lenses')).text()
  expect(summaryHtml).not.toEqual(bareHtml)

  // WHEN: the lens whose body is an ISLAND is the one the URL names.
  const mapHtml = await (await page.request.get('/lenses?tab=map')).text()
  const mapDocument = stripIslandProps(mapHtml)
  const measured = `map document ${String(mapDocument.length)} B of ${String(mapHtml.length)} B raw`

  // THEN: that lens is in the server-rendered document too, in all three of its
  // parts. The region the author named, so a reader without scripting lands on
  // the lens the URL promised rather than on the default one…
  expect(mapDocument, measured).toContain(`data-testid="${MAP_TESTID}"`)
  // …the prose the server composed AROUND the island, which needs no client at
  // all and is the half a crawler reads…
  expect(mapDocument, measured).toContain(MAP_BLURB)
  // …and the island host itself, so the client mounts onto a skeleton the
  // document already carries instead of one it has to invent.
  expect(mapDocument, measured).toContain('data-island="chart"')
}

/**
 * One quote-free marker per panel of the -044 fixture, so a marker counts once
 * per copy of its panel whichever escaping that copy went through.
 */
const ONCE_MARKERS = {
  views: 'tabs-once-views-marker',
  grid: 'tabs-once-grid-marker',
  kanban: 'tabs-once-kanban-marker',
} as const

/**
 * A documentation tab set that is NOT an address: `defaultTab` is a literal
 * panel id, so every panel's content is part of the page and switching is a
 * client-side swap. Each panel holds prose and a `code` block, the shape whose panel markup would
 * weigh most if it travelled escaped in a `data-island-props` attribute.
 */
const buildOnceApp = () => ({
  name: 'tabs-once-app',
  pages: [
    {
      id: '1',
      name: 'views',
      path: '/views',
      meta: { lang: 'en-US', title: 'Views', description: 'Three views of one table' },
      components: [
        {
          type: 'tabs',
          defaultTab: 'views',
          props: { 'aria-label': 'Views' },
          panels: [
            { id: 'views', label: 'Views' },
            { id: 'grid', label: 'Grid' },
            { id: 'kanban', label: 'Kanban' },
          ],
          children: (['views', 'grid', 'kanban'] as const).map((id) => ({
            type: 'container',
            element: 'section',
            children: [
              { type: 'text', element: 'p', content: `${ONCE_MARKERS[id]} explains this view.` },
              {
                type: 'code',
                props: { language: 'yaml' },
                content: `views:\n  - name: ${id}-board\n    type: ${id}\n`,
              },
            ],
          })),
        },
      ],
    },
  ],
})

/** Undo the HTML attribute escaping React applies to `data-island-props`. */
const decodeAttribute = (value: string): string =>
  value
    .replaceAll('&quot;', '"')
    .replaceAll('&#x27;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')

const runTabs044 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: three panels of prose and code on a tab set that is not an address.
  await startServerWithSchema(buildOnceApp())

  // WHEN: the first response is read, with no browser and no hydration.
  const rawHtml = await (await page.request.get('/views')).text()
  const tabsProps = rawHtml.match(/data-island="tabs"[^>]*?data-island-props="([^"]*)"/)?.[1]
  const counts = Object.fromEntries(
    Object.entries(ONCE_MARKERS).map(([id, marker]) => [id, countOccurrences(rawHtml, marker)])
  )
  const measured =
    `first response ${String(Buffer.byteLength(rawHtml, 'utf8'))} B, tabs props ` +
    `${String(tabsProps?.length ?? -1)} B, marker occurrences ${JSON.stringify(counts)}`

  // THE CONTROLS: the tab set is on the page and its props still name every
  // tab, so the absences below are about panel markup and not about a tab set
  // that rendered nothing.
  expect(tabsProps, measured).toBeDefined()
  const props = JSON.parse(decodeAttribute(tabsProps ?? '{}')) as {
    readonly items?: ReadonlyArray<Record<string, unknown>>
  }
  expect(props.items?.map((item) => [item['id'], item['label']])).toEqual([
    ['views', 'Views'],
    ['grid', 'Grid'],
    ['kanban', 'Kanban'],
  ])

  // THEN: the island props carry ids and labels only: no panel's markup, the
  // addressed one's or any other's.
  expect(
    props.items?.filter((item) => item['content'] !== undefined),
    measured
  ).toEqual([])
  for (const marker of Object.values(ONCE_MARKERS)) {
    expect(tabsProps, measured).not.toContain(marker)
  }

  // AND: every panel is in the response exactly once, so the markup the props do not carry is in
  // the document rather than missing.
  expect(counts, measured).toEqual({ views: 1, grid: 1, kanban: 1 })

  // AND: the props of a three-tab set weigh what three ids and labels weigh.
  expect(tabsProps?.length ?? Number.POSITIVE_INFINITY, measured).toBeLessThan(1024)

  // AND: the island hydrates from the panels the document carries. Opening a
  // tab shows its panel with no request back to the page.
  const pageRequests: string[] = []
  await page.goto('/views')
  await expect(page.getByRole('tabpanel', { name: 'Views' })).toContainText(ONCE_MARKERS.views)
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/views') pageRequests.push(request.url())
  })
  for (const [id, label] of [
    ['grid', 'Grid'],
    ['kanban', 'Kanban'],
  ] as const) {
    await page.getByRole('tab', { name: label }).click()
    const panel = page.getByRole('tabpanel', { name: label })
    await expect(panel).toContainText(ONCE_MARKERS[id])
    await expect(panel).toContainText(`${id}-board`)
  }
  expect(pageRequests).toEqual([])
}

// ── A panel body is text (APP-PAGES-TABS-045, -046) ────────────────────────

const TAB_BODY_HOSTILE_SLUG = '<img src=x onerror=alert(1)>'
const TAB_BODY_HOSTILE_PATH = `/tags/${encodeURIComponent(TAB_BODY_HOSTILE_SLUG)}`
const TAB_BODY_MARKUP_SENTENCE = 'Write <strong>bold</strong> by wrapping a word in two asterisks.'

/**
 * A tag page with two body-string panels: Notes names the route segment,
 * Syntax is a sentence about markup that contains markup. `defaultTab` is a
 * literal id (every panel ships with the page) or `$query.tab` (the tab set is
 * an address: the open panel is server-rendered, the other fetched on opening).
 */
const fieldNotesTabsApp = (defaultTab: 'notes' | '$query.tab') =>
  ({
    name: 'field-notes',
    pages: [
      {
        name: 'tag',
        path: '/tags/:slug',
        ...(defaultTab === '$query.tab'
          ? { query: { tab: { default: 'notes', enum: ['notes', 'syntax'] } } }
          : {}),
        components: [
          {
            type: 'tabs',
            defaultTab,
            panels: [
              { id: 'notes', label: 'Notes', body: 'Notes filed under $param.slug' },
              { id: 'syntax', label: 'Syntax', body: TAB_BODY_MARKUP_SENTENCE },
            ],
          },
        ],
      },
    ],
  }) as const

/** Record every dialog a page opens, dismissing it, so a handler that ran is visible. */
const collectDialogs = (page: Page): string[] => {
  const dialogs: string[] = []
  page.on('dialog', async (dialog) => {
    dialogs.push(dialog.message())
    await dialog.dismiss()
  })
  return dialogs
}

const runTabs045 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: a tag page whose tab set keeps every panel on the page. The
  // Notes body names the route segment; the Syntax body is a sentence about
  // markup, written with the markup in it.
  await startServerWithSchema(fieldNotesTabsApp('notes'))
  const dialogs = collectDialogs(page)

  // WHEN: a visitor opens the tag page with a segment that is itself an image tag
  await page.goto(TAB_BODY_HOSTILE_PATH)

  // THEN: the open panel shows the segment as the words the visitor typed,
  // and no element was made from it
  const notes = page.getByRole('tabpanel', { name: 'Notes' })
  await expect(notes).toHaveText(`Notes filed under ${TAB_BODY_HOSTILE_SLUG}`)
  await expect(notes.locator('img')).toHaveCount(0)

  // AND: the panel opened afterwards shows its author's markup as text too
  await page.getByRole('tab', { name: 'Syntax', exact: true }).click()
  const syntax = page.getByRole('tabpanel', { name: 'Syntax' })
  await expect(syntax).toHaveText(TAB_BODY_MARKUP_SENTENCE)
  await expect(syntax.locator('strong')).toHaveCount(0)
  expect(dialogs).toEqual([])
}

const runTabs046 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: the same tag page, its tab set bound to `?tab=`, so the addressed
  // panel is rendered on the server and the other is fetched when opened
  await startServerWithSchema(fieldNotesTabsApp('$query.tab'))
  const dialogs = collectDialogs(page)

  // WHEN: a visitor opens the Notes tab by its address, with a hostile segment
  await page.goto(`${TAB_BODY_HOSTILE_PATH}?tab=notes`)

  // THEN: the server-rendered panel shows the segment as text
  const notes = page.getByRole('tabpanel', { name: 'Notes' })
  await expect(notes).toHaveText(`Notes filed under ${TAB_BODY_HOSTILE_SLUG}`)
  await expect(notes.locator('img')).toHaveCount(0)

  // AND: the panel fetched on opening shows its author's markup as text
  await page.getByRole('tab', { name: 'Syntax', exact: true }).click()
  const syntax = page.getByRole('tabpanel', { name: 'Syntax' })
  await expect(syntax).toHaveText(TAB_BODY_MARKUP_SENTENCE)
  await expect(syntax.locator('strong')).toHaveCount(0)
  expect(dialogs).toEqual([])

  // AND: the first response carries the segment escaped, never as a tag
  const html = await (await page.request.get(`${TAB_BODY_HOSTILE_PATH}?tab=notes`)).text()
  expect(html).not.toContain(TAB_BODY_HOSTILE_SLUG)
}

test.describe('US-PAGES-LAYOUT-TABS-CONTAINER-001: tab container', () => {
  test(
    "APP-PAGES-TABS-001: type: 'tabs' is a valid component type",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a tabs component
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'product',
            path: '/product',
            components: [
              {
                type: 'tabs',
                defaultTab: 'overview',
                panels: [
                  { id: 'overview', label: 'Overview', body: 'Product overview content.' },
                  { id: 'reviews', label: 'Reviews', body: 'User reviews here.' },
                ],
              },
            ],
          },
        ],
      })
      // WHEN: the page renders (after island hydration)
      await page.goto('/product')
      // THEN: the tabs component renders with a tablist and tab buttons
      await expect(page.getByRole('tablist')).toBeVisible()
      await expect(page.getByRole('tab', { name: 'Overview' })).toBeVisible()
      await expect(page.getByRole('tab', { name: 'Reviews' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-TABS-002: an entry of tabs.panels[] renders a tab trigger and its body',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a tabs component whose strip is declared as `panels[]` data.
      //
      // The entry carries `id` / `label` / `body` at its own top level.
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'product',
            path: '/product',
            components: [
              {
                type: 'tabs',
                defaultTab: 'a',
                panels: [{ id: 'a', label: 'Tab A', body: 'Content A' }],
              },
            ],
          },
        ],
      })
      // WHEN: the page renders
      await page.goto('/product')
      // THEN: the entry renders as a tab + its body content
      await expect(page.getByRole('tab', { name: 'Tab A' })).toBeVisible()
      await expect(page.getByText('Content A')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-TABS-004: a panel entry’s label provides the tab trigger label',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a panel entry with a label (the island draws no icon on a tab, so this validates the
      // label)
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'p',
            path: '/p',
            components: [
              {
                type: 'tabs',
                defaultTab: 'overview',
                panels: [{ id: 'overview', label: 'Overview', body: 'Overview body' }],
              },
            ],
          },
        ],
      })
      // WHEN: the page renders
      await page.goto('/p')
      // THEN: the tab label is visible on the tab trigger
      await expect(page.getByRole('tab', { name: 'Overview' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-TABS-005: defaultTab sets the initially active tab',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: tabs with defaultTab pointing to the second tab's id
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'p',
            path: '/p',
            components: [
              {
                type: 'tabs',
                defaultTab: 'second',
                panels: [
                  { id: 'first', label: 'First', body: 'First content' },
                  { id: 'second', label: 'Second', body: 'Second content' },
                ],
              },
            ],
          },
        ],
      })
      // WHEN: the page renders
      await page.goto('/p')
      // THEN: the second tab panel content is visible initially
      await expect(page.getByText('Second content')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-TABS-006: disabled: true on a panel entry makes the tab non-activatable',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a panel entry with disabled: true
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'p',
            path: '/p',
            components: [
              {
                type: 'tabs',
                defaultTab: 'active',
                panels: [
                  { id: 'active', label: 'Active', body: 'Active content' },
                  {
                    id: 'disabled-tab',
                    label: 'Disabled',
                    disabled: true,
                    body: 'Disabled content',
                  },
                ],
              },
            ],
          },
        ],
      })
      // WHEN: the page renders
      await page.goto('/p')
      const disabledTab = page.getByRole('tab', { name: 'Disabled' })
      await expect(disabledTab).toBeVisible()
      // THEN: the disabled tab is marked disabled (data-disabled or aria-disabled)
      await expect(disabledTab).toBeDisabled()
      // AND: clicking it does NOT switch the panel.
      // eslint-disable-next-line playwright/no-force-option -- we deliberately bypass the actionability check to verify the disabled state's runtime no-op
      await disabledTab.click({ force: true }).catch(() => {
        /* disabled clicks may throw — that's expected */
      })
      await expect(page.getByText('Active content')).toBeVisible()
      await expect(page.getByText('Disabled content')).toBeHidden()
    }
  )

  test(
    'APP-PAGES-TABS-003: every entry of panels[] renders a tab button, whether its body is a string or a child component',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a tab set that MIXES the two body forms — two panels carrying
      // their own `body` string, one whose body is a real child component.
      //
      // The strip is built from `panels[]` ALONE, so an entry must produce a trigger whether or not
      // it also owns a `children` slot.
      //
      // This is also the mixed shape the length rule refuses to make implicit.
      // Because the alignment is positional, the two string-bodied panels take
      // a `children` slot they do not read — `body` wins — purely to keep the
      // arrays the same length. That is the documented KNOWN LIMITATION, shown
      // here rather than worked around.
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'product',
            path: '/product',
            components: [
              {
                type: 'tabs',
                defaultTab: 'one',
                panels: [
                  { id: 'one', label: 'First Tab', body: 'First body' },
                  { id: 'two', label: 'Second Tab', body: 'Second body' },
                  { id: 'three', label: 'Third Tab' },
                ],
                children: [
                  { type: 'text', content: 'Unread placeholder for the first panel' },
                  { type: 'text', content: 'Unread placeholder for the second panel' },
                  { type: 'text', content: 'Third body' },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: User navigates to the page
      await page.goto('/product')

      // THEN: every entry produced a tab button, both body forms included
      await expect(page.getByRole('tab', { name: 'First Tab' })).toBeVisible()
      await expect(page.getByRole('tab', { name: 'Second Tab' })).toBeVisible()
      await expect(page.getByRole('tab', { name: 'Third Tab' })).toBeVisible()

      // AND: the entry's own `body` string wins over its `children` slot, so the
      // placeholder never reaches the page. Without this the assertions above
      // would hold even if the two arrays had been concatenated rather than
      // aligned.
      await expect(page.getByRole('tabpanel', { name: 'First Tab' })).toContainText('First body')
      await expect(page.getByText('Unread placeholder for the first panel')).toHaveCount(0)

      // AND: the third panel, which has no `body`, renders the child aligned to
      // its own index — not the first child, and not the last.
      await page.getByRole('tab', { name: 'Third Tab' }).click()
      await expect(page.getByRole('tabpanel', { name: 'Third Tab' })).toContainText('Third body')
    }
  )

  // ── SSR + code-in-tabs (@spec) ───────────────────────────────────────

  test(
    'APP-PAGES-TABS-012: the default panel content is server-rendered, not a skeleton',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a tabbed hero — the shape a marketing page uses to showcase demo
      // WHEN: the raw server response is read — no browser, no hydration
      // THEN: the default panel's label and body are present as real rendered
      await runTabs012({ startServerWithSchema, page })
      // The workflow ends with no skeleton left in the selected panel.
      await expect(page.getByRole('tabpanel').first().locator('.animate-pulse')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-TABS-011: code inside a tab panel is highlighted and its copy button works after activation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, context }) => {
      // GIVEN: clipboard permission and a feature-to-config panel set — the
      // WHEN: the reader activates the second tab — a panel that mounts AFTER
      // THEN: the code in the newly activated panel is Shiki-highlighted
      await runTabs011({ startServerWithSchema, page, context })
      // The workflow ends with exactly one tab still selected.
      await expect(page.getByRole('tab', { selected: true })).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-TABS-013: a $t: tab label renders the translated caption, in both placements and every locale',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a tabbed showcase whose captions are translation references, in
      // BOTH places an author can put a tab label:
      //   - `content.label` — the canonical form; `content` is a top-level field
      //     and `$t:` substitution runs over `props` only;
      //   - `props.label` — the form that LOOKS like it should work, because
      //     props ARE substituted... except `buildTabsItems` reads the raw child
      //     off the parent's `children`, discarding the substituted copy.
      // Both therefore have to be resolved by the tabs renderer itself. A tab
      // caption that cannot be translated makes a tabbed hero unusable for any
      // app with more than one locale, and the failure is silent: the reader
      // simply sees `$t:apps.crm.name` painted on the tab.
      const tabs = {
        type: 'tabs' as const,
        // Neither panel's id may depend on the ACTIVE LOCALE, or `defaultTab`
        // would match on one language and silently match nothing on the other.
        defaultTab: 'apps-projects-name',
        panels: [
          { id: 'crm', label: '$t:apps.crm.name', body: 'CRM body' },
          { id: 'helpdesk', label: '$t:apps.helpdesk.name' },
          {
            // No `id`: it is derived from the label. The derivation has to run
            // on the TRANSLATION KEY, not on the resolved caption — a
            // caption-derived id would be `projects` in English and `projets` in
            // French, so this `defaultTab` could only ever work in one locale.
            label: '$t:apps.projects.name',
            body: 'Projects body',
          },
        ],
        // The middle panel's body is a component, so all three take a slot.
        children: [
          { type: 'text' as const, content: 'Unread placeholder for the CRM panel' },
          { type: 'text' as const, content: 'Helpdesk body' },
          { type: 'text' as const, content: 'Unread placeholder for the Projects panel' },
        ],
      }
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English' },
            { code: 'fr', locale: 'fr-FR', label: 'Français' },
          ],
          translations: {
            en: {
              'apps.crm.name': 'Sovrium CRM',
              'apps.helpdesk.name': 'Helpdesk',
              'apps.projects.name': 'Projects',
            },
            fr: {
              'apps.crm.name': 'CRM Sovrium',
              'apps.helpdesk.name': 'Assistance',
              'apps.projects.name': 'Projets',
            },
          },
        },
        pages: [
          {
            id: '1',
            name: 'showcase-en',
            path: '/showcase',
            meta: { lang: 'en', title: 'Showcase', description: 'Demo apps by tab' },
            components: [tabs],
          },
          {
            id: '2',
            name: 'showcase-fr',
            path: '/vitrine',
            meta: { lang: 'fr', title: 'Vitrine', description: 'Applications de démonstration' },
            components: [tabs],
          },
        ],
      })

      // WHEN: the English page renders
      await page.goto('/showcase')

      // THEN: every caption is the TRANSLATED string
      await expect(page.getByRole('tab', { name: 'Sovrium CRM' })).toBeVisible()
      await expect(page.getByRole('tab', { name: 'Helpdesk' })).toBeVisible()
      await expect(page.getByRole('tab', { name: 'Projects' })).toBeVisible()

      // AND: the raw `$t:` reference appears NOWHERE on the page. This is the
      // symptom a reader actually sees, and it is trivially greppable — asserted
      // against the served HTML with the island payload and the translation
      // catalogue stripped, since both legitimately carry the unresolved tokens.
      const rawHtml = await (await page.request.get('/showcase')).text()
      const rendered = rawHtml
        .replace(/data-island-props="[^"]*"/g, '')
        .replace(/data-language-switcher-config="[^"]*"/g, '')
        .replace(/data-page-meta="[^"]*"/g, '')
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '')
      expect(rendered).not.toContain('$t:')

      // AND: the id derived from a `$t:` label is stable, so `defaultTab` finds
      // its panel
      await expect(page.getByRole('tabpanel', { name: 'Projects' })).toContainText('Projects body')

      // WHEN: the French page renders the very same component
      await page.goto('/vitrine')

      // THEN: the captions follow the locale
      await expect(page.getByRole('tab', { name: 'CRM Sovrium' })).toBeVisible()
      await expect(page.getByRole('tab', { name: 'Assistance' })).toBeVisible()
      await expect(page.getByRole('tab', { name: 'Projets' })).toBeVisible()

      // AND: `defaultTab` still resolves — the derived id did NOT move with the
      // translated caption
      await expect(page.getByRole('tabpanel', { name: 'Projets' })).toContainText('Projects body')
    }
  )

  // ── Rich tab triggers + genuine vertical layout (@spec) ─────────────
  //
  // `description` on the panel entry adds a second line to the trigger, so a tab set that names
  // nine features can say what each of them does without opening it.
  //
  // It is a declared field of `TabPanelSchema`, alongside `label`.

  test(
    'APP-PAGES-TABS-014: a panel entry’s description renders as a second line on the trigger',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a feature section — the shape this capability exists for: a
      // WHEN: the page renders
      // THEN: the trigger shows the caption AND its description
      await runTabs014({ startServerWithSchema, page })
      // The workflow ends with the rich trigger named for assistive tech.
      await expect(page.getByRole('tab', { name: 'Billing', exact: true })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-TABS-015: a described trigger keeps the label alone as its accessible name, with the description associated via aria-describedby',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a tabbed hero whose triggers carry a subtitle.
      // WHEN: the page renders
      // THEN: the description IS rendered inside the trigger. Asserting this
      await runTabs015({ startServerWithSchema, page })
      // The workflow ends with the Projects panel selected and populated.
      await expect(page.getByRole('tabpanel', { name: 'Projects', exact: true })).toBeVisible()
    }
  )

  // ── The positional-alignment refusal (@spec) ─────────────────────────────

  test(
    'APP-PAGES-TABS-020: declaring a different number of panels and children is refused by name at decode',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN — THE POSITIVE CONTROL, FIRST. The same shape with the arrays the
      // SAME length boots and renders. Without this the refusal below proves
      // nothing: a boot that fails for any other reason — a bad page, a
      // rejected component — would satisfy `rejects.toThrow` just as well.
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [
              {
                type: 'tabs',
                defaultTab: 'install',
                panels: [
                  { id: 'install', label: 'Install' },
                  { id: 'configure', label: 'Configure' },
                ],
                children: [
                  { type: 'text', content: 'Download the binary.' },
                  { type: 'text', content: 'Write one config file.' },
                ],
              },
            ],
          },
        ],
      })
      await page.goto('/docs')
      await expect(page.getByRole('tab', { name: 'Install' })).toBeVisible()
      await expect(page.getByRole('tabpanel', { name: 'Install' })).toContainText(
        'Download the binary.'
      )

      // WHEN: a third tab is added and its body is NOT — the off-by-one an
      // author actually makes, and the one a rendered page cannot show them.
      // Every tab after the mistake would silently display the body belonging
      // to the tab before it.
      //
      // THEN: the boot is REFUSED, and the message names both keys so the
      // author knows which two arrays to count rather than being told only
      // that something about `tabs` is wrong.
      await expect(
        startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              id: '1',
              name: 'docs',
              path: '/docs',
              components: [
                {
                  type: 'tabs',
                  defaultTab: 'install',
                  panels: [
                    { id: 'install', label: 'Install' },
                    { id: 'configure', label: 'Configure' },
                    { id: 'deploy', label: 'Deploy' },
                  ],
                  children: [
                    { type: 'text', content: 'Download the binary.' },
                    { type: 'text', content: 'Write one config file.' },
                  ],
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/panels[\s\S]*children|children[\s\S]*panels/)
    }
  )

  test(
    'APP-PAGES-TABS-023: a tab set carries each panel markup once, not once addressed and once more inside the island props',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // Server-rendering every panel is the exact thing `ADMIN-DASHBOARD-ORGANISATION-008` denies
      // in as many words, and `-018` repeats the denial. That leaves fetch-on-activation, which is
      // its own criterion (APP-PAGES-TABS-025).
      //
      // What is held here: each panel is paid for ONCE.
      //
      // GIVEN: three lenses on one tab set, the first addressed and 116 KB long
      // WHEN: the first response is read — no browser, no hydration
      // THEN: the addressed lens is carried exactly once, in the document, the others not at all,
      // and the response stays under twice that lens
      await runTabs023({ startServerWithSchema, page })

      // The workflow ends with the addressed lens READABLE in a browser, so the
      // byte accounting above is about a page that works rather than about a
      // page that merely weighs the right amount.
      await page.goto('/lenses')
      await expect(page.getByRole('tabpanel', { name: 'Prose' })).toContainText(PROSE_SENTINEL)
    }
  )

  test(
    'APP-PAGES-TABS-025: a lens nobody addressed is fetched on activation rather than shipped in the first response',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // The deferral applies to ONE kind of tab set, and picking that kind is what makes it cost
      // nothing.
      //
      // APP-PAGES-TABS-023 next door settles that a panel is carried once. This one goes further: a
      // panel nobody asked for is not carried at all. Deferring the unaddressed lenses to a fetch
      // could cost three things:
      //
      //   1. A RESERVED QUERY PARAMETER on every page URL, so a panel can be
      //      asked for by address. That is public config surface — it collides
      //      with any app that already declares a `query` property of that name.
      //   2. A PAGE-CACHE RULE for it. `buildPageCacheKey` keys off DECLARED query properties
      //   alone.
      //   3. ONE PAGE ROUND TRIP PER TAB ACTIVATION, where the switch is otherwise instant and
      //   offline-safe.
      //
      // NONE OF THE THREE IS PAID. The deferral applies only where `defaultTab`
      // binds to a DECLARED `page.query` property — `defaultTab: '$query.tab'`,
      // the shape this fixture is written in and the one the operator console's lens pages use. The
      // parameter is then the author's own, so nothing is reserved and nothing collides (1); it is
      // declared, so `pageQueryVariantKey` already varies the cache key on it and there is no rule
      // to add (2); and the round trip is paid only by a tab set the author made an address, every
      // other one keeping its panels on the page (3). An author who wrote `$query.tab` has said the
      // tab is a URL, so no `AppSchema` key asks them again.
      //
      // GIVEN: three lenses on one tab set, one of them addressed
      // WHEN: the first response is read on the default address
      // THEN: neither unaddressed lens is in it at all, and activating one
      // produces it — so the deferral is a fetch and not a loss
      await runTabs025({ startServerWithSchema, page })

      // The workflow ends on the half the helper does not assert: activating a
      // deferred lens puts it in the ADDRESS. Without it the fetch is a private
      // client trick, and the panel a reader just opened is not one they can
      // link to, bookmark, or come back to with Back — which is the whole of
      // what binding `defaultTab` to a declared query property is for.
      await page.goto('/lenses')
      await page.getByRole('tab', { name: 'Summary' }).click()
      await expect(page.getByTestId(SUMMARY_TESTID)).toBeVisible()
      await expect(page).toHaveURL(/[?&]tab=summary(?:&|$)/)
    }
  )

  test(
    'APP-PAGES-TABS-024: the addressed panel is server-rendered even when its body is an island host',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // The addressed panel is server-rendered even when its body holds an island: the region the
      // author named, the prose the server composed around the island, and the island host.
      // `mountIslandsWithin` skips a marker its scan detached, so the nested island mounts ONCE,
      // inside the panel the tabs island re-injects.
      //
      // This is the general form of `ADMIN-DASHBOARD-ORGANISATION-018`
      // (`specs/admin/console/dashboard/organisation.spec.ts`), which stays as the
      // app-level witness: a console whose third lens silently requires
      // JavaScript has lost something the other two keep.
      //
      // GIVEN: the same three lenses, each one addressable by `?tab=`
      // WHEN: the lens whose body holds an island is the one the URL names
      // THEN: its region, its composed prose and its island host are all in the document
      await runTabs024({ startServerWithSchema, page })

      // The workflow ends with that lens MOUNTED in a browser, not merely
      // present in the document.
      await page.goto('/lenses?tab=map')
      await expect(page.getByTestId(MAP_TESTID)).toBeVisible()
    }
  )

  test(
    'APP-PAGES-TABS-044: a tab set that is not an address carries ids and labels in its island props, and its panels once, in the document',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // A tab set whose `defaultTab` is a literal id keeps every panel on the
      // page, so a switch stays a client-side swap. Panel markup escaped inside `data-island-props`
      // would cost more than the same markup in the document and be invisible to a crawler, so the
      // props only name the tabs, and the island takes each panel's markup from the server-rendered
      // host by its id.
      //
      // GIVEN: three panels of prose and code, not addressed by the URL
      // WHEN: the first response is read, then the page is opened in a browser
      // THEN: the props carry ids and labels only, each panel is in the response
      // exactly once, and opening a tab shows its panel with no request back
      await runTabs044({ startServerWithSchema, page })

      // The workflow ends on the last panel opened, readable as code.
      await expect(page.getByRole('tabpanel', { name: 'Kanban' }).locator('pre')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-TABS-045: a panel body is text: a route value it names, and markup its author typed, are shown as written in every panel',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a tag page whose tab set keeps every panel on the page
      // WHEN: a visitor opens it with a segment that is itself an image tag
      // THEN: both panels show their body as text, and no dialog opens
      await runTabs045({ startServerWithSchema, page })

      // AND: a harmless segment still fills the same panel (the control)
      await page.goto('/tags/sailing')
      await expect(page.getByRole('tabpanel', { name: 'Notes' })).toHaveText(
        'Notes filed under sailing'
      )
    }
  )

  test(
    'APP-PAGES-TABS-046: in a tab set that is an address, the panel the address opens and a panel fetched later both show their body as text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the same tag page, its tab set bound to `?tab=`
      // WHEN: a visitor opens the Notes tab by its address, then the Syntax tab
      // THEN: the server-rendered panel and the fetched one show their body as text
      await runTabs046({ startServerWithSchema, page })

      // AND: a harmless segment still fills the addressed panel (the control)
      await page.goto('/tags/sailing?tab=notes')
      await expect(page.getByRole('tabpanel', { name: 'Notes' })).toHaveText(
        'Notes filed under sailing'
      )
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-TABS-BASIC-REGRESSION: full workflow regression',
    { tag: '@regression' },
    async ({
      page,
      startServerWithSchema,
      context,
      executeQuery,
      createAuthenticatedUser,
      signIn,
    }) => {
      // APP-PAGES-TABS-011, -012, -014, -015 and -020 each need a fixture THIS app
      // does not have — a `code` component with a configured Shiki theme, a
      // clipboard grant, a described trigger, a vertical set, a deliberately
      // mismatched pair of arrays. Rather than reshape one fixture to carry all
      // of them, each runs its own boot from an extracted `runTabsNNN` helper and
      // is invoked as a step below. -020 goes LAST because its second boot is
      // meant to fail, so nothing may depend on the server after it.
      //
      // APP-PAGES-TABS-013 IS covered inline: the `overview` caption is authored as
      // a `$t:` reference whose translation is the literal string the other steps
      // already assert, so every step exercises the localization path for real.

      // GIVEN: an app with tabs container including a disabled tab
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [{ code: 'en', locale: 'en-US', label: 'English' }],
          translations: { en: { 'tabs.overview': 'Overview' } },
        },
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            meta: { lang: 'en', title: 'Docs', description: 'Tabbed documentation' },
            components: [
              {
                type: 'tabs',
                defaultTab: 'overview',
                panels: [
                  { id: 'overview', label: '$t:tabs.overview', body: 'Overview content.' },
                  { id: 'api', label: 'API', disabled: true, body: 'API content.' },
                ],
              },
            ],
          },
        ],
      })

      await page.goto('/docs')
      await expect(page.getByRole('tablist')).toBeVisible()

      await test.step('APP-PAGES-TABS-001: tabs renders a tablist', async () => {
        await expect(page.getByRole('tablist')).toBeVisible()
      })

      await test.step('APP-PAGES-TABS-002: each panels[] entry renders a trigger', async () => {
        await expect(page.getByRole('tab', { name: 'Overview' })).toBeVisible()
        await expect(page.getByRole('tab', { name: 'API' })).toBeVisible()
      })

      await test.step('APP-PAGES-TABS-003: tab buttons show their caption', async () => {
        await expect(page.getByRole('tab', { name: 'Overview' })).toContainText('Overview')
      })

      await test.step('APP-PAGES-TABS-004: the caption routes to the tab trigger', async () => {
        await expect(page.getByRole('tab', { name: 'API' })).toContainText('API')
      })

      await test.step('APP-PAGES-TABS-005: defaultTab sets initially active panel', async () => {
        await expect(page.getByText('Overview content.')).toBeVisible()
      })

      await test.step('APP-PAGES-TABS-006: disabled tab is non-activatable', async () => {
        await expect(page.getByRole('tab', { name: 'API' })).toBeDisabled()
        await expect(page.getByText('API content.')).toBeHidden()
      })

      await test.step('APP-PAGES-TABS-013: a $t: tab label renders translated, never raw', async () => {
        // The `overview` caption is authored as `$t:tabs.overview`. Reaching this
        // step having already matched `getByRole('tab', { name: 'Overview' })`
        // proves it resolved; this asserts the raw reference leaked nowhere.
        const rendered = (await (await page.request.get('/docs')).text())
          .replace(/data-island-props="[^"]*"/g, '')
          .replace(/data-language-switcher-config="[^"]*"/g, '')
          .replace(/data-page-meta="[^"]*"/g, '')
          .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '')
        expect(rendered).not.toContain('$t:')
      })

      await test.step('APP-PAGES-TABS-011: a code fence inside a tab keeps its copy button working', async () => {
        await runTabs011({ startServerWithSchema, page, context })
      })

      await test.step('APP-PAGES-TABS-012: the default tab panel is server-rendered, not a hydration skeleton', async () => {
        await runTabs012({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-TABS-014: a rich tab trigger still exposes its plain accessible name', async () => {
        await runTabs014({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-TABS-015: a vertical tab set still pairs each trigger with its panel', async () => {
        await runTabs015({ startServerWithSchema, page })
      })

      // LAST, because it reboots the server and the second boot is meant to fail.
      await test.step('APP-PAGES-TABS-020: a panels/children length mismatch is refused by name at decode', async () => {
        await runTabs020({ startServerWithSchema, page })
      })

      {
        // A story starts on the page the test started on.
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })

        await test.step('APP-PAGES-TABS-BASIC-REGRESSION-2: a tab set ships each panel once, and ships the addressed one whatever it holds — APP-PAGES-TABS-023: no island payload carries a panel markup, and none is carried twice', async () => {
          await runTabs023({ startServerWithSchema: freshOnFirstBoot(startServerWithSchema), page })
        })

        await test.step('APP-PAGES-TABS-025: an unaddressed lens is not in the first response, and arrives when asked for', async () => {
          await runTabs025({ startServerWithSchema, page })
        })

        await test.step('APP-PAGES-TABS-024: an island-hosted addressed panel is in the server-rendered document', async () => {
          await runTabs024({ startServerWithSchema, page })
        })

        await test.step('APP-PAGES-TABS-044: a tab set that is not an address carries ids and labels in its island props, and its panels once, in the document', async () => {
          await runTabs044({ startServerWithSchema, page })
        })
      }

      {
        // A story starts on the page the test started on.
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })

        await test.step('APP-PAGES-TABS-BASIC-REGRESSION-3: a reader picks an install method from tabs whose active label stays legible', async () => {
          await startServerWithSchema(installTabsApp, { freshDatabase: true })
        })

        await test.step('APP-PAGES-TABS-033: the active label reaches 4.5:1', async () => {
          await page.goto('/install')
          // The server-rendered strip is plain spans with no `role="tab"`; the
          // triggers exist only once the island mounts, so wait for it as
          // APP-PAGES-TABS-033 does before reading the contrast.
          await expect(page.getByRole('tab', { name: 'macOS · Linux' })).toHaveAttribute(
            'aria-selected',
            'true'
          )
          const active = (await tabLabelContrasts(page)).find((tab) => tab.selected)
          expect(active?.ratio ?? 0).toBeGreaterThanOrEqual(4.5)
        })
      }

      {
        // ── Story: APP-PAGES-TABS-LINE-REGRESSION (-034)
        await test.step('APP-PAGES-TABS-LINE-REGRESSION: a workspace admin moves through the settings drawn as a line tab list', async () => {
          await startServerWithSchema(settingsTabsApp, { freshDatabase: true })
          await page.goto('/settings')
        })

        await test.step('APP-PAGES-TABS-034: the line list names its variant and still switches panels', async () => {
          const lineList = page.locator('#line-tabs').getByRole('tablist')
          await expect(lineList).toHaveAttribute('data-variant', 'line')
          await expect(page.locator('#default-tabs').getByRole('tablist')).toHaveAttribute(
            'data-variant',
            'default'
          )
          await lineList.getByRole('tab', { name: 'Billing' }).click()
          await expect(page.getByText('Plan, payment method and invoices.')).toBeVisible()
        })
      }

      {
        // ── Story: counted tabs (-036..-041), one console carrying every count shape
        await test.step('APP-PAGES-TABS-COUNT-REGRESSION: an operator reads live counts on the tabs of an app page', async () => {
          await startServerWithSchema(
            countedTabsApp(
              [
                { id: 'overview', label: 'Overview' },
                {
                  id: 'health',
                  label: 'Health',
                  count: openProblems,
                },
                {
                  id: 'resolved',
                  label: 'Resolved',
                  count: {
                    table: 'problems',
                    filter: [{ field: 'state', operator: 'eq' as const, value: 'resolved' }],
                  },
                  countLabel: { one: 'problem', other: 'problems' },
                },
                {
                  id: 'incidents',
                  label: 'Incidents',
                  count: { table: 'problems' },
                  countLabel: { one: 'problem', other: 'problems' },
                },
                {
                  id: 'snoozed',
                  label: 'Snoozed',
                  count: {
                    table: 'problems',
                    filter: [{ field: 'state', operator: 'eq' as const, value: 'snoozed' }],
                  },
                },
                {
                  id: 'backlog',
                  label: 'Backlog',
                  count: {
                    table: 'problems',
                    filter: [{ field: 'state', operator: 'eq' as const, value: 'snoozed' }],
                  },
                  showZero: true,
                },
                { id: 'audit', label: 'Audit', count: { table: 'audit_events' } },
                {
                  id: 'mine',
                  label: 'Mine',
                  count: {
                    table: 'assignments',
                    filter: [
                      { field: 'owner_id', operator: 'eq' as const, value: '$currentUser.id' },
                    ],
                  },
                },
                {
                  id: 'open-work',
                  label: 'Open work',
                  count: { table: 'assignments', view: 'open_assignments' },
                },
              ],
              [
                {
                  name: 'audit_events',
                  permissions: { read: ['admin'] },
                  fields: [{ name: 'summary', type: 'single-line-text' }],
                },
                assignmentsTable,
              ],
              { strategies: [{ type: 'emailAndPassword' }] }
            ),
            { freshDatabase: true }
          )
          await executeQuery(PROBLEM_ROWS)
          await executeQuery(["INSERT INTO audit_events (summary) VALUES ('Key rotated')"])
          await page.goto('/app')
        })

        const health = page.getByRole('tab', { name: /^Health/ })

        await test.step('APP-PAGES-TABS-036: a counted trigger reads Label · N, the figure in its accessible name', async () => {
          await expect(page.getByRole('tab', { name: 'Overview', exact: true })).toBeVisible()
          await expect(health).toHaveText('Health · 2')
          await expect(health).toHaveAccessibleName('Health · 2')
          await health.click()
          await expect(health).toHaveAttribute('aria-selected', 'true')
          await expect(page.getByText('health panel')).toBeVisible()
        })

        await test.step('APP-PAGES-TABS-037: countLabel writes the singular after one and the plural otherwise', async () => {
          await expect(page.getByRole('tab', { name: /^Resolved/ })).toHaveText(
            'Resolved · 1 problem'
          )
          await expect(page.getByRole('tab', { name: /^Incidents/ })).toHaveText(
            'Incidents · 3 problems'
          )
        })

        await test.step('APP-PAGES-TABS-038: a zero draws the bare label unless showZero asks for it', async () => {
          await expect(page.getByRole('tab', { name: /^Snoozed/ })).toHaveText('Snoozed')
          await expect(page.getByRole('tab', { name: /^Snoozed/ })).toHaveAccessibleName('Snoozed')
          await expect(page.getByRole('tab', { name: /^Backlog/ })).toHaveText('Backlog · 0')
        })

        await test.step('APP-PAGES-TABS-041: a count over an unreadable table draws the bare label and no error', async () => {
          const audit = page.getByRole('tab', { name: /^Audit/ })
          await expect(audit).toHaveText('Audit')
          await expect(audit).toHaveAccessibleName('Audit')
          await expect(page.getByRole('tablist').getByRole('alert')).toHaveCount(0)
        })

        await test.step('APP-PAGES-TABS-036: a count filtered on $currentUser.id shows each member their own figure, and the token never leaves the server', async () => {
          // An anonymous reader has no figure of their own: the bare label, and the page still answers.
          const mine = page.getByRole('tab', { name: /^Mine/ })
          await expect(mine).toHaveText('Mine')
          const lea = await createAuthenticatedUser({ email: 'lea@release.example' })
          const theo = await createAuthenticatedUser({ email: 'theo@release.example' })
          await executeQuery(ASSIGNMENT_ROWS(lea.user.id, theo.user.id))
          const asked: string[] = []
          page.on('request', (request) => {
            if (request.url().includes('/api/tables/assignments/')) {
              asked.push(decodeURIComponent(request.url()))
            }
          })
          // Signed in as Théo, the last account created: one assignment is his.
          await page.goto('/app')
          await expect(mine).toHaveText('Mine · 1')
          await signIn({ email: 'lea@release.example', password: 'TestPassword123!' })
          await page.goto('/app')
          await expect(mine).toHaveText('Mine · 2')
          // A count through a view reads what the view serves: the open assignments.
          await expect(page.getByRole('tab', { name: /^Open work/ })).toHaveText('Open work · 2')
          expect(asked.some((url) => url.includes(lea.user.id))).toBe(true)
          expect(asked.filter((url) => url.includes('$currentUser'))).toEqual([])
        })

        await test.step('APP-PAGES-TABS-040: a tab label on a record page reads $record, resolved on the server', async () => {
          await startServerWithSchema(
            {
              name: 'release-console',
              tables: [
                {
                  name: 'apps',
                  permissions: { read: 'all' },
                  fields: [
                    { name: 'name', type: 'single-line-text' },
                    { name: 'pending_changes', type: 'integer' },
                  ],
                },
              ],
              pages: [
                {
                  name: 'app',
                  path: '/apps/:id',
                  meta: { lang: 'en-US', title: 'App', description: 'One deployed app' },
                  dataSource: { table: 'apps', mode: 'single', param: 'id' },
                  components: [
                    {
                      type: 'tabs',
                      panels: [
                        { id: 'editor', label: 'Editor · $record.pending_changes' },
                        { id: 'health', label: 'Health' },
                      ],
                      children: [
                        { type: 'text', content: 'Unpublished changes' },
                        { type: 'text', content: 'Checks' },
                      ],
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await executeQuery("INSERT INTO apps (id, name, pending_changes) VALUES (1, 'shop', 2)")
          const html = await (await page.request.get('/apps/1')).text()
          expect(html).not.toContain('$record.pending_changes')
          await page.goto('/apps/1')
          await expect(page.getByRole('tab', { name: /^Editor/ })).toHaveText('Editor · 2')
        })

        await test.step('APP-PAGES-TABS-042: a count filtered on $param follows the record in the address', async () => {
          await startServerWithSchema(projectTasksApp, { freshDatabase: true })
          await executeQuery(PROJECT_TASK_ROWS)
          await page.goto('/projects/1')
          await expect(page.getByRole('tab', { name: /^Tasks/ })).toHaveText('Tasks · 2')
          await page.goto('/projects/2')
          await expect(page.getByRole('tab', { name: /^Tasks/ })).toHaveText('Tasks · 1')
        })
      }

      // LAST: each step leaves a dialog listener on the page, so no later step
      // may rely on a dialog of its own.
      await test.step('APP-PAGES-TABS-045: a panel body is text: a route value it names, and markup its author typed, are shown as written in every panel', async () => {
        await runTabs045({ startServerWithSchema: freshOnFirstBoot(startServerWithSchema), page })
        // AND: a harmless segment still fills the same panel (the control)
        await page.goto('/tags/sailing')
        await expect(page.getByRole('tabpanel', { name: 'Notes' })).toHaveText(
          'Notes filed under sailing'
        )
      })

      await test.step('APP-PAGES-TABS-046: in a tab set that is an address, the panel the address opens and a panel fetched later both show their body as text', async () => {
        await runTabs046({ startServerWithSchema, page })
        // AND: a harmless segment still fills the addressed panel (the control)
        await page.goto('/tags/sailing?tab=notes')
        await expect(page.getByRole('tabpanel', { name: 'Notes' })).toHaveText(
          'Notes filed under sailing'
        )
      })
    }
  )
})

// ============================================================================
// The active tab's label is legible on its strip (APP-PAGES-TABS-033)
//
// A `primary` that reaches 4.5:1 on the page can fall below it on the `background-subtle` strip the
// docs-site template's code tabs sit on. The rule (DEC-254): every label the engine paints reaches
// 4.5:1 on its own background, whatever primary an app declares, and the active state has its
// underline.
// ============================================================================

const installTabsApp = {
  name: 'tabs-install-app',
  design: {
    colorScheme: 'system',
    colors: {
      primary: 'oklch(0.52 0.16 175)',
      'primary-foreground': 'oklch(0.985 0.003 175)',
      background: 'oklch(0.985 0.003 175)',
      'background-subtle': 'oklch(0.967 0.005 175)',
      foreground: 'oklch(0.21 0.008 175)',
      'foreground-muted': 'oklch(0.45 0.012 175)',
      border: 'oklch(0.925 0.008 175)',
    },
    darkColors: {
      primary: 'oklch(0.78 0.12 175)',
      background: 'oklch(0.16 0.006 175)',
      'background-subtle': 'oklch(0.19 0.007 175)',
      foreground: 'oklch(0.95 0.005 175)',
    },
  },
  pages: [
    {
      id: 'install',
      name: 'install',
      path: '/install',
      meta: { lang: 'en-US', title: 'Install', description: 'Install the CLI' },
      components: [
        {
          // The strip sits on the subtle ground, as the docs-site template's
          // code tabs do.
          type: 'container',
          props: { className: 'bg-muted px-2' },
          children: [
            {
              type: 'tabs',
              defaultTab: 'unix',
              panels: [
                { id: 'unix', label: 'macOS · Linux' },
                { id: 'brew', label: 'Homebrew' },
                { id: 'docker', label: 'Docker' },
              ],
              children: [
                {
                  type: 'code',
                  props: { language: 'bash' },
                  content: 'curl -fsSL https://example.com/install.sh | sh',
                },
                { type: 'code', props: { language: 'bash' }, content: 'brew install example' },
                { type: 'code', props: { language: 'bash' }, content: 'docker run example' },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

/** Each trigger's selection and the WCAG contrast of its label on the first opaque ground behind it. */
async function tabLabelContrasts(
  page: Page
): Promise<
  readonly { readonly label: string; readonly selected: boolean; readonly ratio: number }[]
> {
  return page.getByRole('tab').evaluateAll((tabs) => {
    // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page; hoisting it out of the serialised callback would make it unreachable at runtime
    const channels = (css: string): readonly number[] => {
      const canvas = document.createElement('canvas').getContext('2d')
      if (canvas === null) return [0, 0, 0, 0]
      canvas.fillStyle = '#7f7f7f'
      canvas.fillStyle = css
      canvas.fillRect(0, 0, 1, 1)
      return [...canvas.getImageData(0, 0, 1, 1).data]
    }
    // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page; hoisting it out of the serialised callback would make it unreachable at runtime
    const luminance = (rgb: readonly number[]): number => {
      // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page; hoisting it out of the serialised callback would make it unreachable at runtime
      const linear = (raw: number): number => {
        const c = raw / 255
        return c <= 0.040_45 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
      }
      return (
        0.2126 * linear(rgb[0] ?? 0) + 0.7152 * linear(rgb[1] ?? 0) + 0.0722 * linear(rgb[2] ?? 0)
      )
    }
    const groundOf = (element: Element): readonly number[] => {
      for (let node: Element | null = element; node !== null; node = node.parentElement) {
        const ground = channels(getComputedStyle(node).backgroundColor)
        if ((ground[3] ?? 0) > 0) return ground
      }
      return [255, 255, 255, 255]
    }
    return tabs.map((tab) => {
      const ink = luminance(channels(getComputedStyle(tab).color))
      const ground = luminance(groundOf(tab))
      return {
        label: (tab as HTMLElement).innerText.trim(),
        selected: tab.getAttribute('aria-selected') === 'true',
        ratio: (Math.max(ink, ground) + 0.05) / (Math.min(ink, ground) + 0.05),
      }
    })
  })
}

test.describe('US-PAGES-LAYOUT-TABS-CONTAINER-001: tab container — legible labels', () => {
  test(
    'APP-PAGES-TABS-033: the active tab label reaches 4.5:1 on its background in both schemes, whatever primary the app declares',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: install instructions in three tabs, under a teal primary that is
      // too light to read as text on the page
      await startServerWithSchema(installTabsApp)

      for (const scheme of ['light', 'dark'] as const) {
        // WHEN: the page is read in the scheme
        await page.emulateMedia({ colorScheme: scheme })
        await page.goto('/install')
        await expect(page.getByRole('tab', { name: 'macOS · Linux' })).toHaveAttribute(
          'aria-selected',
          'true'
        )
        const tabs = await tabLabelContrasts(page)

        // THEN (control): three triggers, the first one active
        expect(
          tabs.map((tab) => tab.selected),
          scheme
        ).toEqual([true, false, false])

        // THEN: every label — the active one included — reaches 4.5:1
        for (const tab of tabs) {
          expect(tab.ratio, `${scheme} ${tab.label}`).toBeGreaterThanOrEqual(4.5)
        }
      }
    }
  )
})

// ── The line variant ──────────────────
//
// `tabsVariant: default | line` follows the `tabsOrientation` naming (Reference: shadcn/ui Tabs,
// its `line` variant). The test below reads the list's `data-variant` and the tabs' ARIA state,
// never a class.

/** A settings page with one tab set per variant, so both are compared on one page. */
const settingsTabsApp = {
  name: 'test-app',
  pages: [
    {
      id: '1',
      name: 'settings',
      path: '/settings',
      meta: { lang: 'en-US', title: 'Settings', description: 'Workspace settings' },
      components: [
        {
          type: 'tabs',
          props: { id: 'line-tabs' },
          tabsVariant: 'line',
          defaultTab: 'general',
          panels: [
            { id: 'general', label: 'General', body: 'Workspace name and time zone.' },
            { id: 'members', label: 'Members', body: 'Invite people and set their roles.' },
            { id: 'billing', label: 'Billing', body: 'Plan, payment method and invoices.' },
          ],
        },
        {
          type: 'tabs',
          props: { id: 'default-tabs' },
          defaultTab: 'profile',
          panels: [
            { id: 'profile', label: 'Profile', body: 'Your name and avatar.' },
            { id: 'security', label: 'Security', body: 'Password and passkeys.' },
          ],
        },
      ],
    },
  ],
}

test.describe('US-PAGES-LAYOUT-TABS-CONTAINER-001: the line variant', () => {
  test(
    'APP-PAGES-TABS-034: tabsVariant line draws the line list and behaves as the default list does, which a tab set without it keeps',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A line tab set beside a tab set that declares no variant
      await startServerWithSchema(settingsTabsApp)

      // WHEN: The settings page is rendered
      await page.goto('/settings')
      const lineList = page.locator('#line-tabs').getByRole('tablist')
      const defaultList = page.locator('#default-tabs').getByRole('tablist')

      // THEN: Each list names its variant
      await expect(lineList).toHaveAttribute('data-variant', 'line')
      await expect(defaultList).toHaveAttribute('data-variant', 'default')

      // AND: The line list behaves like any tab list — the arrow key moves the
      // focus to the next tab, Enter selects it, and the selected tab shows its
      // panel (the tabs select on activation, not on focus)
      await lineList.getByRole('tab', { name: 'General' }).focus()
      await page.keyboard.press('ArrowRight')
      const members = lineList.getByRole('tab', { name: 'Members' })
      await expect(members).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(members).toHaveAttribute('aria-selected', 'true')
      await expect(page.getByText('Invite people and set their roles.')).toBeVisible()
    }
  )
})

// ── Counted tabs: a trigger that carries a live figure ────────────────────────
//
// A strip of tabs can read "Editor · 2", "Health · 1 problem", "Activity · 3" and keep the tab
// semantics, the keyboard and the panel pairing. A panel takes `count`, the same table binding a
// `kpi` takes, drawn after the label as `Label · N`, and its label reads `$record.<field>` on a
// page bound to one record.
//
// The figure is asserted through the trigger's ACCESSIBLE NAME as well as its
// text: a figure drawn beside the trigger but outside it would read right and
// say nothing to a screen reader.

/** A release console's problems: two open, one resolved. */
const PROBLEM_ROWS = [
  `INSERT INTO problems (title, state) VALUES
    ('Heartbeat missed on eu-west', 'open'),
    ('Certificate expires in 6 days', 'open'),
    ('Disk 91% full', 'resolved')`,
]

/** The problems a release console counts, readable by every visitor. */
const problemsTable = {
  name: 'problems',
  permissions: { read: 'all' as const },
  fields: [
    { name: 'title', type: 'single-line-text' as const },
    {
      name: 'state',
      type: 'single-select' as const,
      options: ['open', 'resolved', 'snoozed'],
    },
  ],
}

/** Work assigned to the members of a release console, counted per reader and through a view. */
const assignmentsTable = {
  name: 'assignments',
  permissions: { read: 'all' as const },
  fields: [
    { name: 'title', type: 'single-line-text' as const },
    { name: 'owner_id', type: 'single-line-text' as const },
    { name: 'state', type: 'single-select' as const, options: ['open', 'done'] },
  ],
  views: [
    {
      id: 'open_assignments',
      name: 'Open assignments',
      filters: { field: 'state', operator: 'equals' as const, value: 'open' },
    },
  ],
}

/** Two assignments for Léa (one open), one open for Théo. */
const ASSIGNMENT_ROWS = (leaId: string, theoId: string): string[] => [
  `INSERT INTO assignments (title, owner_id, state) VALUES
    ('Rotate the signing key', '${leaId}', 'open'),
    ('Write the rollback note', '${leaId}', 'done'),
    ('Renew the certificate', '${theoId}', 'open')`,
]

const openProblems = {
  table: 'problems',
  filter: [{ field: 'state', operator: 'eq' as const, value: 'open' }],
}

/** A tab panel as an author writes it. */
type TabPanelEncoded = Schema.Codec.Encoded<typeof TabPanelSchema>

/** One app page holding one tab set over the problems table. */
const countedTabsApp = (
  panels: readonly TabPanelEncoded[],
  extraTables: NonNullable<AppEncoded['tables']> = [],
  auth?: AppEncoded['auth']
): AppEncoded => ({
  name: 'release-console',
  ...(auth === undefined ? {} : { auth }),
  tables: [problemsTable, ...extraTables],
  pages: [
    {
      name: 'app',
      path: '/app',
      meta: { lang: 'en-US', title: 'App', description: 'One deployed app' },
      components: [
        {
          type: 'tabs',
          panels,
          children: panels.map((panel) => ({
            type: 'text' as const,
            content: `${panel.id ?? panel.label} panel`,
          })),
        },
      ],
    },
  ],
})

/** A project page whose Tasks tab counts the tasks of the project in the address. */
const projectTasksApp: AppEncoded = {
  name: 'studio-projects',
  tables: [
    {
      name: 'tasks',
      permissions: { read: 'all' },
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'project_id', type: 'integer' },
      ],
    },
  ],
  pages: [
    {
      name: 'project',
      path: '/projects/:id',
      meta: { lang: 'en-US', title: 'Project', description: 'One studio project' },
      components: [
        {
          type: 'tabs',
          panels: [
            { id: 'brief', label: 'Brief' },
            {
              id: 'tasks',
              label: 'Tasks',
              count: {
                table: 'tasks',
                filter: [{ field: 'project_id', operator: 'eq', value: '$param.id' }],
              },
            },
          ],
          children: [
            { type: 'text', content: 'brief panel' },
            { type: 'text', content: 'tasks panel' },
          ],
        },
      ],
    },
  ],
}

/** Two tasks on project 1, one on project 2. */
const PROJECT_TASK_ROWS = [
  `INSERT INTO tasks (title, project_id) VALUES
    ('Sketch the logo', 1),
    ('Pick the typeface', 1),
    ('Shoot the product photos', 2)`,
]

test.describe('US-PAGES-LAYOUT-TABS-CONTAINER-001: counted tabs', () => {
  test(
    'APP-PAGES-TABS-036: a panel with a count reads Label · N on its trigger, and the figure is part of the accessible name',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: an app page whose Health tab counts the open problems, and two
      // of the three problems on file are open
      await startServerWithSchema(
        countedTabsApp([
          { id: 'overview', label: 'Overview' },
          { id: 'health', label: 'Health', count: openProblems },
        ])
      )
      await executeQuery(PROBLEM_ROWS)

      // WHEN: the operator opens the app page
      await page.goto('/app')

      // THEN (control): the uncounted tab keeps its bare label
      await expect(page.getByRole('tab', { name: 'Overview', exact: true })).toBeVisible()

      // THEN: the counted trigger reads "Health · 2" — the resolved problem
      // is not counted
      const health = page.getByRole('tab', { name: /^Health/ })
      await expect(health).toHaveText('Health · 2')

      // AND: a screen reader hears the figure, not the label alone
      await expect(health).toHaveAccessibleName('Health · 2')

      // AND: it is still a tab — selecting it shows its panel
      await health.click()
      await expect(health).toHaveAttribute('aria-selected', 'true')
      await expect(page.getByText('health panel')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-TABS-037: countLabel writes the singular after a count of one and the plural after any other',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: Health counts the open problems and Incidents every problem,
      // both naming what they count
      const problemWords = { one: 'problem', other: 'problems' }
      await startServerWithSchema(
        countedTabsApp([
          {
            id: 'health',
            label: 'Health',
            count: {
              table: 'problems',
              filter: [{ field: 'state', operator: 'eq' as const, value: 'resolved' }],
            },
            countLabel: problemWords,
          },
          {
            id: 'incidents',
            label: 'Incidents',
            count: { table: 'problems' },
            countLabel: problemWords,
          },
        ])
      )
      await executeQuery(PROBLEM_ROWS)

      // WHEN: the operator opens the app page
      await page.goto('/app')

      // THEN: one resolved problem reads in the singular
      await expect(page.getByRole('tab', { name: /^Health/ })).toHaveText('Health · 1 problem')

      // AND: three problems read in the plural
      await expect(page.getByRole('tab', { name: /^Incidents/ })).toHaveText(
        'Incidents · 3 problems'
      )
    }
  )

  test(
    'APP-PAGES-TABS-038: a count of zero draws the bare label, unless showZero asks for the figure',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: two tabs counting the snoozed problems — of which there are
      // none — one of them asking to show a zero, and a third counting the
      // open ones as the positive control
      const snoozed = {
        table: 'problems',
        filter: [{ field: 'state', operator: 'eq' as const, value: 'snoozed' }],
      }
      await startServerWithSchema(
        countedTabsApp([
          { id: 'health', label: 'Health', count: openProblems },
          { id: 'snoozed', label: 'Snoozed', count: snoozed },
          { id: 'backlog', label: 'Backlog', count: snoozed, showZero: true },
        ])
      )
      await executeQuery(PROBLEM_ROWS)

      // WHEN: the operator opens the app page
      await page.goto('/app')

      // THEN (control): the counts were read — the open problems show
      await expect(page.getByRole('tab', { name: /^Health/ })).toHaveText('Health · 2')

      // THEN: a zero draws the bare label
      await expect(page.getByRole('tab', { name: /^Snoozed/ })).toHaveText('Snoozed')
      await expect(page.getByRole('tab', { name: /^Snoozed/ })).toHaveAccessibleName('Snoozed')

      // AND: showZero draws it
      await expect(page.getByRole('tab', { name: /^Backlog/ })).toHaveText('Backlog · 0')
    }
  )

  test(
    'APP-PAGES-TABS-040: on a page bound to one record a tab label reads $record fields, resolved on the server',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: an app page bound to one deployed app, whose Editor tab names
      // the changes still to publish
      await startServerWithSchema({
        name: 'release-console',
        tables: [
          {
            name: 'apps',
            permissions: { read: 'all' },
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'pending_changes', type: 'integer' },
            ],
          },
        ],
        pages: [
          {
            name: 'app',
            path: '/apps/:id',
            meta: { lang: 'en-US', title: 'App', description: 'One deployed app' },
            dataSource: { table: 'apps', mode: 'single', param: 'id' },
            components: [
              { type: 'text', element: 'h1', content: '$record.name' },
              {
                type: 'tabs',
                panels: [
                  { id: 'editor', label: 'Editor · $record.pending_changes' },
                  { id: 'health', label: 'Health' },
                ],
                children: [
                  { type: 'text', content: 'Unpublished changes' },
                  { type: 'text', content: 'Checks' },
                ],
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO apps (id, name, pending_changes) VALUES (1, 'shop', 2)")

      // WHEN: the document is read as the server sent it
      const html = await (await page.request.get('/apps/1')).text()

      // THEN (control): the page itself resolved the record
      expect(html).toContain('shop')

      // THEN: no token reaches the document
      expect(html).not.toContain('$record.pending_changes')

      // AND: the rendered trigger reads the record's figure
      await page.goto('/apps/1')
      await expect(page.getByRole('tab', { name: /^Editor/ })).toHaveText('Editor · 2')
    }
  )

  test(
    'APP-PAGES-TABS-041: a count over a table the reader may not read draws the bare label and no error',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: a public app page whose Health tab counts the public problems
      // and whose Audit tab counts an admin-only table, read by an anonymous
      // visitor
      await startServerWithSchema(
        countedTabsApp(
          [
            { id: 'health', label: 'Health', count: openProblems },
            { id: 'audit', label: 'Audit', count: { table: 'audit_events' } },
          ],
          [
            {
              name: 'audit_events',
              permissions: { read: ['admin'] },
              fields: [{ name: 'summary', type: 'single-line-text' }],
            },
          ]
        )
      )
      await executeQuery(PROBLEM_ROWS)
      await executeQuery([
        "INSERT INTO audit_events (summary) VALUES ('Password reset for ops@shop.example'), ('Key rotated')",
      ])

      // WHEN: the visitor opens the page
      const response = await page.goto('/app')

      // THEN: the page answers as any page does
      expect(response?.status()).toBe(200)

      // AND (control): the readable count is drawn, so counts were read
      await expect(page.getByRole('tab', { name: /^Health/ })).toHaveText('Health · 2')

      // THEN: the unreadable count draws the bare label — no figure, no zero,
      // nothing that tells the visitor how many admin-only rows exist
      const audit = page.getByRole('tab', { name: /^Audit/ })
      await expect(audit).toHaveText('Audit')
      await expect(audit).toHaveAccessibleName('Audit')

      // AND: no error is drawn on the strip
      await expect(page.getByRole('tablist').getByRole('alert')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-TABS-042: on a page with a route parameter a count filtered on $param counts the rows of the record the address names',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: a project page at /projects/:id whose Tasks tab counts the
      // tasks of the project in the address
      await startServerWithSchema(projectTasksApp)
      await executeQuery(PROJECT_TASK_ROWS)
      const asked: string[] = []
      page.on('request', (request) => {
        if (request.url().includes('/api/tables/tasks/'))
          asked.push(decodeURIComponent(request.url()))
      })

      // WHEN: the reader opens the first project
      await page.goto('/projects/1')

      // THEN: the Tasks tab counts that project's two tasks
      await expect(page.getByRole('tab', { name: /^Tasks/ })).toHaveText('Tasks · 2')

      // WHEN: she opens the second, through the same page
      await page.goto('/projects/2')

      // THEN: the figure follows the address, and the token never left the server
      await expect(page.getByRole('tab', { name: /^Tasks/ })).toHaveText('Tasks · 1')
      expect(asked.length).toBeGreaterThan(0)
      expect(asked.filter((url) => url.includes('$param'))).toEqual([])
    }
  )
})
