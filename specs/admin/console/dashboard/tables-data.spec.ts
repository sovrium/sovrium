/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the Native Admin Dashboard global Data-tab **Records
 * page** — the Airtable-grade record grid reached from the top-level Data tab
 * (`/_admin/records`): the `admin-record-grid` + `record-drawer` islands scoped to
 * the selected table, mounted FULL-WIDTH.
 *
 * There is no in-pane table picker rail. The authoritative table list is the sidebar's
 * auto-expanded Application disclosure (US-ADMIN-CONSOLE-DASHBOARD-DATA-NAV):
 *   - a bare `/_admin/records` (app with ≥1 table) 302-REDIRECTS to the FIRST
 *     declared table's grid (`/_admin/records/{first}`);
 *   - the selected table's record grid renders FULL-WIDTH (no left rail, no
 *     "Choose an item" pick prompt);
 *   - an app with NO tables keeps the whole-page empty state (no redirect).
 * Table selection happens in the SIDEBAR (the Records disclosure's child
 * object links, `data-nav-records-{name}`), not a second in-pane rail.
 *
 * Source story: docs/user-stories/as-business-admin/admin/console/dashboard/tables-data.md
 * Source: src/admin/config/pages/data/tables.ts
 *
 * Every grid action targets the existing record CRUD API:
 *   list   GET    /api/tables/:t/records
 *   create POST   /api/tables/:t/records
 *   update PATCH  /api/tables/:t/records/:id
 *   delete DELETE /api/tables/:t/records/:id
 *   trash  GET    /api/tables/:t/trash
 *   restore POST  /api/tables/:t/records/:id/restore
 *
 * The dashboard is a pure operational Data console (config code-only, ADR-022): the record
 * grid is reached ONLY through the global Data tab (`/_admin/records[/{name}]`), which
 * mounts the same `admin-record-grid` + `record-drawer` islands over the same record CRUD
 * API.
 */

import { items, listNamed, openTargetOf } from '@/specs/admin/_items'
import {
  contentColumnOverflow,
  elementBottom as bottomOf,
  elementTop as topOf,
  scrollGridBy,
  viewportHeight,
  waitForOverflowingGrid,
} from '@/specs/admin/console/_helpers'
import { test, expect, emptyAppTables } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Locator, Page } from '@playwright/test'

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Dashboard Admin' }

const dataApp = {
  name: 'admin-dashboard-tables-data-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'contacts',
      fields: [
        { name: 'email', type: 'single-line-text' },
        { name: 'name', type: 'single-line-text' },
      ],
    },
    { name: 'empty', fields: [{ name: 'label', type: 'single-line-text' }] },
  ],
} as const

// A `plans`-shaped table to drive the TYPED create controls. The record drawer opened
// by "New record" must render a CONSTRAINED dropdown for the `tier` single-select (its
// declared options, NOT a free-text box that could 500 the column CHECK), a numeric
// input for the `included_hours` decimal column (so only a number can be typed and
// stored), and must draw no control for the `projets` one-to-many relationship (its
// links are the related rows', made once this row exists). A sibling `projets` table
// satisfies the relation's `relatedTable`. `plans` declares no `label`, so the drawer
// is headed "New record" rather than with the table's plural name.
const typedApp = {
  name: 'admin-dashboard-tables-data-typed-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'plans',
      fields: [
        {
          name: 'tier',
          type: 'single-select',
          options: ['maintenance', 'support', 'developpement'],
        },
        { name: 'nom', type: 'single-line-text' },
        { name: 'included_hours', type: 'decimal' },
        {
          name: 'projets',
          type: 'relationship',
          relatedTable: 'projets',
          relationType: 'one-to-many',
        },
      ],
    },
    { name: 'projets', fields: [{ name: 'label', type: 'single-line-text' }] },
  ],
} as const

// An app that declares NO tables — Records is not a destination at all: the page is not
// registered, so `/_admin/records` answers the console's 404.
const noTablesApp = {
  name: 'admin-dashboard-tables-data-empty-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
} as const

// Seed one contact via the records API so the grid has a row to manage.
async function seedContact(page: Page, data: Record<string, string>): Promise<void> {
  await page.request.post('/api/tables/contacts/records', { data })
}

/**
 * Twenty-eight contacts — the one population this file's geometry and row-cap
 * assertions can both be read against.
 *
 * TWENTY-FIVE is the island's default page size, so 28 is the smallest count
 * that renders a FULL page and still warrants a pager. Both properties are
 * load-bearing, for two different families of test:
 *
 *   - the CAP tests below need the pager to exist at all (28 > 25);
 *   - the FILL tests need twenty-five painted rows, because a grid with three
 *     rows in it neither overflows its own box nor pushes a pager anywhere, and
 *     every "does not scroll" reading would then be satisfied by a short table
 *     rather than by the layout. A spec written against two or three rows can read
 *     neither.
 *
 * Declared here rather than beside the CAP block that first needed it, because
 * a second 28-row literal under another name would be the same seed pretending
 * to be two.
 */
const CAP_ROWS = Array.from({ length: 28 }, (_, i) => ({
  email: `cap-${String(i).padStart(2, '0')}@example.com`,
  name: `Cap Contact ${String(i).padStart(2, '0')}`,
}))

/** `CAP_ROWS` as INSERTs, for `executeQuery`. */
const capRowInserts = (): readonly string[] =>
  CAP_ROWS.map((row) => `INSERT INTO contacts (email, name) VALUES ('${row.email}', '${row.name}')`)

// The fill-geometry probes — `gridScrollerOverflow`, `contentColumnOverflow`,
// `scrollGridBy`, `elementTop`/`elementBottom`, `viewportHeight` and
// `waitForOverflowingGrid` — live in `specs/admin/console/_helpers.ts`. `layout:
// 'fill'` serves a second console surface (the bucket file browser), and a probe whose
// whole value is that it is the non-obvious instrument is exactly the thing a second
// file must not re-derive. Imported above, with `elementTop`/`elementBottom` aliased
// back to the shorter names the assertions below read with.

/**
 * A table's records: a table from the `sm` breakpoint up and a list of items
 * below it (DEC-1689 point 6), the empty grid while the table holds none.
 */
const recordList = (page: Page, name: string | RegExp = /^Records /): Locator =>
  listNamed(page, name)

/** The row or item of a records list whose text holds `text`: its title or another value. */
const phoneItem = (scope: Locator | Page, text: string): Locator =>
  items(scope).filter({ hasText: text }).first()

/** The contacts records — the handle the fill-geometry probes measure from. */
const contactsGrid = (page: Page): Locator => recordList(page, 'Records contacts')

/** The list's records, one row or item each (the loading bars carry no record). */
const gridRows = (page: Page): Locator => items(page)

/**
 * The grid's own control row.
 *
 * Scoped by test id rather than reached for across the page, because the panels
 * these buttons open carry controls of the SAME NAME: the filter builder's "Add
 * filter" and "Close filter panel" both satisfy an unscoped
 * `getByRole('button', { name: 'Filter' })`, so the second click — the one that
 * closes the panel — resolves three ways and fails strict mode. Naming the
 * toolbar says WHICH "Filter" is meant: the one that opens the thing, not the
 * ones inside it.
 */
const gridToolbar = (page: Page): Locator =>
  page.getByRole('toolbar', { name: 'Record controls', exact: true })

/** The toolbar's « More », which holds Download a copy and Import a file. */
const toolbarMore = (page: Page): Locator =>
  gridToolbar(page).getByRole('button', { name: 'More', exact: true })

/**
 * Open the toolbar's « More » and hand back its menu, whose items are the
 * export and the import the reader is offered.
 */
async function openToolbarMore(page: Page): Promise<Locator> {
  await toolbarMore(page).click()
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  return menu
}

/** Close an open « More » menu. */
async function closeToolbarMore(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
}

/** The import dialog the toolbar's Import CSV opens. */
const importDialog = (page: Page): Locator => page.getByRole('dialog', { name: 'Import CSV' })

/**
 * Walk the import dialog with a one-contact CSV: upload, accept the mapping,
 * import. The dialog's own steps are the engine's (covered by
 * APP-PAGES-DATATABLE-COMPOSED-005); this only drives them.
 */
async function importOneContact(page: Page, email: string, name: string): Promise<void> {
  const dialog = importDialog(page)
  const chooser = page.waitForEvent('filechooser')
  await dialog.getByText(/upload.*csv|browse/i).click()
  await (
    await chooser
  ).setFiles({
    name: 'contacts.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(`email,name\n${email},${name}`),
  })
  await dialog.getByRole('button', { name: /next|continue/i }).click()
  await dialog.getByRole('button', { name: /^import without/i }).click()
}

// ============================================================================
// US-ADMIN-CONSOLE-DASHBOARD-TABLES-DATA — the GLOBAL Data-tab Records PAGE.
//
// The same Airtable-grade record grid, reached from the top-level Data tab
// (`/_admin/records`). The sidebar's auto-expanded Records disclosure is the
// authoritative table list. A bare `/_admin/records` (app with ≥1 table)
// 302-REDIRECTS to the FIRST declared table's grid (`/_admin/records/{first}`),
// and the selected table's `admin-record-grid` + `record-drawer` islands mount
// FULL-WIDTH — no left rail, no "Choose an item" pick prompt. Selection is a
// URL path segment driven from the SIDEBAR disclosure child links, so the Data
// sidebar row + breadcrumb stay URL-derived. It reuses the per-table grid building
// blocks.
//
// ============================================================================
/**
 * The options a record drawer's Select offers — stored value and label —
 * read from the listbox its trigger opens, then closed again.
 */
async function selectOptions(
  trigger: Locator
): Promise<{ readonly value: string; readonly label: string }[]> {
  await trigger.click()
  const listbox = trigger.page().getByRole('listbox')
  await expect(listbox.getByRole('option').first()).toBeVisible()
  const options = await listbox.getByRole('option').evaluateAll((elements) =>
    elements.map((element) => ({
      value: element.getAttribute('data-value') ?? '',
      label: (element.textContent ?? '').trim(),
    }))
  )
  await trigger.page().keyboard.press('Escape')
  await expect(listbox).toBeHidden()
  return options
}

/** Choose a record drawer Select's option by the stored value it carries. */
async function pickOption(trigger: Locator, value: string): Promise<void> {
  await trigger.click()
  await trigger
    .page()
    .getByRole('listbox')
    .locator(`[role="option"][data-value="${value}"]`)
    .click()
}

