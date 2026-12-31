/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, emptyAppTables, freshOnFirstBoot } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { ServerFixtures } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

/**
 * E2E Tests for the island hosts that name their type under DEC-211 (049–055)
 *
 * Source: docs/user-stories/as-developer/design-system/component-types/island-host-names.md
 *
 * The contract is DEC-211's, and its first forty-eight specs live in
 * `island-host-contract.spec.ts`: the element carrying `data-island` carries
 * `data-component-type`, naming the component it stands in for, in the served
 * HTML and once mounted, and it is the only element that names it. This file holds the hosts and
 * server renders that file does not cover.
 */

test.use({ serverMode: 'inprocess' })

type Fixtures = { readonly page: Page } & Pick<ServerFixtures, 'startServerWithSchema'>

/** Boot one page holding the components under test. */
const bootPage = async (
  startServerWithSchema: Fixtures['startServerWithSchema'],
  path: string,
  components: readonly unknown[],
  tables: readonly unknown[] = []
) =>
  startServerWithSchema({
    name: 'island-host-names',
    tables,
    pages: [
      {
        name: path.slice(1).replaceAll(/[^a-z]/g, '') || 'home',
        path,
        meta: { lang: 'en-US', title: 'Island host', description: 'Island host names' },
        components,
      },
    ],
  } as never)

/** Every opening tag in the served HTML that carries `data-island="<islandKey>"`. */
const servedHostTags = async (page: Page, path: string, islandKey: string) => {
  const response = await page.request.get(path)
  expect(response.status()).toBe(200)
  const html = await response.text()
  return html.match(new RegExp(`<[a-z]+\\b[^>]*\\bdata-island="${islandKey}"[^>]*>`, 'g')) ?? []
}

/**
 * The DEC-211 criterion for one island host, served and mounted: the served
 * HTML has one host and it names `type`; once mounted, that host still names
 * it and it is the only element on the page that does.
 */
const expectHostCarriesItsName = async (
  page: Page,
  path: string,
  host: { readonly islandKey: string; readonly type: string; readonly mounts: boolean }
) => {
  const { islandKey, type, mounts } = host
  const served = await servedHostTags(page, path, islandKey)
  expect(served).toHaveLength(1)
  expect(served[0]).toContain(`data-component-type="${type}"`)
  await page.goto(path)
  if (mounts) await waitForIslandReady(page, `[data-island="${islandKey}"]`)
  await expect(
    page.locator(`[data-island="${islandKey}"][data-component-type="${type}"]`)
  ).toHaveCount(1)
  await expect(page.locator(`[data-component-type="${type}"]`)).toHaveCount(1)
}

/** Every element that names `name`, by either attribute. */
const elementsNaming = (page: Page, name: string) =>
  page.locator(`[data-component-type="${name}"], [data-component="${name}"]`)

/** A renewal drawer on a `dialog` or `region` surface, with a label printed inside it. */
const renewalDrawer = (role: 'dialog' | 'region') => ({
  type: 'sheet',
  id: `renewal-${role}`,
  role,
  canEdit: false,
  dataSource: { table: 'renewals' },
  props: { title: 'Renewal' },
  recordFields: [
    { name: 'customer', type: 'single-line-text', label: 'Customer' },
    { name: 'stage', type: 'single-select', label: 'Stage' },
  ],
  children: [
    {
      type: 'text',
      element: 'p',
      props: { id: `folder-label-${role}` },
      content: 'Print this label for the renewal folder.',
    },
  ],
})

/**
 * The panel the open drawer's host points at, checked to be the surface the
 * reader sees: drawn at a real size, holding the record and the label inside.
 */
const expectHostLocatesOpenPanel = async (page: Page, role: 'dialog' | 'region') => {
  const host = page.locator('[data-island="record-drawer"][data-component-type="sheet"]')
  await expect(host).toHaveCount(1)
  await expect(page.getByRole(role, { name: 'Renewal' })).toContainText('Harbor Freight')
  await expect(host, `${role}: the host points at its open panel`).toHaveAttribute(
    'aria-controls',
    /.+/
  )
  const surface = page.locator(`[id="${(await host.getAttribute('aria-controls')) ?? ''}"]`)
  await expect(surface).toHaveCount(1)
  await expect(surface).toBeVisible()
  await expect(surface).toContainText('Harbor Freight')
  await expect(surface.locator(`#folder-label-${role}`)).toBeVisible()
  const box = await surface.boundingBox()
  expect(box?.width ?? 0, `${role}: panel width`).toBeGreaterThan(200)
  expect(box?.height ?? 0, `${role}: panel height`).toBeGreaterThan(200)
}

/** The panel an open dialog host points at, drawn at a real size with its text. */
const expectDialogHostLocatesOpenPanel = async (
  page: Page,
  island: 'dialog' | 'alert-dialog',
  text: string
) => {
  const host = page.locator(`[data-island="${island}"][data-component-type="${island}"]`)
  await expect(host).toHaveCount(1)
  await expect(host, `${island}: the host points at its open panel`).toHaveAttribute(
    'aria-controls',
    /.+/
  )
  const surface = page.locator(`[id="${(await host.getAttribute('aria-controls')) ?? ''}"]`)
  await expect(surface).toHaveCount(1)
  await expect(surface).toBeVisible()
  await expect(surface).toContainText(text)
  const box = await surface.boundingBox()
  expect(box?.width ?? 0, `${island}: panel width`).toBeGreaterThan(200)
  expect(box?.height ?? 0, `${island}: panel height`).toBeGreaterThan(80)
}

/**
 * The element naming the sidebar is the navigation: its landmarks, nothing the
 * author added. A sidebar folded into a drawer draws its column as the bar that
 * holds the menu button, and that bar is named `container` (DEC-244 point 2),
 * so a folded column is only required not to name the SIDEBAR.
 */
const expectSidebarNamedOnItsNavigation = async (
  page: Page,
  column: 'unnamed' | 'not-the-sidebar' = 'unnamed'
) => {
  const named = page.locator('[data-component-type="sidebar"]')
  await expect(named).toHaveCount(1)
  await (column === 'unnamed'
    ? expect(page.locator('#intranet-sidebar')).not.toHaveAttribute('data-component-type', /.*/)
    : expect(page.locator('#intranet-sidebar')).not.toHaveAttribute(
        'data-component-type',
        'sidebar'
      ))
  await expect(named.locator('nav')).toHaveCount(2)
  await expect(named.locator('#sign-out-btn')).toHaveCount(0)
}

/** The badge and avatar a page renders outside any island: the vocabulary an island must reuse. */
const VOCABULARY_CONTROLS = [
  { type: 'badge', content: 'Reference badge', props: { 'data-testid': 'ssr-badge' } },
  { type: 'avatar', label: 'Reference Person', props: { 'data-testid': 'ssr-avatar' } },
]

/** The page renderer names the reference badge and avatar by their type. */
const expectVocabularyControls = async (page: Page) => {
  await expect(page.getByTestId('ssr-badge')).toHaveAttribute('data-component-type', 'badge')
  await expect(page.getByTestId('ssr-avatar')).toHaveAttribute('data-component-type', 'avatar')
}

/**
 * The type a form control is named with, keyed by its field's `name`. It is
 * read on the control a reader meets: a choice field is the design system's
 * Select, whose combobox trigger names the field in `data-name`; a date field
 * on a hosted form is the date picker, whose box is the one its label names
 * (`#field-<name>`). In both, the `name`d input beside the control only
 * carries the value the form posts — hidden, and named after no component.
 */
