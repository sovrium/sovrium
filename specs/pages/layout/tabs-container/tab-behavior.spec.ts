/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, emptyAppTables, type Locator, type ServerFixtures } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'
import type { Page, Route } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for tab behavior
 *
 */

/**
 * The reader's content column for an element: where its content starts, and how
 * wide it is, with border and padding excluded.
 *
 * Padding has to come OUT of any before/after-hydration comparison, because the
 * pre-hydration panel host and the hydrated `tabpanel` are different elements
 * that carry the same padding at different depths. Two raw boxes can therefore
 * differ by 64px while the reader's column is pixel-identical — and can equally
 * agree while the column has moved. The content column is the thing a reader
 * actually reads the config sample inside, so it is the thing worth pinning.
 */
async function readingColumn(locator: Locator): Promise<{ left: number; width: number }> {
  return locator.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    const style = getComputedStyle(element)
    const left = rect.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft)
    const right = rect.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight)
    return { left, width: right - left }
  })
}

/**
 * The horizontal span a vertical tab set actually occupies, measured from the
 * trigger rail's left edge to the panel's right edge.
 *
 * Deliberately NOT the wrapper element's own box. Measuring one named wrapper would assert the
 * mechanism and would keep passing while a duplicate wrapper silently shrink-fits the real one
 * inside it. Rail-left → panel-right is what a reader sees the section occupy, whichever element
 * produced it.
 */
async function tabSetSpan(
  tablist: Locator,
  panel: Locator
): Promise<{ left: number; right: number; width: number }> {
  const listBox = await tablist.boundingBox()
  const panelBox = await panel.boundingBox()
  expect(listBox).not.toBeNull()
  expect(panelBox).not.toBeNull()
  const left = listBox!.x
  const right = panelBox!.x + panelBox!.width
  return { left, right, width: right - left }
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

const runTabs016 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: a vertical feature section at desktop width.
  //
  // Side-by-side is what `vertical` means to an author who reaches for it.
  await page.setViewportSize({ width: 1280, height: 900 })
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
            ],
          },
        ],
      },
    ],
  })

  // WHEN: the page renders on a desktop viewport
  await page.goto('/features')
  const tablist = page.getByRole('tablist')
  const panel = page.getByRole('tabpanel', { name: 'Tables', exact: true })
  await expect(tablist).toBeVisible()
  await expect(panel).toBeVisible()

  // THEN: the trigger column sits to the LEFT of the panel, not above it
  const wideListBox = await tablist.boundingBox()
  const widePanelBox = await panel.boundingBox()
  expect(wideListBox).not.toBeNull()
  expect(widePanelBox).not.toBeNull()
  expect(widePanelBox!.x).toBeGreaterThanOrEqual(wideListBox!.x + wideListBox!.width - 2)

  // AND: the two share a row — an x-offset alone would not catch a panel pushed below the column.
  expect(widePanelBox!.y).toBeLessThan(wideListBox!.y + wideListBox!.height)

  // WHEN: the same page is read on a phone
  await page.setViewportSize({ width: 375, height: 812 })
  await expect(panel).toBeVisible()

  // THEN: the column stacks ABOVE the panel again — deliberately, not by
  // accident: a two-line trigger cannot read in a narrow side column, and a
  // horizontally-squeezed panel cannot show the config it is there to show.
  const narrowListBox = await tablist.boundingBox()
  const narrowPanelBox = await panel.boundingBox()
  expect(narrowListBox).not.toBeNull()
  expect(narrowPanelBox).not.toBeNull()
  expect(narrowPanelBox!.y).toBeGreaterThanOrEqual(narrowListBox!.y + narrowListBox!.height - 2)
}

/**
 * The horizontal padding a reader cannot see but can measure, on whichever
 * element is asked about.
 *
 * A panel that LOOKS flush because its only child happens to be full-bleed is
 * not the contract; the contract is that the panel itself reserves no gutter,
 * so anything an author puts inside it starts at the block edge. Reading the
 * computed values is the only way to tell those two apart.
 */
async function horizontalPadding(
  locator: Locator
): Promise<{ readonly left: number; readonly right: number }> {
  return locator.evaluate((element) => {
    const style = getComputedStyle(element)
    return { left: parseFloat(style.paddingLeft), right: parseFloat(style.paddingRight) }
  })
}

const runTabs022 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: a default (horizontal) tab set and a plain heading as SIBLINGS in
  // one container.
  //
  // The heading is the measuring stick, exactly as in APP-PAGES-TABS-017: it is
  // an ordinary block element in the same container, so its content box IS that
  // container's content column at whatever width the container happens to be,
  // and the test needs no absolute pixel number to say what "flush" means.
  await page.setViewportSize({ width: 1280, height: 900 })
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
            type: 'text',
            element: 'h2',
            content: 'What one config file gives you',
          },
          {
            type: 'tabs',
            defaultTab: 'tables',
            panels: [
              { id: 'tables', label: 'Tables', body: 'Typed columns, declared once.' },
              { id: 'automations', label: 'Automations', body: 'React to a record event.' },
            ],
          },
        ],
      },
    ],
  })

  // WHEN: the page renders on a desktop viewport
  await page.goto('/features')
  const heading = page.getByRole('heading', { name: 'What one config file gives you' })
  const tablist = page.getByRole('tablist')
  const firstTab = page.getByRole('tab', { name: 'Tables', exact: true })
  const secondTab = page.getByRole('tab', { name: 'Automations', exact: true })
  const panel = page.getByRole('tabpanel', { name: 'Tables', exact: true })
  await expect(heading).toBeVisible()
  await expect(tablist).toBeVisible()
  await expect(panel).toBeVisible()

  const gutter = await readingColumn(heading)

  // THEN (positive control): the tab STRIP starts where the heading starts.
  //
  // It proves both locators resolve and that the measurement channel reads real geometry. Without
  // it a failure below could equally mean "nothing was measured".
  const listBox = await tablist.boundingBox()
  expect(listBox).not.toBeNull()
  expect(Math.abs(listBox!.x - gutter.left)).toBeLessThanOrEqual(1)

  // AND: the first tab CAPTION starts there too. The strip is flush already;
  // what a reader sees inset is the label inside the first trigger, so the
  // trigger box is not the thing worth pinning — its content column is.
  const firstTabColumn = await readingColumn(firstTab)
  expect(Math.abs(firstTabColumn.left - gutter.left)).toBeLessThanOrEqual(1)

  // AND: the tab set is flush WITHOUT the captions being glued to one another —
  // only the leading edge is given up, and the rhythm between triggers stays.
  // Removing the trigger padding outright would also satisfy the clause above,
  // and would read as one run-on word.
  const secondTabColumn = await readingColumn(secondTab)
  expect(secondTabColumn.left).toBeGreaterThan(firstTabColumn.left + firstTabColumn.width)

  // AND: the panel reserves no horizontal gutter of its own, so whatever an
  // author puts inside it starts at the block edge rather than 16px in.
  const panelPadding = await horizontalPadding(panel)
  expect(panelPadding.left).toBe(0)
  expect(panelPadding.right).toBe(0)

  // AND: the panel content therefore spans the container edge to edge — the
  // "one block taking the whole space, left to right" half of the ask.
  const panelColumn = await readingColumn(panel)
  expect(Math.abs(panelColumn.left - gutter.left)).toBeLessThanOrEqual(1)
  expect(Math.abs(panelColumn.width - gutter.width)).toBeLessThanOrEqual(1)
}

/**
 * ============================================================================
 * A filling grid inside a tab panel: `tabs.layout` (APP-PAGES-TABS-021)
 * ============================================================================
 *
 * `table.layout: 'fill'` needs an unbroken chain of bounded flex parents, and a
 * tab set is a link in that chain an author cannot dress: the `data-island`
 * mount host carries no class of its own, deliberately, because
 * `APP-PAGES-TABS-017` / `-018` require the layout to live on exactly ONE
 * element in each state. A page that dresses every reachable link and skips only that host leaves
 * the grid at its natural height — the same result as dressing nothing.
 *
 * `tabs.layout: 'fill'` is how an author says the tab set is part of the chain.
 *
 * Two pages, differing ONLY in that key — the grid inside each already declares
 * `layout: 'fill'` of its own. The control is what makes every reading here a
 * difference between two live grids rather than a number compared against a
 * hope, and it is also what proves the seed overflows: a grid too short to
 * scroll satisfies "the page does not scroll" while proving nothing.
 *
 * The grid is a GRANDCHILD of the panel, wrapped in a container for padding,
 * because that is the shape a real console has — and it is the shape that
 * decides this key cannot be inferred from a panel's direct children.
 */