test.describe('US-ADMIN-CONSOLE-DASHBOARD-TABLES-DATA: global Data-tab Records page (full-width record grid)', () => {
  test(
    'ADMIN-DASHBOARD-TABLES-DATA-PAGE-001: /_admin/records 302-redirects to the first table grid full-width (no in-pane rail, no pick prompt)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on an app that declares two tables (`contacts` then `empty`)
      await startServerWithSchema(dataApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the bare global Data-tab Records page
      await page.goto('/_admin/records')

      // THEN: it 302-redirects to the FIRST declared table's grid and mounts that
      // table's record grid FULL-WIDTH
      await expect(page).toHaveURL('/_admin/records/contacts')
      await expect(recordList(page, 'Records contacts')).toBeVisible()

      // AND: the authoritative table list is the sidebar's auto-expanded Records
      // disclosure, not a second in-pane rail.
      await expect(page.getByRole('navigation', { name: 'Tables' })).toHaveCount(0)

      // AND: the Records sidebar row is the active row (URL-derived through the redirect)
      await expect(
        page.getByRole('navigation', { name: 'Console' }).getByTestId('data-nav-records')
      ).toHaveAttribute('aria-current', 'page')
    }
  )

  test(
    'ADMIN-DASHBOARD-TABLES-DATA-PAGE-002: selecting a table from the sidebar disclosure mounts its record grid scoped to it (over the list API)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the SECOND declared table's grid (`empty`), with the
      // Records sidebar disclosure auto-expanded and exposing its object list.
      // One contact seeded into `contacts`, which is the table NOT on screen.
      //
      // ─── WHY THE ADMIN STARTS ON THE OTHER TABLE ───────────────────────────
      //
      // A click on the entry for the surface already shown is a deliberate no-op ("keep
      // the console where it is when you click the entry you are on"), so it drives no
      // request at all.
      //
      // Selecting a table you are not on is the gesture the criterion is about, and it
      // is the one that moves the console.
      await startServerWithSchema(dataApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedContact(page, { email: 'ada@example.com', name: 'Ada' })
      await page.goto('/_admin/records/empty')
      const dataNav = page.getByRole('navigation', { name: 'Console' })
      // Hydration barrier: arming the wait below only measures the CLICK once
      // the surface on screen has finished its own mount fetch.
      await expect(dataNav.getByTestId('data-nav-records-empty')).toHaveAttribute(
        'aria-current',
        'page'
      )

      // WHEN: the admin selects the OTHER table from the SIDEBAR disclosure
      // child list
      const listLoad = page.waitForRequest(
        (req) => req.url().includes('/api/tables/contacts/records') && req.method() === 'GET'
      )
      await dataNav.getByTestId('data-nav-records-contacts').click()

      // THEN: the URL tracks the selection and the contacts grid mounts FULL-WIDTH + loads its rows
      await expect(page).toHaveURL('/_admin/records/contacts')
      await listLoad
      const grid = recordList(page, 'Records contacts')
      await expect(phoneItem(grid, 'ada@example.com')).toBeVisible()

      // AND: the selected sidebar child link is the active one (URL-derived); no in-pane rail exists
      await expect(dataNav.getByTestId('data-nav-records-contacts')).toHaveAttribute(
        'aria-current',
        'page'
      )
      await expect(page.getByRole('navigation', { name: 'Tables' })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-TABLES-DATA-PAGE-003: a row click in the global page opens the record-detail drawer',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin viewing the contacts grid via the global Data-tab page
      await startServerWithSchema(dataApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedContact(page, { email: 'ada@example.com', name: 'Ada' })
      await page.goto('/_admin/records/contacts')

      // WHEN: the admin clicks a row
      const originRow = openTargetOf(phoneItem(page, 'ada@example.com'))
      await phoneItem(page, 'ada@example.com').click()

      // THEN: the SAME record-detail drawer opens with the schema-derived form
      const drawer = page.getByRole('dialog').and(page.locator('[data-slot="sheet-content"]'))
      await expect(drawer).toBeVisible()
      await expect(drawer.getByRole('textbox', { name: 'email' })).toHaveValue('ada@example.com')
      await expect(drawer.getByRole('textbox', { name: 'name' })).toHaveValue('Ada')

      // AND: it can be left from the keyboard, landing back on the row it was
      // opened from. `dialog` is what carries that contract: a `region` landmark has no
      // dismiss behaviour and no focus management by design.
      await page.keyboard.press('Escape')
      await expect(drawer).toBeHidden()
      await expect(originRow).toBeFocused()
    }
  )

  test(
    'ADMIN-DASHBOARD-TABLES-DATA-PAGE-004: an app with no tables has no Records destination — the page answers 404 and the sidebar offers no Records row',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on an app that declares no tables at all
      await startServerWithSchema(noTablesApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the Records address directly
      const records = await page.goto('/_admin/records')

      // THEN: it answers exactly what an address nobody declared answers — a
      // records surface over nothing is absent, never an empty page that
      // tells an outsider which features this instance lacks
      expect(records?.status()).toBe(404)
      expect((await page.request.get('/_admin/no-such-destination')).status()).toBe(404)

      // AND: the console itself still serves, and its sidebar offers no row
      // leading to the absent page
      expect((await page.goto('/_admin/users'))?.status()).toBe(200)
      await expect(page.getByTestId('data-nav-users')).toBeVisible()
      await expect(page.getByTestId('data-nav-records')).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-TABLES-DATA-PAGE-005: the selected table page breadcrumb reads Admin Dashboard Tables Data App / Records / {table}',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin who deep-links a table's global Data-tab grid
      await startServerWithSchema(dataApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the contacts grid page renders
      await page.goto('/_admin/records/contacts')

      // THEN: the breadcrumb anchors the page brand-home → Records → contacts
      // (the home crumb is the brand label, title-cased from the app name; deep pages
      // carry no intermediate "Data" crumb)
      const breadcrumb = page.getByRole('navigation', { name: 'Breadcrumb' })
      await expect(
        breadcrumb.getByRole('link', { name: 'Admin Dashboard Tables Data App' })
      ).toHaveAttribute('href', '/_admin')
      await expect(breadcrumb.getByRole('link', { name: 'Data', exact: true })).toHaveCount(0)
      await expect(breadcrumb.getByRole('link', { name: 'Records' })).toHaveAttribute(
        'href',
        '/_admin/records'
      )
      await expect(breadcrumb).toContainText('Contacts')
    }
  )

  // ==========================================================================
  // The records grid fills the console viewport.
  //
  // The shell is `h-svh overflow-hidden` with one scrolling content column
  // (`src/admin/config/components/console-shell.ts`), so a grid that renders at its
  // natural height inside that column does not merely scroll the surface — the
  // grid host's own `overflow-hidden` CLIPS it, and the rows past the fold stop
  // being reachable at all. The column heads and the pager go with them.
  //
  // The capability itself belongs to the platform: `layout: 'fill'` is defined
  // by APP-PAGES-DATATABLE-073 … -076 in
  // `specs/pages/data-components/data-table/display-and-layout.spec.ts`, and
  // those are its coverage. What -006 and -007 pin is the APP's side of it —
  // that the console's records page actually asks for the behaviour, over the
  // bounded chain the option needs and does not create (in the records sidecar
  // `src/admin/config/pages/data/dashboard-data-tables-table.page.json`: the
  // grid's `layout: "fill"` plus the `min-h-0` body frame it passes to the
  // `console-shell` template as `bodyClass`).
  // That chain gives no partial credit: with either of its links missing
  // the result is byte-identical to shipping none of them, which is precisely
  // why the app needs its own reading rather than inheriting the platform's.
  //
  // WHAT IS ASSERTED IS GEOMETRY, never a class name and never which element
  // owns `overflow`: who scrolls, where the header is, where the pager is. The
  // fill chain could legitimately be rebuilt out of different elements, and a
  // spec naming them would fail a correct implementation.
  // ==========================================================================
  test(
    'ADMIN-DASHBOARD-TABLES-DATA-PAGE-006: the records grid fills the console viewport and keeps its pager on screen',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an admin on a table grid holding a FULL page of rows.
      //
      // The seed is the assertion's control, not scenery. With an empty grid
      // there is nothing to scroll, so "the grid owns a scroller" is false for a
      // reason that has nothing to do with the feature, and "the column does not
      // scroll" and "the pager is on screen" are both true for free.
      await startServerWithSchema(dataApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await executeQuery([...capRowInserts()])

      // WHEN: the contacts grid renders
      await page.goto('/_admin/records/contacts')
      await expect(recordList(page, 'Records contacts')).toBeVisible()
      await expect(gridRows(page)).toHaveCount(25)

      // THEN (control): the grid really does overflow a scroll box of its own,
      // so the rows past the fold are reachable INSIDE the grid rather than
      // clipped by a host that hides them. Asserted first, because every reading
      // below is a difference this one proves is measurable.
      const gridOverflow = await waitForOverflowingGrid(page, contactsGrid(page))
      expect(gridOverflow).toBeGreaterThan(100)

      // THEN: the shell's content column is NOT what scrolls. A column that scrolls and
      // a grid that does not are the same defect seen from either end.
      expect(await contentColumnOverflow(page)).toBe(0)

      // THEN: the pager is on screen without anyone scrolling the page, and
      // there are still rows past the fold for it to page through.
      const pager = page.locator('[data-pagination]').first()
      await expect(pager).toBeVisible()
      expect(await bottomOf(pager)).toBeLessThanOrEqual((await viewportHeight(page)) + 1)
    }
  )

  // DEC-1689 point 6: from the `sm` breakpoint up the records are a table, so its
  // column header is what labels a row read below the fold.
  test(
    'ADMIN-DASHBOARD-TABLES-DATA-PAGE-007: the column header stays in place while the records scroll under it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: the same full page of rows, on a screen wide enough for a table
      await startServerWithSchema(dataApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await executeQuery([...capRowInserts()])
      await page.goto('/_admin/records/contacts')
      await expect(page.getByRole('grid', { name: 'Records contacts' })).toBeVisible()
      await waitForOverflowingGrid(page, contactsGrid(page))

      const header = page.locator('thead').first()
      const headerBefore = await topOf(header)
      const firstRowBefore = await topOf(gridRows(page).first())

      // WHEN: the operator scrolls the grid down by four hundred pixels
      const scrolled = await scrollGridBy(page, 400, contactsGrid(page))

      // THEN: the grid really moved. Asserted BEFORE the header, because a
      // header that stayed put because NOTHING moved is the null reading this
      // test would otherwise mistake for the feature.
      expect(scrolled, 'the grid owns no vertical scroller, so nothing moved').toBeGreaterThan(0)

      // THEN: the rows travelled up and the header did not follow them.
      //
      // Measured by BOUNDING RECT, deliberately: `position: sticky` is one way
      // to hold a header and a separately-scrolled body is another, and the
      // operator cannot tell them apart — what they can tell is whether the
      // column they are reading is still labelled once they have scrolled.
      expect(await topOf(gridRows(page).first())).toBeLessThan(firstRowBefore)
      expect(Math.abs((await topOf(header)) - headerBefore)).toBeLessThanOrEqual(1)
    }
  )

  // ==========================================================================
  // Row selection, and the two things it must not break.
  //
  // `selection: { mode: 'multiple' }` puts a checkbox column on a grid that
  // ALREADY carries `onRowClick: openDrawer`. Those two gestures share a row, so
  // the interesting cases are not "does a checkbox render" but the collision:
  // ticking a box must not open the drawer (an operator selecting five rows
  // would otherwise open and re-open a panel five times), and the row click must
  // keep working (a checkbox column that swallowed it would cost the surface its
  // primary action to gain a secondary one).
  //
  // Deliberately NOT asserted here: that a bulk action exists. The config ships
  // none, for reasons recorded at the declaration — one would name a field a
  // console written for every table cannot know, the other deletes rows this
  // console has no surface to restore. A spec pinning their absence would be
  // pinning a decision rather than a behaviour.
  // ==========================================================================
  test(
    'ADMIN-DASHBOARD-TABLES-DATA-PAGE-008: a row carries a selection checkbox, and ticking it selects the row without opening the record drawer',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on a contacts grid with a row to select
      await startServerWithSchema(dataApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedContact(page, { email: 'ada@example.com', name: 'Ada' })
      await page.goto('/_admin/records/contacts')
      const grid = recordList(page, 'Records contacts')
      await expect(phoneItem(grid, 'ada@example.com')).toBeVisible()

      // AND: the row carries a checkbox, and the header carries the select-all
      // that only `mode: 'multiple'` draws — `single` would give the column its
      // width and answer a question nobody asks of a console.
      const rowCheckbox = page.getByRole('checkbox', { name: 'Select row 1', exact: true })
      await expect(rowCheckbox).toBeVisible()
      await expect(page.getByRole('checkbox', { name: 'Select all rows' })).toBeVisible()

      // WHEN: the operator ticks it
      await rowCheckbox.click()

      // THEN: the row is selected and the record drawer stayed SHUT. Selecting
      // is a gesture about the row, not a gesture on it.
      await expect(rowCheckbox).toBeChecked()
      await expect(page.getByRole('dialog')).toHaveCount(0)

      // THEN (control): the row click still works — asserted on the SAME row, so
      // the empty reading above is the checkbox declining to open a drawer that
      // demonstrably opens, rather than a drawer that is broken or absent.
      await phoneItem(grid, 'ada@example.com').click()
      await expect(
        page.getByRole('dialog').and(page.locator('[data-slot="sheet-content"]'))
      ).toBeVisible()

      // NOT asserted here: that the selection survived the drawer opening. The
      // drawer is MODAL — while it is open the grid behind it leaves the
      // accessibility tree entirely, so `Select row 1` resolves to nothing and
      // the reading is unavailable rather than false. Taking it would mean
      // closing the drawer first, which makes this test depend on the close
      // affordance rather than on the collision it exists to pin.
    }
  )

  test(
    'ADMIN-DASHBOARD-TABLES-DATA-PAGE-009: Export selected is absent until something is selected, and appears in the selection bar on the first tick',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on a contacts grid with nothing selected
      await startServerWithSchema(dataApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedContact(page, { email: 'ada@example.com', name: 'Ada' })
      await page.goto('/_admin/records/contacts')
      await expect(phoneItem(recordList(page, 'Records contacts'), 'ada@example.com')).toBeVisible()

      // THEN: no export of a selection is drawn — the selection bar that holds
      // it replaces the pager's range only once a row is checked (DEC-620)
      const exportSelected = page.getByRole('button', { name: 'Export selected' })
      await expect(exportSelected).toHaveCount(0)

      // WHEN: the operator ticks one row
      await page.getByRole('checkbox', { name: 'Select row 1', exact: true }).click()

      // THEN: it appears, ready, inside the grid's bottom bar
      await expect(
        page
          .locator('nav[data-slot="data-table-pagination"]')
          .getByRole('button', { name: 'Export selected' })
      ).toBeVisible()
      await expect(exportSelected).toBeEnabled()

      // AND: activating it asks for THIS table by name. This page is the one
      // console grid bound to a real DB table, so it is the case where the export is
      // offered: a grid with no table carries the empty string as its name, and the
      // same join then collapses to `/api/tables//export`, which routes nowhere
      // (APP-CSV-EXPORT-SELECTED-004). Watching the request is what distinguishes
      // "exported the right rows" from "navigated somewhere plausible".
      const exportUrls: string[] = []
      page.on('request', (r) => {
        if (r.url().includes('/export')) exportUrls.push(r.url())
      })
      await exportSelected.click()
      await expect
        .poll(() => exportUrls.length, { message: 'the export request never left' })
        .toBeGreaterThan(0)
      expect(exportUrls[0]).toContain('/api/tables/contacts/export')
      expect(exportUrls[0]).not.toContain('/api/tables//')
    }
  )

  test(
    'ADMIN-DASHBOARD-TABLES-DATA-PAGE-010: Add filter opens a builder bound to the bound table’s own derived fields',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the contacts grid. `contacts` declares `email` and
      // `name`; the sibling `empty` table declares `label`, which is the control
      // — this page is written once for every table any operator will ever
      // declare and derives its columns with `columnsFrom: 'table'`, so a panel
      // listing the CATALOGUE rather than the bound table is the way each of
      // these controls fails while still looking right.
      await startServerWithSchema(dataApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedContact(page, { email: 'ada@example.com', name: 'Ada' })
      await page.goto('/_admin/records/contacts')
      await expect(phoneItem(recordList(page, 'Records contacts'), 'ada@example.com')).toBeVisible()

      // WHEN: the operator opens Add filter
      await gridToolbar(page).getByRole('button', { name: 'Add filter', exact: true }).click()

      // THEN: the builder offers the bound table's two fields, and only those.
      // The count is the two-sided half of this: a builder that dropped a field
      // and a builder that added the neighbour's are both defects, and a
      // presence-only assertion sees neither.
      const builder = page.getByRole('dialog', { name: 'Add filter' })
      await expect(builder).toBeVisible()
      await expect(builder.locator('[data-filter-field-option]')).toHaveCount(2)
      await expect(builder.locator('[data-filter-field-option="email"]')).toHaveCount(1)
      await expect(builder.locator('[data-filter-field-option="name"]')).toHaveCount(1)
      await expect(builder.locator('[data-filter-field-option="label"]')).toHaveCount(0)
      await page.keyboard.press('Escape')

      // AND: no Group or Columns control is offered — grouping and the visible
      // fields are configuration, never something a reader changes
      await expect(
        gridToolbar(page).getByRole('button', { name: 'Group', exact: true })
      ).toHaveCount(0)
      await expect(
        gridToolbar(page).getByRole('button', { name: 'Columns', exact: true })
      ).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-TABLES-DATA-PAGE-011: every root-relative link the records page renders resolves under the /_admin mount',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on a table grid
      await startServerWithSchema(dataApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/records/contacts')
      await expect(recordList(page, 'Records contacts')).toBeVisible()

      // WHEN: every href on the surface is collected — the whole page, not just
      // the sidebar. The preset writes MOUNT-RELATIVE hrefs (`/tables/{name}`)
      // and the mount rebases them at boot, so a path that escaped that pass
      // lands at the HOST's root: `/tables/contacts` unprefixed is the
      // operator's own app, and a console link pointing there walks the reader
      // out of the console without saying so.
      const hrefs = await page
        .locator('a[href]')
        .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href') ?? ''))

      // THEN (control): there were links to judge, and some of them are the
      // console's own. Without this the filter below passes on a page that
      // rendered no navigation at all.
      expect(hrefs.length).toBeGreaterThan(0)
      expect(hrefs.filter((href) => href.startsWith('/_admin')).length).toBeGreaterThan(0)

      // THEN: no root-relative href resolves outside the mount.
      //
      // Scoped to root-relative deliberately. The console's intentional exits —
      // the form surface's "Open form", and the operator menu's "Give feedback"
      // and "Report a bug" — are ABSOLUTE urls, which is what makes them legible
      // as exits rather than as navigation. A root-relative path is a claim about this
      // console's own address space, and that claim is what is pinned.
      expect(hrefs.filter((href) => href.startsWith('/') && !href.startsWith('/_admin'))).toEqual(
        []
      )
    }
  )

  // -- "New record" opens the record drawer in CREATE mode, and the drawer renders a
  // TYPED control per writable field.
  //
  // The toolbar's "New record" opens the same record drawer a row opens, bound
  // to no row — its create mode, at the address `?record=new`. Each writable
  // field gets the control its column type warrants, so an invalid value can
  // never reach a column CHECK constraint and 500 the create:
  //   - single-select → a constrained native dropdown (role `combobox`) of the
  //     field's declared `options` (no free-text → no CHECK 500);
  //   - numeric columns (decimal/currency/…) → a number input (role `spinbutton`),
  //     so only a number can be typed, and the column stores it as one;
  //   - a one-to-many relationship → no control: its links live on the related
  //     rows, which can point at this one only once it exists.
  //
  // The button is drawn only for a caller who may make the console's
  // operational writes: a read-only console operator never meets a control the
  // records API would refuse (`-004`).
  // ==========================================================================
  test(
    'ADMIN-DASHBOARD-TABLES-DATA-CREATE-FORM-001: New record opens the record drawer in create mode, with a constrained dropdown for a single-select, a numeric input for a numeric column, and no control for a one-to-many relationship',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the `plans` grid (single-select `tier`, decimal
      // `included_hours`, one-to-many relationship `projets`)
      await startServerWithSchema(typedApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/records/plans')
      await expect(recordList(page, 'Records plans')).toBeVisible()

      // WHEN: the admin presses "New record" in the grid's toolbar
      await gridToolbar(page).getByRole('button', { name: 'Add a record' }).click()

      // THEN: the record drawer opens on no row — headed "New record", since
      // `plans` declares no label — and the address names the new record
      const drawer = page.getByRole('dialog', { name: 'New record' })
      await expect(drawer).toBeVisible()
      await expect(drawer.getByRole('heading', { name: 'New record' })).toBeVisible()
      await expect(page).toHaveURL(/[?&]record=new(&|$)/)

      // AND: the `tier` single-select renders as a CONSTRAINED dropdown
      // (role `combobox`, NOT a textbox) populated with its declared options —
      // so an invalid free-typed value can't reach the column CHECK constraint.
      const tier = drawer.getByRole('combobox', { name: 'tier' })
      await expect(tier).toBeVisible()
      await expect(drawer.getByRole('textbox', { name: 'tier' })).toHaveCount(0)
      const offered = (await selectOptions(tier)).map((option) => option.label)
      expect(offered).toContain('maintenance')
      expect(offered).toContain('support')
      expect(offered).toContain('developpement')

      // AND: the numeric `included_hours` column renders as a number input
      // (role `spinbutton`), not a free-text box.
      await expect(drawer.getByRole('spinbutton', { name: 'Included hours' })).toBeVisible()

      // AND: the `nom` text column stays a plain textbox.
      await expect(drawer.getByRole('textbox', { name: 'nom' })).toBeVisible()

      // AND: the `projets` one-to-many relationship has no control in create
      // mode, in any role a control could take.
      await expect(drawer.getByRole('combobox', { name: 'projets' })).toHaveCount(0)
      await expect(drawer.getByRole('textbox', { name: 'projets' })).toHaveCount(0)
      await expect(drawer.getByRole('spinbutton', { name: 'projets' })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-TABLES-DATA-CREATE-FORM-002: choosing a valid option + filling a name + a numeric value and saving creates the row (201, visible), and the numeric column holds the number',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the empty `plans` grid
      await startServerWithSchema(typedApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/records/plans')
      await expect(recordList(page, 'Records plans')).toBeVisible()

      // WHEN: the admin opens the create drawer, picks a valid `tier` option,
      // fills the name + a numeric value, and saves
      await gridToolbar(page).getByRole('button', { name: 'Add a record' }).click()
      const drawer = page.getByRole('dialog', { name: 'New record' })
      await pickOption(drawer.getByRole('combobox', { name: 'tier' }), 'support')
      await drawer.getByRole('textbox', { name: 'nom' }).fill('Support Standard')
      await drawer.getByRole('spinbutton', { name: 'Included hours' }).fill('10')

      // The create POSTs the typed payload. The drawer sends what each control
      // holds and the records API types it for the column, so the proof that a
      // typed column does not 500 on create is the 201 and the stored value — the same
      // contract every record drawer keeps.
      const createPost = page.waitForRequest(
        (req) => req.url().includes('/api/tables/plans/records') && req.method() === 'POST'
      )
      const createResponse = page.waitForResponse(
        (res) =>
          res.url().includes('/api/tables/plans/records') && res.request().method() === 'POST'
      )
      await drawer.getByRole('button', { name: 'Save' }).click()

      // THEN: the POST carries the chosen option and the typed name, and the
      // create returns 201 (no column CHECK 500)
      const payload = (await createPost).postDataJSON() as { fields: Record<string, unknown> }
      expect(payload.fields.tier).toBe('support')
      expect(payload.fields.nom).toBe('Support Standard')
      const created = await createResponse
      expect(created.status()).toBe(201)

      // AND: the stored record holds the option, the name, and ten hours as a
      // number the decimal column accepted
      const id = String(((await created.json()) as { id: string | number }).id)
      const stored = (await (await page.request.get(`/api/tables/plans/records/${id}`)).json()) as {
        fields: Record<string, unknown>
      }
      expect(stored.fields.tier).toBe('support')
      expect(stored.fields.nom).toBe('Support Standard')
      expect(Number(stored.fields.included_hours)).toBe(10)

      // AND: the drawer closes, the address no longer names a new record, and
      // the new row is visible in the grid (the grid re-lists after create).
      // `exact: true` on the tier cell so it doesn't also match "Support Standard".
      await expect(drawer).toBeHidden()
      await expect(page).not.toHaveURL(/[?&]record=new/)
      const grid = recordList(page, 'Records plans')
      await expect(phoneItem(grid, 'support').getByText('support', { exact: true })).toBeVisible()
      await expect(phoneItem(grid, 'Support Standard')).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-TABLES-DATA-CREATE-FORM-003: the single-select dropdown is constrained to its declared options (no free-typed value possible)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin with the `plans` create drawer open
      await startServerWithSchema(typedApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/records/plans')
      await gridToolbar(page).getByRole('button', { name: 'Add a record' }).click()
      const drawer = page.getByRole('dialog', { name: 'New record' })

      // THEN: `tier` is a constrained Select — its only selectable values are
      // the three declared options, so a free-typed
      // invalid value is structurally impossible (a free-text box would let an
      // invalid value reach the column CHECK and 500 the create).
      const tier = drawer.getByRole('combobox', { name: 'tier' })
      // Nothing is chosen until the admin picks: the Select holds no value and
      // offers exactly the three declared options
      await expect(drawer.locator('input[name="tier"]')).toHaveValue('')
      const offered = await selectOptions(tier)
      expect(offered.map((option) => option.value)).toEqual([
        'maintenance',
        'support',
        'developpement',
      ])

      // WHEN: a declared option is chosen, the dropdown holds that value.
      await pickOption(tier, 'developpement')
      await expect(tier).toHaveText(/developpement/)
      await expect(drawer.locator('input[name="tier"]')).toHaveValue('developpement')
    }
  )

  test(
    'ADMIN-DASHBOARD-TABLES-DATA-CREATE-FORM-004: a read-only console operator sees the records toolbar without a New record button',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, executeQuery }) => {
      // GIVEN: the contacts table, and an operator on the console's read-only
      // tier — they may read every record and make no write. One contact, so
      // the toolbar has a record to export (an empty table offers no Export
      // CSV, `-TOOLBAR-003`).
      await startServerWithSchema(dataApp, { adminBootstrap: ADMIN })
      await executeQuery([
        "INSERT INTO contacts (email, name) VALUES ('ada@example.com', 'Ada Lovelace')",
      ])
      await signUp({ email: 'reader@example.com', password: 'ReaderPass123!', name: 'Reader' })
      await executeQuery([promoteToConsoleViewerSql('reader@example.com')])
      await signIn({ email: 'reader@example.com', password: 'ReaderPass123!' })

      // WHEN: they open the contacts records
      await page.goto('/_admin/records/contacts')

      // THEN: the grid and its toolbar are drawn for them — the positive
      // control without which the absence below would be free
      await expect(contactsGrid(page)).toBeVisible()
      const more = await openToolbarMore(page)
      await expect(more.getByRole('menuitem', { name: 'Download a copy' })).toBeVisible()
      await closeToolbarMore(page)

      // AND: the toolbar offers no New record, a control the records API would
      // refuse them
      await expect(page.getByRole('button', { name: 'Add a record' })).toHaveCount(0)
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized workflow over the global Data-tab page.
  // ==========================================================================
  test(
    'ADMIN-DASHBOARD-TABLES-DATA-PAGE-REGRESSION: a bare page redirects to the first table grid full-width, the breadcrumb resolves, the grid fills the viewport and selects rows, a row opens the drawer, a tableless app shows the empty state, and New record creates a typed record for an admin and is not offered to a read-only operator',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery, signUp }) => {
      test.setTimeout(160_000)

      await test.step('ADMIN-DASHBOARD-TABLES-DATA-PAGE-001: the bare page redirects to the first table grid full-width (no in-pane rail)', async () => {
        await startServerWithSchema(dataApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await seedContact(page, { email: 'ada@example.com', name: 'Ada' })
        await page.goto('/_admin/records')
        // Redirects to the first table's grid and mounts it full-width — no in-pane rail.
        await expect(page).toHaveURL('/_admin/records/contacts')
        await expect(recordList(page, 'Records contacts')).toBeVisible()
        await expect(page.getByRole('navigation', { name: 'Tables' })).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-TABLES-DATA-PAGE-002: selecting the other table from the sidebar disclosure mounts its grid, and coming back mounts the first with its rows', async () => {
        // Step 001 left the console on `contacts`, so the round trip crosses to
        // `empty` and back. Clicking `contacts` from `contacts` would drive
        // nothing, a click on the entry already on screen being a deliberate no-op.
        //
        // Leave `contacts` only once its grid has mounted and its first read has
        // answered (the grid drops `aria-busy`). The server already draws the
        // rows, so a visible row says nothing about that read. A grid left and
        // re-entered while it is still in flight joins it on the way back — one
        // request per question — so the read awaited below would never be sent.
        const contactsGrid = recordList(page, 'Records contacts')
        await expect(
          page.locator('[data-island="table"]').filter({ has: contactsGrid })
        ).toHaveAttribute('data-island-ready', 'true')
        await expect(contactsGrid).not.toHaveAttribute('aria-busy', 'true')
        const dataNav = page.getByRole('navigation', { name: 'Console' })
        const emptyLoad = page.waitForRequest(
          (req) => req.url().includes('/api/tables/empty/records') && req.method() === 'GET'
        )
        await dataNav.getByTestId('data-nav-records-empty').click()
        await expect(page).toHaveURL('/_admin/records/empty')
        await emptyLoad

        const listLoad = page.waitForRequest(
          (req) => req.url().includes('/api/tables/contacts/records') && req.method() === 'GET'
        )
        await dataNav.getByTestId('data-nav-records-contacts').click()
        await expect(page).toHaveURL('/_admin/records/contacts')
        await listLoad
        await expect(
          phoneItem(recordList(page, 'Records contacts'), 'ada@example.com')
        ).toBeVisible()
        await expect(dataNav.getByTestId('data-nav-records-contacts')).toHaveAttribute(
          'aria-current',
          'page'
        )
      })

      await test.step('ADMIN-DASHBOARD-TABLES-DATA-TOOLBAR-003: the empty table opens with no Export CSV, and the contacts table, holding a record, offers it', async () => {
        const toolbar = gridToolbar(page)
        expect((await page.goto('/_admin/records/empty'))?.status()).toBe(200)
        await expect(toolbar.getByRole('button', { name: 'Add a record' })).toBeVisible()
        const emptyMore = await openToolbarMore(page)
        await expect(emptyMore.getByRole('menuitem', { name: 'Import a file' })).toBeVisible()
        await expect(emptyMore.getByRole('menuitem', { name: 'Download a copy' })).toHaveCount(0)
        await closeToolbarMore(page)
        await page.goto('/_admin/records/contacts')
        const filledMore = await openToolbarMore(page)
        await expect(filledMore.getByRole('menuitem', { name: 'Download a copy' })).toBeVisible()
        await closeToolbarMore(page)
      })

      await test.step('ADMIN-DASHBOARD-TABLES-DATA-TOOLBAR-001: Import CSV opens the import dialog and writes into the contacts table', async () => {
        await (await openToolbarMore(page)).getByRole('menuitem', { name: 'Import a file' }).click()
        await expect(importDialog(page)).toBeVisible()
        await importOneContact(page, 'grace@example.com', 'Grace Hopper')
        await expect(page.getByText(/1.*record.*imported|imported.*1/i)).toBeVisible()
        const written = await executeQuery(
          "SELECT count(*) AS n FROM contacts WHERE email = 'grace@example.com'"
        )
        expect(Number(written.rows[0].n)).toBe(1)
        await page.goto('/_admin/records/contacts')
      })

      await test.step('ADMIN-DASHBOARD-TABLES-DATA-PAGE-005: the breadcrumb reads Admin Dashboard Tables Data App / Records / contacts', async () => {
        const breadcrumb = page.getByRole('navigation', { name: 'Breadcrumb' })
        await expect(breadcrumb.getByRole('link', { name: 'Data', exact: true })).toHaveCount(0)
        await expect(breadcrumb.getByRole('link', { name: 'Records' })).toHaveAttribute(
          'href',
          '/_admin/records'
        )
        await expect(breadcrumb).toContainText('Contacts')
      })

      await test.step('ADMIN-DASHBOARD-TABLES-DATA-PAGE-003: a row click opens the record-detail drawer', async () => {
        await phoneItem(page, 'ada@example.com').click()
        await expect(
          page.getByRole('dialog').and(page.locator('[data-slot="sheet-content"]'))
        ).toBeVisible()
      })

      // Top the table up to a FULL page before the geometry steps: with the one
      // seeded contact above, nothing scrolls, and every fill reading would be
      // satisfied by a grid too short to show the defect.
      await test.step('Setup: seed the contacts table past one page', async () => {
        await executeQuery([...capRowInserts()])
        await page.goto('/_admin/records/contacts')
        await expect(gridRows(page)).toHaveCount(25)
      })

      await test.step('ADMIN-DASHBOARD-TABLES-DATA-PAGE-006: the list owns the scroll and keeps its pager on screen', async () => {
        expect(await waitForOverflowingGrid(page, contactsGrid(page))).toBeGreaterThan(100)
        expect(await contentColumnOverflow(page)).toBe(0)
        const pager = page.locator('[data-pagination]').first()
        await expect(pager).toBeVisible()
        expect(await bottomOf(pager)).toBeLessThanOrEqual((await viewportHeight(page)) + 1)
      })

      await test.step('ADMIN-DASHBOARD-TABLES-DATA-PAGE-007: the column header stays put while the rows scroll under it', async () => {
        const header = page.locator('thead').first()
        const headerBefore = await topOf(header)
        const rowBefore = await topOf(gridRows(page).first())
        const scrolled = await scrollGridBy(page, 400, contactsGrid(page))
        expect(scrolled, 'the grid owns no vertical scroller, so nothing moved').toBeGreaterThan(0)
        expect(await topOf(gridRows(page).first())).toBeLessThan(rowBefore)
        expect(Math.abs((await topOf(header)) - headerBefore)).toBeLessThanOrEqual(1)
        await scrollGridBy(page, 0, contactsGrid(page))
      })

      await test.step('ADMIN-DASHBOARD-TABLES-DATA-PAGE-009: Export selected is absent at rest and appears on the first tick', async () => {
        const exportSelected = page.getByRole('button', { name: 'Export selected' })
        await expect(exportSelected).toHaveCount(0)
        await page.getByRole('checkbox', { name: 'Select row 1', exact: true }).click()
        await expect(exportSelected).toBeEnabled()
      })

      await test.step('ADMIN-DASHBOARD-TABLES-DATA-PAGE-008: ticking a row selects it without opening the record drawer', async () => {
        // The tick above is still standing; the drawer must still be shut.
        await expect(
          page.getByRole('checkbox', { name: 'Select row 1', exact: true })
        ).toBeChecked()
        await expect(page.getByRole('dialog')).toHaveCount(0)
        // Control: the row click on the SAME row still opens it.
        await gridRows(page).first().click()
        await expect(
          page.getByRole('dialog').and(page.locator('[data-slot="sheet-content"]'))
        ).toBeVisible()
        await page.goto('/_admin/records/contacts')
        await expect(gridRows(page)).toHaveCount(25)
      })

      await test.step('ADMIN-DASHBOARD-TABLES-DATA-PAGE-010: Add filter binds the table’s derived fields', async () => {
        await gridToolbar(page).getByRole('button', { name: 'Add filter', exact: true }).click()
        const builder = page.getByRole('dialog', { name: 'Add filter' })
        await expect(builder.locator('[data-filter-field-option]')).toHaveCount(2)
        await expect(builder.locator('[data-filter-field-option="label"]')).toHaveCount(0)
        await page.keyboard.press('Escape')
        await expect(
          gridToolbar(page).getByRole('button', { name: 'Group', exact: true })
        ).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-TABLES-DATA-PAGE-011: every root-relative link on the page resolves under /_admin', async () => {
        const hrefs = await page
          .locator('a[href]')
          .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href') ?? ''))
        expect(hrefs.filter((href) => href.startsWith('/_admin')).length).toBeGreaterThan(0)
        expect(hrefs.filter((href) => href.startsWith('/') && !href.startsWith('/_admin'))).toEqual(
          []
        )
      })

      await test.step('ADMIN-DASHBOARD-TABLES-DATA-PAGE-004: an app with no tables has no Records destination', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema(noTablesApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        expect((await page.goto('/_admin/records'))?.status()).toBe(404)
        expect((await page.goto('/_admin/users'))?.status()).toBe(200)
        await expect(page.getByTestId('data-nav-records')).toHaveCount(0)
      })

      // ── Story: ADMIN-DASHBOARD-TABLES-DATA-CAP-REGRESSION ──
      {
        const { grid } =
          await test.step('ADMIN-DASHBOARD-TABLES-DATA-CAP-REGRESSION: an operator browsing a table larger than one page reaches every row, reads the count, and can tell an empty search from an empty table', async () => {
            await startServerWithSchema(dataApp, { freshDatabase: true, adminBootstrap: ADMIN })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            await executeQuery([...capRowInserts()])
            await page.goto('/_admin/records/contacts')
            const grid = recordList(page, 'Records contacts')
            await expect(items(grid).first()).toBeVisible()
            return { grid }
          })

        await test.step('ADMIN-DASHBOARD-TABLES-DATA-CAP-002: the grid states its row count', async () => {
          await expect(page.getByText(/\b\d+\s*[–-]\s*\d+\s+(of|sur)\s+28\b/)).toBeVisible()
        })

        await test.step('ADMIN-DASHBOARD-TABLES-DATA-CAP-001: the pager reaches the rows beyond the first page', async () => {
          const nextButton = page.getByRole('button', { name: /Next/i })
          await expect(nextButton).toBeVisible()
          const before = await items(grid).first().innerText()
          await nextButton.click()
          await expect(items(grid).first()).not.toHaveText(before)
        })

        await test.step('ADMIN-DASHBOARD-TABLES-DATA-CAP-003: a no-match search is distinguishable from an empty table', async () => {
          await page.getByRole('searchbox').fill('zzzznomatch')
          await expect(page.getByText('No records', { exact: true })).toHaveCount(0)
          await expect(page.getByText(/zzzznomatch/)).toBeVisible()
        })
      }

      // ── Story: ADMIN-DASHBOARD-TABLES-DATA-MOUNT-REGRESSION ──
      {
        await test.step('ADMIN-DASHBOARD-TABLES-DATA-MOUNT-REGRESSION: a mounted table page binds one table, 404s an anonymous visitor, and derives no column the caller may not read', async () => {
          await startServerWithSchema(twoTableApp, {
            freshDatabase: true,
            adminBootstrap: OPERATOR,
          })
        })

        await test.step('ADMIN-DASHBOARD-TABLES-DATA-MOUNT-002: an anonymous visitor gets 404', async () => {
          const response = await page.goto('/_admin/records/contacts')
          expect(response?.status()).toBe(404)
        })

        await test.step('ADMIN-DASHBOARD-TABLES-DATA-MOUNT-001: no sibling table field reaches the page', async () => {
          await signIn({ email: OPERATOR.email, password: OPERATOR.password })
          await page.goto('/_admin/records/contacts')
          const html = await page.content()
          expect(html).toContain('company')
          expect(html).not.toContain('negotiated_margin')
        })

        await test.step('ADMIN-DASHBOARD-TABLES-DATA-MOUNT-003: a restricted field is not derived into a column', async () => {
          await startServerWithSchema(
            {
              name: 'admin-dashboard-mounted-field-perms-regression-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'invoices',
                  fields: [
                    { id: 1, name: 'reference', type: 'single-line-text' },
                    { id: 2, name: 'negotiated_margin', type: 'decimal' },
                  ],
                  permissions: { fields: [{ field: 'negotiated_margin', read: ['admin'] }] },
                },
              ],
            },
            { adminBootstrap: OPERATOR }
          )
          await signUp({ email: 'viewer@example.com', password: 'ViewerPass123!', name: 'Viewer' })
          await executeQuery([promoteToConsoleViewerSql('viewer@example.com')])
          await signIn({ email: 'viewer@example.com', password: 'ViewerPass123!' })
          await page.goto('/_admin/records/invoices')
          const html = await page.content()
          expect(html).toContain('reference')
          expect(html).not.toContain('negotiated_margin')
        })

        await test.step('ADMIN-DASHBOARD-TABLES-DATA-MOUNT-004: a link to a table the reader may not read, and a count over it, are no columns and no field of the sheet', async () => {
          await startServerWithSchema(linkPermsApp, {
            freshDatabase: true,
            adminBootstrap: OPERATOR,
          })
          await signIn({ email: OPERATOR.email, password: OPERATOR.password })
          const client = await page.request.post('/api/tables/clients/records', {
            data: { fields: { name: 'Lefèvre, Julien', city: 'Lille' } },
          })
          expect(client.status(), await client.text()).toBe(201)
          const { id } = (await client.json()) as { readonly id: string | number }
          const quote = await page.request.post('/api/tables/quotes/records', {
            data: { fields: { reference: 'DV-2026-0142', client: id } },
          })
          expect(quote.status(), await quote.text()).toBe(201)
          await signUp({
            email: 'sarah@atelier-nord.example',
            password: 'SarahNord1234!',
            name: 'Sarah Lemaire',
          })
          await executeQuery([promoteToConsoleViewerSql('sarah@atelier-nord.example')])
          await signIn({ email: 'sarah@atelier-nord.example', password: 'SarahNord1234!' })
          await page.goto('/_admin/records/clients')
          const grid = recordList(page)
          const item = phoneItem(grid, 'Lefèvre, Julien')
          await expect(item).toBeVisible()
          await expect(grid.getByRole('columnheader', { name: 'City' })).toBeVisible()
          await expect(grid.getByRole('columnheader', { name: 'Quotes' })).toHaveCount(0)
          await expect(grid.getByRole('columnheader', { name: 'Quote count' })).toHaveCount(0)
          await expect(grid.locator('td[data-field="quotes"]')).toHaveCount(0)
          await expect(grid.locator('td[data-field="quote_count"]')).toHaveCount(0)
          await expect(item).not.toContainText('DV-2026-0142')
          await item.click()
          const sheet = page.getByRole('dialog').and(page.locator('[data-slot="sheet-content"]'))
          await expect(sheet).toContainText('Lille')
          await expect(sheet.getByText('Quote count', { exact: true })).toHaveCount(0)
        })

        await test.step('ADMIN-DASHBOARD-TABLES-DATA-MOUNT-008: Download a copy follows the records she may read, not the records the table holds', async () => {
          await startServerWithSchema(ownedProjectsApp, {
            freshDatabase: true,
            adminBootstrap: OPERATOR,
          })
          await signInSarah({ signUp, signIn, executeQuery })
          await executeQuery([
            "INSERT INTO projects (title, owner_id) VALUES ('Buyout of Moulin Bertrand', 'someone-else')",
          ])
          await page.goto('/_admin/records/projects')
          const grid = recordList(page, 'Records projects')
          await expect(grid).toBeVisible()
          await expect(grid).not.toHaveAttribute('aria-busy', 'true')
          await expect(toolbarMore(page)).toHaveCount(0)
          await executeQuery([
            `INSERT INTO projects (title, owner_id) SELECT 'Shop window refit', ${userIdSql(SARAH.email)}`,
          ])
          await page.goto('/_admin/records/projects')
          const more = await openToolbarMore(page)
          await expect(more.getByRole('menuitem', { name: 'Download a copy' })).toBeVisible()
        })

        await test.step('ADMIN-DASHBOARD-TABLES-DATA-MOUNT-005: the filter bar names no linked record her row rule hides or the trash holds, and keeps the link field', async () => {
          // The MOUNT-008 step's boot: the buyout (1) is someone else's, the
          // shop window refit (2) is Sarah's.
          await executeQuery([
            `INSERT INTO projects (title, owner_id) SELECT 'Spring catalogue shoot', ${userIdSql(SARAH.email)}`,
            "UPDATE projects SET deleted_at = CURRENT_TIMESTAMP WHERE title = 'Spring catalogue shoot'",
            "INSERT INTO tasks (title, project) VALUES ('Order new shelving', 2), ('Draft the offer letter', 1)",
          ])
          const response = await page.goto('/_admin/records/tasks')
          expect(response?.status()).toBe(200)
          const served = (await response?.text()) ?? ''
          const project = (await servedBarFields(page)).find((field) => field.name === 'project')
          expect(project, 'the project link is offered by the filter bar').toBeDefined()
          expect(served).not.toContain('Buyout of Moulin Bertrand')
          expect(served).not.toContain('Spring catalogue shoot')
          expect(project?.options ?? []).toEqual([])
        })

        await test.step('ADMIN-DASHBOARD-TABLES-DATA-MOUNT-006: a linked table closed to her role names none of its records', async () => {
          await startServerWithSchema(closedProjectsApp, {
            freshDatabase: true,
            adminBootstrap: OPERATOR,
          })
          await signInSarah({ signUp, signIn, executeQuery })
          await executeQuery([
            "INSERT INTO projects (title) VALUES ('Shop window refit'), ('Buyout of Moulin Bertrand')",
            "INSERT INTO tasks (title, project) VALUES ('Order new shelving', 1)",
          ])
          const response = await page.goto('/_admin/records/tasks')
          const served = (await response?.text()) ?? ''
          expect(served).not.toContain('Shop window refit')
          expect(served).not.toContain('Buyout of Moulin Bertrand')
          const project = (await servedBarFields(page)).find((field) => field.name === 'project')
          expect(project?.options ?? []).toEqual([])
        })

        await test.step('ADMIN-DASHBOARD-TABLES-DATA-MOUNT-006: a linked display field closed to her role names no record by it', async () => {
          await startServerWithSchema(titleRestrictedProjectsApp, {
            freshDatabase: true,
            adminBootstrap: OPERATOR,
          })
          await signInSarah({ signUp, signIn, executeQuery })
          await executeQuery([
            "INSERT INTO projects (title, budget) VALUES ('Shop window refit', 4200), ('Buyout of Moulin Bertrand', 180000)",
            "INSERT INTO tasks (title, project) VALUES ('Order new shelving', 1)",
          ])
          const response = await page.goto('/_admin/records/tasks')
          const served = (await response?.text()) ?? ''
          expect(served).not.toContain('Shop window refit')
          expect(served).not.toContain('Buyout of Moulin Bertrand')
          const project = (await servedBarFields(page)).find((field) => field.name === 'project')
          expect(project?.options ?? []).toEqual([])
        })

        await test.step('ADMIN-DASHBOARD-TABLES-DATA-MOUNT-007: a link from the listed table to itself names no record her row rule hides', async () => {
          await startServerWithSchema(ownedSubtasksApp, {
            freshDatabase: true,
            adminBootstrap: OPERATOR,
          })
          await signInSarah({ signUp, signIn, executeQuery })
          await executeQuery([
            "INSERT INTO tasks (title, owner_id) VALUES ('Draft the offer letter', 'someone-else')",
            `INSERT INTO tasks (title, owner_id, follows) SELECT 'Order new shelving', ${userIdSql(SARAH.email)}, 1`,
          ])
          const response = await page.goto('/_admin/records/tasks')
          expect(response?.status()).toBe(200)
          const served = (await response?.text()) ?? ''
          const follows = (await servedBarFields(page)).find((field) => field.name === 'follows')
          expect(follows, 'the follows link is offered by the filter bar').toBeDefined()
          expect(served).not.toContain('Draft the offer letter')
          expect(follows?.options ?? []).toEqual([])
        })
      }

      // ── Story: ADMIN-DASHBOARD-TABLES-DATA-PAGE-012 (table labels) ──
      await test.step('ADMIN-DASHBOARD-TABLES-DATA-PAGE-012: the record grid is named by its table plural label, while its address keeps the identifier', async () => {
        await startServerWithSchema(labelledGridApp, {
          adminBootstrap: ADMIN,
          freshDatabase: true,
        })
        await executeQuery("INSERT INTO invoice_lines (description) VALUES ('Audit de sécurité')")
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/_admin/records/invoice_lines')
        await expect(recordList(page, /Lignes de facture/)).toBeVisible()
        await page.goto('/_admin/records/clients')
        await expect(recordList(page, 'Records clients')).toBeVisible()
      })

      // ── Story: ADMIN-DASHBOARD-TABLES-DATA-PAGE-014 (declared descriptions) ──
      await test.step('ADMIN-DASHBOARD-TABLES-DATA-PAGE-014: a declared description replaces the generic line under the heading, and an undeclared one keeps it', async () => {
        await startServerWithSchema(describedTablesApp, {
          adminBootstrap: ADMIN,
          freshDatabase: true,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/_admin/records/clients')
        await expect(headerLines(page)).toHaveText([CLIENTS_DESCRIPTION])
        await page.getByTestId('data-nav-records-site_notes').click()
        await expect(page).toHaveURL('/_admin/records/site_notes')
        await expect(headerLines(page)).toHaveText([GENERIC_TABLE_BLURB])
      })

      // ── Story: ADMIN-DASHBOARD-TABLES-DATA-PAGE-013 (tu in the record sheet) ──
      await test.step('ADMIN-DASHBOARD-TABLES-DATA-PAGE-013: the French console speaks as tu in the record sheet’s own words', async () => {
        await startServerWithSchema(siteVisitsApp, { adminBootstrap: ADMIN, freshDatabase: true })
        await executeQuery(
          "INSERT INTO site_visits (notes) VALUES ('Prise de cotes cuisine Lefèvre')"
        )
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/_admin/records/site_visits')
        await page
          .context()
          .addCookies([{ name: 'sovrium_language', value: 'fr', url: new URL(page.url()).origin }])
        await page.goto('/_admin/records/site_visits')
        await phoneItem(page, 'Prise de cotes cuisine Lefèvre').click()
        const sheet = page.getByRole('dialog').and(page.locator('[data-slot="sheet-content"]'))
        await expect(sheet).toContainText('Dépose des fichiers')
        await expect(sheet).not.toContainText('Déposez')
        await page.keyboard.press('Escape')
        await page.context().clearCookies({ name: 'sovrium_language' })
      })

      // ── Story: ADMIN-DASHBOARD-TABLES-DATA-GRID (the generic grid in the console) ──
      {
        await test.step('Setup: clients and an empty suppliers table, the admin signed in', async () => {
          await startServerWithSchema(genericGridApp, {
            freshDatabase: true,
            adminBootstrap: ADMIN,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await executeQuery(
            "INSERT INTO clients (first_name, last_name, email_address) VALUES ('Hélène', 'Marchand', 'helene.marchand@example.com')"
          )
          await page.goto('/_admin/records/clients')
        })

        await test.step('ADMIN-DASHBOARD-TABLES-DATA-GRID-001: headers read like words', async () => {
          await expect(
            page.getByRole('columnheader', { name: 'First name', exact: true })
          ).toBeVisible()
          await expect(page.getByRole('columnheader', { name: 'Email', exact: true })).toBeVisible()
        })

        await test.step('ADMIN-DASHBOARD-TABLES-DATA-GRID-002: no cell editor, the drawer edits', async () => {
          await expect(recordTable(page).locator('[data-add-row]')).toHaveCount(0)
          const cell = recordTable(page).locator('td[data-field="last_name"]').first()
          await cell.dblclick()
          await expect(
            recordTable(page).locator(
              'input:not([type="checkbox"]), textarea, [contenteditable="true"]'
            )
          ).toHaveCount(0)
          await page.keyboard.press('Escape')
          await cell.click()
          // Wait for the record's read, not a clock: a field stays disabled until
          // the read it shows has landed in it, however long the machine takes.
          const drawer = page.getByRole('dialog')
          await expect(drawer.getByRole('textbox', { name: 'First name' })).toHaveValue('Hélène', {
            timeout: 60_000,
          })
          await expect(drawer.getByRole('textbox').first()).toBeEditable()
        })

        await test.step('Setup: close the record drawer', async () => {
          await page.keyboard.press('Escape')
        })

        await test.step('ADMIN-DASHBOARD-TABLES-DATA-GRID-003: an empty table is named as such', async () => {
          await page.goto('/_admin/records/suppliers')
          await expect(
            page.getByText('Suppliers has no records yet', { exact: true })
          ).toBeVisible()
        })
      }
      {
        // Boot the `plans`-shaped typed app for the create portion (the text-only
        // `contacts` table can't exercise typed controls).
        await test.step('Setup: boot the `plans`-shaped typed app + open the create drawer', async () => {
          await startServerWithSchema(typedApp, { adminBootstrap: ADMIN, freshDatabase: true })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await page.goto('/_admin/records/plans')
          await gridToolbar(page).getByRole('button', { name: 'Add a record' }).click()
          await expect(page.getByRole('dialog', { name: 'New record' })).toBeVisible()
        })

        await test.step('ADMIN-DASHBOARD-TABLES-DATA-CREATE-FORM-001: New record opens the drawer in create mode with typed controls (constrained dropdown + numeric input) and no relationship control', async () => {
          const drawer = page.getByRole('dialog', { name: 'New record' })
          await expect(page).toHaveURL(/[?&]record=new(&|$)/)
          await expect(drawer.getByRole('combobox', { name: 'tier' })).toBeVisible()
          await expect(drawer.getByRole('textbox', { name: 'tier' })).toHaveCount(0)
          await expect(drawer.getByRole('spinbutton', { name: 'Included hours' })).toBeVisible()
          await expect(drawer.getByRole('textbox', { name: 'nom' })).toBeVisible()
          await expect(drawer.getByRole('combobox', { name: 'projets' })).toHaveCount(0)
          await expect(drawer.getByRole('textbox', { name: 'projets' })).toHaveCount(0)
        })

        await test.step('ADMIN-DASHBOARD-TABLES-DATA-CREATE-FORM-003: the single-select dropdown is constrained to its declared options', async () => {
          const tier = page
            .getByRole('dialog', { name: 'New record' })
            .getByRole('combobox', { name: 'tier' })
          const offered = await selectOptions(tier)
          expect(offered.map((option) => option.value)).toEqual([
            'maintenance',
            'support',
            'developpement',
          ])
        })

        await test.step('ADMIN-DASHBOARD-TABLES-DATA-CREATE-FORM-002: choosing a valid option + name + numeric and saving creates the row (201, visible) holding the number', async () => {
          const drawer = page.getByRole('dialog', { name: 'New record' })
          await pickOption(drawer.getByRole('combobox', { name: 'tier' }), 'support')
          await drawer.getByRole('textbox', { name: 'nom' }).fill('Support Standard')
          await drawer.getByRole('spinbutton', { name: 'Included hours' }).fill('10')
          const createPost = page.waitForRequest(
            (req) => req.url().includes('/api/tables/plans/records') && req.method() === 'POST'
          )
          const createResponse = page.waitForResponse(
            (res) =>
              res.url().includes('/api/tables/plans/records') && res.request().method() === 'POST'
          )
          await drawer.getByRole('button', { name: 'Save' }).click()
          const payload = (await createPost).postDataJSON() as { fields: Record<string, unknown> }
          expect(payload.fields.tier).toBe('support')
          const created = await createResponse
          expect(created.status()).toBe(201)
          const id = String(((await created.json()) as { id: string | number }).id)
          const stored = (await (
            await page.request.get(`/api/tables/plans/records/${id}`)
          ).json()) as {
            fields: Record<string, unknown>
          }
          expect(Number(stored.fields.included_hours)).toBe(10)
          await expect(drawer).toBeHidden()
          await expect(
            phoneItem(recordList(page, 'Records plans'), 'Support Standard')
          ).toBeVisible()
        })

        await test.step('ADMIN-DASHBOARD-TABLES-DATA-CREATE-FORM-004: a read-only console operator is offered no New record', async () => {
          await signUp({ email: 'reader@example.com', password: 'ReaderPass123!', name: 'Reader' })
          await executeQuery([promoteToConsoleViewerSql('reader@example.com')])
          await signIn({ email: 'reader@example.com', password: 'ReaderPass123!' })
          await page.goto('/_admin/records/plans')
          await expect(recordList(page, 'Records plans')).toBeVisible()
          const more = await openToolbarMore(page)
          await expect(more.getByRole('menuitem', { name: 'Download a copy' })).toBeVisible()
          await closeToolbarMore(page)
          await expect(page.getByRole('button', { name: 'Add a record' })).toHaveCount(0)
        })

        await test.step('ADMIN-DASHBOARD-TABLES-DATA-TOOLBAR-002: the read-only operator is offered no Import CSV either', async () => {
          const more = await openToolbarMore(page)
          await expect(more.getByRole('menuitem', { name: 'Download a copy' })).toBeVisible()
          await expect(page.getByRole('menuitem', { name: 'Import a file' })).toHaveCount(0)
          await expect(page.getByRole('button', { name: 'Import a file' })).toHaveCount(0)
          await closeToolbarMore(page)
        })
      }

      await test.step('ADMIN-DASHBOARD-TABLES-DATA-GRID-004: a select chip in the records grid carries the colour its option declares, as a fill, and an option declaring none stays uncoloured', async () => {
        await startServerWithSchema(optionColourApp, { freshDatabase: true, adminBootstrap: ADMIN })
        await executeQuery([
          "INSERT INTO deals (title, stage) VALUES ('Harbour relaunch', 'Won')",
          "INSERT INTO deals (title, stage) VALUES ('Fleet renewal', 'Lost')",
        ])
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/_admin/records/deals')
        const stageOf = (title: string) => items(recordTable(page)).filter({ hasText: title })
        await expect.poll(() => paintedFills(stageOf('Harbour relaunch'))).toContain(WON_RGB)
        expect(await paintedInks(stageOf('Harbour relaunch'))).not.toContain(WON_RGB)
        expect(await paintedFills(stageOf('Fleet renewal'))).not.toContain(WON_RGB)
      })

      await test.step('ADMIN-DASHBOARD-TABLES-DATA-GRID-005: a many-to-many link cell names each linked record by its display value, never by its row id', async () => {
        await startServerWithSchema(multiLinkApp, { freshDatabase: true, adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await seedMultiLinkedContact(page)
        const cell = await multiLinkCell(page)
        await expect(cell).toContainText('Northwind Traders')
        await expect(cell).toContainText('Contoso Logistics')
      })

      await test.step('ADMIN-DASHBOARD-TABLES-DATA-LOCALE-001: on a host writing English as en-GB the console is en-GB and the grid writes a date day first', async () => {
        await startServerWithSchema(britishHostApp, { adminBootstrap: ADMIN, freshDatabase: true })
        await executeQuery([SENT_QUOTE])
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        expect(await servedLang(page, '/_admin/records/quotes')).toBe('en-GB')
        await page.goto('/_admin/records/quotes')
        const row = items(recordTable(page)).filter({ hasText: 'DV-2026-0131' })
        await expect(row).toContainText('14 Oct 2026')
        await expect(row).not.toContainText('Oct 14, 2026')
      })

      await test.step('ADMIN-DASHBOARD-TABLES-DATA-TOOLBAR-004: the console import proposes each field for a header spelling its label in any declared language, read in English or in French', async () => {
        await startServerWithSchema(bilingualQuotesApp, {
          adminBootstrap: ADMIN,
          freshDatabase: true,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const english = await dropQuotesIntoConsoleImport(
          page,
          'Numéro,Montant HT,Statut,Date envoi,Commercial,Remarques\n' +
            'DV-2025-0418,12480,Signed,2025-10-14,Camille Roux,Pose prévue en novembre'
        )
        await expect(proposedField(english, 'DV-2025-0418')).toHaveText(/^Reference/)
        await expect(proposedField(english, '12480')).toHaveText(/^Net total/)
        await expect(proposedField(english, 'Signed')).toHaveText(/^Stage/)
        await expect(proposedField(english, '2025-10-14')).toHaveText(/^Date issued/)
        await expect(proposedField(english, 'Camille Roux')).toHaveText(/^Salesperson/)
        await expect(proposedField(english, 'Pose prévue en novembre')).toHaveText(/^Remarks/)
        await english.getByRole('button', { name: 'Next' }).click()
        await english.getByRole('button', { name: /^Import/ }).click()
        await expect
          .poll(() => storedQuote(executeQuery))
          .toBe(
            'DV-2025-0418 | 12480 | Signed | 2025-10-14 | Camille Roux | Pose prévue en novembre'
          )

        // The same boot serves the French half: the stored quote is cleared, not the server.
        await executeQuery('DELETE FROM quotes')
        await page
          .context()
          .addCookies([{ name: 'sovrium_language', value: 'fr', url: new URL(page.url()).origin }])
        const french = await dropQuotesIntoConsoleImport(
          page,
          'Reference,Net total,Stage,Date issued,Salesperson,Remarks\n' +
            'DV-2025-0419,3150,Draft,2025-11-03,Hugo Martin,Escalier chêne'
        )
        await expect(proposedField(french, 'DV-2025-0419')).toHaveText(/^Numéro/)
        await expect(proposedField(french, '3150')).toHaveText(/^Montant HT/)
        await expect(proposedField(french, 'Draft')).toHaveText(/^Statut/)
        await expect(proposedField(french, '2025-11-03')).toHaveText(/^Date envoi/)
        await expect(proposedField(french, 'Hugo Martin')).toHaveText(/^Commercial/)
        await expect(proposedField(french, 'Escalier chêne')).toHaveText(/^Remarques/)
        await french.getByRole('button', { name: 'Suivant' }).click()
        await french.getByRole('button', { name: /^Importer/ }).click()
        await expect
          .poll(() => storedQuote(executeQuery))
          .toBe('DV-2025-0419 | 3150 | Draft | 2025-11-03 | Hugo Martin | Escalier chêne')
      })

      // One boot serves all three: a full load of the quotes grid, an SPA
      // navigation to the clients grid from it, and a full load of the
      // estimates grid, which opens on its table's default view.
      await test.step('ADMIN-DASHBOARD-TABLES-DATA-FETCH-001: a full load of a table grid sends exactly one records request', async () => {
        await startServerWithSchema(fetchTwinWithDefaultViewApp, {
          freshDatabase: true,
          adminBootstrap: ADMIN,
        })
        await executeQuery([...FETCH_TWIN_ROWS, ...DEFAULT_VIEW_ESTIMATE_ROWS])
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const quotes = recordListRequests(page, 'quotes')
        await page.goto('/_admin/records/quotes')
        await expect(gridRows(page).filter({ hasText: 'DV-2026-0207' })).toBeVisible()
        await waitForIslandReady(page, '[data-island="filter-bar"]')
        await expect.poll(quotes.settled).toBe(true)
        expect(quotes.urls).toEqual(['/api/tables/quotes/records?page=1&limit=25'])
      })

      await test.step('ADMIN-DASHBOARD-TABLES-DATA-FETCH-002: an SPA navigation to another table grid sends exactly one records request for it', async () => {
        await expect(page.locator('[data-island="admin-spa-nav"]')).toHaveAttribute(
          'data-island-ready',
          'true'
        )
        await page.evaluate(() => {
          ;(window as unknown as { __sameDocument?: boolean }).__sameDocument = true
        })
        const clients = recordListRequests(page, 'clients')
        await page.getByTestId('admin-sidebar').getByTestId('data-nav-records-clients').click()
        await expect(page).toHaveURL('/_admin/records/clients')
        await expect(gridRows(page).filter({ hasText: 'Menuiserie Arnaud' })).toBeVisible()
        await waitForIslandReady(page, '[data-island="filter-bar"]')
        await expect.poll(clients.settled).toBe(true)
        expect(
          await page.evaluate(
            () => (window as unknown as { __sameDocument?: boolean }).__sameDocument === true
          )
        ).toBe(true)
        expect(clients.urls).toEqual(['/api/tables/clients/records?page=1&limit=25'])
      })

      await test.step('ADMIN-DASHBOARD-TABLES-DATA-FETCH-003: a grid whose table declares a default view reads its first page once, through that view, and a search reads once more', async () => {
        const reads = recordReads(page, 'estimates')
        await page.goto('/_admin/records/estimates')
        await expect(gridRows(page).filter({ hasText: 'DV-2026-0207' })).toBeVisible()
        await waitForIslandReady(page, '[data-island="filter-bar"]')
        await expect.poll(reads.settled).toBe(true)
        await expect(gridRows(page).filter({ hasText: 'DV-2026-0199' })).toHaveCount(0)
        expect(reads.urls).toEqual([
          '/api/tables/estimates/views/open_quotes/records?page=1&limit=25',
        ])
        await page.getByRole('searchbox').fill('Arnaud')
        await expect(gridRows(page).filter({ hasText: 'DV-2026-0208' })).toHaveCount(0)
        await expect(gridRows(page).filter({ hasText: 'DV-2026-0207' })).toBeVisible()
        await expect.poll(reads.settled).toBe(true)
        expect(reads.urls).toHaveLength(2)
        expect(new URL(reads.urls[1] ?? '', 'http://grid.local').pathname).toBe(
          '/api/tables/estimates/views/open_quotes/records'
        )
      })

      await test.step('ADMIN-DASHBOARD-TABLES-DATA-TOOLBAR-005: the console import sets a choice value to the option whose label it spells in any declared language, and names the options in the console’s language', async () => {
        await page.context().clearCookies({ name: 'sovrium_language' })
        await startServerWithSchema(labelledStageQuotesApp, {
          adminBootstrap: ADMIN,
          freshDatabase: true,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const english = await dropQuotesIntoConsoleImport(
          page,
          'Numéro,Statut\n' +
            'DV-2025-0418,Signé\n' +
            'DV-2025-0419,envoye\n' +
            'DV-2025-0420,SIGNED OFF\n' +
            'DV-2025-0421,En attente'
        )
        const values = english.getByRole('group', { name: /Stage/ })
        await expect(values.getByRole('combobox', { name: 'Signé', exact: true })).toHaveValue(
          'Signed'
        )
        await expect(values.getByRole('combobox', { name: 'envoye', exact: true })).toHaveValue(
          'Sent'
        )
        await expect(values.getByRole('combobox', { name: 'SIGNED OFF', exact: true })).toHaveValue(
          'Signed'
        )
        await expect(values.getByRole('combobox', { name: 'En attente', exact: true })).toHaveValue(
          ''
        )
        await english.getByRole('button', { name: 'Next' }).click()
        await english.getByRole('button', { name: /^Import/ }).click()
        await expect
          .poll(async () =>
            (await executeQuery('SELECT number, status FROM quotes ORDER BY number')).rows.map(
              (row) => `${String(row.number)} ${String(row.status ?? '—')}`
            )
          )
          .toEqual([
            'DV-2025-0418 Signed',
            'DV-2025-0419 Sent',
            'DV-2025-0420 Signed',
            'DV-2025-0421 —',
          ])

        // The same boot serves the French half: the stored quotes are cleared, not the server.
        await executeQuery('DELETE FROM quotes')
        await page
          .context()
          .addCookies([{ name: 'sovrium_language', value: 'fr', url: new URL(page.url()).origin }])
        const french = await dropQuotesIntoConsoleImport(
          page,
          'Reference,Stage\nDV-2025-0422,On hold'
        )
        const choice = french
          .getByRole('group', { name: /Statut/ })
          .getByRole('combobox', { name: 'On hold', exact: true })
        await expect(choice.locator('option')).toHaveText([
          'Laisser vide',
          'Brouillon',
          'Envoyé',
          'Signé',
          'Refusé',
          'Expiré',
        ])
        await expect(french).not.toContainText('$t:')
        await choice.selectOption({ label: 'Envoyé' })
        await french.getByRole('button', { name: 'Suivant' }).click()
        await french.getByRole('button', { name: /^Importer/ }).click()
        await expect
          .poll(async () =>
            (await executeQuery('SELECT status FROM quotes')).rows.map((row) => row.status)
          )
          .toEqual(['Sent'])
      })
    }
  )
})

/**
 * ROW-CAP HONESTY — the Records grid says how many rows there are and offers a way to
 * the rest.
 *
 * The contract: a grid may cap, but it may not cap silently.
 *
 * `-CAP-003` covers the sibling rule: with no `noMatchMessage`, a search that matches
 * nothing would render `emptyMessage` ("No records"), telling the operator the TABLE is
 * empty when only their QUERY was.
 */
test.describe('US-ADMIN-CONSOLE-DASHBOARD-TABLES-DATA: the record grid never hides rows silently', () => {
  test(
    'ADMIN-DASHBOARD-TABLES-DATA-CAP-001: a table with more rows than one page renders a pager, so every row stays reachable by browsing',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: 28 contacts — above the island's 25 default, the only population
      // where a silent cap is distinguishable from a complete list.
      await startServerWithSchema(dataApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await executeQuery([...capRowInserts()])

      // WHEN: the operator opens the grid
      await page.goto('/_admin/records/contacts')
      const grid = recordList(page, 'Records contacts')
      await expect(items(grid).first()).toBeVisible()

      // THEN: the grid offers a pager. Not "renders all 28" — capping is a
      // legitimate choice; capping without an affordance to reach the rest is
      // not. A row the operator cannot reach by browsing is, to them, a row that
      // does not exist.
      const nextButton = page.getByRole('button', { name: /Next/i })
      await expect(nextButton).toBeVisible()

      // AND: the pager works — page 2 repaints the grid with the remaining rows.
      const firstRowBefore = await items(grid).first().innerText()
      await nextButton.click()
      await expect(items(grid).first()).not.toHaveText(firstRowBefore)
    }
  )

  test(
    'ADMIN-DASHBOARD-TABLES-DATA-CAP-002: the grid states how many rows it is showing out of how many exist',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: the same 28-row table
      await startServerWithSchema(dataApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await executeQuery([...capRowInserts()])

      // WHEN: the grid renders
      await page.goto('/_admin/records/contacts')
      const grid = recordList(page, 'Records contacts')
      await expect(items(grid).first()).toBeVisible()

      // THEN: the surface states the count. A grid that says nothing reads as "that is
      // everything".
      // The range statement ("1–25 of 28"), not a bare 28: a row cell can hold
      // the number 28 too, which made a bare match ambiguous.
      await expect(page.getByText(/\b\d+\s*[–-]\s*\d+\s+(of|sur)\s+28\b/)).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-TABLES-DATA-CAP-003: a search matching nothing says the QUERY matched nothing — not that the table is empty',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: a table that is demonstrably NOT empty
      await startServerWithSchema(dataApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await executeQuery([
        "INSERT INTO contacts (email, name) VALUES ('rosa@example.com', 'Rosa Delgado')",
      ])
      await page.goto('/_admin/records/contacts')
      const grid = recordList(page, 'Records contacts')
      await expect(grid).toContainText('Rosa Delgado')

      // WHEN: the operator searches for something no row matches
      await page.getByRole('searchbox').fill('zzzznomatch')

      // THEN: the status distinguishes "no match" from "no records". A surface
      // declaring only `emptyMessage: 'No records'` tells the operator the table is
      // empty seconds after watching it render a row — and the natural next move is to
      // go looking for missing data that was never gone.
      await expect(page.getByText('No records', { exact: true })).toHaveCount(0)
      await expect(page.getByText(/zzzznomatch/)).toBeVisible()
    }
  )
})

/**
 * The security contract of the MOUNTED preset.
 *
 * The record grid reached at `/_admin/records/{name}` is an authored page of the
 * embedded admin preset, and the console merges the ONE operator table the address
 * names into it. Which of the operator's tables a mounted page may bind and read,
 * through the console's own session, is a security decision; these three hold it:
 *
 * - `-001`: only the bound table's definition reaches the page, never a sibling's field
 *   names.
 *
 * - `-002`: an unauthorised caller is answered 404.
 *
 * - `-003`: a column is derived only for a field the caller may read.
 */
const OPERATOR = { email: 'operator@example.com', password: 'OperatorPass123!', name: 'Operator' }

/**
 * Promote a signed-up account to the console-read tier, in whichever dialect the
 * run uses. Postgres puts the auth tables in the `auth` schema (`auth."user"`);
 * SQLite flattens them into one file with an `auth_` prefix.
 */
const promoteToConsoleViewerSql = (email: string): string =>
  (test.info() as unknown as { _databaseEngine?: string })._databaseEngine === 'sqlite'
    ? `UPDATE auth_user SET role = 'admin-viewer' WHERE email = '${email}'`
    : `UPDATE auth."user" SET role = 'admin-viewer' WHERE email = '${email}'`

const twoTableApp = {
  name: 'admin-dashboard-mounted-tables-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'contacts',
      fields: [
        { id: 1, name: 'email', type: 'single-line-text' },
        { id: 2, name: 'company', type: 'single-line-text' },
      ],
    },
    {
      id: 2,
      name: 'invoices',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' },
        { id: 2, name: 'negotiated_margin', type: 'decimal' },
      ],
    },
  ],
} as const

/**
 * Clients open to every reader, which link to and count the quotes made out
 * to them — quotes only admins and members read.
 */
const linkPermsApp = {
  name: 'admin-dashboard-mounted-link-perms-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'clients',
      fields: [
        { id: 1, name: 'name', label: 'Name', type: 'single-line-text' },
        { id: 2, name: 'city', label: 'City', type: 'single-line-text' },
        {
          id: 3,
          name: 'quotes',
          label: 'Quotes',
          type: 'relationship',
          relatedTable: 'quotes',
          relationType: 'one-to-many',
          reciprocalField: 'client',
        },
        {
          id: 4,
          name: 'quote_count',
          label: 'Quote count',
          type: 'count',
          relationshipField: 'quotes',
        },
      ],
      permissions: {
        read: 'all',
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin'],
      },
    },
    {
      id: 2,
      name: 'quotes',
      fields: [
        { id: 1, name: 'reference', label: 'Reference', type: 'single-line-text' },
        {
          id: 2,
          name: 'client',
          label: 'Client',
          type: 'relationship',
          relatedTable: 'clients',
          relationType: 'many-to-one',
          displayField: 'name',
        },
      ],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin'],
      },
    },
  ],
} as const

/** A signed-up account's id, as SQL, for an `owner_id` column. */
const userIdSql = (email: string): string =>
  (test.info() as unknown as { _databaseEngine?: string })._databaseEngine === 'sqlite'
    ? `(SELECT id FROM auth_user WHERE email = '${email}')`
    : `(SELECT id FROM auth."user" WHERE email = '${email}')`

/** Sarah, on the console's read-only tier, the reader of the filter-bar specs. */
const SARAH = {
  email: 'sarah@atelier-nord.example',
  password: 'SarahNord1234!',
  name: 'Sarah Lemaire',
}

/**
 * Projects each readable by their owner only, and tasks, with no rule of their
 * own, that point at one project. The tasks grid's filter bar derives its
 * fields from `tasks`, so its `project` field is a link to `projects`, named by
 * the project's title.
 */
const ownedProjectsApp = {
  name: 'admin-dashboard-filter-owned-projects-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'projects',
      rowLevelPermissions: {
        read: { when: { field: 'owner_id', operator: 'eq', value: '$currentUser.id' } },
      },
      fields: [
        { id: 1, name: 'title', label: 'Title', type: 'single-line-text', required: true },
        { id: 2, name: 'owner_id', type: 'single-line-text' },
      ],
    },
    {
      id: 2,
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', label: 'Title', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'project',
          label: 'Project',
          type: 'relationship',
          relatedTable: 'projects',
          relationType: 'many-to-one',
          displayField: 'title',
        },
      ],
    },
  ],
} as const

/** The same projects and tasks, the projects table closed to the console's read-only tier. */
const closedProjectsApp = {
  name: 'admin-dashboard-filter-closed-projects-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'projects',
      permissions: {
        read: ['admin', 'member'],
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
      },
      fields: [{ id: 1, name: 'title', label: 'Title', type: 'single-line-text', required: true }],
    },
    ownedProjectsApp.tables[1],
  ],
} as const

/** The same projects and tasks, a project's title readable by admins only. */
const titleRestrictedProjectsApp = {
  name: 'admin-dashboard-filter-title-restricted-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'projects',
      permissions: { fields: [{ field: 'title', read: ['admin'] }] },
      fields: [
        { id: 1, name: 'title', label: 'Title', type: 'single-line-text', required: true },
        { id: 2, name: 'budget', label: 'Budget', type: 'decimal' },
      ],
    },
    ownedProjectsApp.tables[1],
  ],
} as const

/**
 * Tasks each readable by their owner only, a task pointing at the task it
 * follows on from. The link is to the listed table itself.
 */
const ownedSubtasksApp = {
  name: 'admin-dashboard-filter-owned-subtasks-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'tasks',
      rowLevelPermissions: {
        read: { when: { field: 'owner_id', operator: 'eq', value: '$currentUser.id' } },
      },
      fields: [
        { id: 1, name: 'title', label: 'Title', type: 'single-line-text', required: true },
        { id: 2, name: 'owner_id', type: 'single-line-text' },
        {
          id: 3,
          name: 'follows',
          label: 'Follows',
          type: 'relationship',
          relatedTable: 'tasks',
          relationType: 'many-to-one',
          displayField: 'title',
        },
      ],
    },
  ],
} as const