const controlType = async (scope: Page | Locator, name: string) => {
  const candidates = [
    scope.locator(`[role="combobox"][data-name="${name}"]`),
    scope.locator(`[name="${name}"]:not([aria-hidden="true"])`),
    scope.locator(`[id="field-${name}"]`),
    scope.locator(`[name="${name}"]`),
  ]
  for (const control of candidates) {
    if ((await control.count()) > 0) return control.first().getAttribute('data-component-type')
  }
  return null
}

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-ISLAND-HOST-NAMES: The remaining island hosts name their type', () => {
  // ==========================================================================
  // DEC-211, the remaining hosts (049–055)
  // ==========================================================================
  //
  // What each host carries:
  //
  // - `tabs`: the name is on the host, not on the element inside it, which would read as an unnamed
  //   tab set wrapping a named one.
  // - `record-field`: the `record-field-system` host and the three server renders (plain value,
  //   rich text, attachment links).
  // - `file-upload`, drawn statically (no drop zone, no upload action).
  // - `graph`: the host is THE element (DEC-211 point 1), not the outer one around it.
  // - `dropdown-menu`: the host, not its trigger.
  // - `command` in search mode: a hidden host. A palette is a catalogued component, so DEC-211
  //   point 4 does not exempt it.
  //
  // The positive control for the whole group is 044–048: the record drawer, sign-in form and
  // sidebar fold hosts.
  // ==========================================================================

  const warehouseTabs = {
    type: 'tabs',
    props: { 'aria-label': 'Stock views' },
    panels: [
      { id: 'on-hand', label: 'On hand' },
      { id: 'incoming', label: 'Incoming' },
    ],
    children: [
      { type: 'text', element: 'p', content: 'Every item on the shelves today.' },
      { type: 'text', element: 'p', content: 'Purchase orders not yet received.' },
    ],
  }

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-049: a tab set names its type on its island host, once, served and mounted',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a stock page holding a two-panel tab set
      await bootPage(startServerWithSchema, '/stock', [warehouseTabs])

      // WHEN: the page is served, then mounted
      // THEN: the host carries `tabs`, and no other element does
      await expectHostCarriesItsName(page, '/stock', {
        islandKey: 'tabs',
        type: 'tabs',
        mounts: true,
      })

      // AND (control): the tab set is the one the reader uses
      await expect(page.getByRole('tab', { name: 'Incoming' })).toBeVisible()
    }
  )

  const NOTES_TABLE = {
    id: 3,
    name: 'notes',
    permissions: { read: 'all' },
    fields: [
      { id: 1, name: 'slug', type: 'single-line-text' },
      { id: 2, name: 'title', type: 'single-line-text' },
      { id: 3, name: 'body', type: 'rich-text' },
      { id: 4, name: 'doc', type: 'attachment' },
    ],
  } as const

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-050: a record field names its type `record-field` in each of its server renders',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a note page showing a title, a rich-text body and an attached file
      await startServerWithSchema({
        name: 'island-host-record-field',
        tables: [NOTES_TABLE],
        pages: [
          {
            name: 'note',
            path: '/notes/:slug',
            meta: { lang: 'en-US', title: 'Note', description: 'One note' },
            components: [
              {
                type: 'container',
                dataSource: { table: 'notes', mode: 'single', param: 'slug' },
                children: [
                  { type: 'record-field', props: { id: 'note-title', field: 'title' } },
                  { type: 'record-field', props: { id: 'note-body', field: 'body' } },
                  { type: 'record-field', props: { id: 'note-doc', field: 'doc' } },
                ],
              },
            ],
          },
        ],
      } as never)
      await executeQuery(
        `INSERT INTO notes (slug, title, body, doc) VALUES ('q3-plan', 'Q3 plan', '<p>Ship the <strong>inventory</strong> sync</p>', '{"key":"notes/q3-plan.pdf","filename":"q3-plan.pdf"}')`
      )

      // WHEN: the note is opened
      await page.goto('/notes/q3-plan')

      // THEN (control): each field shows its value
      await expect(page.locator('#note-title')).toHaveText('Q3 plan')
      await expect(page.locator('#note-body strong')).toHaveText('inventory')
      await expect(page.locator('#note-doc a')).toHaveText('q3-plan.pdf')

      // AND: each of the three renders names its type on itself, once
      for (const id of ['note-title', 'note-body', 'note-doc']) {
        await expect(page.locator(`#${id}[data-component-type="record-field"]`)).toHaveCount(1)
      }
      await expect(page.locator('[data-component-type="record-field"]')).toHaveCount(3)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-051: a record field bound to a system detail endpoint names its type on its island host',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a run page whose status field reads the run detail endpoint
      await bootPage(startServerWithSchema, '/runs/:id', [
        {
          type: 'record-field',
          props: { id: 'run-status', field: 'status' },
          dataSource: { system: { endpoint: '/api/admin/automations/runs/:id', param: 'id' } },
        },
      ])

      // WHEN: the served HTML is read
      const served = await servedHostTags(page, '/runs/run-42', 'record-field-system')

      // THEN: the one host names the type `record-field`
      expect(served).toHaveLength(1)
      expect(served[0]).toContain('data-component-type="record-field"')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-052: a file upload drawn without an island names its type `file-upload`',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a supplier page with a plain invoice picker — no drop zone, no upload action
      await bootPage(startServerWithSchema, '/suppliers', [
        {
          type: 'file-upload',
          accept: 'application/pdf',
          props: { id: 'invoice-upload', label: 'Choose an invoice' },
        },
      ])

      // WHEN: the page is opened
      await page.goto('/suppliers')

      // THEN (control): it is the static control, with no island behind it
      await expect(page.locator('#invoice-upload input[type="file"]')).toHaveCount(1)
      await expect(page.locator('[data-island="file-upload"]')).toHaveCount(0)

      // AND: the control names its type on itself, once
      await expect(page.locator('#invoice-upload[data-component-type="file-upload"]')).toHaveCount(
        1
      )
      await expect(page.locator('[data-component-type="file-upload"]')).toHaveCount(1)
    }
  )

  const GRAPH_ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Graph Admin' }

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-053: a graph names its type on its island host, and the element around it does not',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an organisation page mapping how access reaches each resource
      await startServerWithSchema(
        {
          name: 'island-host-graph',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            roles: [{ name: 'engineer', level: 80 }],
          },
          tables: [
            {
              id: 1,
              name: 'invoices',
              permissions: { read: ['engineer'], create: ['engineer'] },
              fields: [{ id: 1, name: 'reference', type: 'single-line-text' }],
            },
          ],
          pages: [
            {
              name: 'organisation',
              path: '/organisation',
              meta: { lang: 'en-US', title: 'Organisation', description: 'Who reaches what' },
              components: [
                {
                  type: 'graph',
                  props: { id: 'org-map' },
                  dataSource: { system: { endpoint: '/api/admin/organisation/graph' } },
                  layout: 'layered',
                  columns: [
                    { kinds: ['person', 'agent'], label: 'Principals' },
                    { kinds: ['role', 'team', 'open'], label: 'Grant sources' },
                    { kinds: ['table', 'page'], label: 'Resources' },
                  ],
                  label: 'How access reaches each resource',
                  emptyMessage: 'No configuration to map.',
                },
              ],
            },
          ],
        } as never,
        { adminBootstrap: GRAPH_ADMIN }
      )
      await signIn({ email: GRAPH_ADMIN.email, password: GRAPH_ADMIN.password })

      // WHEN: the page is served, then mounted
      // THEN: the host carries `graph`, and no other element does
      await expectHostCarriesItsName(page, '/organisation', {
        islandKey: 'graph',
        type: 'graph',
        mounts: true,
      })

      // AND (control): the map drew, with its accessible table beside it
      await expect(page.locator('[data-graph-twin]')).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-054: a dropdown menu names its type on its island host, served and mounted, and its trigger does not',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a header call to action that opens a menu
      await bootPage(startServerWithSchema, '/pricing', [
        {
          type: 'dropdown-menu',
          triggerLabel: 'Get started',
          props: { id: 'header-cta' },
          menuItems: [
            { label: 'Start free trial', action: { type: 'navigate', path: '/signup' } },
            { label: 'Book a demo', action: { type: 'navigate', path: '/demo' } },
          ],
        },
      ])

      // WHEN: the page is served, then mounted
      // THEN: the host carries `dropdown-menu`, and no other element does
      await expectHostCarriesItsName(page, '/pricing', {
        islandKey: 'dropdown-menu',
        type: 'dropdown-menu',
        mounts: true,
      })

      // AND (control): the menu opens from its trigger
      await page.getByRole('button', { name: 'Get started' }).click()
      await expect(page.getByRole('menuitem', { name: 'Book a demo' })).toBeVisible()

      // AND: it is still named once, on its host, while open
      await expect(page.locator('[data-component-type="dropdown-menu"]')).toHaveCount(1)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-055: a search palette names its type on its island host, hidden until opened',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a catalogue page whose palette searches this instance
      await bootPage(startServerWithSchema, '/catalogue', [
        { type: 'text', element: 'h1', content: 'Catalogue' },
        {
          type: 'command',
          props: { id: 'catalogue-search' },
          search: { endpoint: '/api/search', placeholder: 'Search the catalogue' },
        },
      ])

      // WHEN: the page is served, then mounted
      // THEN: the host carries `command`, and no other element does
      await expectHostCarriesItsName(page, '/catalogue', {
        islandKey: 'command',
        type: 'command',
        mounts: true,
      })
    }
  )

  // ==========================================================================
  // One element names each component, and an open drawer's box is readable
  // from the element that names it (056–057)
  // ==========================================================================
  //
  // - `kpi`, `chart`, `gallery`, `calendar` and the record-bound timeline name themselves once: the
  //   island host carries `data-component-type`, and the element the island draws inside it carries
  //   no `data-component` hook with the same value, or a reader of the page counting components by
  //   either attribute would find each one twice (DEC-211 point 1: one element).
  // - A record drawer's host is hidden (`display: none`) and its panel is portaled to the end of
  //   the body, so the element that names the drawer measures 0 × 0 while the drawer is open. The
  //   host therefore points at the panel: a reader pairing the drawer with a drawing would
  //   otherwise read it, and everything drawn inside it, as missing.
  // ==========================================================================

  const LAUNCHES_TABLE = {
    id: 4,
    name: 'launches',
    permissions: { read: 'all' },
    fields: [
      { id: 1, name: 'name', type: 'single-line-text' },
      { id: 2, name: 'quarter', type: 'single-line-text' },
      { id: 3, name: 'budget', type: 'number' },
      { id: 4, name: 'starts_on', type: 'date' },
      { id: 5, name: 'ends_on', type: 'date' },
    ],
  } as const

  const LAUNCH_ROWS = `INSERT INTO launches (name, quarter, budget, starts_on, ends_on) VALUES
    ('Spring catalogue', 'Q1', 12000, CURRENT_DATE, CURRENT_DATE + 3),
    ('Partner summit', 'Q2', 30000, CURRENT_DATE + 7, CURRENT_DATE + 9),
    ('Autumn sale', 'Q3', 8000, CURRENT_DATE + 14, CURRENT_DATE + 20)`

  /** One launch board drawing each island `-056` counts. */
  const launchBoard = [
    {
      type: 'kpi',
      label: 'Launch budget',
      dataSource: { table: 'launches' },
      kpiAggregate: { function: 'sum', field: 'budget' },
    },
    {
      type: 'chart',
      dataSource: { table: 'launches' },
      chartType: 'bar',
      xAxis: { field: 'quarter' },
      series: [{ field: 'budget', label: 'Budget' }],
    },
    {
      type: 'gallery',
      dataSource: { table: 'launches' },
      galleryCard: { children: [{ type: 'text', element: 'h3', content: '$record.name' }] },
    },
    {
      type: 'event-calendar',
      dataSource: { table: 'launches' },
      dateField: 'starts_on',
      endDateField: 'ends_on',
      labelField: 'name',
      defaultView: 'month',
    },
    {
      type: 'timeline',
      dataSource: { table: 'launches' },
      props: { startField: 'starts_on', endField: 'ends_on', labelField: 'name' },
    },
  ]

  /** The island key and the one name each component on the launch board carries. */
  const LAUNCH_ISLANDS = [
    { islandKey: 'kpi', name: 'kpi', content: 'Launch budget' },
    { islandKey: 'chart', name: 'chart', content: 'Q2' },
    { islandKey: 'gallery', name: 'gallery', content: 'Partner summit' },
    { islandKey: 'event-calendar', name: 'event-calendar', content: 'Spring catalogue' },
    { islandKey: 'timeline', name: 'data-timeline', content: 'Autumn sale' },
  ] as const

  /** Open the launch board and wait until every island has drawn its data. */
  const openLaunchBoard = async (page: Page) => {
    await page.goto('/launches')
    for (const { islandKey, content } of LAUNCH_ISLANDS) {
      await waitForIslandReady(page, `[data-island="${islandKey}"]`)
      await expect(page.locator(`[data-island="${islandKey}"]`)).toContainText(content)
    }
  }

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-056: a kpi, chart, gallery, event-calendar and timeline are each named by one element once mounted',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a launch board drawing a budget KPI, a budget chart, a gallery,
      // a calendar and a timeline over three launches
      await bootPage(startServerWithSchema, '/launches', launchBoard, [LAUNCHES_TABLE])
      await executeQuery(LAUNCH_ROWS)

      // WHEN: the board is opened and every island has mounted its data
      await openLaunchBoard(page)

      // THEN: each component is named by exactly one element, whichever
      // attribute a reader counts by — the island host, stamped with its type
      for (const { islandKey, name } of LAUNCH_ISLANDS) {
        await expect(
          page.locator(`[data-island="${islandKey}"][data-component-type="${name}"]`),
          `${name}: the host carries the type`
        ).toHaveCount(1)
        // Soft, so one run lists every island that names itself twice.
        await expect
          .soft(elementsNaming(page, name), `${name}: one element names it`)
          .toHaveCount(1)
      }
    }
  )

  const RENEWALS_TABLE = {
    id: 5,
    name: 'renewals',
    permissions: { read: 'all', update: 'all' },
    fields: [
      { id: 1, name: 'customer', type: 'single-line-text' },
      { id: 2, name: 'stage', type: 'single-select', options: ['Lead', 'Won'] },
    ],
  } as const

  const renewalsApp = {
    name: 'island-host-open-drawer',
    tables: [RENEWALS_TABLE],
    pages: [
      {
        name: 'renewals',
        path: '/renewals',
        meta: { lang: 'en-US', title: 'Renewals', description: 'Renewals' },
        components: [renewalDrawer('dialog')],
      },
      {
        name: 'board',
        path: '/board',
        meta: { lang: 'en-US', title: 'Board', description: 'Renewal board' },
        components: [renewalDrawer('region')],
      },
    ],
  }

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-057: an open record drawer is found from the element that names it, at the size it is drawn',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: one renewal, shown in a modal drawer on /renewals and in a
      // region drawer on /board
      await startServerWithSchema(renewalsApp as never)
      await executeQuery("INSERT INTO renewals (customer, stage) VALUES ('Harbor Freight', 'Lead')")

      for (const { path, role } of [
        { path: '/renewals', role: 'dialog' },
        { path: '/board', role: 'region' },
      ] as const) {
        // WHEN: the reader opens the renewal in the drawer
        await page.goto(`${path}?record=1`)

        // THEN: the element naming the drawer says which element is its open
        // panel, and that panel is drawn at a real size with the record and
        // the label printed inside it
        await expectHostLocatesOpenPanel(page, role)

        // WHEN: the reader closes it
        await page
          .getByRole(role, { name: 'Renewal' })
          .getByRole('button', { name: /close/i })
          .click()
        await expect(page.getByRole(role, { name: 'Renewal' })).toHaveCount(0)

        // THEN: the host no longer points at a panel that is gone, and still
        // names the drawer, once
        const host = page.locator('[data-island="record-drawer"][data-component-type="sheet"]')
        await expect(host).not.toHaveAttribute('aria-controls', /.*/)
        await expect(page.locator('[data-component-type="sheet"]')).toHaveCount(1)
      }
    }
  )

  // ==========================================================================
  // The dialog hosts point at their open panel too (058–059)
  // ==========================================================================
  //
  // The record drawer's host carries `aria-controls` while its panel is open (-057). A dialog and
  // an alert dialog portal their panel to `<body>` the same way, out of the hidden host that names
  // them, so each host says which open panel is its own.

  const renewalDialogsApp = {
    name: 'island-host-open-dialog',
    pages: [
      {
        name: 'renewals',
        path: '/renewals',
        meta: { lang: 'en-US', title: 'Renewals', description: 'Renewals' },
        components: [
          {
            type: 'button',
            props: {
              id: 'edit-terms-btn',
              label: 'Edit renewal terms',
              interactions: { click: { modal: 'renewal-terms' } },
            },
          },
          {
            type: 'dialog',
            props: {
              id: 'renewal-terms',
              title: 'Renewal terms',
              description: 'Harbor Freight renews on the first of the month.',
            },
            children: [
              {
                type: 'text',
                element: 'p',
                content: 'Twelve months, invoiced quarterly, thirty days notice.',
              },
            ],
          },
          {
            type: 'button',
            props: {
              id: 'cancel-renewal-btn',
              label: 'Cancel renewal',
              interactions: { click: { modal: 'confirm-cancel-renewal' } },
            },
            variant: 'destructive',
          },
          {
            type: 'alert-dialog',
            props: { id: 'confirm-cancel-renewal', title: 'Cancel the Harbor Freight renewal?' },
            content: 'The customer will not be invoiced for the next term.',
            cancelLabel: 'Keep renewal',
            confirmLabel: 'Cancel renewal',
          },
        ],
      },
    ],
  }

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-058: an open dialog is found from the element that names it, and the host lets go once it closes',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a renewals page whose "Edit renewal terms" button opens a dialog
      await startServerWithSchema(renewalDialogsApp as never)
      await page.goto('/renewals')
      await waitForIslandReady(page, '[data-island="dialog"]')

      // WHEN: the reader opens it
      await page.getByRole('button', { name: 'Edit renewal terms' }).click()
      await expect(page.getByRole('dialog', { name: 'Renewal terms' })).toBeVisible()

      // THEN: the element naming the dialog says which element is its open
      // panel, and that panel is the one the reader sees
      await expectDialogHostLocatesOpenPanel(
        page,
        'dialog',
        'Twelve months, invoiced quarterly, thirty days notice.'
      )

      // WHEN: the reader closes it
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog', { name: 'Renewal terms' })).toHaveCount(0)

      // THEN: the host no longer points at a panel that is gone
      await expect(
        page.locator('[data-island="dialog"][data-component-type="dialog"]')
      ).not.toHaveAttribute('aria-controls', /.*/)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-059: an open alert dialog is found from the element that names it, and the host lets go once it closes',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same page, whose "Cancel renewal" button asks for confirmation
      await startServerWithSchema(renewalDialogsApp as never)
      await page.goto('/renewals')
      await waitForIslandReady(page, '[data-island="alert-dialog"]')

      // WHEN: the reader asks to cancel the renewal
      await page.getByRole('button', { name: 'Cancel renewal' }).click()
      await expect(page.getByRole('alertdialog')).toBeVisible()

      // THEN: the element naming the alert dialog points at its open panel
      await expectDialogHostLocatesOpenPanel(
        page,
        'alert-dialog',
        'The customer will not be invoiced for the next term.'
      )

      // WHEN: the reader keeps the renewal
      await page.getByRole('alertdialog').getByRole('button', { name: 'Keep renewal' }).click()
      await expect(page.getByRole('alertdialog')).toHaveCount(0)

      // THEN: the host no longer points at a panel that is gone
      await expect(
        page.locator('[data-island="alert-dialog"][data-component-type="alert-dialog"]')
      ).not.toHaveAttribute('aria-controls', /.*/)
    }
  )

  // The regression (the contract file holds -REGRESSION … -REGRESSION-4).
  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-REGRESSION-5: every remaining host and server render names its type once',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery, signIn, createAuthenticatedUser }) => {
      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-049: tab set', async () => {
        await bootPage(startServerWithSchema, '/stock', [warehouseTabs])
        await expectHostCarriesItsName(page, '/stock', {
          islandKey: 'tabs',
          type: 'tabs',
          mounts: true,
        })
      })

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-050: record field server renders', async () => {
        await startServerWithSchema({
          name: 'island-host-record-field',
          tables: [NOTES_TABLE],
          pages: [
            {
              name: 'note',
              path: '/notes/:slug',
              meta: { lang: 'en-US', title: 'Note', description: 'One note' },
              components: [
                {
                  type: 'container',
                  dataSource: { table: 'notes', mode: 'single', param: 'slug' },
                  children: [
                    { type: 'record-field', props: { id: 'note-title', field: 'title' } },
                    { type: 'record-field', props: { id: 'note-body', field: 'body' } },
                    { type: 'record-field', props: { id: 'note-doc', field: 'doc' } },
                  ],
                },
              ],
            },
          ],
        } as never)
        await executeQuery(
          `INSERT INTO notes (slug, title, body, doc) VALUES ('q3-plan', 'Q3 plan', '<p>Ship it</p>', '{"key":"notes/q3-plan.pdf","filename":"q3-plan.pdf"}')`
        )
        await page.goto('/notes/q3-plan')
        await expect(page.locator('[data-component-type="record-field"]')).toHaveCount(3)
        // The next boot declares no `notes`; a boot never drops a populated table.
        await emptyAppTables(executeQuery)
      })

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-051: record field system host', async () => {
        await bootPage(startServerWithSchema, '/runs/:id', [
          {
            type: 'record-field',
            props: { id: 'run-status', field: 'status' },
            dataSource: { system: { endpoint: '/api/admin/automations/runs/:id', param: 'id' } },
          },
        ])
        const served = await servedHostTags(page, '/runs/run-42', 'record-field-system')
        expect(served[0]).toContain('data-component-type="record-field"')
      })

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-052: static file upload', async () => {
        await bootPage(startServerWithSchema, '/suppliers', [
          { type: 'file-upload', accept: 'application/pdf', props: { id: 'invoice-upload' } },
        ])
        await page.goto('/suppliers')
        await expect(
          page.locator('#invoice-upload[data-component-type="file-upload"]')
        ).toHaveCount(1)
      })

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-054: dropdown menu', async () => {
        await bootPage(startServerWithSchema, '/pricing', [
          {
            type: 'dropdown-menu',
            triggerLabel: 'Get started',
            menuItems: [{ label: 'Book a demo', action: { type: 'navigate', path: '/demo' } }],
          },
        ])
        await expectHostCarriesItsName(page, '/pricing', {
          islandKey: 'dropdown-menu',
          type: 'dropdown-menu',
          mounts: true,
        })
      })

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-055: search palette', async () => {
        await bootPage(startServerWithSchema, '/catalogue', [
          { type: 'command', search: { endpoint: '/api/search' } },
        ])
        await expectHostCarriesItsName(page, '/catalogue', {
          islandKey: 'command',
          type: 'command',
          mounts: true,
        })
      })

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-053: graph', async () => {
        await startServerWithSchema(
          {
            name: 'island-host-graph',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            pages: [
              {
                name: 'organisation',
                path: '/organisation',
                meta: { lang: 'en-US', title: 'Organisation', description: 'Who reaches what' },
                components: [
                  {
                    type: 'graph',
                    dataSource: { system: { endpoint: '/api/admin/organisation/graph' } },
                    layout: 'layered',
                    columns: [
                      { kinds: ['person', 'agent'], label: 'Principals' },
                      { kinds: ['role', 'team', 'open'], label: 'Grant sources' },
                      { kinds: ['table', 'page'], label: 'Resources' },
                    ],
                    label: 'How access reaches each resource',
                  },
                ],
              },
            ],
          } as never,
          { adminBootstrap: GRAPH_ADMIN }
        )
        await signIn({ email: GRAPH_ADMIN.email, password: GRAPH_ADMIN.password })
        await expectHostCarriesItsName(page, '/organisation', {
          islandKey: 'graph',
          type: 'graph',
          mounts: true,
        })
      })

      // ── Story: APP-DESIGN-SYSTEM-ISLAND-HOST-REGRESSION-6 ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-REGRESSION-6: every data island is named once, and an open drawer is found from its name — APP-DESIGN-SYSTEM-ISLAND-HOST-056: one element per data island', async () => {
          await bootPage(freshOnFirstBoot(startServerWithSchema), '/launches', launchBoard, [
            LAUNCHES_TABLE,
          ])
          await executeQuery(LAUNCH_ROWS)
          await openLaunchBoard(page)
          for (const { name } of LAUNCH_ISLANDS) {
            await expect(elementsNaming(page, name), name).toHaveCount(1)
          }
          // The next boot declares no `launches`; a boot never drops a populated table.
          await emptyAppTables(executeQuery)
        })

        await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-057: the open drawer is located from its host', async () => {
          await startServerWithSchema(renewalsApp as never)
          await executeQuery(
            "INSERT INTO renewals (customer, stage) VALUES ('Harbor Freight', 'Lead')"
          )
          await page.goto('/renewals?record=1')
          await expectHostLocatesOpenPanel(page, 'dialog')
          await page.goto('/board?record=1')
          await expectHostLocatesOpenPanel(page, 'region')
        })
      }

      // ── Story: APP-DESIGN-SYSTEM-ISLAND-HOST-REGRESSION-7 ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-REGRESSION-7: an open dialog and an open alert dialog are found from their names', async () => {
          await startServerWithSchema(renewalDialogsApp as never, { freshDatabase: true })
          await page.goto('/renewals')
          await waitForIslandReady(page, '[data-island="alert-dialog"]')
        })

        await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-058: the open dialog is located from its host', async () => {
          await page.getByRole('button', { name: 'Edit renewal terms' }).click()
          await expectDialogHostLocatesOpenPanel(
            page,
            'dialog',
            'Twelve months, invoiced quarterly, thirty days notice.'
          )
          await page.keyboard.press('Escape')
          await expect(
            page.locator('[data-island="dialog"][data-component-type="dialog"]')
          ).not.toHaveAttribute('aria-controls', /.*/)
        })

        await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-059: the open alert dialog is located from its host', async () => {
          await page.getByRole('button', { name: 'Cancel renewal' }).click()
          await expectDialogHostLocatesOpenPanel(
            page,
            'alert-dialog',
            'The customer will not be invoiced for the next term.'
          )
          await page.getByRole('alertdialog').getByRole('button', { name: 'Keep renewal' }).click()
          await expect(
            page.locator('[data-island="alert-dialog"][data-component-type="alert-dialog"]')
          ).not.toHaveAttribute('aria-controls', /.*/)
        })
      }

      // ── Story: APP-DESIGN-SYSTEM-ISLAND-HOST-REGRESSION-8 ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-REGRESSION-8: a drawer inside a dialog, a sidebar and a page header are each named where the reader finds them — APP-DESIGN-SYSTEM-ISLAND-HOST-060: a drawer inside a dialog points at its own panel', async () => {
          await startServerWithSchema(renewalReviewApp as never, { freshDatabase: true })
          await executeQuery(
            "INSERT INTO renewals (customer, stage) VALUES ('Harbor Freight', 'Lead')"
          )
          await page.goto('/renewals?record=1')
          await waitForIslandReady(page, '[data-island="dialog"]')
          await page.getByRole('button', { name: 'Review renewals' }).click()
          await expectHostLocatesOpenPanel(page, 'dialog')
          const dialogHost = page.locator('[data-island="dialog"][data-component-type="dialog"]')
          const dialogPanel = page.locator(
            `[id="${(await dialogHost.getAttribute('aria-controls')) ?? ''}"]`
          )
          await expect(dialogPanel).toContainText('The renewals waiting for a decision this month.')
        })

        await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-061: the sidebar is named on its navigation', async () => {
          // The sidebar pages declare no `renewals`: empty it, or the boot
          // refuses to drop a table that still holds the renewal above.
          await emptyAppTables(executeQuery)
          await bootPage(startServerWithSchema, '/directory', [
            intranetSidebar({ rail: { below: 'lg' } }),
            { type: 'text', element: 'h1', content: 'Team directory' },
          ])
          await page.setViewportSize({ width: 1280, height: 900 })
          await page.goto('/directory')
          await expectSidebarNamedOnItsNavigation(page)
          await page.setViewportSize({ width: 900, height: 900 })
          await expectSidebarNamedOnItsNavigation(page)
        })

        await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-062: the folded sidebar is named on its navigation', async () => {
          await bootPage(startServerWithSchema, '/directory', [
            intranetSidebar({ drawer: { below: 'md', label: 'Intranet menu' } }),
            { type: 'text', element: 'h1', content: 'Team directory' },
          ])
          await page.setViewportSize({ width: 390, height: 844 })
          await page.goto('/directory')
          await waitForIslandReady(page, '[data-island="sidebar-drawer"]')
          await expectSidebarNamedOnItsNavigation(page, 'not-the-sidebar')
          await page.getByRole('button', { name: 'Intranet menu' }).click()
          await expect(
            page
              .getByRole('dialog', { name: 'Intranet menu' })
              .locator('[data-component-type="sidebar"]')
          ).toHaveCount(1)
        })

        await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-063: the header bar is named at its full height', async () => {
          await bootPage(startServerWithSchema, '/support', [
            publicHeader,
            { type: 'text', element: 'h1', content: 'Contact support' },
          ])
          await page.setViewportSize({ width: 1280, height: 800 })
          await page.goto('/support')
          const bar = page.locator('header')
          await expect(bar).toHaveAttribute('data-component-type', 'container')
          expect((await bar.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(56)
        })
      }

      // ── Story: APP-DESIGN-SYSTEM-ISLAND-HOST-REGRESSION-9 ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-REGRESSION-9: a folded sidebar and the parts an island draws are each named once, with the page vocabulary — APP-DESIGN-SYSTEM-ISLAND-HOST-064: the folding marker is a drawer with no box until the panel opens', async () => {
          await bootPage(
            freshOnFirstBoot(startServerWithSchema),
            '/renewals',
            [
              intranetSidebar({ drawer: { below: 'md', label: 'Intranet menu' } }),
              renewalDrawer('dialog'),
            ],
            [RENEWALS_TABLE]
          )
          await page.setViewportSize({ width: 390, height: 844 })
          await page.goto('/renewals')
          await waitForIslandReady(page, '[data-island="sidebar-drawer"]')
          const marker = page.locator('[data-island="sidebar-drawer"]')
          await expect(marker).toHaveAttribute('data-component-type', 'sheet')
          expect((await marker.boundingBox())?.height ?? -1).toBe(0)
          await page.getByRole('button', { name: 'Intranet menu' }).click()
          const panel = page.locator('dialog[data-sidebar-drawer-panel][open]')
          await expect(panel).toBeVisible()
          expect((await panel.boundingBox())?.height ?? 0).toBeGreaterThan(0)
        })

        await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-065: the phone bar and its menu button are named', async () => {
          await bootPage(startServerWithSchema, '/contacts', [
            foldingShellSidebar,
            { type: 'text', element: 'h1', content: 'Contacts' },
          ])
          await page.setViewportSize({ width: 390, height: 844 })
          await page.goto('/contacts')
          await waitForIslandReady(page, '[data-island="sidebar-drawer"]')
          await expect(page.locator('#shell-sidebar')).toHaveAttribute(
            'data-component-type',
            'container'
          )
          await expect(page.getByRole('button', { name: 'Menu', exact: true })).toHaveAttribute(
            'data-component-type',
            'button'
          )
        })

        await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-066: a table row names its badge, avatar and progress', async () => {
          await page.setViewportSize({ width: 1280, height: 900 })
          await bootPortfolio(startServerWithSchema, [PORTFOLIO_GRID])
          const { user } = await createAuthenticatedUser({
            email: 'camille.roux@fernhill.example',
            name: 'Camille Roux',
          })
          await executeQuery(
            `INSERT INTO portfolio (name, status, owner, progress) VALUES ('Quarry warehouse stock', 'At risk', '${user.id}', 64)`
          )
          await page.goto('/portfolio')
          await waitForIslandReady(page, '[data-island="table"]')
          const row = page.locator('[data-island="table"] tbody tr').filter({
            hasText: 'Quarry warehouse stock',
          })
          await expect(row.locator('[data-component-type="badge"]')).toHaveText('At risk')
          await expect(row.locator('[data-component-type="avatar"]')).toContainText('CR')
          await expect(row.locator('[data-component-type="progress"]')).toHaveCount(1)
        })

        await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-067: a kanban card names its footer badge and avatar', async () => {
          await emptyAppTables(executeQuery)
          await bootPage(startServerWithSchema, '/board', taskBoardPage, [BOARD_TASKS_TABLE])
          await executeQuery(
            "INSERT INTO board_tasks (title, status, priority, assignee) VALUES ('Finance sign-off on the rollout', 'Doing', 'High', 'Jonas Weber')"
          )
          await page.goto('/board')
          await waitForIslandReady(page, '[data-island="kanban"]')
          const card = page
            .locator('[data-island="kanban"] [data-card]')
            .filter({ hasText: 'Finance sign-off on the rollout' })
          await expect(card.locator('[data-component-type="badge"]')).toHaveText('High')
          await expect(card.locator('[data-component-type="avatar"]')).toContainText('JW')
        })

        await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-068: a list row names its badge', async () => {
          await emptyAppTables(executeQuery)
          await bootPage(
            startServerWithSchema,
            '/activity',
            [
              {
                type: 'list',
                dataSource: { table: 'runs', sort: [{ field: 'recipe', direction: 'asc' }] },
                listDisplay: {
                  itemTemplate: { title: '$record.recipe', badge: '$record.outcome' },
                },
              },
            ],
            [
              {
                id: 8,
                name: 'runs',
                permissions: { read: 'all' },
                fields: [
                  { id: 1, name: 'recipe', type: 'single-line-text' },
                  {
                    id: 2,
                    name: 'outcome',
                    type: 'single-select',
                    options: ['Succeeded', 'Failed'],
                  },
                ],
              },
            ]
          )
          await executeQuery(
            "INSERT INTO runs (recipe, outcome) VALUES ('Route a new lead', 'Succeeded'), ('Welcome a new customer', 'Failed')"
          )
          await page.goto('/activity')
          await waitForIslandReady(page, '[data-island="list"]')
          await expect(
            page.locator('[data-island="list"] [data-component-type="badge"]')
          ).toHaveText(['Succeeded', 'Failed'])
        })

        await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-069: the calendar toolbar names its buttons', async () => {
          await emptyAppTables(executeQuery)
          await bootPage(
            startServerWithSchema,
            '/calendar',
            [
              {
                type: 'event-calendar',
                dataSource: { table: 'milestones' },
                dateField: 'due_on',
                labelField: 'title',
                defaultView: 'month',
              },
            ],
            [
              {
                id: 9,
                name: 'milestones',
                permissions: { read: 'all' },
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  { id: 2, name: 'due_on', type: 'date' },
                ],
              },
            ]
          )
          await page.goto('/calendar')
          await waitForIslandReady(page, '[data-island="event-calendar"]')
          await expect(
            page.locator('[data-island="event-calendar"]').getByRole('button', { name: 'Today' })
          ).toHaveAttribute('data-component-type', 'button')
        })
      }

      // ── Story: APP-DESIGN-SYSTEM-ISLAND-HOST-REGRESSION-10 ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-REGRESSION-10: a drawer, a form dialog, a page form, a sign-in form and a row action each name the parts they draw', async () => {
          await bootSalesDesk({
            startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
            executeQuery,
            createAuthenticatedUser,
          })
        })

        await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-070: the read-only drawer names its tag chips and buttons', async () => {
          await page.goto('/contact?record=1')
          const drawer = page.getByRole('dialog', { name: 'Contact' })
          await expect(
            drawer.locator('[data-field="tags"] [data-component-type="badge"]')
          ).toHaveCount(2)
          await expect(drawer.getByRole('button', { name: 'Edit contact' })).toHaveAttribute(
            'data-component-type',
            'button'
          )
        })

        await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-071: the editable drawer names its controls', async () => {
          await page.goto('/edit?record=1')
          const drawer = page.getByRole('dialog', { name: 'Edit contact' })
          await expect(drawer.locator('[name="name"]')).toHaveValue('Ada Lovelace')
          expect(await controlType(drawer, 'status')).toBe('select')
          expect(await controlType(drawer, 'company')).toBe('record-picker')
        })

        await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-072: the form dialog names its controls and buttons', async () => {
          await page.goto('/desk')
          await page.locator('#open-new-contact').click()
          const dialog = page.getByRole('dialog', { name: 'New contact' })
          await expect(dialog.locator('[name="name"]')).toBeVisible()
          expect(await controlType(dialog, 'met_on')).toBe('date-picker')
          await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toHaveAttribute(
            'data-component-type',
            'button'
          )
        })

        await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-073: the page form is served with its controls named', async () => {
          const html = await (await page.request.get('/new')).text()
          expect(html).toMatch(
            /<input\b[^>]*\bname="name"[^>]*data-component-type="input"|<input\b[^>]*data-component-type="input"[^>]*\bname="name"/
          )
        })

        await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-074: the sign-in form names its boxes and submit', async () => {
          await page.goto('/signin')
          await expect(page.locator('#sign-in-form input[type="email"]')).toHaveAttribute(
            'data-component-type',
            'input'
          )
          await expect(page.locator('#sign-in-form button[type="submit"]')).toHaveAttribute(
            'data-component-type',
            'button'
          )
        })

        await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-075: the row action is named `button`', async () => {
          await page.goto('/contacts')
          await waitForIslandReady(page, '[data-island="table"]')
          await expect(
            page
              .locator('[data-island="table"] tbody tr')
              .getByRole('button', { name: 'Mark customer' })
          ).toHaveAttribute('data-component-type', 'button')
        })
      }
    }
  )

  // ==========================================================================
  // A record drawer declared inside a dialog (060)
  // ==========================================================================
  //
  // -057 and -058 each point ONE host at its open panel through the shared
  // `useHostControls`, which finds the host with `closest('[data-island]')`
  // from a hidden anchor. A record drawer can be declared inside a dialog's
  // children, so two overlays are open at once: the question is whether each
  // host still names its own panel, or the nearer island steals the pointer.
  // It holds because the drawer's anchor sits inside its own host, so the nearest island IS the
  // drawer's, and the dialog's host keeps pointing at the dialog's panel (DEC-223 point 8).

  const renewalReviewApp = {
    name: 'island-host-drawer-in-dialog',
    tables: [RENEWALS_TABLE],
    pages: [
      {
        name: 'renewals',
        path: '/renewals',
        meta: { lang: 'en-US', title: 'Renewals', description: 'Renewals' },
        components: [
          {
            type: 'button',
            props: {
              id: 'review-renewals-btn',
              label: 'Review renewals',
              interactions: { click: { modal: 'renewal-review' } },
            },
          },
          {
            type: 'dialog',
            props: {
              id: 'renewal-review',
              title: 'Renewal review',
              description: 'The renewals waiting for a decision this month.',
            },
            children: [renewalDrawer('dialog')],
          },
        ],
      },
    ],
  }

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-060: a record drawer declared inside a dialog points its own host at its own panel, and the dialog keeps its own',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a renewals page whose "Review renewals" dialog holds the
      // renewal drawer, and one renewal addressed in the URL
      await startServerWithSchema(renewalReviewApp as never)
      await executeQuery("INSERT INTO renewals (customer, stage) VALUES ('Harbor Freight', 'Lead')")
      await page.goto('/renewals?record=1')
      await waitForIslandReady(page, '[data-island="dialog"]')

      // WHEN: the reader opens the review, and the drawer inside it opens on
      // the addressed renewal
      await page.getByRole('button', { name: 'Review renewals' }).click()
      await expect(page.getByRole('dialog', { name: 'Renewal review' })).toBeVisible()
      await expect(page.getByRole('dialog', { name: 'Renewal', exact: true })).toContainText(
        'Harbor Freight'
      )

      // THEN (control): exactly one element names each overlay
      const dialogHost = page.locator('[data-island="dialog"][data-component-type="dialog"]')
      const drawerHost = page.locator('[data-island="record-drawer"][data-component-type="sheet"]')
      await expect(dialogHost).toHaveCount(1)
      await expect(drawerHost).toHaveCount(1)

      // THEN: the drawer's host points at the drawer's panel, drawn at a real
      // size with the record and the label inside
      await expectHostLocatesOpenPanel(page, 'dialog')

      // AND: the dialog's host still points at the dialog's own panel — the
      // one holding the review's description — never at the drawer's
      await expect(dialogHost).toHaveAttribute('aria-controls', /.+/)
      const dialogPanelId = (await dialogHost.getAttribute('aria-controls')) ?? ''
      expect(dialogPanelId).not.toBe((await drawerHost.getAttribute('aria-controls')) ?? '')
      const dialogPanel = page.locator(`[id="${dialogPanelId}"]`)
      await expect(dialogPanel).toHaveCount(1)
      await expect(dialogPanel).toContainText('The renewals waiting for a decision this month.')

      // WHEN: the reader closes the drawer
      await page
        .getByRole('dialog', { name: 'Renewal', exact: true })
        .getByRole('button', { name: /close/i })
        .click()
      await expect(page.getByRole('dialog', { name: 'Renewal', exact: true })).toHaveCount(0)
      await expect(page.getByRole('dialog', { name: 'Renewal review' })).toBeVisible()

      // THEN: the drawer's host lets go, and the still-open review keeps its pointer
      await expect(drawerHost).not.toHaveAttribute('aria-controls', /.*/)
      await expect(dialogHost).toHaveAttribute('aria-controls', dialogPanelId)
    }
  )

  // ==========================================================================
  // The sidebar is named on its navigation (061–062)
  // ==========================================================================
  //
  // The column a `sidebar` is written as holds the navigation its `groups`
  // render AND whatever the author puts under it — a sign-out control, an app
  // name — and it usually stretches to the page's height. A name written on that column
  // (`sidebar-component.tsx`) would measure the page, not the navigation, so the name sits on the
  // navigation (`sidebar-groups.tsx`), in every variant — inline, rail and drawer (DEC-223 point
  // 1). A sidebar with no `groups` renders no navigation, and its column keeps the name.

  /** The staff groups an intranet sidebar navigates. */
  const INTRANET_GROUPS = [
    {
      label: 'Team',
      items: [
        { label: 'Directory', href: '/directory', icon: 'users' },
        { label: 'Announcements', href: '/announcements', icon: 'megaphone' },
      ],
    },
    {
      label: 'Resources',
      items: [
        { label: 'Handbook', href: '/handbook', icon: 'book-open' },
        { label: 'IT requests', href: '/it-requests', icon: 'laptop' },
      ],
    },
  ] as const

  /**
   * An intranet sidebar written as a page-tall column: its two navigation
   * groups, then the sign-out control the author puts underneath.
   */
  const intranetSidebar = (variant: Readonly<Record<string, unknown>> = {}) => ({
    type: 'sidebar',
    ...variant,
    props: { id: 'intranet-sidebar', className: 'flex min-h-[900px] w-60 flex-col' },
    groups: INTRANET_GROUPS,
    children: [
      {
        type: 'button',
        props: { id: 'sign-out-btn', label: 'Sign out' },
      },
    ],
  })

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-061: a sidebar is named on its navigation, not on the column around it, inline and as a rail',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an intranet directory whose page-tall sidebar column holds two
      // navigation groups and a sign-out button, shrinking to a rail below lg
      await bootPage(startServerWithSchema, '/directory', [
        intranetSidebar({ rail: { below: 'lg' } }),
        { type: 'text', element: 'h1', content: 'Team directory' },
      ])

      // WHEN: a desktop reader opens it, where the sidebar is drawn in full
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto('/directory')

      // THEN (control): the column is drawn at the page's height, and holds
      // the navigation and the sign-out button
      const column = page.locator('#intranet-sidebar')
      await expect(column.getByRole('link', { name: 'Directory' })).toBeVisible()
      await expect(column.getByRole('button', { name: 'Sign out' })).toBeVisible()
      expect((await column.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(900)

      // THEN: the one element naming the sidebar is its navigation — both
      // landmarks, not the sign-out button, not the column — and it measures
      // the navigation rather than the page
      await expectSidebarNamedOnItsNavigation(page)
      const named = page.locator('[data-component-type="sidebar"]')
      await expect(named).toBeVisible()
      expect((await named.boundingBox())?.height ?? 0).toBeLessThan(600)

      // WHEN: the reader narrows the window to where it is a rail of icons
      await page.setViewportSize({ width: 900, height: 900 })

      // THEN: the navigation still carries the name, drawn as the rail
      await expectSidebarNamedOnItsNavigation(page)
      await expect(named).toBeVisible()
      expect((await named.boundingBox())?.width ?? 0).toBeLessThan(120)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-062: a sidebar that folds into a drawer keeps its name on the navigation, closed and open',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same intranet sidebar, folding into a drawer below md, read
      // on a phone
      await bootPage(startServerWithSchema, '/directory', [
        intranetSidebar({ drawer: { below: 'md', label: 'Intranet menu' } }),
        { type: 'text', element: 'h1', content: 'Team directory' },
      ])
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/directory')
      await waitForIslandReady(page, '[data-island="sidebar-drawer"]')

      // THEN: closed, the name sits on the navigation the drawer body holds —
      // not on the column, which keeps the menu button beside it
      await expectSidebarNamedOnItsNavigation(page, 'not-the-sidebar')
      const named = page.locator('[data-component-type="sidebar"]')
      await expect(
        page.locator('[data-sidebar-drawer-body] [data-component-type="sidebar"]')
      ).toHaveCount(1)
      await expect(named.getByRole('button', { name: 'Intranet menu' })).toHaveCount(0)

      // WHEN: the reader opens the menu
      await page.getByRole('button', { name: 'Intranet menu' }).click()
      const drawer = page.getByRole('dialog', { name: 'Intranet menu' })
      await expect(drawer.getByRole('link', { name: 'Directory' })).toBeVisible()

      // THEN: the named navigation is the one the drawer shows, and it is still
      // the only element naming the sidebar
      await expect(drawer.locator('[data-component-type="sidebar"]')).toHaveCount(1)
      await expect(named).toHaveCount(1)
      await expect(named).toBeVisible()
    }
  )

  // ==========================================================================
  // A page header is named on its visible bar (063)
  // ==========================================================================
  //
  // A public `<header>` is stamped `container` and measures the whole bar (DEC-223 point 2). The
  // one element inside it drawn at 1 px is the EMPTY `grow` spacer, which the renderer gives a 1×1
  // floor (`props-builder.ts`).

  const publicHeader = {
    type: 'container',
    element: 'header',
    props: { className: 'border-b border-border bg-background' },
    children: [
      {
        type: 'container',
        props: { className: 'mx-auto flex h-14 max-w-[1100px] items-center gap-6 px-6' },
        children: [
          { type: 'text', element: 'span', content: 'Tallyline Support' },
          { type: 'container', props: { className: 'grow' } },
          {
            type: 'container',
            element: 'nav',
            props: { 'aria-label': 'Site', className: 'flex items-center gap-5 text-sm' },
            children: [
              { type: 'link', props: { href: '/' }, content: 'Contact support' },
              { type: 'link', props: { href: '/sign-in' }, content: 'Team sign-in' },
            ],
          },
        ],
      },
    ],
  }

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-063: a page header written as a container is named on the bar the reader sees, at its full height',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a support site whose header bar holds the product's name, an
      // empty spacer and the two links
      await bootPage(startServerWithSchema, '/support', [
        publicHeader,
        { type: 'text', element: 'h1', content: 'Contact support' },
      ])

      // WHEN: a visitor opens it on a desktop
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/support')

      // THEN: the header element is named `container`, and it is drawn as the
      // whole bar: the page's width, at least the bar's 56 px
      const bar = page.locator('header')
      await expect(bar).toHaveCount(1)
      await expect(bar).toHaveAttribute('data-component-type', 'container')
      const box = await bar.boundingBox()
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(1270)
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(56)

      // AND (control): the links inside it are named on their own, and the
      // spacer is the only element in the bar drawn at its 1 px floor
      await expect(bar.locator('[data-component-type="link"]')).toHaveCount(2)
      const spacer = bar.locator('.grow[data-component-type="container"]')
      await expect(spacer).toHaveCount(1)
      expect((await spacer.boundingBox())?.height ?? 0).toBeLessThanOrEqual(1)
    }
  )

  // ==========================================================================
  // The folded sidebar's own marks, and the parts an island draws (064–069)
  // ==========================================================================
  //
  // DEC-244 points 1–3:
  //
  // - the drawer frame's marker (`<span data-island="sidebar-drawer" data-component-type="sheet">`,
  //   `sidebar-drawer.tsx`) keeps the name of the panel type — the fold is that panel — and draws
  //   no box while closed, so a reader pairing names with boxes never meets an empty one;
  // - on a phone the column the sidebar is written as IS the visible bar holding the menu button:
  //   the bar is a `container` and its menu button a `button`;
  // - an island names the standard parts it draws (a table cell's badge chip, a kanban card's
  //   avatar disc, a list row's progress bar, the calendar's toolbar buttons) with the vocabulary
  //   the page renderer uses for the same part.

  /** A sidebar written as the crm shell writes it: a column that folds into a bar below md. */
  const foldingShellSidebar = {
    type: 'sidebar',
    drawer: { below: 'md', label: 'Menu' },
    props: { id: 'shell-sidebar', className: 'flex flex-col gap-0.5 md:w-56' },
    groups: INTRANET_GROUPS,
  }

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-064: the element a folding sidebar hydrates from is named a drawer and draws no box while closed, and the panel it opens is drawn',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a renewals page with a sidebar that folds into a drawer below
      // md, and the renewal drawer the page opens a record in
      await bootPage(
        startServerWithSchema,
        '/renewals',
        [
          intranetSidebar({ drawer: { below: 'md', label: 'Intranet menu' } }),
          renewalDrawer('dialog'),
        ],
        [RENEWALS_TABLE]
      )

      // WHEN: the page is served
      const served = await servedHostTags(page, '/renewals', 'sidebar-drawer')

      // THEN: it has the one hydration marker, and the marker names the fold a
      // drawer — the fold IS a drawer, and the boards draw it as one
      expect(served).toHaveLength(1)
      expect(served[0]).toContain('data-component-type="sheet"')

      // WHEN: a phone reader opens it and the islands mount
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/renewals')
      await waitForIslandReady(page, '[data-island="sidebar-drawer"]')

      // THEN (control): the record drawer's host is on the page and names itself
      await expect(
        page.locator('[data-island="record-drawer"][data-component-type="sheet"]')
      ).toHaveCount(1)

      // AND: the mounted marker keeps its name and, with the fold closed, draws
      // no box — a reader pairing names with drawn boxes has nothing to pair
      const marker = page.locator('[data-island="sidebar-drawer"]')
      await expect(marker).toHaveAttribute('data-component-type', 'sheet')
      expect((await marker.boundingBox())?.height ?? -1).toBe(0)

      // WHEN: the reader opens the fold from its menu button
      await page.getByRole('button', { name: 'Intranet menu' }).click()

      // THEN: the panel it opens is drawn at a real size, and the marker still
      // draws nothing of its own
      const panel = page.locator('dialog[data-sidebar-drawer-panel][open]')
      await expect(panel).toBeVisible()
      const panelBox = await panel.boundingBox()
      expect(panelBox?.width ?? 0).toBeGreaterThan(0)
      expect(panelBox?.height ?? 0).toBeGreaterThan(0)
      expect((await marker.boundingBox())?.height ?? -1).toBe(0)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-065: on a phone, the bar a folded sidebar draws is named a container and its menu button a button, at the size they are drawn',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a workspace whose sidebar folds into a drawer below md
      await bootPage(startServerWithSchema, '/contacts', [
        foldingShellSidebar,
        { type: 'text', element: 'h1', content: 'Contacts' },
      ])

      // WHEN: a reader opens it on a phone
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/contacts')
      await waitForIslandReady(page, '[data-island="sidebar-drawer"]')

      // THEN (control): the column is drawn as a bar across the phone, holding
      // the menu button the reader sees
      const bar = page.locator('#shell-sidebar')
      const menu = page.getByRole('button', { name: 'Menu', exact: true })
      await expect(menu).toBeVisible()
      await expect(bar.locator('[data-sidebar-drawer-trigger]')).toHaveCount(1)
      const barBox = await bar.boundingBox()
      // The menu button is base-nova's default button, `h-8`: 32 px, and the
      // bar holding it is at least that tall
      expect(barBox?.width ?? 0).toBeGreaterThanOrEqual(380)
      expect(barBox?.height ?? 0).toBeGreaterThanOrEqual(32)
      expect(barBox?.height ?? 0).toBeLessThan(60)

      // THEN: the bar is named a container, and the menu button a button
      await expect(bar).toHaveAttribute('data-component-type', 'container')
      await expect(menu).toHaveAttribute('data-component-type', 'button')
      expect(Math.round((await menu.boundingBox())?.height ?? 0)).toBe(32)

      // AND: the navigation the drawer folds keeps its own name, and it is not
      // the bar's
      await expect(page.locator('[data-component-type="sidebar"]')).toHaveCount(1)
      await expect(bar).not.toHaveAttribute('data-component-type', 'sidebar')
    }
  )

  /** The projects a portfolio table lists: a status chip, an owner and progress per row. */
  const PORTFOLIO_TABLE = {
    id: 6,
    name: 'portfolio',
    permissions: { read: 'all' },
    fields: [
      { id: 1, name: 'name', type: 'single-line-text' },
      { id: 2, name: 'status', type: 'single-select', options: ['On track', 'At risk'] },
      { id: 3, name: 'owner', type: 'user' },
      { id: 4, name: 'progress', type: 'progress' },
    ],
  } as const

  /**
   * Boot the portfolio: a `user` field needs accounts, so this app declares an
   * email-and-password strategy the other island pages do not.
   */
  const bootPortfolio = (
    startServerWithSchema: Fixtures['startServerWithSchema'],
    components: readonly unknown[]
  ) =>
    startServerWithSchema({
      name: 'island-host-portfolio',
      auth: { strategies: [{ type: 'emailAndPassword' }] },
      tables: [PORTFOLIO_TABLE],
      pages: [
        {
          name: 'portfolio',
          path: '/portfolio',
          meta: { lang: 'en-US', title: 'Portfolio', description: 'Projects and their owners' },
          components,
        },
      ],
    } as never)

  /** The portfolio table: a status chip, an owner and progress per row. */
  const PORTFOLIO_GRID = {
    type: 'table',
    dataSource: { table: 'portfolio' },
    columns: [
      { field: 'name', label: 'Project' },
      { field: 'status', label: 'Status' },
      { field: 'owner', label: 'Owner' },
      { field: 'progress', label: 'Progress' },
    ],
  }

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-066: a table names the badge, the avatar and the progress bar its cells draw, as the page names them outside an island',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a portfolio table listing one project with a status, an owner
      // and its progress, beside a badge and an avatar written as components
      await bootPortfolio(startServerWithSchema, [...VOCABULARY_CONTROLS, PORTFOLIO_GRID])
      const { user } = await createAuthenticatedUser({
        email: 'camille.roux@fernhill.example',
        name: 'Camille Roux',
      })
      await executeQuery(
        `INSERT INTO portfolio (name, status, owner, progress) VALUES ('Quarry warehouse stock', 'At risk', '${user.id}', 64)`
      )

      // WHEN: the reader opens the portfolio
      await page.goto('/portfolio')
      await waitForIslandReady(page, '[data-island="table"]')
      const row = page.locator('[data-island="table"] tbody tr').filter({
        hasText: 'Quarry warehouse stock',
      })
      await expect(row).toHaveCount(1)

      // THEN (control): outside the island, the badge and avatar are named
      await expectVocabularyControls(page)

      // AND (control): the row draws the chip, the owner's initials and a bar
      await expect(row.getByRole('progressbar')).toHaveCount(1)
      await expect(row).toContainText('At risk')
      await expect(row).toContainText('CR')

      // THEN: the row names each part it draws, once
      const status = row.locator('[data-component-type="badge"]')
      await expect(status).toHaveCount(1)
      await expect(status).toHaveText('At risk')
      const owner = row.locator('[data-component-type="avatar"]')
      await expect(owner).toHaveCount(1)
      await expect(owner).toContainText('CR')
      await expect(row.locator('[data-component-type="progress"]')).toHaveCount(1)
      await expect(row.locator('[data-component-type="progress"]')).toHaveAttribute(
        'role',
        'progressbar'
      )
    }
  )

  /** A task board whose cards carry a priority chip and the assignee's avatar in their footer. */
  const taskBoardPage = [
    ...VOCABULARY_CONTROLS,
    {
      type: 'kanban',
      dataSource: { table: 'board_tasks' },
      kanbanGroupBy: { field: 'status' },
      card: {
        children: [{ type: 'text', element: 'h3', content: '$record.title' }],
        footer: [
          { field: 'priority', format: 'badge' },
          { field: 'assignee', format: 'avatar' },
        ],
      },
    },
  ]

  const BOARD_TASKS_TABLE = {
    id: 7,
    name: 'board_tasks',
    permissions: { read: 'all', update: 'all' },
    fields: [
      { id: 1, name: 'title', type: 'single-line-text' },
      { id: 2, name: 'status', type: 'single-select', options: ['To do', 'Doing', 'Done'] },
      { id: 3, name: 'priority', type: 'single-select', options: ['High', 'Medium', 'Low'] },
      { id: 4, name: 'assignee', type: 'single-line-text' },
    ],
  } as const

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-067: a kanban card names the badge and the avatar its footer draws, as the page names them outside an island',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a task board with one card, whose footer draws the priority as a
      // chip and the assignee as an avatar
      await bootPage(startServerWithSchema, '/board', taskBoardPage, [BOARD_TASKS_TABLE])
      await executeQuery(
        "INSERT INTO board_tasks (title, status, priority, assignee) VALUES ('Finance sign-off on the rollout', 'Doing', 'High', 'Jonas Weber')"
      )

      // WHEN: the reader opens the board
      await page.goto('/board')
      await waitForIslandReady(page, '[data-island="kanban"]')
      const card = page
        .locator('[data-island="kanban"] [data-card]')
        .filter({ hasText: 'Finance sign-off on the rollout' })
      await expect(card).toHaveCount(1)

      // THEN (control): outside the island, the badge and avatar are named, and
      // the card's footer draws the chip and the initials
      await expectVocabularyControls(page)
      await expect(card.locator('[data-footer-format="badge"]')).toContainText('High')
      await expect(card.locator('[data-footer-format="avatar"]')).toContainText('JW')

      // THEN: the chip is named a badge and the disc an avatar, once each
      const priority = card.locator('[data-component-type="badge"]')
      await expect(priority).toHaveCount(1)
      await expect(priority).toHaveText('High')
      const assignee = card.locator('[data-component-type="avatar"]')
      await expect(assignee).toHaveCount(1)
      await expect(assignee).toContainText('JW')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-068: a list names the badge each row draws, as the page names it outside an island',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an activity list whose rows carry the outcome of each run as a
      // badge, beside a badge written as a component
      await bootPage(
        startServerWithSchema,
        '/activity',
        [
          ...VOCABULARY_CONTROLS,
          {
            type: 'list',
            dataSource: { table: 'runs', sort: [{ field: 'recipe', direction: 'asc' }] },
            listDisplay: {
              itemTemplate: { title: '$record.recipe', badge: '$record.outcome' },
            },
          },
        ],
        [
          {
            id: 8,
            name: 'runs',
            permissions: { read: 'all' },
            fields: [
              { id: 1, name: 'recipe', type: 'single-line-text' },
              {
                id: 2,
                name: 'outcome',
                type: 'single-select',
                options: ['Succeeded', 'Failed'],
              },
            ],
          },
        ]
      )
      await executeQuery(
        "INSERT INTO runs (recipe, outcome) VALUES ('Route a new lead', 'Succeeded'), ('Welcome a new customer', 'Failed')"
      )

      // WHEN: the reader opens the activity
      await page.goto('/activity')
      await waitForIslandReady(page, '[data-island="list"]')
      const list = page.locator('[data-island="list"]')
      await expect(list).toContainText('Route a new lead')

      // THEN (control): the badge written as a component is named, and each row
      // draws its outcome
      await expectVocabularyControls(page)
      await expect(list).toContainText('Succeeded')
      await expect(list).toContainText('Failed')

      // THEN: each row names its outcome chip a badge, once per row
      const badges = list.locator('[data-component-type="badge"]')
      await expect(badges).toHaveCount(2)
      await expect(badges).toHaveText(['Succeeded', 'Failed'])
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-069: a calendar names the buttons of its toolbar, as the page names a button outside an island',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a delivery calendar showing one milestone, beside a button
      // written as a component
      await bootPage(
        startServerWithSchema,
        '/calendar',
        [
          { type: 'button', props: { id: 'export-btn', label: 'Export' } },
          {
            type: 'event-calendar',
            dataSource: { table: 'milestones' },
            dateField: 'due_on',
            labelField: 'title',
            defaultView: 'month',
          },
        ],
        [
          {
            id: 9,
            name: 'milestones',
            permissions: { read: 'all' },
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'due_on', type: 'date' },
            ],
          },
        ]
      )
      await executeQuery(
        `INSERT INTO milestones (title, due_on) VALUES ('Cutover rehearsal', '${new Date().toISOString().slice(0, 10)}')`
      )

      // WHEN: the reader opens the calendar
      await page.goto('/calendar')
      await waitForIslandReady(page, '[data-island="event-calendar"]')
      const calendar = page.locator('[data-island="event-calendar"]')

      // THEN (control): the page names its own button, and the toolbar draws
      // the buttons a reader moves through time with
      await expect(page.locator('#export-btn')).toHaveAttribute('data-component-type', 'button')
      const today = calendar.getByRole('button', { name: 'Today' })
      await expect(today).toBeVisible()
      await expect(calendar.getByRole('button', { name: 'Month' })).toBeVisible()

      // THEN: each toolbar button is named a button
      await expect(today).toHaveAttribute('data-component-type', 'button')
      await expect(calendar.getByRole('button', { name: 'Month' })).toHaveAttribute(
        'data-component-type',
        'button'
      )
      await expect(calendar.getByRole('button', { name: 'Week' })).toHaveAttribute(
        'data-component-type',
        'button'
      )
    }
  )

  // ==========================================================================
  // DEC-251 point 4: the parts drawers, dialogs, forms and row actions draw
  // (070–075)
  // ==========================================================================
  //
  // A record drawer, a form dialog, a page form, a sign-in form and a table's row actions name the
  // parts they draw, as the same parts written as components are named (the rule of DEC-244 point
  // 3): a
  // part is named after the catalogued component that draws the same control
  // (`input`, `textarea`, `select`, `date-picker`, `number-input`,
  // `file-upload`, `checkbox`, `record-picker`, `badge`, `button`), wherever it
  // renders — an island or the server.

  const DESK_ACCESS = { read: 'all', create: 'all', update: 'all', delete: 'all' } as const

  /** The contact fields a drawer lists, read-only or editable. */
  const DESK_RECORD_FIELDS = [
    { name: 'name', type: 'single-line-text', label: 'Name' },
    { name: 'email', type: 'email', label: 'Email' },
    { name: 'status', type: 'single-select', label: 'Status' },
    { name: 'tags', type: 'multi-select', label: 'Tags' },
    { name: 'owner', type: 'user', label: 'Owner' },
    { name: 'company', type: 'relationship', label: 'Company' },
  ]

  /**
   * A sales desk: contacts at companies, a drawer to look a contact up and one
   * to edit it, a « New contact » form on its own page and in a dialog, a
   * sign-in page and a contacts grid with a row action.
   */
  const salesDeskApp = {
    name: 'island-host-sales-desk',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 21,
        name: 'companies',
        permissions: { ...DESK_ACCESS, fields: [{ field: 'label', read: 'all' }] },
        fields: [{ id: 1, name: 'label', type: 'single-line-text' }],
      },
      {
        id: 22,
        name: 'contacts',
        permissions: DESK_ACCESS,
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          { id: 2, name: 'email', type: 'email' },
          { id: 3, name: 'status', type: 'single-select', options: ['Lead', 'Customer'] },
          { id: 4, name: 'tags', type: 'multi-select', options: ['VIP', 'Partner'] },
          { id: 5, name: 'owner', type: 'user' },
          {
            id: 6,
            name: 'company',
            type: 'relationship',
            relatedTable: 'companies',
            relationType: 'many-to-one',
            displayField: 'label',
          },
          { id: 7, name: 'notes', type: 'long-text' },
          { id: 8, name: 'met_on', type: 'date' },
          { id: 9, name: 'budget', type: 'number' },
          { id: 10, name: 'card_scan', type: 'single-attachment' },
          { id: 11, name: 'newsletter', type: 'checkbox' },
        ],
      },
    ],
    forms: [
      {
        id: 1,
        name: 'new-contact',
        title: 'New contact',
        submitTo: { table: 'contacts' },
        display: { submitLabel: 'Save contact' },
        fields: [
          'name',
          'email',
          'status',
          'notes',
          'met_on',
          'budget',
          'card_scan',
          'newsletter',
        ].map((column) => ({ kind: 'table-field', column })),
        onSuccess: { type: 'toast', message: 'Contact saved' },
      },
    ],
    pages: [
      {
        name: 'contact',
        path: '/contact',
        meta: { lang: 'en-US', title: 'Contact', description: 'A contact looked up' },
        components: [
          {
            type: 'sheet',
            id: 'contact-look',
            canEdit: false,
            props: { title: 'Contact' },
            dataSource: { table: 'contacts' },
            recordFields: DESK_RECORD_FIELDS,
            actions: [
              {
                label: 'Edit contact',
                action: { action: 'openSheet', component: 'contact-edit' },
              },
            ],
          },
          {
            type: 'sheet',
            id: 'contact-edit',
            props: { title: 'Edit contact' },
            dataSource: { table: 'contacts' },
            recordFields: DESK_RECORD_FIELDS.filter((field) => field.name !== 'tags'),
          },
        ],
      },
      {
        name: 'edit',
        path: '/edit',
        meta: { lang: 'en-US', title: 'Edit', description: 'A contact edited' },
        components: [
          {
            type: 'sheet',
            id: 'contact-edit-only',
            props: { title: 'Edit contact' },
            dataSource: { table: 'contacts' },
            recordFields: DESK_RECORD_FIELDS.filter((field) => field.name !== 'tags'),
          },
        ],
      },
      {
        name: 'new',
        path: '/new',
        meta: { lang: 'en-US', title: 'New contact', description: 'Add a contact' },
        components: [{ type: 'form', formRef: 'new-contact' }],
      },
      {
        name: 'desk',
        path: '/desk',
        meta: { lang: 'en-US', title: 'Desk', description: 'The sales desk' },
        components: [
          {
            type: 'button',
            props: {
              id: 'open-new-contact',
              label: 'New contact',
              interactions: { click: { modal: 'new-contact-dialog' } },
            },
          },
          {
            type: 'dialog',
            props: { id: 'new-contact-dialog', title: 'New contact' },
            formRef: 'new-contact',
          },
        ],
      },
      {
        name: 'signin',
        path: '/signin',
        meta: { lang: 'en-US', title: 'Sign in', description: 'Sign in to the desk' },
        components: [
          {
            type: 'form',
            props: { id: 'sign-in-form' },
            action: {
              type: 'auth',
              method: 'login',
              strategy: 'email',
              onSuccess: { navigate: '/desk' },
            },
          },
        ],
      },
      {
        name: 'contacts',
        path: '/contacts',
        meta: { lang: 'en-US', title: 'Contacts', description: 'Every contact' },
        components: [
          ...VOCABULARY_CONTROLS,
          {
            type: 'table',
            dataSource: { table: 'contacts' },
            columns: [
              { field: 'name', label: 'Name' },
              { field: 'status', label: 'Status' },
              {
                type: 'actions',
                label: 'Actions',
                actions: [
                  {
                    label: 'Mark customer',
                    action: {
                      type: 'crud',
                      operation: 'update',
                      table: 'contacts',
                      data: { status: 'Customer' },
                    },
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  }

  /** Boot the desk with one company and one contact owned by Camille Roy. */
  const bootSalesDesk = async ({
    startServerWithSchema,
    executeQuery,
    createAuthenticatedUser,
  }: Pick<
    ServerFixtures,
    'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedUser'
  >) => {
    await startServerWithSchema(salesDeskApp as never)
    const { user } = await createAuthenticatedUser({
      email: 'camille.roy@northwind.example',
      name: 'Camille Roy',
    })
    await executeQuery([
      "INSERT INTO companies (label) VALUES ('Northwind Trading')",
      `INSERT INTO contacts (name, email, status, tags, owner, company) VALUES ('Ada Lovelace', 'ada@northwind.example', 'Lead', ARRAY['VIP','Partner'], '${user.id}', 1)`,
    ])
  }

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-070: a read-only record drawer names the chips and the buttons it draws',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a contact tagged VIP and Partner, looked up in a read-only
      // drawer that offers « Edit contact »
      await bootSalesDesk({ startServerWithSchema, executeQuery, createAuthenticatedUser })

      // WHEN: the reader opens the contact by its address
      await page.goto('/contact?record=1')
      const drawer = page.getByRole('dialog', { name: 'Contact' })
      await expect(drawer).toContainText('Ada Lovelace')

      // THEN (control): the drawer draws one chip per tag and three buttons
      const tags = drawer.locator('[data-field="tags"]')
      await expect(tags).toContainText('VIP')
      await expect(tags).toContainText('Partner')
      const edit = drawer.getByRole('button', { name: 'Edit contact' })
      const close = drawer.getByRole('button', { name: 'Close' })
      await expect(edit).toBeVisible()
      await expect(close).toBeVisible()

      // THEN: each tag chip is named `badge`
      const chips = tags.locator('[data-component-type="badge"]')
      await expect(chips).toHaveCount(2)
      await expect(chips).toHaveText(['VIP', 'Partner'])

      // AND: the action and the close control are named `button`
      await expect(edit).toHaveAttribute('data-component-type', 'button')
      await expect(close).toHaveAttribute('data-component-type', 'button')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-071: an editable record drawer names each control after the component that draws it, and its buttons',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the contact, opened in the drawer that edits it
      await bootSalesDesk({ startServerWithSchema, executeQuery, createAuthenticatedUser })

      // WHEN: the reader opens the contact by its address
      await page.goto('/edit?record=1')
      const drawer = page.getByRole('dialog', { name: 'Edit contact' })
      await expect(drawer.locator('[name="name"]')).toHaveValue('Ada Lovelace')

      // THEN (control): the drawer draws text boxes, a Select, a people button
      // named by its field then its person (DEC-1771) and a record picker
      await expect(drawer.locator('[role="combobox"][data-name="status"]')).toHaveCount(1)
      await expect(drawer.getByRole('button', { name: /^Owner, / })).toHaveCount(1)
      await expect(drawer.getByRole('combobox', { name: 'Company' })).toHaveCount(1)

      // THEN: each control is named after the component that draws the same
      // control; the people button's name is APP-DESIGN-SYSTEM-ISLAND-HOST-077's
      expect(await controlType(drawer, 'name')).toBe('input')
      expect(await controlType(drawer, 'email')).toBe('input')
      expect(await controlType(drawer, 'status')).toBe('select')
      expect(await controlType(drawer, 'company')).toBe('record-picker')

      // AND: Save and the close control are named `button`
      await expect(drawer.getByRole('button', { name: 'Save' })).toHaveAttribute(
        'data-component-type',
        'button'
      )
      await expect(drawer.getByRole('button', { name: 'Close' })).toHaveAttribute(
        'data-component-type',
        'button'
      )
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-072: a form dialog names each field control after the component that draws it, and its buttons',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the « New contact » form, opened in a dialog from the desk
      await bootSalesDesk({ startServerWithSchema, executeQuery, createAuthenticatedUser })
      await page.goto('/desk')

      // WHEN: the reader opens the dialog
      await page.locator('#open-new-contact').click()
      const dialog = page.getByRole('dialog', { name: 'New contact' })
      await expect(dialog.locator('[name="name"]')).toBeVisible()

      // THEN: every field control is named after the component that draws it
      expect(await controlType(dialog, 'name')).toBe('input')
      expect(await controlType(dialog, 'email')).toBe('input')
      expect(await controlType(dialog, 'status')).toBe('select')
      expect(await controlType(dialog, 'notes')).toBe('textarea')
      expect(await controlType(dialog, 'met_on')).toBe('date-picker')
      expect(await controlType(dialog, 'budget')).toBe('number-input')
      expect(await controlType(dialog, 'card_scan')).toBe('file-upload')
      expect(await controlType(dialog, 'newsletter')).toBe('checkbox')

      // AND: the submit, Cancel and the close control are named `button`
      for (const name of ['Save contact', 'Cancel', 'Close']) {
        await expect(dialog.getByRole('button', { name, exact: true })).toHaveAttribute(
          'data-component-type',
          'button'
        )
      }
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-073: a form on its own page names its field controls and its submit, as served',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the « New contact » form on its own page
      await bootSalesDesk({ startServerWithSchema, executeQuery, createAuthenticatedUser })

      // WHEN: the page is served
      const response = await page.request.get('/new')
      expect(response.status()).toBe(200)
      const html = await response.text()

      // THEN (control): the form is served with its controls
      const tagOf = (name: string) =>
        html.match(new RegExp(`<(input|select|textarea)\\b[^>]*\\bname="${name}"[^>]*>`))?.[0] ?? ''
      expect(tagOf('name')).toContain('<input')

      // A choice field is served as the Select's closed trigger, which names the field in `data-name`
      const triggerOf = (name: string) =>
        html.match(new RegExp(`<button\\b[^>]*\\bdata-name="${name}"[^>]*>`))?.[0] ?? ''

      // THEN: each control is named in the served HTML, before any script runs
      expect(tagOf('name')).toContain('data-component-type="input"')
      expect(triggerOf('status')).toContain('role="combobox"')
      expect(triggerOf('status')).toContain('data-component-type="select"')
      expect(tagOf('notes')).toContain('data-component-type="textarea"')
      // A date field is served as the date picker's box, the one its label names
      expect(html).toMatch(
        /<input\b[^>]*\bid="field-met_on"[^>]*data-component-type="date-picker"|<input\b[^>]*data-component-type="date-picker"[^>]*\bid="field-met_on"/
      )

      // AND: once loaded, the submit is named `button`
      await page.goto('/new')
      await expect(page.getByRole('button', { name: 'Save contact' })).toHaveAttribute(
        'data-component-type',
        'button'
      )
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-074: a sign-in form names its two fields `input` and its submit `button`',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the desk's sign-in page
      await bootSalesDesk({ startServerWithSchema, executeQuery, createAuthenticatedUser })

      // WHEN: a visitor opens it
      await page.goto('/signin')
      const form = page.locator('#sign-in-form')
      const email = form.locator('input[type="email"]')
      const password = form.locator('input[type="password"]')
      const submit = form.locator('button[type="submit"]')

      // THEN (control): an email box, a password box and a submit are drawn
      await expect(email).toBeVisible()
      await expect(password).toBeVisible()
      await expect(submit).toBeVisible()

      // THEN: the two boxes are named `input` and the submit `button`
      await expect(email).toHaveAttribute('data-component-type', 'input')
      await expect(password).toHaveAttribute('data-component-type', 'input')
      await expect(submit).toHaveAttribute('data-component-type', 'button')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-075: a table names the row action buttons it draws, as it names its chips',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the contacts grid, whose rows carry a « Mark customer » action
      await bootSalesDesk({ startServerWithSchema, executeQuery, createAuthenticatedUser })

      // WHEN: the reader opens it
      await page.goto('/contacts')
      await waitForIslandReady(page, '[data-island="table"]')
      const row = page.locator('[data-island="table"] tbody tr').filter({ hasText: 'Ada Lovelace' })
      await expect(row).toHaveCount(1)

      // THEN (control): the status chip is named `badge` already (DEC-244)
      await expect(row.locator('[data-component-type="badge"]')).toHaveText('Lead')

      // THEN: the row action is named `button`
      await expect(row.getByRole('button', { name: 'Mark customer' })).toHaveAttribute(
        'data-component-type',
        'button'
      )
    }
  )

  test.fixme(
    "APP-DESIGN-SYSTEM-ISLAND-HOST-077: an editable record drawer names a people field's button `combobox`, one person or several alike",
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the sales desk, whose contacts also carry several watchers,
      // edited in the drawer that shows the owner and the watchers
      const [contacts] = salesDeskApp.tables.filter((table) => table.name === 'contacts')
      if (contacts === undefined) throw new Error('the sales desk has no contacts table')
      const withWatchers = {
        ...salesDeskApp,
        tables: [
          ...salesDeskApp.tables.filter((table) => table.name !== 'contacts'),
          {
            ...contacts,
            fields: [
              ...contacts.fields,
              { id: 12, name: 'watchers', type: 'user', allowMultiple: true },
            ],
          },
        ],
        pages: salesDeskApp.pages.map((desk) =>
          desk.name !== 'edit'
            ? desk
            : {
                ...desk,
                components: desk.components.map((sheet) => ({
                  ...sheet,
                  recordFields: [
                    ...DESK_RECORD_FIELDS.filter((field) => field.name !== 'tags'),
                    { name: 'watchers', type: 'user', label: 'Watchers' },
                  ],
                })),
              }
        ),
      }
      await startServerWithSchema(withWatchers as never)
      const { user } = await createAuthenticatedUser({
        email: 'camille.roy@northwind.example',
        name: 'Camille Roy',
      })
      await executeQuery([
        "INSERT INTO companies (label) VALUES ('Northwind Trading')",
        `INSERT INTO contacts (name, email, status, owner, company) VALUES ('Ada Lovelace', 'ada@northwind.example', 'Lead', '${user.id}', 1)`,
      ])

      // WHEN: the reader opens the contact by its address
      await page.goto('/edit?record=1')
      const drawer = page.getByRole('dialog', { name: 'Edit contact' })
      await expect(drawer.locator('[name="name"]')).toHaveValue('Ada Lovelace')

      // THEN (control): both people fields are buttons named by their field,
      // then their people (DEC-1771)
      const owner = drawer.getByRole('button', { name: 'Owner, Camille Roy', exact: true })
      const watchers = drawer.getByRole('button', { name: /^Watchers, / })
      await expect(owner).toHaveCount(1)
      await expect(watchers).toHaveCount(1)

      // THEN: each is named `combobox`, the catalogued component a search over
      // a list that narrows as the reader types is, never `select` (a folded
      // list with no search) nor a name the catalogue does not hold
      await expect(owner).toHaveAttribute('data-component-type', 'combobox')
      await expect(watchers).toHaveAttribute('data-component-type', 'combobox')
    }
  )
})