/** Sixty invoices at a page size of fifty: more rendered rows than any viewport this suite runs at. */
const TABS_FILL_SEED = Array.from(
  { length: 60 },
  (_unused, i) =>
    `INSERT INTO invoices (reference) VALUES ('INV-${String(i + 1).padStart(3, '0')}')`
)

/**
 * The console shape, reduced to its load-bearing parts: a viewport-tall frame
 * that hides its own overflow, a column inside it, and a tab set inside that.
 */
const tabsFillPage = (name: string, path: string, fills: boolean) => ({
  id: name,
  name,
  path,
  meta: { lang: 'en-US', title: 'Runs', description: 'A grid inside a tab panel' },
  components: [
    {
      type: 'container',
      element: 'div',
      props: { 'data-testid': 'viewport', className: 'flex h-screen flex-col overflow-hidden' },
      children: [
        {
          type: 'container',
          element: 'div',
          props: { 'data-testid': 'column', className: 'flex min-h-0 flex-1 flex-col' },
          children: [
            {
              type: 'tabs',
              props: { 'data-testid': 'tabset' },
              defaultTab: 'runs',
              ...(fills ? { layout: 'fill' } : {}),
              panels: [
                { id: 'runs', label: 'Runs' },
                { id: 'notes', label: 'Notes' },
              ],
              children: [
                {
                  type: 'container',
                  element: 'div',
                  props: { className: 'px-4' },
                  children: [
                    {
                      type: 'table',
                      props: { 'data-testid': 'grid' },
                      dataSource: { table: 'invoices' },
                      pagination: { pageSize: 50 },
                      layout: 'fill',
                    },
                  ],
                },
                { type: 'text', content: 'Nothing recorded yet.' },
              ],
            },
          ],
        },
      ],
    },
  ],
})

const tabsFillApp = {
  name: 'tabs-fill-app',
  tables: [
    {
      name: 'invoices',
      fields: [{ name: 'reference', type: 'single-line-text' }],
      permissions: {
        read: 'all',
        comment: 'all',
        create: 'all',
        update: 'all',
        delete: 'all',
      } as const,
    },
  ],
  pages: [tabsFillPage('flowing', '/flowing', false), tabsFillPage('filling', '/filling', true)],
}

/** The grid's own rows. */
const gridRows = (page: Page): Locator => page.getByTestId('grid').locator('tbody tr[data-row-id]')

/** How many elements INSIDE the grid own a vertical scroller of their own. */
const verticalScrollersInGrid = (page: Page): Promise<number> =>
  page.evaluate(() => {
    const grid = document.querySelector('[data-testid="grid"]')
    if (grid === null) return -1
    return [...grid.querySelectorAll('*')].filter(
      (node) => node.scrollHeight - node.clientHeight > 1 && node.clientHeight > 0
    ).length
  })

/** Whether the named box scrolls vertically at all. */
const scrollsVertically = (page: Page, testId: string): Promise<boolean> =>
  page.evaluate((id) => {
    const node = document.querySelector(`[data-testid="${id}"]`)
    if (node === null) return false
    return node.scrollHeight - node.clientHeight > 1
  }, testId)

/** Scroll the grid's own scroller down, and report how far it actually travelled. */
const scrollGridBy = (page: Page, delta: number): Promise<number> =>
  page.evaluate((amount) => {
    const grid = document.querySelector('[data-testid="grid"]')
    if (grid === null) return 0
    const scroller = [...grid.querySelectorAll('*')].find(
      (node) => node.scrollHeight - node.clientHeight > 1 && node.clientHeight > 0
    )
    if (scroller === undefined) return 0
    scroller.scrollTop = amount
    return scroller.scrollTop
  }, delta)

const topOf = async (locator: Locator): Promise<number> => {
  const box = await locator.boundingBox()
  expect(box).not.toBeNull()
  return box!.y
}

const bottomOf = async (locator: Locator): Promise<number> => {
  const box = await locator.boundingBox()
  expect(box).not.toBeNull()
  return box!.y + box!.height
}

const viewportHeight = (page: Page): Promise<number> => page.evaluate(() => window.innerHeight)

/**
 * Record, from the moment it is called, every document request the page makes
 * and every POST it sends to `apiPath`. A form that submits through its action
 * produces a `fetch`/`xhr` POST to `apiPath` and NO document request; a native
 * browser submit produces a document request instead.
 */
function trackSubmissions(page: Page, apiPath: string) {
  const apiPosts: string[] = []
  const documentRequests: string[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (request.resourceType() === 'document') {
      documentRequests.push(`${request.method()} ${url.pathname}${url.search}`)
      return
    }
    if (request.method() === 'POST' && url.pathname === apiPath) {
      apiPosts.push(`${request.resourceType()} ${url.pathname}`)
    }
  })
  return { apiPosts, documentRequests }
}

/**
 * Hold back the page's island entry (`island-client-<hash>.js` from source,
 * `island-entry-<hash>.js` in the binary), so nothing on the page starts until
 * `release()`.
 */
async function holdIslandEntry(
  page: Page
): Promise<{ readonly held: () => number; readonly release: () => Promise<void> }> {
  const pattern = /\/assets\/islands\/island-(?:client|entry)[^/]*\.js(\?|$)/
  const held: Route[] = []
  await page.route(pattern, (route) => {
    held.push(route)
  })
  return {
    held: () => held.length,
    release: async () => {
      await page.unroute(pattern)
      await Promise.all(held.map((route) => route.continue().catch(() => undefined)))
    },
  }
}

/**
 * A run-history page whose open tab holds the search box of a runs grid, for
 * APP-PAGES-TABS-035. When the tab set starts it draws its panels afresh from
 * their server markup, so a box the reader typed into a moment earlier is
 * replaced by a new one, and the grid beside it starts after that.
 */
const searchInTabsSchema = {
  name: 'test-app',
  tables: [
    {
      id: 1,
      name: 'runs',
      permissions: { read: 'all' as const },
      fields: [
        { id: 1, name: 'site', type: 'single-line-text' as const },
        { id: 2, name: 'outcome', type: 'single-line-text' as const },
      ],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'runs',
      path: '/runs',
      components: [
        {
          type: 'tabs',
          defaultTab: 'history',
          panels: [
            { id: 'history', label: 'Run history' },
            { id: 'schedule', label: 'Schedule' },
          ],
          children: [
            {
              type: 'container',
              children: [
                {
                  type: 'search-input',
                  placeholder: 'Search runs',
                  publishes: { bindTo: 'runs', param: 'q' },
                },
                {
                  type: 'table',
                  dataSource: { table: 'runs', bindTo: 'runs', sharedFilter: {} },
                  columns: [{ field: 'site' }, { field: 'outcome' }],
                },
              ],
            },
            { type: 'text', element: 'p', content: 'Runs start every night at two.' },
          ],
        },
      ],
    },
  ],
} as const

/**
 * An ideas page offering a list, good on a phone, and a board, good on a
 * desktop — the list open by default, the board from md up — for
 * APP-PAGES-TABS-043.
 */
const ideasPerWidthApp: AppEncoded = {
  name: 'tabs-per-breakpoint',
  pages: [
    {
      name: 'ideas',
      path: '/ideas',
      meta: { lang: 'en-US', title: 'Ideas', description: 'Ideas, as a list or a board' },
      components: [
        {
          type: 'tabs',
          defaultTab: 'list',
          responsive: { md: { defaultTab: 'board' } },
          panels: [
            { id: 'list', label: 'List', body: 'Every idea, newest first.' },
            { id: 'board', label: 'Board', body: 'Every idea, by status.' },
          ],
        },
      ],
    },
  ],
}

/**
 * A two-panel tab set — the `add-contact` form, placed with `formRef`, in the default panel,
 * notes in the other — for APP-PAGES-TABS-026. The tabs island re-injects a
 * panel's markup each time it is activated and mounts the nested islands it
 * finds, but never unmounts them when Base UI drops the inactive panel, so
 * switching away and back is the case that could leave two live form roots —
 * and two requests for one submit.
 */
const formInTabSchema = {
  name: 'test-app',
  tables: [
    {
      id: 1,
      name: 'contacts',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'email', type: 'email' as const, required: true },
      ],
      permissions: { read: 'all', comment: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'add-contact',
      title: 'Add contact',
      submitTo: { table: 'contacts' },
      fields: [
        { kind: 'table-field' as const, column: 'name', required: true },
        { kind: 'table-field' as const, column: 'email', required: true },
      ],
      onSuccess: { type: 'toast' as const, message: 'Contact added' },
    },
  ],
  pages: [
    {
      id: '1',
      name: 'contacts',
      path: '/contacts',
      components: [
        {
          type: 'tabs',
          defaultTab: 'add',
          panels: [
            { id: 'add', label: 'Add contact' },
            { id: 'notes', label: 'Notes' },
          ],
          children: [
            { type: 'form', props: { id: 'add-contact-form' }, formRef: 'add-contact' },
            { type: 'text', element: 'p', content: 'Contacts added this week appear here.' },
          ],
        },
      ],
    },
  ],
} as const