interface BarFieldProps {
  readonly name: string
  readonly options?: readonly { readonly value: string; readonly label?: string }[]
}

/**
 * The filter bar's fields exactly as the server wrote them into the page, read
 * from the island's serialised props before any script runs.
 */
async function servedBarFields(page: Page): Promise<readonly BarFieldProps[]> {
  const raw = await page.locator('[data-island="filter-bar"]').getAttribute('data-island-props')
  expect(raw, 'the records toolbar draws a filter bar').not.toBeNull()
  return ((JSON.parse(raw ?? '{}') as { fields?: BarFieldProps[] }).fields ?? []) as BarFieldProps[]
}

/** Sign Sarah up, put her on the console's read-only tier, and sign her in. */
async function signInSarah(fixtures: {
  readonly signUp: (data: typeof SARAH) => Promise<unknown>
  readonly signIn: (data: { email: string; password: string }) => Promise<unknown>
  readonly executeQuery: (sql: string[]) => Promise<unknown>
}): Promise<void> {
  await fixtures.signUp(SARAH)
  await fixtures.executeQuery([promoteToConsoleViewerSql(SARAH.email)])
  await fixtures.signIn({ email: SARAH.email, password: SARAH.password })
}

test.describe('US-ADMIN-CONSOLE-DASHBOARD-TABLES-DATA: the mounted preset binds one table, not the catalogue', () => {
  test(
    'ADMIN-DASHBOARD-TABLES-DATA-MOUNT-001: a mounted table page carries no sibling table field',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an operator app with two tables, one of which has a field name
      // nobody browsing the other should learn
      await startServerWithSchema(twoTableApp, { adminBootstrap: OPERATOR })
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })

      // WHEN: one table's grid is opened
      await page.goto('/_admin/records/contacts')

      // THEN: the bound table's own field is there — the positive control,
      // without which the absence below is free
      const html = await page.content()
      expect(html).toContain('company')

      // ...and the SIBLING table's field is not. The sidebar legitimately lists
      // every table by NAME (it is the authoritative picker), so this asserts on
      // a FIELD: field names are the part that only a merged table definition
      // could put in the document.
      expect(html).not.toContain('negotiated_margin')
    }
  )

  test(
    'ADMIN-DASHBOARD-TABLES-DATA-MOUNT-002: an anonymous visitor gets 404, not the grid',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same app, and no session at all
      await startServerWithSchema(twoTableApp, { adminBootstrap: OPERATOR })

      // WHEN: the mounted table page is requested directly
      const response = await page.goto('/_admin/records/contacts')

      // THEN: 404, never 403 and never the page. The console answers an
      // unauthorised caller with a not-found so the route itself discloses
      // nothing about which tables exist (anti-enumeration, rule S1).
      expect(response?.status()).toBe(404)
      expect(await page.content()).not.toContain('company')
    }
  )

  test(
    'ADMIN-DASHBOARD-TABLES-DATA-MOUNT-003: a field the caller may not read is not derived into a column',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: a table whose margin column is readable by admins only
      await startServerWithSchema(
        {
          name: 'admin-dashboard-mounted-field-perms-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'invoices',
              fields: [
                { id: 1, name: 'reference', type: 'single-line-text' },
                { id: 2, name: 'negotiated_margin', type: 'decimal' },
              ],
              permissions: { fields: [{ field: 'negotiated_margin', read: ['admin'] }] },
            },
          ],
        },
        { adminBootstrap: OPERATOR }
      )

      // ...and a console-tier caller who is not an admin
      await signUp({ email: 'viewer@example.com', password: 'ViewerPass123!', name: 'Viewer' })
      await executeQuery([promoteToConsoleViewerSql('viewer@example.com')])
      await signIn({ email: 'viewer@example.com', password: 'ViewerPass123!' })

      // WHEN: the mounted grid is opened
      await page.goto('/_admin/records/invoices')

      // THEN: the readable field is a column and the restricted one is not.
      // Column derivation reads the table DEFINITION, so without a permission
      // filter it names a field in the header the records API then refuses to
      // fill — an empty column that discloses the field exists.
      const html = await page.content()
      expect(html).toContain('reference')
      expect(html).not.toContain('negotiated_margin')
    }
  )

  test(
    'ADMIN-DASHBOARD-TABLES-DATA-MOUNT-004: the records grid draws exactly the columns the records API returns to its reader — a link to a table she may not read, and a count over it, have no column header, no cells and no field in the record’s sheet',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: the workshop's clients, open to every reader, which link to and
      // count the quotes made out to them — quotes only admins and members read
      await startServerWithSchema(linkPermsApp, { adminBootstrap: OPERATOR })
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      const client = await page.request.post('/api/tables/clients/records', {
        data: { fields: { name: 'Lefèvre, Julien', city: 'Lille' } },
      })
      expect(client.status(), await client.text()).toBe(201)
      const { id } = (await client.json()) as { readonly id: string | number }
      const quote = await page.request.post('/api/tables/quotes/records', {
        data: { fields: { reference: 'DV-2026-0142', client: id } },
      })
      expect(quote.status(), await quote.text()).toBe(201)

      // ...and Sarah, on the console's read-only tier, which the quotes table does not name
      await signUp({
        email: 'sarah@atelier-nord.example',
        password: 'SarahNord1234!',
        name: 'Sarah Lemaire',
      })
      await executeQuery([promoteToConsoleViewerSql('sarah@atelier-nord.example')])
      await signIn({ email: 'sarah@atelier-nord.example', password: 'SarahNord1234!' })

      // CONTROL: the records API answers her the name and the city, and
      // neither the link to the quotes nor their count
      const list = await page.request.get('/api/tables/clients/records')
      expect(list.status()).toBe(200)
      const [row] = ((await list.json()) as { records: { fields: Record<string, unknown> }[] })
        .records
      expect(row?.fields['city']).toBe('Lille')
      expect(row?.fields).not.toHaveProperty('quotes')
      expect(row?.fields).not.toHaveProperty('quote_count')

      // WHEN: she opens the clients grid in the console
      await page.goto('/_admin/records/clients')
      const grid = recordList(page)
      const item = phoneItem(grid, 'Lefèvre, Julien')
      await expect(item).toBeVisible()

      // THEN: the fields the API returns her are columns, the city read on her row
      await expect(grid.getByRole('columnheader', { name: 'City' })).toBeVisible()
      await expect(item).toContainText('Lille')

      // AND: the link and the count it withholds have no header and no cells,
      // and nothing of the quote she may not read is drawn
      await expect(grid.getByRole('columnheader', { name: 'Quotes' })).toHaveCount(0)
      await expect(grid.getByRole('columnheader', { name: 'Quote count' })).toHaveCount(0)
      await expect(grid.locator('td[data-field="quotes"]')).toHaveCount(0)
      await expect(grid.locator('td[data-field="quote_count"]')).toHaveCount(0)
      await expect(item).not.toContainText('DV-2026-0142')

      // AND: the client's sheet lists the city, and no field for the link or
      // the count it withholds
      await item.click()
      const sheet = page.getByRole('dialog').and(page.locator('[data-slot="sheet-content"]'))
      await expect(sheet).toContainText('Lille')
      await expect(sheet.getByText('Quotes', { exact: true })).toHaveCount(0)
      await expect(sheet.getByText('Quote count', { exact: true })).toHaveCount(0)
      await expect(sheet).not.toContainText('DV-2026-0142')
    }
  )

  test(
    'ADMIN-DASHBOARD-TABLES-DATA-MOUNT-005: the records grid filter bar names no linked record the records API does not list its operator, neither one her row rule hides nor one in the trash, and the link field stays offered',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: a workshop's projects, each readable by its owner only, and
      // tasks pointing at them; Sarah, on the console's read-only tier, owns
      // the shop window refit and a project she has put in the trash, and the
      // buyout belongs to someone else
      await startServerWithSchema(ownedProjectsApp, { adminBootstrap: OPERATOR })
      await signInSarah({ signUp, signIn, executeQuery })
      await executeQuery([
        `INSERT INTO projects (title, owner_id) SELECT 'Shop window refit', ${userIdSql(SARAH.email)}`,
        "INSERT INTO projects (title, owner_id) VALUES ('Buyout of Moulin Bertrand', 'someone-else')",
        `INSERT INTO projects (title, owner_id) SELECT 'Spring catalogue shoot', ${userIdSql(SARAH.email)}`,
        "UPDATE projects SET deleted_at = CURRENT_TIMESTAMP WHERE title = 'Spring catalogue shoot'",
        "INSERT INTO tasks (title, project) VALUES ('Order new shelving', 1), ('Draft the offer letter', 2)",
      ])

      // CONTROL: the records API lists her the one live project she owns,
      // and refuses the buyout
      const projects = await page.request.get('/api/tables/projects/records')
      expect(projects.status()).toBe(200)
      const titles = (
        (await projects.json()) as { records: { fields: Record<string, unknown> }[] }
      ).records.map((record) => record.fields['title'])
      expect(titles).toEqual(['Shop window refit'])
      expect((await page.request.get('/api/tables/projects/records/2')).status()).toBe(404)

      // WHEN: she opens the tasks grid in the console
      const response = await page.goto('/_admin/records/tasks')
      expect(response?.status()).toBe(200)
      const served = (await response?.text()) ?? ''

      // THEN: the filter bar still offers the project link, so the absence
      // below is read from a bar that was drawn with the field
      const project = (await servedBarFields(page)).find((field) => field.name === 'project')
      expect(project, 'the project link is offered by the filter bar').toBeDefined()

      // AND: the page the server sent names neither the project her row rule
      // hides nor the one in the trash, and the bar carries no record of the
      // linked table as a choice: its choices are never drawn on the server
      expect(served).not.toContain('Buyout of Moulin Bertrand')
      expect(served).not.toContain('Spring catalogue shoot')
      expect(project?.options ?? []).toEqual([])
    }
  )

  test(
    'ADMIN-DASHBOARD-TABLES-DATA-MOUNT-006: the records grid filter bar names no record of a linked table its operator may not read, nor a linked display value she may not read',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      await test.step('a linked table closed to her role names none of its records', async () => {
        // GIVEN: projects only admins and members read, and tasks pointing at them
        await startServerWithSchema(closedProjectsApp, { adminBootstrap: OPERATOR })
        await signInSarah({ signUp, signIn, executeQuery })
        await executeQuery([
          "INSERT INTO projects (title) VALUES ('Shop window refit'), ('Buyout of Moulin Bertrand')",
          "INSERT INTO tasks (title, project) VALUES ('Order new shelving', 1)",
        ])

        // CONTROL: the records API refuses her the projects table
        expect((await page.request.get('/api/tables/projects/records')).status()).toBe(404)

        // WHEN: she opens the tasks grid in the console
        const response = await page.goto('/_admin/records/tasks')
        const served = (await response?.text()) ?? ''

        // THEN: no project is named in the page the server sent, and the
        // link carries no project as a choice
        expect(served).not.toContain('Shop window refit')
        expect(served).not.toContain('Buyout of Moulin Bertrand')
        const project = (await servedBarFields(page)).find((field) => field.name === 'project')
        expect(project?.options ?? []).toEqual([])
      })

      await test.step('a linked display field closed to her role names no record by it', async () => {
        // GIVEN: projects she may read, whose title only admins read
        await startServerWithSchema(titleRestrictedProjectsApp, {
          adminBootstrap: OPERATOR,
          freshDatabase: true,
        })
        await signInSarah({ signUp, signIn, executeQuery })
        await executeQuery([
          "INSERT INTO projects (title, budget) VALUES ('Shop window refit', 4200), ('Buyout of Moulin Bertrand', 180000)",
          "INSERT INTO tasks (title, project) VALUES ('Order new shelving', 1)",
        ])

        // CONTROL: the records API lists her the projects without their title
        const projects = await page.request.get('/api/tables/projects/records')
        expect(projects.status()).toBe(200)
        const records = (
          (await projects.json()) as { records: { fields: Record<string, unknown> }[] }
        ).records
        expect(records).toHaveLength(2)
        expect(records.every((record) => !('title' in record.fields))).toBe(true)

        // WHEN: she opens the tasks grid in the console
        const response = await page.goto('/_admin/records/tasks')
        const served = (await response?.text()) ?? ''

        // THEN: no project title is in the page the server sent, and the link
        // carries no project as a choice
        expect(served).not.toContain('Shop window refit')
        expect(served).not.toContain('Buyout of Moulin Bertrand')
        const project = (await servedBarFields(page)).find((field) => field.name === 'project')
        expect(project?.options ?? []).toEqual([])
      })
    }
  )

  test(
    'ADMIN-DASHBOARD-TABLES-DATA-MOUNT-007: a link from the listed table to itself names, in the filter bar, no record of that table her row rule hides',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: tasks each readable by their owner only, Sarah's task following
      // on from a task someone else owns
      await startServerWithSchema(ownedSubtasksApp, { adminBootstrap: OPERATOR })
      await signInSarah({ signUp, signIn, executeQuery })
      await executeQuery([
        "INSERT INTO tasks (title, owner_id) VALUES ('Draft the offer letter', 'someone-else')",
        `INSERT INTO tasks (title, owner_id, follows) SELECT 'Order new shelving', ${userIdSql(SARAH.email)}, 1`,
      ])

      // CONTROL: the records API lists her her own task alone
      const tasks = await page.request.get('/api/tables/tasks/records')
      expect(tasks.status()).toBe(200)
      const titles = (
        (await tasks.json()) as { records: { fields: Record<string, unknown> }[] }
      ).records.map((record) => record.fields['title'])
      expect(titles).toEqual(['Order new shelving'])

      // WHEN: she opens the tasks grid in the console
      const response = await page.goto('/_admin/records/tasks')
      expect(response?.status()).toBe(200)
      const served = (await response?.text()) ?? ''

      // THEN: the link to the table itself is still offered by the filter bar
      const follows = (await servedBarFields(page)).find((field) => field.name === 'follows')
      expect(follows, 'the follows link is offered by the filter bar').toBeDefined()

      // AND: the task her row rule hides is not named in the page the server
      // sent, and the link carries no task as a choice
      expect(served).not.toContain('Draft the offer letter')
      expect(follows?.options ?? []).toEqual([])
    }
  )

  test(
    'ADMIN-DASHBOARD-TABLES-DATA-MOUNT-008: Download a copy is offered on a table only when its operator may read one of its records: a table whose every record her row rule hides offers none, as an empty table does, and offers it once she may read one',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: a workshop's projects, each readable by its owner only, holding
      // one project that belongs to someone else; Sarah is on the console's
      // read-only tier
      await startServerWithSchema(ownedProjectsApp, { adminBootstrap: OPERATOR })
      await signInSarah({ signUp, signIn, executeQuery })
      await executeQuery([
        "INSERT INTO projects (title, owner_id) VALUES ('Buyout of Moulin Bertrand', 'someone-else')",
      ])

      // CONTROL: the records API lists her no project
      const listed = await page.request.get('/api/tables/projects/records')
      expect(listed.status()).toBe(200)
      expect(((await listed.json()) as { records: unknown[] }).records).toEqual([])

      // WHEN: she opens the projects grid in the console
      expect((await page.goto('/_admin/records/projects'))?.status()).toBe(200)
      const grid = recordList(page, 'Records projects')
      await expect(grid).toBeVisible()
      await expect(grid).not.toHaveAttribute('aria-busy', 'true')

      // THEN: nothing on the page offers to download the table, as on an
      // empty table: her copy would hold nothing
      await expect(toolbarMore(page)).toHaveCount(0)
      await expect(page.getByRole('menuitem', { name: 'Download a copy' })).toHaveCount(0)
      expect(await page.content()).not.toContain('Buyout of Moulin Bertrand')

      // WHEN: a project of hers joins the table and she opens the grid again
      await executeQuery([
        `INSERT INTO projects (title, owner_id) SELECT 'Shop window refit', ${userIdSql(SARAH.email)}`,
      ])
      await page.goto('/_admin/records/projects')

      // THEN: « More » offers Download a copy
      const more = await openToolbarMore(page)
      await expect(more.getByRole('menuitem', { name: 'Download a copy' })).toBeVisible()
    }
  )
})

/**
 * An operator app with English identifiers and a French interface:
 * `invoice_lines` names its collection with a `$t:` key, `clients` declares no
 * label and is announced by its name made readable (« Clients »).
 */
/** A table whose record sheet draws an attachment drop zone (`-013`). */
const siteVisitsApp = {
  name: 'admin-dashboard-tables-data-site-visits-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'site_visits',
      fields: [
        { name: 'notes', type: 'single-line-text' },
        { name: 'photo', type: 'single-attachment' },
      ],
    },
  ],
} as const

const labelledGridApp = {
  name: 'admin-dashboard-tables-data-labels-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  languages: {
    default: 'fr',
    supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const }],
    translations: { fr: { 'tables.invoiceLines.other': 'Lignes de facture' } },
  },
  tables: [
    {
      name: 'invoice_lines',
      label: 'Ligne de facture',
      labelPlural: '$t:tables.invoiceLines.other',
      fields: [{ name: 'description', type: 'single-line-text' as const }],
    },
    { name: 'clients', fields: [{ name: 'company', type: 'single-line-text' as const }] },
  ],
}

/**
 * `-014`: one table that says what it holds, one that does not. The sublines
 * under each grid's heading are read from `GET /api/admin/tables/overview`.
 */
const CLIENTS_DESCRIPTION = 'Every company we invoice, with the address its invoices go to.'