/**
 * A support page whose tab set holds an FAQ panel and a Callback panel, the
 * latter embedding the top-level `callback-request` form by `formRef` inside a
 * container. `defaultTab` picks which panel is open on arrival
 * (APP-PAGES-TABS-027 opens on the form, APP-PAGES-TABS-028 opens away from it).
 */
function formRefInTabsSchema(defaultTab: 'faq' | 'callback') {
  return {
    name: 'test-app',
    tables: [
      {
        id: 1,
        name: 'callbacks',
        fields: [
          { id: 1, name: 'full_name', type: 'single-line-text' as const, required: true },
          { id: 2, name: 'phone', type: 'single-line-text' as const, required: true },
        ],
        permissions: {
          read: 'all',
          comment: 'all',
          create: 'all',
          update: 'all',
          delete: 'all',
        } as const,
      },
    ],
    forms: [
      {
        id: 1,
        name: 'callback-request',
        title: 'Request a callback',
        submitTo: { table: 'callbacks' },
        display: { submitLabel: 'Request a callback' },
        fields: [
          { kind: 'table-field' as const, column: 'full_name', required: true },
          { kind: 'table-field' as const, column: 'phone', required: true },
        ],
      },
    ],
    pages: [
      {
        id: '1',
        name: 'support',
        path: '/support',
        components: [
          {
            type: 'tabs' as const,
            defaultTab,
            panels: [
              { id: 'faq', label: 'FAQ' },
              { id: 'callback', label: 'Callback' },
            ],
            children: [
              {
                type: 'text' as const,
                element: 'p' as const,
                content: 'Most answers are one search away.',
              },
              {
                type: 'container' as const,
                children: [{ type: 'form' as const, formRef: 'callback-request' }],
              },
            ],
          },
        ],
      },
    ],
  }
}

/**
 * A contact page whose Voice note tab — open on arrival — embeds a form with a
 * recordable attachment (APP-PAGES-TABS-029).
 */
const voiceNoteInTabsSchema = {
  name: 'test-app',
  buckets: [{ name: 'voice-notes' as const }],
  tables: [
    {
      // Not 1: the callback app's table holds that id, and the regression
      // rollup boots both on one database — a shared id reads as a rename.
      id: 2,
      name: 'voice_notes',
      fields: [
        { id: 1, name: 'subject', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'recording',
          type: 'single-attachment' as const,
          bucket: 'voice-notes',
        },
      ],
      permissions: {
        read: 'all',
        comment: 'all',
        create: 'all',
        update: 'all',
        delete: 'all',
      } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'voice-note',
      title: 'Leave a voice note',
      submitTo: { table: 'voice_notes' },
      fields: [
        { kind: 'table-field' as const, column: 'subject', required: true },
        { kind: 'table-field' as const, column: 'recording', accept: 'audio/*', recordAudio: {} },
      ],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'contact',
      path: '/contact',
      components: [
        {
          type: 'tabs' as const,
          defaultTab: 'voice',
          panels: [
            { id: 'voice', label: 'Voice note' },
            { id: 'email', label: 'Email' },
          ],
          children: [
            { type: 'form' as const, formRef: 'voice-note' },
            {
              type: 'text' as const,
              element: 'p' as const,
              content: 'Write to hello@example.com.',
            },
          ],
        },
      ],
    },
  ],
}

/**
 * A client page whose Overview tab — open on arrival — shows the client the
 * address names. A record-bound container carries the favourite star every
 * record view gets (APP-PAGES-TABS-030).
 */
const clientOverviewInTabsSchema = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 3,
      name: 'clients',
      permissions: { read: 'authenticated' as const },
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'city', type: 'single-line-text' as const },
      ],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'client',
      path: '/clients/:id',
      components: [
        {
          type: 'tabs' as const,
          defaultTab: 'overview',
          panels: [
            { id: 'overview', label: 'Overview' },
            { id: 'history', label: 'History' },
          ],
          children: [
            {
              type: 'container' as const,
              dataSource: { table: 'clients', mode: 'single' as const, param: 'id' },
              children: [
                { type: 'text' as const, element: 'h2' as const, content: '$record.name' },
                { type: 'text' as const, element: 'p' as const, content: '$record.city' },
              ],
            },
            {
              type: 'text' as const,
              element: 'p' as const,
              content: 'Calls and meetings with this client appear here.',
            },
          ],
        },
      ],
    },
  ],
} as const

/**
 * A planning page whose Priorities tab — open on arrival — holds a list the
 * reader reorders from the keyboard (APP-PAGES-TABS-031).
 */
const prioritiesInTabsSchema = {
  name: 'test-app',
  pages: [
    {
      id: '1',
      name: 'planning',
      path: '/planning',
      components: [
        {
          type: 'tabs' as const,
          defaultTab: 'priorities',
          panels: [
            { id: 'priorities', label: 'Priorities' },
            { id: 'done', label: 'Done' },
          ],
          children: [
            {
              type: 'reorderable-list' as const,
              props: { id: 'priority-list' },
              reorderable: true,
              onReorder: { type: 'toast' as const, message: 'Priorities saved' },
              children: [
                { type: 'item' as const, props: { id: 'p-1' }, content: 'Renew the lease' },
                { type: 'item' as const, props: { id: 'p-2' }, content: 'Hire a bookkeeper' },
                { type: 'item' as const, props: { id: 'p-3' }, content: 'Plan the offsite' },
              ],
            },
            {
              type: 'text' as const,
              element: 'p' as const,
              content: 'Finished priorities move here.',
            },
          ],
        },
      ],
    },
  ],
}

/**
 * An essay page whose Discussion tab — open on arrival — holds the guest
 * comment form of a table open to guest comments (APP-PAGES-TABS-032).
 */