const describedTablesApp = {
  name: 'admin-dashboard-tables-data-described-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'clients',
      description: CLIENTS_DESCRIPTION,
      fields: [{ name: 'company', type: 'single-line-text' as const }],
    },
    { name: 'site_notes', fields: [{ name: 'note', type: 'single-line-text' as const }] },
  ],
}

/** `admin.tables.blurbTable`, the line a table declaring no description keeps. */
const GENERIC_TABLE_BLURB = 'Find a record, then open it.'

/** The lines drawn beside the page's `h1`, under it. */
const headerLines = (page: Page): Locator =>
  page.getByRole('heading', { level: 1 }).locator('xpath=..').locator('p')

test.describe('US-ADMIN-CONSOLE-DASHBOARD-TABLES-DATA: the grid names its table the way the app names it to people', () => {
  test(
    'ADMIN-DASHBOARD-TABLES-DATA-PAGE-012: the record grid is named by its table plural label, while its address keeps the identifier',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an admin of the French operator app, with one invoice line
      await startServerWithSchema(labelledGridApp, { adminBootstrap: ADMIN })
      await executeQuery("INSERT INTO invoice_lines (description) VALUES ('Audit de sécurité')")
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the labelled table's grid by its identifier
      await page.goto('/_admin/records/invoice_lines')

      // THEN: the grid is announced by the resolved plural label, never by the
      // identifier or the raw translation key
      const grid = recordList(page, /Lignes de facture/)
      await expect(grid).toBeVisible()
      await expect(grid.getByText('Audit de sécurité')).toBeVisible()
      await expect(page.getByRole('grid', { name: /invoice_lines|\$t:/ })).toHaveCount(0)

      // WHEN: the admin opens the unlabelled table's grid
      await page.goto('/_admin/records/clients')

      // THEN: it is announced by its name made readable — the accessible-name
      // match is case-insensitive, so this holds for « Records Clients »
      await expect(recordList(page, 'Records clients')).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-TABLES-DATA-PAGE-014: a table that declares a description shows it under its heading in place of the generic line, and a table that declares none keeps the generic line',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin of an app whose clients table says what it holds and
      // whose site notes table does not
      await startServerWithSchema(describedTablesApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the clients grid
      await page.goto('/_admin/records/clients')

      // THEN: under the heading, the table's own description, and only it
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Clients')
      await expect(headerLines(page)).toHaveText([CLIENTS_DESCRIPTION])

      // WHEN: the admin moves to the site notes from the sidebar
      await page.getByTestId('data-nav-records-site_notes').click()
      await expect(page).toHaveURL('/_admin/records/site_notes')

      // THEN: a table that declares nothing keeps the generic line
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Site notes')
      await expect(headerLines(page)).toHaveText([GENERIC_TABLE_BLURB])
    }
  )

  test(
    'ADMIN-DASHBOARD-TABLES-DATA-PAGE-013: the French console speaks to its operator as « tu » in the record sheet’s own words, as in the rest of the console',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: a joinery's site visits, each with a photo to attach, one visit
      // recorded, and an admin who reads the console in French
      await startServerWithSchema(siteVisitsApp, { adminBootstrap: ADMIN })
      await executeQuery(
        "INSERT INTO site_visits (notes) VALUES ('Prise de cotes cuisine Lefèvre')"
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/records/site_visits')
      await page
        .context()
        .addCookies([{ name: 'sovrium_language', value: 'fr', url: new URL(page.url()).origin }])
      await page.goto('/_admin/records/site_visits')

      // WHEN: the admin opens the visit in its record sheet
      await phoneItem(page, 'Prise de cotes cuisine Lefèvre').click()
      const sheet = page.getByRole('dialog').and(page.locator('[data-slot="sheet-content"]'))
      await expect(sheet).toBeVisible()

      // THEN: the photo's drop zone asks in « tu », as every console sentence
      // does — « Dépose », never the engine's « Déposez … parcourez »
      await expect(sheet).toContainText('Dépose des fichiers')
      await expect(sheet).not.toContainText('Déposez')
      await expect(sheet).not.toContainText('parcourez')
    }
  )
})

// ============================================================================
// US-ADMIN-CONSOLE-DASHBOARD-TABLES-DATA — the generic grid on the Records page
// (ADMIN-DASHBOARD-TABLES-DATA-GRID-001 … -003, DEC-620)
//
// The Records page is one grid definition over whichever table the address
// names: its columns are DERIVED (`columnsFrom: table`), so no page author is
// there to label them, and it is a reading — a record is edited in its drawer.
// The platform half of each rule is specified in the platform tree
// (`specs/pages/data-components/data-table/display-and-layout.spec.ts`,
// APP-PAGES-DATATABLE-127/-128/-134); these assert the console's config asks for it.
// Addresses use `/_admin/records/<table>`, the console's records grid.
// ============================================================================

const genericGridApp = {
  name: 'admin-dashboard-generic-grid-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'clients',
      labelPlural: 'Clients',
      fields: [
        { name: 'first_name', type: 'single-line-text' },
        { name: 'last_name', type: 'single-line-text' },
        { name: 'email_address', type: 'email', label: 'Email' },
      ],
    },
    {
      name: 'suppliers',
      labelPlural: 'Suppliers',
      fields: [{ name: 'company', type: 'single-line-text' }],
    },
  ],
} as const

/** The record grid of the open table — by DOM, so a modal drawer cannot hide it. */
const recordTable = (page: Page): Locator =>
  page.locator('#admin-surface-content [data-component-type="data-table"]').first()