const guestCommentsInTabsSchema = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 4,
      name: 'essays',
      permissions: { read: 'all' as const, comment: 'all' as const },
      comments: { guestComments: true, guestEmailRequired: true },
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'essay',
      path: '/essay',
      components: [
        {
          type: 'tabs' as const,
          defaultTab: 'discussion',
          panels: [
            { id: 'discussion', label: 'Discussion' },
            { id: 'sources', label: 'Sources' },
          ],
          children: [
            { type: 'comments' as const, props: { table: 'essays', limit: 20 } },
            {
              type: 'text' as const,
              element: 'p' as const,
              content: 'The sources behind this essay are listed here.',
            },
          ],
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-LAYOUT-TABS-CONTAINER-002: tab behavior', () => {
  test(
    'APP-PAGES-TABS-008: tab content is reachable after the panel is rendered',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: tabs with two panels (first is the default)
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
                defaultTab: 'tab-a',
                panels: [
                  { id: 'tab-a', label: 'Tab A', body: 'Tab A content' },
                  { id: 'tab-b', label: 'Tab B', body: 'Tab B content' },
                ],
              },
            ],
          },
        ],
      })
      // WHEN: the page loads (after island hydration)
      await page.goto('/p')
      // THEN: the tablist is rendered and the default panel's body is visible
      await expect(page.getByRole('tablist')).toBeVisible()
      await expect(page.getByText('Tab A content')).toBeVisible()
    }
  )

  test(
    "APP-PAGES-TABS-009: tabsOrientation: 'vertical' renders tabs vertically",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: tabs with vertical orientation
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
                tabsOrientation: 'vertical',
                defaultTab: 'panel-1',
                panels: [
                  { id: 'panel-1', label: 'Panel 1', body: 'Panel 1 content' },
                  { id: 'panel-2', label: 'Panel 2', body: 'Panel 2 content' },
                ],
              },
            ],
          },
        ],
      })
      // WHEN: the page renders
      await page.goto('/p')
      // THEN: tabs render with role=tablist and orientation=vertical
      const tablist = page.getByRole('tablist')
      await expect(tablist).toBeVisible()
      await expect(tablist).toHaveAttribute('aria-orientation', 'vertical')
    }
  )

  test(
    'APP-PAGES-TABS-007: clicking a tab activates its panel content',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: tabs with two panels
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
                defaultTab: 'first',
                panels: [
                  { id: 'first', label: 'First', body: 'First body' },
                  { id: 'second', label: 'Second', body: 'Second body' },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: User navigates to the page
      await page.goto('/p')
      await expect(page.getByRole('tablist')).toBeVisible()

      // AND: clicks the second tab
      await page.getByRole('tab', { name: 'Second' }).click()

      // THEN: the second panel body is visible
      await expect(page.getByText('Second body')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-TABS-010: keyboard navigation: arrow keys move between tabs',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: tabs with two panels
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
                defaultTab: 'one',
                panels: [
                  { id: 'one', label: 'One', body: 'One body' },
                  { id: 'two', label: 'Two', body: 'Two body' },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: User navigates to the page
      await page.goto('/p')
      await expect(page.getByRole('tablist')).toBeVisible()

      // AND: focuses the first tab and presses ArrowRight
      const firstTab = page.getByRole('tab', { name: 'One' })
      await firstTab.focus()
      await page.keyboard.press('ArrowRight')

      // THEN: the second tab receives focus (and roving tabindex moves the active descendant)
      const secondTab = page.getByRole('tab', { name: 'Two' })
      await expect(secondTab).toBeFocused()
    }
  )

  test(
    'APP-PAGES-TABS-016: tabsOrientation vertical puts the trigger column beside the panel from md up, and stacks it below md',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a vertical feature section at desktop width.
      // WHEN: the page renders on a desktop viewport
      // THEN: the trigger column sits to the LEFT of the panel, not above it
      await runTabs016({ startServerWithSchema, page })
      // The workflow ends with the tab list still laid out on the page.
      await expect(page.getByRole('tablist')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-TABS-017: a vertical tab set spans its whole container instead of shrink-fitting inside a duplicate of its own layout',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a vertical tab set and a plain heading as SIBLINGS in one page.
      //
      // The heading is the measuring stick, and it is why this test needs no
      // absolute pixel number: it is an ordinary block element in the same
      // container, so its box IS that container's content width, at whatever
      // width the container happens to be. A tab set that spans less than the
      // heading has lost that width to something.
      //
      // Losing width is not a cosmetic complaint. The panel is where a config
      // sample is read, and every pixel the wrapper keeps is a pixel the sample
      // does not get — which is how a code block ends up scrolling sideways on
      // a 1440px desktop.
      await page.setViewportSize({ width: 1440, height: 900 })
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
                type: 'text',
                element: 'h2',
                content: 'What one config file gives you',
              },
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
                ],
              },
            ],
          },
        ],
      })

      // WHEN: the page renders on a desktop viewport
      await page.goto('/features')
      const heading = page.getByRole('heading', { name: 'What one config file gives you' })
      const tablist = page.getByRole('tablist')
      const panel = page.getByRole('tabpanel', { name: 'Tables', exact: true })
      await expect(heading).toBeVisible()
      await expect(tablist).toBeVisible()
      await expect(panel).toBeVisible()

      const headingBox = await heading.boundingBox()
      expect(headingBox).not.toBeNull()
      const span = await tabSetSpan(tablist, panel)

      // THEN: the trigger rail starts where the heading starts.
      //
      // The positive control: it proves both locators resolve and that the measurement channel
      // reads real geometry. Without it, a right-edge failure below could equally mean "nothing was
      // measured at all".
      expect(Math.abs(span.left - headingBox!.x)).toBeLessThanOrEqual(2)

      // AND: the panel ENDS where the heading ends — the tab set gives up none
      // of the container's width on the way across.
      expect(Math.abs(span.right - (headingBox!.x + headingBox!.width))).toBeLessThanOrEqual(2)
    }
  )

  test(
    'APP-PAGES-TABS-018: the config sample sits in the same column before and after hydration, so the section does not repaint into a different layout',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a vertical tab set whose default panel carries a config sample.
      //
      // A reader reaches the panel content twice — once as the server-rendered
      // markup that paints first (APP-PAGES-TABS-012 put the real content
      // there), and again once the island mounts over it. Those two are laid
      // out by two DIFFERENT pieces of code, and they must agree, or the section paints at one
      // width and then snaps to another under the reader's eyes.
      await page.setViewportSize({ width: 1440, height: 900 })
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
                ],
              },
            ],
          },
        ],
      })

      // WHEN: the island bundle is blocked, so ONLY the server-rendered markup
      // paints — the state every reader sees for the first frames, and the only
      // state a reader on a slow connection may see for a while
      await page.route('**/assets/islands/**', (route) => route.abort())
      await page.goto('/features')
      const ssrSample = page.getByText('name: invoices')
      await expect(ssrSample).toBeVisible()
      const beforeHydration = await readingColumn(ssrSample)

      // AND: the same page is loaded with the island allowed to mount
      await page.unroute('**/assets/islands/**')
      await page.goto('/features')
      await expect(page.getByRole('tablist')).toBeVisible()
      const hydratedSample = page.getByRole('tabpanel', { name: 'Tables', exact: true })
      await expect(hydratedSample).toContainText('name: invoices')
      const afterHydration = await readingColumn(hydratedSample)

      // THEN: the config sample is read in the same column in both states — it
      // neither moves sideways nor changes width when the island takes over.
      //
      // The tolerance is 2px rather than 0 because sub-pixel layout rounding is
      // real and is not what this pins.
      expect(Math.abs(afterHydration.left - beforeHydration.left)).toBeLessThanOrEqual(2)
      expect(Math.abs(afterHydration.width - beforeHydration.width)).toBeLessThanOrEqual(2)
    }
  )

  test(
    'APP-PAGES-TABS-019: an author className on a tabs node applies before hydration as well as after',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an author who constrains the tab set's width from the config.
      //
      // `max-w-md` is a width the reader can SEE honoured or not, which is why
      // it is the lever here: a className assertion that read the class
      // attribute back would pass on a class that paints nothing. The hydrated island and the
      // server-rendered markup both carry the author's `className`, so the constraint holds from
      // the first paint and nothing jumps.
      await page.setViewportSize({ width: 1440, height: 900 })
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'features',
            path: '/features',
            meta: { title: 'Features', description: 'A narrow tab set' },
            components: [
              {
                type: 'text',
                element: 'h2',
                content: 'What one config file gives you',
              },
              {
                type: 'tabs',
                tabsOrientation: 'vertical',
                defaultTab: 'tables',
                props: { className: 'max-w-md' },
                panels: [
                  { id: 'tables', label: 'Tables', body: 'tables:\n  - name: invoices' },
                  {
                    id: 'automations',
                    label: 'Automations',
                    body: 'automations:\n  - name: chase',
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: the page is read with the island allowed to mount
      await page.goto('/features')
      const heading = page.getByRole('heading', { name: 'What one config file gives you' })
      const panel = page.getByRole('tabpanel', { name: 'Tables', exact: true })
      await expect(page.getByRole('tablist')).toBeVisible()
      await expect(panel).toBeVisible()

      // The heading is the left reference in BOTH states: it is an ordinary
      // block sibling, so it starts where the container's content starts, and a
      // vertical tab set starts there too (APP-PAGES-TABS-017). Using it keeps
      // the two legs symmetric — the same left edge, the same right edge, the
      // same yardstick — rather than comparing a container box in one state
      // against a text box in the other.
      const headingBox = await heading.boundingBox()
      const hydratedPanelBox = await panel.boundingBox()
      expect(headingBox).not.toBeNull()
      expect(hydratedPanelBox).not.toBeNull()

      // THEN: the tab set honours the author's cap — 448px (`max-w-md`), with a
      // pixel of slack for rounding.
      //
      // The positive control for the half below: it proves the cap is a real, compiled utility and
      // that the measurement can see it, so a failure below means the constraint was DROPPED before
      // the first paint, not that the class never painted at all.
      expect(hydratedPanelBox!.x + hydratedPanelBox!.width - headingBox!.x).toBeLessThanOrEqual(449)

      // WHEN: the same page is read with the island bundle blocked
      await page.route('**/assets/islands/**', (route) => route.abort())
      await page.goto('/features')
      const ssrHeading = page.getByRole('heading', { name: 'What one config file gives you' })
      const ssrSample = page.getByText('name: invoices')
      await expect(ssrHeading).toBeVisible()
      await expect(ssrSample).toBeVisible()
      const ssrHeadingBox = await ssrHeading.boundingBox()
      const ssrSampleBox = await ssrSample.boundingBox()
      expect(ssrHeadingBox).not.toBeNull()
      expect(ssrSampleBox).not.toBeNull()

      // THEN: the author's cap is honoured on the FIRST paint too, so the tab
      // set does not start full-bleed and then snap to the width that was asked
      // for.
      expect(ssrSampleBox!.x + ssrSampleBox!.width - ssrHeadingBox!.x).toBeLessThanOrEqual(449)
    }
  )

  test(
    'APP-PAGES-TABS-026: switching tabs away and back, then submitting a form in a panel, sends exactly one request and creates exactly one record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a tab set whose default panel places the `add-contact` form
      // (formRef) on `contacts`, and a second panel of notes
      await startServerWithSchema(formInTabSchema)
      await page.goto('/contacts')
      await expect(page.getByRole('tablist')).toBeVisible()
      const submissions = trackSubmissions(page, '/api/forms/add-contact/submissions')

      // WHEN: the user switches to Notes, back to Add contact, fills the form
      // and submits it once
      await page.getByRole('tab', { name: 'Notes' }).click()
      await expect(page.getByText('Contacts added this week appear here.')).toBeVisible()
      await page.getByRole('tab', { name: 'Add contact' }).click()
      const panel = page.getByRole('tabpanel', { name: 'Add contact' })
      await expect(panel.locator('[name="name"]')).toBeVisible()
      await panel.locator('[name="name"]').fill('Dorothy Vaughan')
      await panel.locator('[name="email"]').fill('dorothy@example.com')
      await panel.locator('button[type="submit"]').click()

      // THEN: the submission goes through the form runtime, with no document
      // request...
      await expect
        .poll(() => ({ ...submissions }), {
          message:
            'the form in the re-activated panel must submit through its runtime (POST /api/forms/add-contact/submissions)',
          timeout: 5000,
        })
        .toEqual({ apiPosts: ['fetch /api/forms/add-contact/submissions'], documentRequests: [] })
      // ...exactly once: a form root left behind by the first activation would
      // handle the SAME submit event, so its request would already be recorded
      // by the time the first insert is readable
      await expect
        .poll(
          async () =>
            (await executeQuery("SELECT name FROM contacts WHERE email = 'dorothy@example.com'"))
              .rows.length
        )
        .toBeGreaterThanOrEqual(1)
      expect(submissions.apiPosts, 'exactly one submission request').toHaveLength(1)
      // AND: exactly one record was created
      const result = await executeQuery(
        "SELECT name FROM contacts WHERE email = 'dorothy@example.com'"
      )
      expect(result.rows).toEqual([{ name: 'Dorothy Vaughan' }])
    }
  )

  test(
    'APP-PAGES-TABS-BEHAVIOR-REGRESSION: full workflow regression',
    { tag: '@regression' },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // The side-by-side geometry of APP-PAGES-TABS-016 is not stepped here: its own @spec holds
      // it.
      // GIVEN: an app with tab behavior features (vertical orientation)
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
                tabsOrientation: 'vertical',
                defaultTab: 'overview',
                panels: [
                  { id: 'overview', label: 'Overview', body: 'Overview content.' },
                  { id: 'details', label: 'Details', body: 'Details content.' },
                ],
              },
            ],
          },
        ],
      })

      await page.goto('/docs')
      await expect(page.getByRole('tablist')).toBeVisible()

      await test.step('APP-PAGES-TABS-008: tablist + default panel render', async () => {
        await expect(page.getByText('Overview content.')).toBeVisible()
      })

      await test.step('APP-PAGES-TABS-009: vertical orientation', async () => {
        await expect(page.getByRole('tablist')).toHaveAttribute('aria-orientation', 'vertical')
      })

      await test.step('APP-PAGES-TABS-007: click activates panel', async () => {
        await page.getByRole('tab', { name: 'Details' }).click()
        await expect(page.getByText('Details content.')).toBeVisible()
      })

      await test.step('APP-PAGES-TABS-010: keyboard arrow moves focus', async () => {
        await page.getByRole('tab', { name: 'Overview' }).focus()
        await page.keyboard.press('ArrowDown')
        await expect(page.getByRole('tab', { name: 'Details' })).toBeFocused()
      })

      await test.step('APP-PAGES-TABS-026: a form in a re-activated panel submits exactly once', async () => {
        await startServerWithSchema(formInTabSchema)
        await page.goto('/contacts')
        await expect(page.getByRole('tablist')).toBeVisible()
        const submissions = trackSubmissions(page, '/api/forms/add-contact/submissions')
        await page.getByRole('tab', { name: 'Notes' }).click()
        await expect(page.getByText('Contacts added this week appear here.')).toBeVisible()
        await page.getByRole('tab', { name: 'Add contact' }).click()
        const panel = page.getByRole('tabpanel', { name: 'Add contact' })
        await panel.locator('[name="name"]').fill('Dorothy Vaughan')
        await panel.locator('[name="email"]').fill('dorothy@example.com')
        await panel.locator('button[type="submit"]').click()
        await expect
          .poll(() => ({ ...submissions }), {
            message:
              'the form in the re-activated panel must submit through its runtime (POST /api/forms/add-contact/submissions)',
            timeout: 5000,
          })
          .toEqual({ apiPosts: ['fetch /api/forms/add-contact/submissions'], documentRequests: [] })
        await expect
          .poll(
            async () =>
              (await executeQuery("SELECT name FROM contacts WHERE email = 'dorothy@example.com'"))
                .rows.length
          )
          .toBeGreaterThanOrEqual(1)
        expect(submissions.apiPosts, 'exactly one submission request').toHaveLength(1)
        const result = await executeQuery(
          "SELECT name FROM contacts WHERE email = 'dorothy@example.com'"
        )
        expect(result.rows).toHaveLength(1)
      })

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        const { headingName } =
          await test.step('APP-PAGES-TABS-BEHAVIOR-REGRESSION-2: a vertical tab set keeps its whole container, and keeps the same geometry across hydration', async () => {
            // A SECOND regression sibling rather than steps folded into the one above.
            //
            // Its three behaviours all turn on GEOMETRY measured against a sibling
            // reference and on the PRE-hydration paint, so they need a page with a
            // heading beside the tab set, a page carrying an author `className`, and a
            // run with the island bundle blocked. Reshaping the existing fixture to
            // carry all of that would drag four unrelated interaction steps through
            // conditions they never needed.
            await page.setViewportSize({ width: 1440, height: 900 })
            await startServerWithSchema(
              {
                name: 'test-app',
                pages: [
                  {
                    id: '1',
                    name: 'features',
                    path: '/features',
                    meta: { title: 'Features', description: 'What one config file gives you' },
                    components: [
                      {
                        type: 'text',
                        element: 'h2',
                        content: 'What one config file gives you',
                      },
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
                        ],
                      },
                    ],
                  },
                  {
                    id: '2',
                    name: 'narrow',
                    path: '/narrow',
                    meta: { title: 'Narrow', description: 'A capped tab set' },
                    components: [
                      {
                        type: 'text',
                        element: 'h2',
                        content: 'What one config file gives you',
                      },
                      {
                        type: 'tabs',
                        tabsOrientation: 'vertical',
                        defaultTab: 'tables',
                        props: { className: 'max-w-md' },
                        panels: [
                          { id: 'tables', label: 'Tables', body: 'tables:\n  - name: invoices' },
                          {
                            id: 'automations',
                            label: 'Automations',
                            body: 'automations:\n  - name: chase',
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
              { freshDatabase: true }
            )

            const headingName = 'What one config file gives you'

            return { headingName }
          })

        await test.step('APP-PAGES-TABS-017: the tab set spans its whole container', async () => {
          await page.goto('/features')
          const heading = page.getByRole('heading', { name: headingName })
          const tablist = page.getByRole('tablist')
          const panel = page.getByRole('tabpanel', { name: 'Tables', exact: true })
          await expect(heading).toBeVisible()
          await expect(panel).toBeVisible()
          const headingBox = await heading.boundingBox()
          expect(headingBox).not.toBeNull()
          const span = await tabSetSpan(tablist, panel)
          expect(Math.abs(span.left - headingBox!.x)).toBeLessThanOrEqual(2)
          expect(Math.abs(span.right - (headingBox!.x + headingBox!.width))).toBeLessThanOrEqual(2)
        })

        await test.step('APP-PAGES-TABS-018: the sample keeps its column across hydration', async () => {
          const hydrated = await readingColumn(
            page.getByRole('tabpanel', { name: 'Tables', exact: true })
          )
          await page.route('**/assets/islands/**', (route) => route.abort())
          await page.goto('/features')
          const ssrSample = page.getByText('name: invoices')
          await expect(ssrSample).toBeVisible()
          const beforeHydration = await readingColumn(ssrSample)
          expect(Math.abs(hydrated.left - beforeHydration.left)).toBeLessThanOrEqual(2)
          expect(Math.abs(hydrated.width - beforeHydration.width)).toBeLessThanOrEqual(2)
        })

        await test.step('APP-PAGES-TABS-019: an author className applies before hydration too', async () => {
          // The island bundle is still blocked from the step above, which is
          // exactly the state this one needs to read first.
          await page.goto('/narrow')
          const ssrHeadingBox = await page.getByRole('heading', { name: headingName }).boundingBox()
          const ssrSampleBox = await page.getByText('name: invoices').boundingBox()
          expect(ssrHeadingBox).not.toBeNull()
          expect(ssrSampleBox).not.toBeNull()
          expect(ssrSampleBox!.x + ssrSampleBox!.width - ssrHeadingBox!.x).toBeLessThanOrEqual(449)

          await page.unroute('**/assets/islands/**')
          await page.goto('/narrow')
          const panel = page.getByRole('tabpanel', { name: 'Tables', exact: true })
          await expect(panel).toBeVisible()
          const headingBox = await page.getByRole('heading', { name: headingName }).boundingBox()
          const panelBox = await panel.boundingBox()
          expect(headingBox).not.toBeNull()
          expect(panelBox).not.toBeNull()
          expect(panelBox!.x + panelBox!.width - headingBox!.x).toBeLessThanOrEqual(449)
        })

        await test.step('APP-PAGES-TABS-016: a narrow viewport stacks the tab list above its panel', async () => {
          await runTabs016({ startServerWithSchema, page })
        })

        await test.step('APP-PAGES-TABS-022: a default tab set runs flush to its container edges', async () => {
          // Its own boot, like the step above and the one below: this geometry is
          // the HORIZONTAL default, and the vertical fixture this regression is
          // built on cannot express it — a rail beside a panel has no leading
          // caption to be flush with.
          await runTabs022({ startServerWithSchema, page })
        })

        await test.step('APP-PAGES-TABS-021: a filling tab set hands the bound to the grid in its panel', async () => {
          // Its own boot, like the step above: the bound is only legible against a
          // grid with more rows than the viewport, which needs a table and a seed
          // the two vertical fixtures above have no use for.
          await page.setViewportSize({ width: 1440, height: 900 })
          await startServerWithSchema(tabsFillApp)
          await executeQuery([...TABS_FILL_SEED])

          await page.goto('/flowing')
          await expect(gridRows(page).first()).toBeVisible()
          expect(await verticalScrollersInGrid(page)).toBe(0)

          await page.goto('/filling')
          await expect(gridRows(page).first()).toBeVisible()
          expect(await verticalScrollersInGrid(page)).toBeGreaterThan(0)
          expect(await scrollsVertically(page, 'column')).toBe(false)
          expect(
            await bottomOf(page.getByTestId('grid').locator('[data-pagination]'))
          ).toBeLessThanOrEqual((await viewportHeight(page)) + 1)
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-PAGES-TABS-BEHAVIOR-REGRESSION-3: a form embedded by formRef keeps its client runtime in any tab panel — APP-PAGES-TABS-027: the form in the tab open on arrival validates and submits in the page', async () => {
          await startServerWithSchema(formRefInTabsSchema('callback'), { freshDatabase: true })
          await page.goto('/support')
          const panel = page.getByRole('tabpanel', { name: 'Callback' })
          const submissions = trackSubmissions(page, '/api/forms/callback-request/submissions')
          await panel.getByRole('button', { name: 'Request a callback' }).click()
          await expect(panel.locator('[data-field-error="full_name"]')).toBeVisible()
          await panel.locator('input[name="full_name"]').fill('Hedy Lamarr')
          await panel.locator('input[name="phone"]').fill('+1 555 0142')
          await panel.getByRole('button', { name: 'Request a callback' }).click()
          await expect
            .poll(() => ({ ...submissions }), { timeout: 5000 })
            .toEqual({
              apiPosts: ['fetch /api/forms/callback-request/submissions'],
              documentRequests: [],
            })
          await expect(page).toHaveURL(/\/support$/)
        })

        await test.step('APP-PAGES-TABS-028: the form in a tab opened after arrival validates and submits in the page', async () => {
          await startServerWithSchema(formRefInTabsSchema('faq'))
          await page.goto('/support')
          const submissions = trackSubmissions(page, '/api/forms/callback-request/submissions')
          await page.getByRole('tab', { name: 'Callback' }).click()
          const panel = page.getByRole('tabpanel', { name: 'Callback' })
          await panel.getByRole('button', { name: 'Request a callback' }).click()
          await expect(panel.locator('[data-field-error="full_name"]')).toBeVisible()
          await panel.locator('input[name="full_name"]').fill('Katherine Johnson')
          await panel.locator('input[name="phone"]').fill('+1 555 0199')
          await panel.getByRole('button', { name: 'Request a callback' }).click()
          await expect
            .poll(() => ({ ...submissions }), { timeout: 5000 })
            .toEqual({
              apiPosts: ['fetch /api/forms/callback-request/submissions'],
              documentRequests: [],
            })
          await expect
            .poll(
              async () =>
                (
                  await executeQuery(
                    "SELECT phone FROM callbacks WHERE full_name = 'Katherine Johnson'"
                  )
                ).rows
            )
            .toEqual([{ phone: '+1 555 0199' }])
        })

        await test.step('APP-PAGES-TABS-029: the audio recorder of a form in a tab panel records', async () => {
          // The re-boot keeps this test's database: the callbacks the earlier
          // steps stored are cleared before a different app takes it over.
          await emptyAppTables(executeQuery)
          await startServerWithSchema(voiceNoteInTabsSchema)
          await page.goto('/contact')
          const panel = page.getByRole('tabpanel', { name: 'Voice note' })
          await panel.getByTestId('record-audio-recording').click()
          await expect(panel.getByTestId('recording-elapsed-recording')).toHaveText(/^0:0[1-9]$/)
          await panel.getByTestId('stop-recording-recording').click()
          await expect(
            panel.locator('[data-form-file-chips="recording"] [data-testid^="file-chip-"]')
          ).toHaveCount(1)
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-PAGES-TABS-BEHAVIOR-REGRESSION-4: a control wired by the page keeps working in the tab open on arrival — APP-PAGES-TABS-030: the favourite star of a record in the tab open on arrival turns on', async () => {
          await startServerWithSchema(clientOverviewInTabsSchema, { freshDatabase: true })
          await executeQuery(
            "INSERT INTO clients (id, name, city) VALUES (1, 'Brightwater Café', 'Lyon')"
          )
          await createAuthenticatedUser({ email: 'nora@studio.example', name: 'Nora Vidal' })
          await page.goto('/clients/1')
          const panel = page.getByRole('tabpanel', { name: 'Overview' })
          await panel.getByRole('button', { name: 'Add to favorites' }).click()
          await expect(
            panel.getByRole('button', { name: 'Remove from favorites' })
          ).toHaveAttribute('aria-pressed', 'true')
          const favorites = await page.request.get('/api/favorites')
          expect(
            ((await favorites.json()) as ReadonlyArray<{ entityId: string }>).map(
              (favorite) => favorite.entityId
            )
          ).toEqual(['1'])
        })

        await test.step('APP-PAGES-TABS-031: a reorderable list in the tab open on arrival reorders from the keyboard', async () => {
          await emptyAppTables(executeQuery)
          await startServerWithSchema(prioritiesInTabsSchema)
          await page.goto('/planning')
          const panel = page.getByRole('tabpanel', { name: 'Priorities' })
          const handles = panel.locator('#priority-list [data-drag-handle]')
          await handles.first().focus()
          await page.keyboard.press('Space')
          await page.keyboard.press('ArrowDown')
          await page.keyboard.press('Space')
          await expect(panel.locator('#priority-list li').first()).toContainText(
            'Hire a bookkeeper'
          )
          await expect(page.getByText('Priorities saved')).toBeVisible()
        })

        await test.step('APP-PAGES-TABS-032: a guest comment form in the tab open on arrival checks the guest name', async () => {
          // A guest, not the reader signed in by the first step: a session fills
          // the name in for the form.
          await page.context().clearCookies()
          await emptyAppTables(executeQuery)
          await startServerWithSchema(guestCommentsInTabsSchema)
          await page.goto('/essay')
          const panel = page.getByRole('tabpanel', { name: 'Discussion' })
          await panel.getByLabel(/email/i).fill('ines@readers.example')
          await panel
            .getByRole('textbox', { name: /comment/i })
            .fill('The backup section changed my mind.')
          await panel.getByRole('button', { name: /submit|post|comment/i }).click()
          await expect(panel.getByText(/name.*required/i)).toBeVisible()
          await expect(page).toHaveURL(/\/essay$/)
        })

        await test.step('APP-PAGES-TABS-035: text typed into the open tab before the tab set starts keeps its value and focus', async () => {
          await emptyAppTables(executeQuery)
          await startServerWithSchema(searchInTabsSchema)
          const entry = await holdIslandEntry(page)
          await page.goto('/runs', { waitUntil: 'commit' })
          await expect(page.getByPlaceholder('Search runs')).toBeVisible()
          await expect.poll(entry.held, { timeout: 10_000 }).toBeGreaterThan(0)
          await page.getByPlaceholder('Search runs').click()
          await page.keyboard.type('Lyon')
          await entry.release()
          await expect(page.locator('[data-island="tabs"][data-island-ready]')).toHaveCount(1, {
            timeout: 15_000,
          })
          await expect(page.locator('[data-island="table"][data-island-ready]')).toHaveCount(1, {
            timeout: 15_000,
          })
          const search = page
            .getByRole('tabpanel', { name: 'Run history' })
            .getByPlaceholder('Search runs')
          await expect(search).toHaveValue('Lyon')
          await expect(search).toBeFocused()
          await page.keyboard.type(' depot')
          await expect(search).toHaveValue('Lyon depot')
        })

        await test.step('APP-PAGES-TABS-043: a responsive override names the tab open on arrival at a breakpoint, while the base defaultTab still opens below it', async () => {
          // Its own boot: the per-width tab set has no table and nothing in
          // common with the panels above.
          await page.unrouteAll({ behavior: 'ignoreErrors' })
          await startServerWithSchema(ideasPerWidthApp, { freshDatabase: true })
          await page.setViewportSize({ width: 390, height: 844 })
          await page.goto('/ideas')
          await expect(page.getByRole('tab', { name: 'List', exact: true })).toHaveAttribute(
            'aria-selected',
            'true'
          )
          await expect(page.getByRole('tabpanel', { name: 'List', exact: true })).toBeVisible()
          await page.setViewportSize({ width: 1280, height: 800 })
          await page.goto('/ideas')
          await expect(page.getByRole('tab', { name: 'Board', exact: true })).toHaveAttribute(
            'aria-selected',
            'true'
          )
          await expect(page.getByRole('tabpanel', { name: 'Board', exact: true })).toBeVisible()
          await expect(page.getByRole('tab', { name: 'List', exact: true })).toHaveAttribute(
            'aria-selected',
            'false'
          )
        })
      }
    }
  )

  test(
    'APP-PAGES-TABS-021: a tab set declaring layout fill passes the bound through, so a filling grid inside a panel owns its own scroll',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: sixty invoices behind a grid that already declares `layout: fill`,
      // inside a tab panel, inside a bounded column
      await startServerWithSchema(tabsFillApp)
      await executeQuery([...TABS_FILL_SEED])
      const pager = page.getByTestId('grid').locator('[data-pagination]')
      const header = page.getByTestId('grid').locator('thead').first()

      // WHEN: the reader opens the page whose TAB SET declares nothing — the control
      await page.goto('/flowing')
      await expect(gridRows(page).first()).toBeVisible()

      // THEN (control): the grid owns no scroller of its own, and its pager is
      // off the bottom of the screen. Both readings also prove the seed overflows
      // — without them the subject's "the pager is on screen" would be satisfied
      // by a table too short to push it anywhere.
      expect(await verticalScrollersInGrid(page), 'the control grid already owned a scroller').toBe(
        0
      )
      expect(await bottomOf(pager), 'the control pager was already on screen').toBeGreaterThan(
        await viewportHeight(page)
      )

      // WHEN: the reader opens the page whose tab set declares `layout: fill`,
      // identical in every other byte
      await page.goto('/filling')
      await expect(gridRows(page).first()).toBeVisible()

      // THEN: the bound reached the grid — it owns a scroller, and nothing around
      // it scrolls instead
      expect(await verticalScrollersInGrid(page)).toBeGreaterThan(0)
      expect(await scrollsVertically(page, 'column')).toBe(false)

      // AND: the column head stays put while the rows travel under it
      const headerBefore = await topOf(header)
      const rowBefore = await topOf(gridRows(page).first())
      const scrolled = await scrollGridBy(page, 400)
      expect(scrolled, 'the grid owns no vertical scroller, so nothing moved').toBeGreaterThan(0)
      expect(await topOf(gridRows(page).first())).toBeLessThan(rowBefore)
      expect(Math.abs((await topOf(header)) - headerBefore)).toBeLessThanOrEqual(1)

      // AND: the pager is reachable without scrolling past fifty rows to find it
      expect(await bottomOf(pager)).toBeLessThanOrEqual((await viewportHeight(page)) + 1)

      // AND: the OTHER panel is untouched — a short body still reads as a short
      // body, and giving the tab set a bound did not make the page scroll
      await page.getByRole('tab', { name: 'Notes' }).click()
      await expect(page.getByText('Nothing recorded yet.')).toBeVisible()
      expect(await scrollsVertically(page, 'column')).toBe(false)
    }
  )

  test(
    'APP-PAGES-TABS-022: a tab set runs flush to its container edges, with no gutter of its own',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a default tab set beside a heading in the same container
      // WHEN: the page renders on a desktop viewport
      // THEN: the first caption and the panel content both start at the
      //       container edge, and the panel spans it edge to edge
      await runTabs022({ startServerWithSchema, page })
      // The workflow ends with the tab set still laid out on the page.
      await expect(page.getByRole('tablist')).toBeVisible()
    }
  )

  // ──────────────────────────────────────────────────────────────────────────
  // A top-level form embedded by `formRef` inside a tab panel
  //
  // An embedded form works through its client runtime: it validates in the
  // page, submits in the background and stays on the page, and runs the
  // richer controls such as the audio recorder. A tab panel must not cost the
  // form that runtime — neither in the panel open on arrival nor in a panel
  // opened later.
  // ──────────────────────────────────────────────────────────────────────────

  test(
    'APP-PAGES-TABS-027: a form embedded by formRef in the tab open on arrival validates and submits in the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a support page whose Callback tab — open on arrival — embeds the
      // callback-request form
      await startServerWithSchema(formRefInTabsSchema('callback'))
      await page.goto('/support')
      const panel = page.getByRole('tabpanel', { name: 'Callback' })
      await expect(panel.locator('input[name="full_name"]')).toBeVisible()
      const submissions = trackSubmissions(page, '/api/forms/callback-request/submissions')

      // WHEN: the form is submitted empty
      await panel.getByRole('button', { name: 'Request a callback' }).click()

      // THEN: the form's own validation flags the missing name in the page,
      // and nothing is sent
      await expect(panel.locator('[data-field-error="full_name"]')).toBeVisible()
      expect(submissions).toEqual({ apiPosts: [], documentRequests: [] })

      // WHEN: it is filled in and submitted
      await panel.locator('input[name="full_name"]').fill('Hedy Lamarr')
      await panel.locator('input[name="phone"]').fill('+1 555 0142')
      await panel.getByRole('button', { name: 'Request a callback' }).click()

      // THEN: it submits in the background, once, and the reader stays on the
      // support page rather than landing on the API's JSON
      await expect
        .poll(() => ({ ...submissions }), { timeout: 5000 })
        .toEqual({
          apiPosts: ['fetch /api/forms/callback-request/submissions'],
          documentRequests: [],
        })
      await expect(page).toHaveURL(/\/support$/)
      await expect
        .poll(
          async () =>
            (await executeQuery("SELECT phone FROM callbacks WHERE full_name = 'Hedy Lamarr'")).rows
        )
        .toEqual([{ phone: '+1 555 0142' }])
    }
  )

  test(
    'APP-PAGES-TABS-028: a form embedded by formRef in a tab opened after arrival validates and submits in the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the same support page, arriving on the FAQ tab
      await startServerWithSchema(formRefInTabsSchema('faq'))
      await page.goto('/support')
      await expect(page.getByText('Most answers are one search away.')).toBeVisible()
      const submissions = trackSubmissions(page, '/api/forms/callback-request/submissions')

      // WHEN: the reader switches to the Callback tab and submits the form empty
      await page.getByRole('tab', { name: 'Callback' }).click()
      const panel = page.getByRole('tabpanel', { name: 'Callback' })
      await expect(panel.locator('input[name="full_name"]')).toBeVisible()
      await panel.getByRole('button', { name: 'Request a callback' }).click()

      // THEN: the form's own validation flags the missing name, nothing is sent
      await expect(panel.locator('[data-field-error="full_name"]')).toBeVisible()
      expect(submissions).toEqual({ apiPosts: [], documentRequests: [] })

      // WHEN: it is filled in and submitted
      await panel.locator('input[name="full_name"]').fill('Katherine Johnson')
      await panel.locator('input[name="phone"]').fill('+1 555 0199')
      await panel.getByRole('button', { name: 'Request a callback' }).click()

      // THEN: it submits in the background, once, and the reader stays put
      await expect
        .poll(() => ({ ...submissions }), { timeout: 5000 })
        .toEqual({
          apiPosts: ['fetch /api/forms/callback-request/submissions'],
          documentRequests: [],
        })
      await expect(page).toHaveURL(/\/support$/)
      await expect
        .poll(
          async () =>
            (
              await executeQuery(
                "SELECT phone FROM callbacks WHERE full_name = 'Katherine Johnson'"
              )
            ).rows
        )
        .toEqual([{ phone: '+1 555 0199' }])
    }
  )

  test(
    'APP-PAGES-TABS-029: the audio recorder of a form embedded by formRef in a tab panel records',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a contact page whose Voice note tab embeds a form with a
      // recordable attachment (the test browser feeds a fake microphone)
      await startServerWithSchema(voiceNoteInTabsSchema)
      await page.goto('/contact')
      const panel = page.getByRole('tabpanel', { name: 'Voice note' })
      await expect(panel.getByTestId('record-audio-recording')).toBeVisible()

      // WHEN: the reader presses Record
      await panel.getByTestId('record-audio-recording').click()

      // THEN: recording starts — the Stop control and the running time appear
      await expect(panel.getByTestId('stop-recording-recording')).toBeVisible()
      await expect(panel.getByTestId('recording-elapsed-recording')).toHaveText(/^0:0[1-9]$/)

      // WHEN: the reader stops
      await panel.getByTestId('stop-recording-recording').click()

      // THEN: the recording joins the field as a file chip, ready to submit
      await expect(
        panel.locator('[data-form-file-chips="recording"] [data-testid^="file-chip-"]')
      ).toHaveCount(1)
    }
  )

  // ──────────────────────────────────────────────────────────────────────────
  // The tab open on arrival is drawn from the server's own markup, taken back
  // after the page's scripts ran. A control those scripts wired on the first
  // draw must still work in the panel the reader actually sees — the favourite
  // star of a record, a list reordered from the keyboard, a guest comment form.
  // ──────────────────────────────────────────────────────────────────────────

  test(
    'APP-PAGES-TABS-030: the favourite star of a record shown in the tab open on arrival adds the record to the reader favourites',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Brightwater Café's client page, whose Overview tab — open on
      // arrival — shows the client with its favourite star, and a signed-in reader
      await startServerWithSchema(clientOverviewInTabsSchema)
      await executeQuery(
        "INSERT INTO clients (id, name, city) VALUES (1, 'Brightwater Café', 'Lyon')"
      )
      await createAuthenticatedUser({ email: 'nora@studio.example', name: 'Nora Vidal' })
      await page.goto('/clients/1')
      const panel = page.getByRole('tabpanel', { name: 'Overview' })
      await expect(panel.getByRole('heading', { name: 'Brightwater Café' })).toBeVisible()

      // WHEN: the reader presses the star
      await panel.getByRole('button', { name: 'Add to favorites' }).click()

      // THEN: the star turns on
      const star = panel.getByRole('button', { name: 'Remove from favorites' })
      await expect(star).toHaveAttribute('aria-pressed', 'true')

      // AND: the client is among the reader's favourites
      const favorites = await page.request.get('/api/favorites')
      expect(favorites.ok()).toBe(true)
      expect(
        ((await favorites.json()) as ReadonlyArray<{ entityType: string; entityId: string }>).map(
          (favorite) => `${favorite.entityType}:${favorite.entityId}`
        )
      ).toEqual(['record:1'])
    }
  )

  test(
    'APP-PAGES-TABS-031: a reorderable list in the tab open on arrival reorders from the keyboard',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a planning page whose Priorities tab — open on arrival — lists
      // three priorities, lease first
      await startServerWithSchema(prioritiesInTabsSchema)
      await page.goto('/planning')
      const panel = page.getByRole('tabpanel', { name: 'Priorities' })
      const handles = panel.locator('#priority-list [data-drag-handle]')
      await expect(handles).toHaveCount(3)

      // WHEN: the reader picks up the first priority and moves it down one place
      await handles.first().focus()
      await page.keyboard.press('Space')
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('Space')

      // THEN: the bookkeeper now comes first, the lease second
      await expect(panel.locator('#priority-list li')).toContainText([
        'Hire a bookkeeper',
        'Renew the lease',
        'Plan the offsite',
      ])

      // AND: the list's reorder action runs
      await expect(page.getByText('Priorities saved')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-TABS-032: a guest comment form in the tab open on arrival checks the guest name before sending',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an essay page whose Discussion tab — open on arrival — holds the
      // guest comment form, read by a visitor who is not signed in
      await startServerWithSchema(guestCommentsInTabsSchema)
      await page.goto('/essay')
      const panel = page.getByRole('tabpanel', { name: 'Discussion' })
      await expect(panel.getByRole('textbox', { name: /comment/i })).toBeVisible()
      const documentRequests: string[] = []
      page.on('request', (request) => {
        if (request.resourceType() === 'document') documentRequests.push(request.url())
      })

      // WHEN: the visitor writes a comment and an email, leaves the name empty,
      // and sends it
      await panel.getByLabel(/email/i).fill('ines@readers.example')
      await panel
        .getByRole('textbox', { name: /comment/i })
        .fill('The backup section changed my mind.')
      await panel.getByRole('button', { name: /submit|post|comment/i }).click()

      // THEN: the form says the name is required, in the page
      await expect(panel.getByText(/name.*required/i)).toBeVisible()

      // AND: the visitor stays on the essay — nothing was sent as a page load
      await expect(page).toHaveURL(/\/essay$/)
      expect(documentRequests).toEqual([])
    }
  )

  test(
    'APP-PAGES-TABS-035: text typed into the open tab before the tab set is interactive is still there, and still focused, once it is',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a run-history page whose open tab holds the search box of a
      // runs grid, on a connection that holds back the page's island entry,
      // so the panel the reader sees is the server-rendered one
      await startServerWithSchema(searchInTabsSchema)
      const entry = await holdIslandEntry(page)
      // A held module script holds back DOMContentLoaded too, so the page is
      // read as soon as it is drawn
      await page.goto('/runs', { waitUntil: 'commit' })
      await expect(page.getByPlaceholder('Search runs')).toBeVisible()
      await expect.poll(entry.held, { timeout: 10_000 }).toBeGreaterThan(0)
      await expect(page.locator('[data-island-ready]')).toHaveCount(0)

      // WHEN: the reader clicks into the search box and types, right away
      const search = page
        .getByRole('tabpanel', { name: 'Run history' })
        .getByPlaceholder('Search runs')
      await page.getByPlaceholder('Search runs').click()
      await page.keyboard.type('Lyon')
      // Tag the box the reader typed into, on the element object itself: an
      // attribute would be copied along with the panel's markup
      await page.getByPlaceholder('Search runs').evaluate((element) => {
        Object.assign(element, { typedBeforeStart: true })
      })

      // AND: the entry arrives, and the tab set and its grid start
      await entry.release()
      await expect(page.locator('[data-island="tabs"][data-island-ready]')).toHaveCount(1, {
        timeout: 15_000,
      })
      await expect(page.locator('[data-island="table"][data-island-ready]')).toHaveCount(1, {
        timeout: 15_000,
      })
      // Positive control: the tab set really replaced the server-rendered
      // panel, so what follows is a statement about the carry-over and not
      // about a panel nobody touched
      expect(
        await search.evaluate((element) => 'typedBeforeStart' in element),
        'the open panel is drawn afresh when the tab set starts'
      ).toBe(false)

      // THEN: the search box in the open panel still holds what was typed and
      // still has the focus, so the next key carries on where the reader was
      await expect(search).toHaveValue('Lyon')
      await expect(search).toBeFocused()
      await page.keyboard.type(' depot')
      await expect(search).toHaveValue('Lyon depot')
    }
  )

  // A different tab open on arrival per width (APP-PAGES-TABS-043): only
  // `defaultTab` is admitted in the tab set's per-breakpoint `responsive`
  // overrides, mobile first, with no new value type for `defaultTab` itself.
  test(
    'APP-PAGES-TABS-043: a responsive override names the tab open on arrival at a breakpoint, while the base defaultTab still opens below it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an ideas page offering a list, good on a phone, and a board,
      //        good on a desktop — the list open by default, the board from md up
      await startServerWithSchema(ideasPerWidthApp)

      // WHEN: the page opens on a 390px phone
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/ideas')

      // THEN: the list is the tab open on arrival
      await expect(page.getByRole('tab', { name: 'List', exact: true })).toHaveAttribute(
        'aria-selected',
        'true'
      )
      await expect(page.getByRole('tabpanel', { name: 'List', exact: true })).toBeVisible()

      // WHEN: the same page opens on a 1280px desktop
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/ideas')

      // THEN: the board is the tab open on arrival
      await expect(page.getByRole('tab', { name: 'Board', exact: true })).toHaveAttribute(
        'aria-selected',
        'true'
      )
      await expect(page.getByRole('tabpanel', { name: 'Board', exact: true })).toBeVisible()
      await expect(page.getByRole('tab', { name: 'List', exact: true })).toHaveAttribute(
        'aria-selected',
        'false'
      )
    }
  )
})