test.describe('US-ADMIN-CONSOLE-DASHBOARD-TABLES-DATA: the Records page is the generic grid', () => {
  test(
    'ADMIN-DASHBOARD-TABLES-DATA-GRID-001: a derived column is headed by its field label, else by its name made readable, never the raw identifier',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: a clients table — two fields with no label, one labelled — and a client
      await startServerWithSchema(genericGridApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await executeQuery(
        "INSERT INTO clients (first_name, last_name, email_address) VALUES ('Hélène', 'Marchand', 'helene.marchand@example.com')"
      )

      // WHEN: the operator opens the clients records
      await page.goto('/_admin/records/clients')
      await expect(recordTable(page).getByText('Hélène', { exact: true })).toBeVisible()

      // THEN: each header reads like words, in sentence case
      const header = (name: string) => page.getByRole('columnheader', { name, exact: true })
      await expect(header('First name')).toBeVisible()
      await expect(header('Last name')).toBeVisible()
      await expect(header('Email')).toBeVisible()

      // AND: no header prints the identifier, nor does anything else on the list
      for (const raw of ['first_name', 'last_name', 'email_address']) {
        await expect(page.getByRole('columnheader', { name: raw }), raw).toHaveCount(0)
        await expect(recordTable(page).getByText(raw, { exact: true }), raw).toHaveCount(0)
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-TABLES-DATA-GRID-002: the records grid is a reading — no cell opens an editor, there is no add-row line, and the record is edited in its drawer',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an admin — who may write every table — on the clients records
      await startServerWithSchema(genericGridApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await executeQuery(
        "INSERT INTO clients (first_name, last_name, email_address) VALUES ('Hélène', 'Marchand', 'helene.marchand@example.com')"
      )
      await page.goto('/_admin/records/clients')
      const cell = recordTable(page).locator('td[data-field="last_name"]').first()
      await expect(cell).toHaveText('Marchand')

      // THEN: no cell is marked editable and there is no trailing add-row line
      await expect(recordTable(page).locator('[data-editable]')).toHaveCount(0)
      await expect(recordTable(page).locator('[data-add-row]')).toHaveCount(0)

      // WHEN: the operator double-clicks the cell
      await cell.dblclick()

      // THEN: no editor opens inside the grid (counted in the DOM, so the
      // drawer a row click opens cannot hide one from the reading)
      await expect(
        recordTable(page).locator(
          'input:not([type="checkbox"]), textarea, [contenteditable="true"]'
        )
      ).toHaveCount(0)

      // WHEN: the operator closes whatever the double-click opened and clicks the row once
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await cell.click()

      // THEN: the record opens in its drawer, where it is edited
      const drawer = page.getByRole('dialog')
      await expect(drawer).toBeVisible()
      // (wait for the record's read, not a clock: a field stays disabled until
      // the read it shows has landed in it, however long the machine takes)
      await expect(drawer.getByRole('textbox', { name: 'First name' })).toHaveValue('Hélène', {
        timeout: 60_000,
      })
      await expect(drawer.getByRole('textbox').first()).toBeEditable()
    }
  )

  test(
    'ADMIN-DASHBOARD-TABLES-DATA-GRID-003: a table with no records reads that the table has no records yet, in the table own words',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // The console's records grid declares no empty message of its own, so
      // the grid's own copy speaks, naming the table.

      // GIVEN: a suppliers table with no records
      await startServerWithSchema(genericGridApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator opens its records
      await page.goto('/_admin/records/suppliers')

      // THEN: the grid names the table and says it is empty
      await expect(page.getByText('Suppliers has no records yet', { exact: true })).toBeVisible()
      await expect(page.getByText('No records', { exact: true })).toHaveCount(0)
    }
  )
})

// ============================================================================
// US-ADMIN-CONSOLE-DASHBOARD-TABLES-DATA — the records toolbar's Import and
// Export (ADMIN-DASHBOARD-TABLES-DATA-TOOLBAR-001 … -003)
//
// The toolbar is the library's `data-table-toolbar` block, so both rules are the
// block's parameters bound to the table the address names:
//
//   - Import CSV opens the engine's CSV import dialog for THAT table, and is
//     drawn only for a caller the table lets create records — never for the
//     console's read-only tier.
//   - Export CSV is drawn only once the table holds a record, the rule the Submissions
//     inbox keeps: a download of nothing is a control with no outcome. The gate is a
//     one-row read of the table AROUND the button, never a page-level read: a page
//     record that cannot be read 404s the page, and an empty table is a page an
//     operator must still reach.
// ============================================================================

test.describe('US-ADMIN-CONSOLE-DASHBOARD-TABLES-DATA: the records toolbar imports into its table and exports only what exists', () => {
  test(
    'ADMIN-DASHBOARD-TABLES-DATA-TOOLBAR-001: an admin is offered Import CSV beside Export CSV and New record, and it opens the CSV import dialog that writes into the table the page shows',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an admin on the contacts records, which hold one contact
      await startServerWithSchema(dataApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await executeQuery([
        "INSERT INTO contacts (email, name) VALUES ('ada@example.com', 'Ada Lovelace')",
      ])
      await page.goto('/_admin/records/contacts')
      await expect(contactsGrid(page).getByText('Ada Lovelace')).toBeVisible()

      // THEN: the toolbar offers New record, and its « More » holds Import CSV
      // beside Export CSV
      const toolbar = gridToolbar(page)
      await expect(toolbar.getByRole('button', { name: 'Add a record' })).toBeVisible()
      const more = await openToolbarMore(page)
      await expect(more.getByRole('menuitem', { name: 'Download a copy' })).toBeVisible()
      await expect(more.getByRole('menuitem', { name: 'Import a file' })).toBeVisible()

      // WHEN: the admin picks it
      await more.getByRole('menuitem', { name: 'Import a file' }).click()

      // THEN: the CSV import dialog opens
      await expect(importDialog(page)).toBeVisible()

      // WHEN: the admin imports a CSV of one contact through it
      await importOneContact(page, 'grace@example.com', 'Grace Hopper')

      // THEN: the row is written to contacts — the table the address names —
      // and not to the app's other table
      await expect(page.getByText(/1.*record.*imported|imported.*1/i)).toBeVisible()
      const written = await executeQuery(
        "SELECT count(*) AS n FROM contacts WHERE email = 'grace@example.com'"
      )
      expect(Number(written.rows[0].n)).toBe(1)
      const elsewhere = await executeQuery('SELECT count(*) AS n FROM empty')
      expect(Number(elsewhere.rows[0].n)).toBe(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-TABLES-DATA-TOOLBAR-002: an operator on the console read-only tier is never offered Import CSV, while an admin on the same table is',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, executeQuery }) => {
      // GIVEN: the contacts records, holding one contact, and a read-only
      // console operator beside the admin
      await startServerWithSchema(dataApp, { adminBootstrap: ADMIN })
      await executeQuery([
        "INSERT INTO contacts (email, name) VALUES ('ada@example.com', 'Ada Lovelace')",
      ])
      await signUp({ email: 'reader@example.com', password: 'ReaderPass123!', name: 'Reader' })
      await executeQuery([promoteToConsoleViewerSql('reader@example.com')])

      // WHEN: the admin opens the contacts records
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/records/contacts')

      // THEN: Import CSV is in its « More » — the positive control the absence
      // below stands on
      const adminMore = await openToolbarMore(page)
      await expect(adminMore.getByRole('menuitem', { name: 'Import a file' })).toBeVisible()
      await closeToolbarMore(page)

      // WHEN: the read-only operator opens the same records
      await signIn({ email: 'reader@example.com', password: 'ReaderPass123!' })
      await page.goto('/_admin/records/contacts')

      // THEN: their « More » holds the export they may use, and no import: an
      // import writes records, which the records API would refuse them. Absent,
      // not disabled.
      const readerMore = await openToolbarMore(page)
      await expect(readerMore.getByRole('menuitem', { name: 'Download a copy' })).toBeVisible()
      await expect(page.getByRole('menuitem', { name: 'Import a file' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Import a file' })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-TABLES-DATA-TOOLBAR-003: a table with no records offers no Export CSV and still opens, and Export CSV appears once the table holds a record',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an admin, and a contacts table with no records yet
      await startServerWithSchema(dataApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the empty table
      const response = await page.goto('/_admin/records/contacts')

      // THEN: the page opens — an empty table is not a missing page — and its
      // toolbar is drawn with New record, the control without which the
      // absence below would be free
      expect(response?.status()).toBe(200)
      const toolbar = gridToolbar(page)
      await expect(toolbar.getByRole('button', { name: 'Add a record' })).toBeVisible()

      // AND: its « More » offers no Export CSV — a download of nothing is a
      // control with no outcome, the rule the Submissions inbox keeps — while
      // it still holds Import CSV, the item that makes the absence a reading
      const emptyMore = await openToolbarMore(page)
      await expect(emptyMore.getByRole('menuitem', { name: 'Import a file' })).toBeVisible()
      await expect(emptyMore.getByRole('menuitem', { name: 'Download a copy' })).toHaveCount(0)
      await closeToolbarMore(page)

      // WHEN: the table receives its first record and the page is reloaded
      await executeQuery([
        "INSERT INTO contacts (email, name) VALUES ('ada@example.com', 'Ada Lovelace')",
      ])
      await page.goto('/_admin/records/contacts')

      // THEN: Export CSV joins Import CSV in « More », beside New record
      await expect(toolbar.getByRole('button', { name: 'Add a record' })).toBeVisible()
      const filledMore = await openToolbarMore(page)
      await expect(filledMore.getByRole('menuitem', { name: 'Download a copy' })).toBeVisible()
    }
  )
})

// ============================================================================
// US-ADMIN-CONSOLE-DASHBOARD-TABLES-DATA — the record grid paints a declared
// option colour (ADMIN-DASHBOARD-TABLES-DATA-GRID-004)
//
// An app's pages paint a select chip in the colour its option declares
// (`specs/pages/data-components/data-table/option-colors.spec.ts`): the hue is
// the app author's datum, the chip's FILL or the dot of the outline-and-dot
// form, never its text. This asserts the console's grid of the same table carries the
// author's colour too, read as painted pixels, and that an option declaring none stays
// uncoloured.
// ============================================================================

/** The hue `Won` declares, and the `rgb()` the browser computes for it. */
const WON_HEX = '#16A34A'
const WON_RGB = 'rgb(22, 163, 74)'

/** A deals table whose stage select declares a colour on one option and none on the other. */
const optionColourApp = {
  name: 'admin-dashboard-tables-data-option-colour-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'deals',
      labelPlural: 'Deals',
      fields: [
        { name: 'title', type: 'single-line-text' },
        {
          name: 'stage',
          type: 'single-select',
          options: [{ value: 'Won', color: WON_HEX }, { value: 'Lost' }],
        },
      ],
    },
  ],
} as const

/**
 * Every colour `root` and its descendants paint as a FILL: each element's
 * computed `background-color` and its `::before` dot's, transparent ones left
 * out. Read in the page, so it is what the operator sees rather than a class
 * name, whichever of the two badge forms the chip takes.
 */
const paintedFills = (root: Locator): Promise<readonly string[]> =>
  root.evaluate((node) => {
    const unpainted = new Set(['rgba(0, 0, 0, 0)', 'transparent', ''])
    const fills = [node, ...Array.from(node.querySelectorAll('*'))].flatMap((element) => [
      getComputedStyle(element).backgroundColor,
      getComputedStyle(element, '::before').backgroundColor,
    ])
    return [...new Set(fills.filter((fill) => !unpainted.has(fill)))]
  })

/** The text colour of every element inside `root` — the hue must never be one. */
const paintedInks = (root: Locator): Promise<readonly string[]> =>
  root.evaluate((node) => [
    ...new Set(
      [node, ...Array.from(node.querySelectorAll('*'))].map((e) => getComputedStyle(e).color)
    ),
  ])

test.describe('US-ADMIN-CONSOLE-DASHBOARD-TABLES-DATA: the record grid paints a declared option colour', () => {
  test(
    'ADMIN-DASHBOARD-TABLES-DATA-GRID-004: a select chip in the records grid carries the colour its option declares, as a fill, and an option declaring none stays uncoloured',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an admin, a deal that was won (a green option) and one that was
      // lost (an option declaring no colour)
      await startServerWithSchema(optionColourApp, { adminBootstrap: ADMIN })
      await executeQuery([
        "INSERT INTO deals (title, stage) VALUES ('Harbour relaunch', 'Won')",
        "INSERT INTO deals (title, stage) VALUES ('Fleet renewal', 'Lost')",
      ])
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the deals records
      await page.goto('/_admin/records/deals')
      const won = items(recordTable(page)).filter({ hasText: 'Harbour relaunch' })
      const lost = items(recordTable(page)).filter({ hasText: 'Fleet renewal' })
      // Each deal is an item, its stage on its second line: the item is read
      // whole, since the title paints no fill of its own
      const wonStage = won
      const lostStage = lost
      await expect(wonStage).toContainText('Won')
      await expect(lostStage).toContainText('Lost')

      // THEN: the Won chip paints the declared green, as a fill or a dot
      await expect.poll(() => paintedFills(wonStage)).toContain(WON_RGB)

      // AND: never as the text — the hue is a fill, never ink
      expect(await paintedInks(wonStage)).not.toContain(WON_RGB)

      // AND: the Lost chip, declaring no colour, paints no green
      expect(await paintedFills(lostStage)).not.toContain(WON_RGB)
    }
  )
})

// ============================================================================
// US-ADMIN-CONSOLE-DASHBOARD-TABLES-DATA — a multi-valued link names its
// records (ADMIN-DASHBOARD-TABLES-DATA-GRID-005)
//
// A many-to-one link column prints the linked record's display value. A contact linked
// to TWO companies through a many-to-many field names them too, as the app's own grids
// do, never their row ids.
// ============================================================================

/** Companies and contacts, a contact linking any number of companies. */
const multiLinkApp = {
  name: 'admin-dashboard-tables-data-multi-link-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'companies',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
    },
    {
      id: 2,
      name: 'contacts',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        {
          id: 2,
          name: 'company',
          type: 'relationship',
          relatedTable: 'companies',
          relationType: 'many-to-many',
        },
      ],
    },
  ],
} as const

/** Two companies and a contact linked to both, written through the records API. */
const seedMultiLinkedContact = async (page: Page): Promise<void> => {
  const ids: string[] = []
  for (const name of ['Northwind Traders', 'Contoso Logistics']) {
    const company = await page.request.post('/api/tables/companies/records', {
      data: { fields: { name } },
    })
    expect(company.status()).toBe(201)
    ids.push(String((await company.json()).id))
  }
  const contact = await page.request.post('/api/tables/contacts/records', {
    data: { fields: { name: 'Ines Duval', company: ids } },
  })
  expect(contact.status()).toBe(201)
}

/** The contact's company cell, once the grid has drawn the contact. */
const multiLinkCell = async (page: Page): Promise<Locator> => {
  await page.goto('/_admin/records/contacts')
  const row = items(recordTable(page)).filter({ hasText: 'Ines Duval' })
  await expect(row).toBeVisible()
  // The company is the item's second field, drawn on its second line
  return row
}

test.describe('US-ADMIN-CONSOLE-DASHBOARD-TABLES-DATA: a multi-valued link names its records', () => {
  test(
    'ADMIN-DASHBOARD-TABLES-DATA-GRID-005: a many-to-many link cell names each linked record by its display value, never by its row id',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin, two companies, and a contact linked to both
      await startServerWithSchema(multiLinkApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedMultiLinkedContact(page)

      // WHEN: the admin opens the contacts records
      const cell = await multiLinkCell(page)

      // THEN: the company cell names both companies
      await expect(cell).toContainText('Northwind Traders')
      await expect(cell).toContainText('Contoso Logistics')

      // AND: no bare row id stands in for a company
      await expect(cell).not.toHaveText(/^\s*\d+(\s*[ ,]\s*\d+)*\s*$/)
    }
  )
})

// ============================================================================
// US-ADMIN-CONSOLE-DASHBOARD-TABLES-DATA — the console reads the operator app's
// region (ADMIN-DASHBOARD-TABLES-DATA-LOCALE-001)
//
// A host app that declares English as `en-GB` prints a sent date as « 14 Oct 2026 » on
// its own pages, and the console prints it the same way. The console declares `en` as
// `en-US` for itself; for a language code the operator's app ALSO declares, it adopts
// that app's locale in its `<html lang>`, which every number, currency and date
// formatter in the page reads; a language the app does not declare keeps the console's
// own. ============================================================================

const quotesTable = {
  name: 'quotes',
  labelPlural: 'Quotes',
  fields: [
    { name: 'reference', type: 'single-line-text' as const },
    { name: 'sent_on', type: 'date' as const },
  ],
}

/** A host that writes English the British way. */
const britishHostApp = {
  name: 'admin-dashboard-tables-data-en-gb-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  languages: {
    default: 'en',
    supported: [{ code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const }],
  },
  tables: [quotesTable],
}

/** The same host, declaring no languages at all. */
const unregionedHostApp = {
  name: 'admin-dashboard-tables-data-no-languages-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [quotesTable],
}

const SENT_QUOTE = "INSERT INTO quotes (reference, sent_on) VALUES ('DV-2026-0131', '2026-10-14')"

/** The `lang` the server composed the document with. */
const servedLang = async (page: Page, path: string): Promise<string | undefined> => {
  const served = await page.request.get(path)
  expect(served.status()).toBe(200)
  return /<html[^>]*\slang="([^"]*)"/.exec(await served.text())?.[1]
}

test.describe('US-ADMIN-CONSOLE-DASHBOARD-TABLES-DATA: the console formats in the operator app region', () => {
  test(
    'ADMIN-DASHBOARD-TABLES-DATA-LOCALE-001: on a host that declares English as en-GB, the console is composed in en-GB and the Records grid writes a date day first, while a host declaring no region keeps the console en-US',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an admin of a host that writes English as en-GB, with one quote
      // sent on 14 October 2026
      await startServerWithSchema(britishHostApp, { adminBootstrap: ADMIN })
      await executeQuery([SENT_QUOTE])
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the console Records grid of the quotes is served
      // THEN: the document is composed in the host's region, not the console's own
      expect(await servedLang(page, '/_admin/records/quotes')).toBe('en-GB')

      // WHEN: the admin reads the grid
      await page.goto('/_admin/records/quotes')
      const row = items(recordTable(page)).filter({ hasText: 'DV-2026-0131' })
      await expect(row).toBeVisible()

      // THEN: the sent date reads day first, as the host's own pages write it
      await expect(row).toContainText('14 Oct 2026')
      await expect(row).not.toContainText('Oct 14, 2026')

      // GIVEN (control): the same data on a host declaring no languages
      await startServerWithSchema(unregionedHostApp, {
        adminBootstrap: ADMIN,
        freshDatabase: true,
      })
      await executeQuery([SENT_QUOTE])
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // THEN: the console keeps its own en-US, so the rule above is the host's
      // region and not a new console default
      expect(await servedLang(page, '/_admin/records/quotes')).toBe('en-US')
      await page.goto('/_admin/records/quotes')
      await expect(items(recordTable(page)).filter({ hasText: 'DV-2026-0131' })).toContainText(
        'Oct 14, 2026'
      )
    }
  )
})

// ============================================================================
// US-ADMIN-CONSOLE-DASHBOARD-TABLES-DATA — the records toolbar's import reads a
// header in any language the app declares (ADMIN-DASHBOARD-TABLES-DATA-TOOLBAR-004)
//
// An app's own `openImport` button matches a CSV header to a field's label in
// every language the app declares, whatever its case or its accents
// (APP-CSV-MAPPING-010 … -013, specs/pages/data-components/csv-import-export/
// columns-known-by-other-names.spec.ts). The console's Import CSV opens the same dialog over
// the same table, and must match the same headers: an operator reading the
// console in English receives the spreadsheet a French colleague exported, headed with the
// French labels, and the reverse.
//
// The app shape is the platform spec's bilingual quotes, copied rather than
// imported so neither file binds the other, with one change: its English labels
// share no word with a field's name. The dialog also matches a header to a
// field's NAME, word by word, so « Sent on » would find `sent_on` whatever
// reached the dialog — a header here can only find its field through a label.
// ============================================================================

/** A joinery's quotes, named in English for the database and labelled in English or French. */
const bilingualQuotesApp = {
  name: 'admin-dashboard-tables-data-bilingual-import-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
    ],
    translations: {
      en: {
        'quotes.number': 'Reference',
        'quotes.amount': 'Net total',
        'quotes.status': 'Stage',
        'quotes.sent': 'Date issued',
        'quotes.rep': 'Salesperson',
        'quotes.notes': 'Remarks',
      },
      fr: {
        'quotes.number': 'Numéro',
        'quotes.amount': 'Montant HT',
        'quotes.status': 'Statut',
        'quotes.sent': 'Date envoi',
        'quotes.rep': 'Commercial',
        'quotes.notes': 'Remarques',
      },
    },
  },
  tables: [
    {
      id: 1,
      name: 'quotes',
      fields: [
        { id: 1, name: 'number', type: 'single-line-text' as const, label: '$t:quotes.number' },
        {
          id: 2,
          name: 'amount_excl_tax',
          type: 'currency' as const,
          label: '$t:quotes.amount',
          currency: 'EUR',
        },
        {
          id: 3,
          name: 'status',
          type: 'single-select' as const,
          label: '$t:quotes.status',
          options: ['Draft', 'Sent', 'Signed', 'Declined', 'Expired'],
        },
        { id: 4, name: 'sent_on', type: 'date' as const, label: '$t:quotes.sent' },
        { id: 5, name: 'sales_rep', type: 'single-line-text' as const, label: '$t:quotes.rep' },
        { id: 6, name: 'notes', type: 'long-text' as const, label: '$t:quotes.notes' },
      ],
    },
  ],
}

/**
 * The same joinery, its Stage options labelled through `$t:` keys in English
 * and in French (ADMIN-DASHBOARD-TABLES-DATA-TOOLBAR-005). The stored values stay
 * `Signed`, `Sent`…; the English labels are not the values (`Signed off`,
 * `Sent to client`), so a cell spelling an English label finds its option only
 * through that label.
 */
const labelledStageQuotesApp = {
  ...bilingualQuotesApp,
  name: 'admin-dashboard-tables-data-labelled-stage-import-app',
  languages: {
    ...bilingualQuotesApp.languages,
    translations: {
      en: {
        ...bilingualQuotesApp.languages.translations.en,
        'quotes.stage.draft': 'Draft',
        'quotes.stage.sent': 'Sent to client',
        'quotes.stage.signed': 'Signed off',
        'quotes.stage.declined': 'Declined',
        'quotes.stage.expired': 'Expired',
      },
      fr: {
        ...bilingualQuotesApp.languages.translations.fr,
        'quotes.stage.draft': 'Brouillon',
        'quotes.stage.sent': 'Envoyé',
        'quotes.stage.signed': 'Signé',
        'quotes.stage.declined': 'Refusé',
        'quotes.stage.expired': 'Expiré',
      },
    },
  },
  tables: bilingualQuotesApp.tables.map((table) => ({
    ...table,
    fields: table.fields.map((field) =>
      field.name === 'status'
        ? {
            ...field,
            options: [
              { value: 'Draft', label: '$t:quotes.stage.draft' },
              { value: 'Sent', label: '$t:quotes.stage.sent' },
              { value: 'Signed', label: '$t:quotes.stage.signed' },
              { value: 'Declined', label: '$t:quotes.stage.declined' },
              { value: 'Expired', label: '$t:quotes.stage.expired' },
            ],
          }
        : field
    ),
  })),
}

/**
 * Open the console's import dialog on the quotes and drop `csv` into it, in
 * whichever language the console is read: the dialog's words come from the
 * engine's strings, English or French.
 */
async function dropQuotesIntoConsoleImport(page: Page, csv: string): Promise<Locator> {
  await page.goto('/_admin/records/quotes')
  await page
    .getByRole('toolbar', { name: /^(Record controls|Contrôles des enregistrements)$/ })
    .getByRole('button', { name: /^(More|Plus)$/ })
    .click()
  await page.getByRole('menuitem', { name: /^(Import a file|Importer un fichier)$/ }).click()
  const dialog = page.getByRole('dialog', { name: /^(Import CSV|Importer un CSV)$/ })
  const chooser = page.waitForEvent('filechooser')
  await dialog.getByText(/^(Browse file|Parcourir les fichiers)$/).click()
  await (
    await chooser
  ).setFiles({ name: 'devis-2025.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) })
  await dialog.getByRole('button', { name: /^(Next|Suivant)$/ }).click()
  return dialog
}

/** The field the dialog proposes for the CSV column whose first value is `firstValue`. */
const proposedField = (dialog: Locator, firstValue: string): Locator =>
  dialog
    .getByRole('table')
    .getByRole('row')
    .filter({ hasText: firstValue })
    .getByRole('combobox')
    .locator('option:checked')

/** The one stored quote, read in the database, each value as the field holds it. */
async function storedQuote(
  executeQuery: (sql: string) => Promise<{ rows: ReadonlyArray<Record<string, unknown>> }>
): Promise<string | undefined> {
  const { rows } = await executeQuery(
    'SELECT number, amount_excl_tax, status, CAST(sent_on AS TEXT) AS sent_on, sales_rep, notes FROM quotes'
  )
  const [quote] = rows
  return quote === undefined
    ? undefined
    : [
        quote.number,
        Number(quote.amount_excl_tax),
        quote.status,
        String(quote.sent_on).slice(0, 10),
        quote.sales_rep,
        quote.notes,
      ].join(' | ')
}

test.describe('US-ADMIN-CONSOLE-DASHBOARD-TABLES-DATA: the records import reads a header in any language the app declares', () => {
  test(
    'ADMIN-DASHBOARD-TABLES-DATA-TOOLBAR-004: the console import dialog proposes each field for a CSV header spelling its label in any language the app declares — French headers for an operator reading the console in English, English headers for one reading it in French — and imports the row into those fields',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an admin of a bilingual joinery, reading the console in English
      // (the console's default), and a spreadsheet kept in French whose headers
      // are the fields' French labels, none of which is a field's name
      await startServerWithSchema(bilingualQuotesApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin drops it into the quotes' Import CSV and reaches the columns
      const english = await dropQuotesIntoConsoleImport(
        page,
        'Numéro,Montant HT,Statut,Date envoi,Commercial,Remarques\n' +
          'DV-2025-0418,12480,Signed,2025-10-14,Camille Roux,Pose prévue en novembre'
      )

      // THEN: each French header is proposed its field, which the English
      // console names by its English label — none is left on Skip
      await expect(proposedField(english, 'DV-2025-0418')).toHaveText(/^Reference/)
      await expect(proposedField(english, '12480')).toHaveText(/^Net total/)
      await expect(proposedField(english, 'Signed')).toHaveText(/^Stage/)
      await expect(proposedField(english, '2025-10-14')).toHaveText(/^Date issued/)
      await expect(proposedField(english, 'Camille Roux')).toHaveText(/^Salesperson/)
      await expect(proposedField(english, 'Pose prévue en novembre')).toHaveText(/^Remarks/)

      // WHEN: the admin imports with the mapping the dialog proposed
      await english.getByRole('button', { name: 'Next' }).click()
      await english.getByRole('button', { name: /^Import/ }).click()

      // THEN: the quote is stored with each value in the field its French label names
      await expect
        .poll(() => storedQuote(executeQuery))
        .toBe('DV-2025-0418 | 12480 | Signed | 2025-10-14 | Camille Roux | Pose prévue en novembre')

      // GIVEN: the same joinery on a fresh database, its admin now reading the
      // console in French, and a spreadsheet headed with the English labels
      await startServerWithSchema(bilingualQuotesApp, {
        adminBootstrap: ADMIN,
        freshDatabase: true,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/records/quotes')
      await page
        .context()
        .addCookies([{ name: 'sovrium_language', value: 'fr', url: new URL(page.url()).origin }])

      // WHEN: the admin drops it into the quotes' import and reaches the columns
      const french = await dropQuotesIntoConsoleImport(
        page,
        'Reference,Net total,Stage,Date issued,Salesperson,Remarks\n' +
          'DV-2025-0419,3150,Draft,2025-11-03,Hugo Martin,Escalier chêne'
      )

      // THEN: each English header is proposed its field, which the French
      // console names by its French label — none is left on Ignorer
      await expect(proposedField(french, 'DV-2025-0419')).toHaveText(/^Numéro/)
      await expect(proposedField(french, '3150')).toHaveText(/^Montant HT/)
      await expect(proposedField(french, 'Draft')).toHaveText(/^Statut/)
      await expect(proposedField(french, '2025-11-03')).toHaveText(/^Date envoi/)
      await expect(proposedField(french, 'Hugo Martin')).toHaveText(/^Commercial/)
      await expect(proposedField(french, 'Escalier chêne')).toHaveText(/^Remarques/)

      // WHEN: the admin imports with the mapping the dialog proposed
      await french.getByRole('button', { name: 'Suivant' }).click()
      await french.getByRole('button', { name: /^Importer/ }).click()

      // THEN: the quote is stored with each value in the field its English label names
      await expect
        .poll(() => storedQuote(executeQuery))
        .toBe('DV-2025-0419 | 3150 | Draft | 2025-11-03 | Hugo Martin | Escalier chêne')
    }
  )

  test(
    'ADMIN-DASHBOARD-TABLES-DATA-TOOLBAR-005: the console import sets a CSV choice value to the option whose label it spells in any language the app declares, whatever its case or accents, and names the options in the language the console is read in',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an admin of the bilingual joinery whose Stage options are
      // labelled in English and in French, reading the console in English, and
      // a spreadsheet whose status column holds those labels — French as
      // written, French without accents in lower case, English in capitals —
      // beside one word no option is labelled
      await startServerWithSchema(labelledStageQuotesApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin drops it into the quotes' Import CSV and reaches the columns
      const english = await dropQuotesIntoConsoleImport(
        page,
        'Numéro,Statut\n' +
          'DV-2025-0418,Signé\n' +
          'DV-2025-0419,envoye\n' +
          'DV-2025-0420,SIGNED OFF\n' +
          'DV-2025-0421,En attente'
      )

      // THEN: each value spelling an option's label is already set to that option
      const values = english.getByRole('group', { name: /Stage/ })
      await expect(values.getByRole('combobox', { name: 'Signé', exact: true })).toHaveValue(
        'Signed'
      )
      await expect(values.getByRole('combobox', { name: 'envoye', exact: true })).toHaveValue(
        'Sent'
      )
      await expect(values.getByRole('combobox', { name: 'SIGNED OFF', exact: true })).toHaveValue(
        'Signed'
      )

      // AND (control): the word no option is labelled stays on Leave empty
      await expect(values.getByRole('combobox', { name: 'En attente', exact: true })).toHaveValue(
        ''
      )

      // WHEN: the admin imports with the values as the dialog proposed them
      await english.getByRole('button', { name: 'Next' }).click()
      await english.getByRole('button', { name: /^Import/ }).click()

      // THEN: each quote stores the option its label named, the unmatched one nothing
      await expect
        .poll(async () =>
          (await executeQuery('SELECT number, status FROM quotes ORDER BY number')).rows.map(
            (row) => `${String(row.number)} ${String(row.status ?? '—')}`
          )
        )
        .toEqual([
          'DV-2025-0418 Signed',
          'DV-2025-0419 Sent',
          'DV-2025-0420 Signed',
          'DV-2025-0421 —',
        ])

      // GIVEN: the same joinery on a fresh database, its admin now reading the
      // console in French
      await startServerWithSchema(labelledStageQuotesApp, {
        adminBootstrap: ADMIN,
        freshDatabase: true,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/records/quotes')
      await page
        .context()
        .addCookies([{ name: 'sovrium_language', value: 'fr', url: new URL(page.url()).origin }])

      // WHEN: the admin drops a status no option is labelled and reaches the columns
      const french = await dropQuotesIntoConsoleImport(
        page,
        'Reference,Stage\nDV-2025-0422,On hold'
      )

      // THEN: the value step names every option in French — never the English
      // label, the stored value or the translation key
      const choice = french
        .getByRole('group', { name: /Statut/ })
        .getByRole('combobox', { name: 'On hold', exact: true })
      await expect(choice.locator('option')).toHaveText([
        'Laisser vide',
        'Brouillon',
        'Envoyé',
        'Signé',
        'Refusé',
        'Expiré',
      ])
      await expect(french).not.toContainText('$t:')
      await expect(french).not.toContainText('Signed off')

      // WHEN: the admin picks Envoyé and imports
      await choice.selectOption({ label: 'Envoyé' })
      await french.getByRole('button', { name: 'Suivant' }).click()
      await french.getByRole('button', { name: /^Importer/ }).click()

      // THEN: the quote stores the option's value, not its French label
      await expect
        .poll(async () =>
          (await executeQuery('SELECT status FROM quotes')).rows.map((row) => row.status)
        )
        .toEqual(['Sent'])
    }
  )
})

// ============================================================================
// US-ADMIN-CONSOLE-DASHBOARD-TABLES-DATA — one grid load reads its records once
// (ADMIN-DASHBOARD-TABLES-DATA-FETCH-001, -002)
//
// A load of `/_admin/records/quotes` — a full page load OR an SPA navigation from the
// sidebar — sends `GET /api/tables/quotes/records?page=1&limit=25` once. The same rule
// holds on an app page whose grid subscribes to a channel a `filter-bar` publishes on
// (APP-PAGES-DATATABLE-COMPOSED-008): the filter bar is the publisher that re-keys the
// grid's query after hydration without changing its URL.
// ============================================================================

const fetchTwinApp = {
  name: 'admin-dashboard-tables-data-fetch-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'quotes',
      fields: [
        { name: 'reference', type: 'single-line-text' as const },
        { name: 'client', type: 'single-line-text' as const },
      ],
    },
    {
      name: 'clients',
      fields: [
        { name: 'company', type: 'single-line-text' as const },
        { name: 'city', type: 'single-line-text' as const },
      ],
    },
  ],
}

const FETCH_TWIN_ROWS = [
  "INSERT INTO quotes (reference, client) VALUES ('DV-2026-0207', 'Menuiserie Arnaud')",
  "INSERT INTO quotes (reference, client) VALUES ('DV-2026-0208', 'Atelier Brun')",
  "INSERT INTO clients (company, city) VALUES ('Menuiserie Arnaud', 'Nantes')",
  "INSERT INTO clients (company, city) VALUES ('Atelier Brun', 'Angers')",
]

/**
 * Record every browser GET of one table's records list, and whether each has
 * answered. `settled()` is what lets a count be read as final: a request still
 * in flight could be followed by its twin.
 */
const recordListRequests = (page: Page, table: string) => {
  const path = `/api/tables/${table}/records`
  const urls: string[] = []
  const inFlight = new Set<unknown>()
  const matches = (request: { url(): string; method(): string }): boolean =>
    request.method() === 'GET' && new URL(request.url()).pathname === path
  page.on('request', (request) => {
    if (!matches(request)) return
    const url = new URL(request.url())
    urls.push(`${url.pathname}${url.search}`)
    inFlight.add(request)
  })
  page.on('requestfinished', (request) => inFlight.delete(request))
  page.on('requestfailed', (request) => inFlight.delete(request))
  return { urls, settled: (): boolean => inFlight.size === 0 }
}

test.describe('US-ADMIN-CONSOLE-DASHBOARD-TABLES-DATA: one grid load reads its records once', () => {
  test(
    'ADMIN-DASHBOARD-TABLES-DATA-FETCH-001: a full load of a table grid sends exactly one records request',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an admin of a joinery whose quotes table holds two quotes
      await startServerWithSchema(fetchTwinApp, { adminBootstrap: ADMIN })
      await executeQuery(FETCH_TWIN_ROWS)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const quotes = recordListRequests(page, 'quotes')

      // WHEN: the admin opens the quotes grid with a full page load, and the
      // grid has painted and its request answered
      await page.goto('/_admin/records/quotes')
      await expect(gridRows(page).filter({ hasText: 'DV-2026-0207' })).toBeVisible()
      await waitForIslandReady(page, '[data-island="filter-bar"]')
      await expect.poll(quotes.settled).toBe(true)

      // THEN: the grid read its first page once, not once per hydration step
      expect(quotes.urls).toEqual(['/api/tables/quotes/records?page=1&limit=25'])
    }
  )

  test(
    'ADMIN-DASHBOARD-TABLES-DATA-FETCH-002: an SPA navigation to another table grid sends exactly one records request for it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: the admin reading the quotes grid, with the console SPA navigation up
      await startServerWithSchema(fetchTwinApp, { adminBootstrap: ADMIN })
      await executeQuery(FETCH_TWIN_ROWS)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/records/quotes')
      await expect(gridRows(page).filter({ hasText: 'DV-2026-0207' })).toBeVisible()
      await expect(page.locator('[data-island="admin-spa-nav"]')).toHaveAttribute(
        'data-island-ready',
        'true'
      )
      await page.evaluate(() => {
        ;(window as unknown as { __sameDocument?: boolean }).__sameDocument = true
      })
      const clients = recordListRequests(page, 'clients')

      // WHEN: the admin picks the clients table in the sidebar, and the swapped
      // grid has painted and gone quiet
      await page.getByTestId('admin-sidebar').getByTestId('data-nav-records-clients').click()
      await expect(page).toHaveURL('/_admin/records/clients')
      await expect(gridRows(page).filter({ hasText: 'Menuiserie Arnaud' })).toBeVisible()
      await waitForIslandReady(page, '[data-island="filter-bar"]')
      await expect.poll(clients.settled).toBe(true)

      // THEN: the navigation was a content swap, not a document load (the
      // control that makes this the SPA path) ...
      expect(
        await page.evaluate(
          () => (window as unknown as { __sameDocument?: boolean }).__sameDocument === true
        )
      ).toBe(true)
      // ... and the clients grid read its first page once
      expect(clients.urls).toEqual(['/api/tables/clients/records?page=1&limit=25'])
    }
  )

  test(
    'ADMIN-DASHBOARD-TABLES-DATA-FETCH-003: a grid whose table declares a default view reads its first page once, through that view, and a search reads once more',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an admin of a joinery whose quotes table declares "Open quotes"
      // as its default view, over two open quotes and one signed
      await startServerWithSchema(defaultViewApp, { adminBootstrap: ADMIN })
      await executeQuery(DEFAULT_VIEW_ROWS)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const reads = recordReads(page, 'quotes')

      // WHEN: the admin opens the quotes grid with a full page load, and the
      // grid has painted and gone quiet
      await page.goto('/_admin/records/quotes')
      await expect(gridRows(page).filter({ hasText: 'DV-2026-0207' })).toBeVisible()
      await waitForIslandReady(page, '[data-island="filter-bar"]')
      await expect.poll(reads.settled).toBe(true)

      // THEN: the default view applied (the signed quote is not drawn) ...
      await expect(gridRows(page).filter({ hasText: 'DV-2026-0199' })).toHaveCount(0)
      // ... and the grid read its first page once, through the view, with no
      // table-wide read before the view list answered
      expect(reads.urls).toEqual(['/api/tables/quotes/views/open_quotes/records?page=1&limit=25'])

      // WHEN: the admin searches the grid for one client
      await page.getByRole('searchbox').fill('Arnaud')
      await expect(gridRows(page).filter({ hasText: 'DV-2026-0208' })).toHaveCount(0)
      await expect(gridRows(page).filter({ hasText: 'DV-2026-0207' })).toBeVisible()
      await expect.poll(reads.settled).toBe(true)

      // THEN: the search cost exactly one more read, still through the view
      expect(reads.urls).toHaveLength(2)
      expect(new URL(reads.urls[1] ?? '', 'http://grid.local').pathname).toBe(
        '/api/tables/quotes/views/open_quotes/records'
      )
    }
  )
})

// A quotes table whose author marked one view as the default, so the grid opens on it.
const defaultViewApp = {
  name: 'admin-dashboard-tables-data-default-view-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'quotes',
      fields: [
        { name: 'reference', type: 'single-line-text' as const },
        { name: 'client', type: 'single-line-text' as const },
        { name: 'status', type: 'single-line-text' as const },
      ],
      views: [
        {
          id: 'open_quotes',
          name: 'Open quotes',
          isDefault: true,
          filters: { and: [{ field: 'status', operator: 'equals' as const, value: 'Open' }] },
        },
      ],
    },
  ],
}

const DEFAULT_VIEW_ROWS = [
  "INSERT INTO quotes (reference, client, status) VALUES ('DV-2026-0207', 'Menuiserie Arnaud', 'Open')",
  "INSERT INTO quotes (reference, client, status) VALUES ('DV-2026-0208', 'Atelier Brun', 'Open')",
  "INSERT INTO quotes (reference, client, status) VALUES ('DV-2026-0199', 'Charpente Leroy', 'Signed')",
]

/**
 * The regression's one boot for the three FETCH criteria: the twin tables, plus
 * the default-view table under another name, so the quotes grid stays a table
 * that declares no view.
 */
const fetchTwinWithDefaultViewApp = {
  ...fetchTwinApp,
  tables: [
    ...fetchTwinApp.tables,
    ...defaultViewApp.tables.map((table) => ({ ...table, name: 'estimates' })),
  ],
}

const DEFAULT_VIEW_ESTIMATE_ROWS = DEFAULT_VIEW_ROWS.map((row) =>
  row.replace('INSERT INTO quotes', 'INSERT INTO estimates')
)

/**
 * Record every browser GET that reads one table's rows — the table-wide list
 * AND any of its views' records routes — so a stray read through the other
 * route is counted too. `settled()` reads the count as final.
 */
const recordReads = (page: Page, table: string) => {
  const tablePath = `/api/tables/${table}/records`
  const viewPath = new RegExp(`^/api/tables/${table}/views/[^/]+/records$`)
  const urls: string[] = []
  const inFlight = new Set<unknown>()
  const matches = (request: { url(): string; method(): string }): boolean => {
    if (request.method() !== 'GET') return false
    const { pathname } = new URL(request.url())
    return pathname === tablePath || viewPath.test(pathname)
  }
  page.on('request', (request) => {
    if (!matches(request)) return
    const url = new URL(request.url())
    urls.push(`${url.pathname}${url.search}`)
    inFlight.add(request)
  })
  page.on('requestfinished', (request) => inFlight.delete(request))
  page.on('requestfailed', (request) => inFlight.delete(request))
  return { urls, settled: (): boolean => inFlight.size === 0 }
}
