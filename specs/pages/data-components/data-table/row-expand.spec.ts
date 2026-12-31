/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { APIRequestContext, Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the table's **first-class row expand** (`rowExpand`).
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-table.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-TABLE-ROW-EXPAND
 *
 * ## What the key says
 *
 * Opening a row's full record is the most ordinary thing a grid does. `rowExpand` makes it a
 * property of the grid, where the hand-wired form takes three declarations and two components:
 * `onRowClick: { action: 'openSheet', component: <id> }`, a sibling record-bound `drawer` repeating
 * the same `dataSource.table`, and a matching id to keep the two in step.
 *
 * ## What an expand with no field list shows
 *
 * **Every declared field of the bound table, in declared order**, resolved by the
 * same `resolveRecordDrawerFields` the standalone drawer uses, which carries each
 * field's `label` and `description` through.
 *
 * Deliberately NOT the grid's `columns[]`: the reason to expand a row is to see what the row cannot
 * show, so `-001` seeds a `notes` field that is not a column and requires it in the panel. A
 * columns-derived expand would add nothing on a grid that shows everything, and would silently hide
 * a field nobody asked to hide.
 *
 * The drawer island's own fallback is an EMPTY field list (`EMPTY_FIELDS` in
 * `record-drawer-island.tsx`), which would render a panel that fetches the record and then shows
 * nothing but a Save button. Only a binding with no field schema — a system read endpoint — could
 * reach it, and `rowExpand` REFUSES that binding at validation; that refusal has no rendered
 * surface, so it is pinned by unit tests (`…/data-table/schema.test.ts`).
 *
 * ## Composition: discriminate by TARGET, never by timing
 *
 * A row carries several plausible click meanings at once — inline edit, select, collapse a group,
 * expand the record. The rule is that the TARGET decides: a click landing in an editable cell
 * belongs to the cell (`stopPropagation` in `data-row.tsx`), a click on the selection checkbox
 * belongs to the checkbox, and a click on a group header belongs to the group's collapse toggle.
 * Timing does not (swallowing the first click to wait for a second would tax every row click).
 * `-003` and `-004` pin that expand joins this scheme rather than overriding it.
 *
 * `-003` uses ONE-level grouping. The rule being pinned is target-based and therefore
 * depth-independent by construction: a group header is not a data row at any level.
 *
 * ## Keyboard
 *
 * A row carrying an action is already focusable and answers Enter, guarded by
 * `e.target !== e.currentTarget` so an Enter pressed inside a cell editor does not
 * also fire the row. `-005` requires expand to reuse that route and to add NO new
 * visible affordance — an expand button per row is exactly the clutter the target
 * rule exists to avoid.
 *
 * `-006` is the control for the hand-wired form, which keeps working beside the shorthand.
 *
 * Single-dialect (postgres default): the panel reads one record over portable types.
 */

// ---------------------------------------------------------------------------
// Fixture
// ---------------------------------------------------------------------------

const DEAL_FIELDS = [
  { name: 'name', type: 'single-line-text' },
  { name: 'stage', type: 'single-select', options: ['Prospect', 'Won'] },
  { name: 'amount', type: 'integer' },
  // Declared on the table, deliberately NOT a column: the field the row cannot
  // show, and therefore the one that proves the panel describes the RECORD.
  { name: 'notes', type: 'long-text' },
  { name: 'owner', type: 'single-line-text' },
] as const

/** The three columns the grid shows. `notes` and `owner` are absent on purpose. */
const DEAL_COLUMNS = [
  { field: 'name', label: 'Name' },
  { field: 'stage', label: 'Stage' },
  { field: 'amount', label: 'Amount' },
] as const

const PAGE_META = { lang: 'en-US', title: 'Deals', description: 'Deal pipeline' } as const

/**
 * Re-seeding inside one test appends rather than replaces: a second `startServerWithSchema` on the
 * same app leaves the table in place, so the rows from the first seed are still there and every
 * record exists twice. The regression re-boots three times, so it clears first — each of its steps
 * means to describe exactly these three deals.
 */
const RESEED = ['DELETE FROM deals'] as const

const DEAL_ROWS = [
  `INSERT INTO deals (name, stage, amount, notes, owner) VALUES
     ('Alpha', 'Prospect', 10, 'Needs a security review before signature.', 'ana'),
     ('Bravo', 'Prospect', 20, 'Waiting on procurement.', 'bo'),
     ('Charlie', 'Won', 30, 'Signed at the Berlin office.', 'ana')`,
]

/** `rowExpand: true` — the whole declaration. */
const derivedExpandApp = {
  name: 'data-table-row-expand-app',
  tables: [
    {
      name: 'deals',
      fields: DEAL_FIELDS,
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'deals',
      name: 'deals',
      path: '/deals',
      meta: PAGE_META,
      components: [
        {
          type: 'table',
          dataSource: { table: 'deals', sort: [{ field: 'name', direction: 'asc' }] },
          columns: DEAL_COLUMNS,
          rowExpand: true,
        },
      ],
    },
  ],
} as const

/** A narrowed, read-only, renamed panel. */
const narrowedExpandApp = {
  name: 'data-table-row-expand-app',
  tables: [
    {
      name: 'deals',
      fields: DEAL_FIELDS,
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'deals',
      name: 'deals',
      path: '/deals',
      meta: PAGE_META,
      components: [
        {
          type: 'table',
          dataSource: { table: 'deals', sort: [{ field: 'name', direction: 'asc' }] },
          columns: DEAL_COLUMNS,
          rowExpand: { fields: ['notes', 'name'], canEdit: false, title: 'Deal detail' },
        },
      ],
    },
  ],
} as const

/** Grouped one level deep. */
const groupedExpandApp = {
  name: 'data-table-row-expand-app',
  tables: [
    {
      name: 'deals',
      fields: DEAL_FIELDS,
      views: [
        {
          id: 'deals_by_stage',
          name: 'deals_by_stage',
          groupBy: { field: 'stage', direction: 'asc' },
          sorts: [{ field: 'name', direction: 'asc' }],
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'deals',
      name: 'deals',
      path: '/deals',
      meta: PAGE_META,
      components: [
        {
          type: 'table',
          dataSource: { table: 'deals', view: 'deals_by_stage' },
          columns: DEAL_COLUMNS,
          rowExpand: true,
        },
      ],
    },
  ],
} as const

/** Expand alongside inline editing and multi-select — three meanings, one row. */
const editableSelectableExpandApp = {
  name: 'data-table-row-expand-app',
  tables: [
    {
      name: 'deals',
      fields: DEAL_FIELDS,
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'deals',
      name: 'deals',
      path: '/deals',
      meta: PAGE_META,
      components: [
        {
          type: 'table',
          dataSource: { table: 'deals', sort: [{ field: 'name', direction: 'asc' }] },
          columns: [
            { field: 'name', label: 'Name', editable: true },
            { field: 'stage', label: 'Stage' },
            { field: 'amount', label: 'Amount' },
          ],
          selection: { mode: 'multiple', showCheckboxes: true },
          rowExpand: true,
        },
      ],
    },
  ],
} as const

/**
 * The hand-wired form: a row-click action naming a sibling record-bound `drawer` that repeats the
 * table binding.
 */
const handWiredApp = {
  name: 'data-table-row-expand-app',
  tables: [
    {
      name: 'deals',
      fields: DEAL_FIELDS,
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'deals',
      name: 'deals',
      path: '/deals',
      meta: PAGE_META,
      components: [
        {
          type: 'table',
          dataSource: { table: 'deals', sort: [{ field: 'name', direction: 'asc' }] },
          columns: DEAL_COLUMNS,
          onRowClick: { action: 'openSheet', component: 'deal-detail' },
        },
        {
          type: 'sheet',
          id: 'deal-detail',
          dataSource: { table: 'deals' },
          recordFields: [
            { name: 'name', type: 'single-line-text' },
            { name: 'notes', type: 'long-text' },
          ],
        },
      ],
    },
  ],
} as const

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** The expanded record panel, however it is titled. */
const panel = (page: Page): Locator => page.getByRole('dialog')

/** A grid row by the value in its first column. */
const row = (page: Page, name: string): Locator => page.getByRole('row').filter({ hasText: name })

/** A cell of a row, addressed by the field it renders. */
const cell = (page: Page, name: string, field: string): Locator =>
  row(page, name).locator(`[data-field="${field}"]`)

/**
 * A row handle that survives an OPEN inline editor.
 *
 * `row()` addresses a row by the text it displays, and opening an editor is
 * exactly what removes that text: the cell swaps its rendered value for an
 * `<input>` whose VALUE is the old text, and a value is not text content. So a
 * row read WHILE one of its cells is being edited has to be held by its stable
 * id instead — which `-004` and the regression both do.
 */
const stableRow = async (page: Page, name: string): Promise<Locator> => {
  const id = await row(page, name).getAttribute('data-row-id')
  return page.locator(`tr[data-row-id="${id}"]`)
}

/**
 * Open a row's expand by clicking a cell that owns no meaning of its own.
 *
 * Deliberately NOT the first cell: on a selectable grid that cell holds the
 * checkbox, and clicking it would test the checkbox rather than the row.
 */
const expandRow = async (page: Page, name: string): Promise<Locator> => {
  await cell(page, name, 'stage').click()
  await expect(panel(page)).toBeVisible()
  return panel(page)
}

const gridReady = async (page: Page): Promise<void> => {
  await page.goto('/deals')
  // The island's `<table>`, looked up by the island marker rather than by
  // role: this grid declares an editable column, so it announces itself as an
  // ARIA `grid`, and a `<table role="grid">` no longer answers to `table`.
  await expect(page.locator('[data-island="table"] table')).toBeVisible()
  await expect(row(page, 'Charlie')).toBeVisible()
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-ROW-EXPAND: row expand', () => {
  test(
    'APP-PAGES-DATATABLE-ROWEXPAND-001: rowExpand true opens the record with one control per declared field, including fields the grid does not show',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a grid whose entire expand declaration is `rowExpand: true`, and
      // whose columns show three of the table's five fields
      await startServerWithSchema(derivedExpandApp)
      await executeQuery(DEAL_ROWS)
      await gridReady(page)

      // THEN: no sibling drawer component was declared, so nothing but the grid
      // key can be producing the panel below.
      await expect(page.getByRole('columnheader', { name: 'Notes' })).toHaveCount(0)

      // WHEN: a row is clicked
      const expanded = await expandRow(page, 'Alpha')

      // THEN: the panel shows the clicked record — not a neighbour's
      await expect(expanded.getByLabel('name')).toHaveValue('Alpha')
      await expect(expanded.getByLabel('amount')).toHaveValue('10')

      // AND: it shows the fields the ROW cannot. `notes` and `owner` are declared
      // on the table and absent from `columns[]`; an expand derived from the
      // columns would show three controls and miss exactly the field a reader
      // opened the row to read.
      await expect(expanded.getByLabel('notes')).toHaveValue(
        'Needs a security review before signature.'
      )
      await expect(expanded.getByLabel('owner')).toHaveValue('ana')

      // AND: the panel is not the empty shell the drawer island falls back to when it receives no
      // field list. Five declared fields, five controls.
      await expect(expanded.locator('input, textarea, select')).toHaveCount(5)

      // AND: a second row opens its own record, so the panel is bound to the row
      // rather than to the first one that happened to be clicked.
      await page.keyboard.press('Escape')
      await expect(panel(page)).toBeHidden()
      const other = await expandRow(page, 'Charlie')
      await expect(other.getByLabel('name')).toHaveValue('Charlie')
      await expect(other.getByLabel('notes')).toHaveValue('Signed at the Berlin office.')
    }
  )

  test(
    'APP-PAGES-DATATABLE-ROWEXPAND-002: an explicit field list narrows the panel, in the order it declares, and canEdit false removes the save affordance',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a panel narrowed to two fields, in an order that is neither the
      // table's nor the grid's, read-only, and renamed
      await startServerWithSchema(narrowedExpandApp)
      await executeQuery(DEAL_ROWS)
      await gridReady(page)

      // WHEN: a row is expanded
      await cell(page, 'Alpha', 'stage').click()
      const expanded = page.getByRole('dialog', { name: 'Deal detail' })
      await expect(expanded).toBeVisible()

      // THEN: only the declared fields are present. `stage` and `amount` are
      // columns of this grid, so their absence proves the list narrows the panel
      // rather than the columns widening it.
      await expect(expanded.locator('[data-field="notes"]')).toHaveCount(1)
      await expect(expanded.locator('[data-field="name"]')).toHaveCount(1)
      await expect(expanded.locator('[data-field="stage"]')).toHaveCount(0)
      await expect(expanded.locator('[data-field="amount"]')).toHaveCount(0)

      // AND: in the order the list declares — `notes` before `name`, which is
      // the reverse of the table's declaration order, so a panel that ignored
      // the order and re-derived from the table would be caught.
      const order = await expanded
        .locator('[data-field]')
        .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-field')))
      expect(order).toEqual(['notes', 'name'])

      // AND: `canEdit: false` renders values rather than inputs, with no save
      await expect(expanded.locator('input, textarea, select')).toHaveCount(0)
      await expect(expanded.getByRole('button', { name: /save|enregistrer/i })).toHaveCount(0)
      await expect(expanded).toContainText('Needs a security review before signature.')
    }
  )

  test(
    'APP-PAGES-DATATABLE-ROWEXPAND-003: on a grouped grid a data row expands and a group header collapses its group instead',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a grouped grid that also expands. A group header is a `<tr>` in
      // the same `<tbody>` as the data rows, so an expand bound to every row in
      // the body would open a record when a reader collapses a group.
      await startServerWithSchema(groupedExpandApp)
      await executeQuery(DEAL_ROWS)
      await gridReady(page)
      const header = page.locator('[data-group-header][data-group="Prospect"]')
      await expect(header.locator('button[aria-expanded]')).toHaveAttribute('aria-expanded', 'true')

      // WHEN: the reader clicks the GROUP HEADER
      await header.locator('td').first().click()

      // THEN: the group collapses and NO record is expanded. The header owns this
      // click; it names a group, not a record, so there is no record to open.
      await expect(header.locator('button[aria-expanded]')).toHaveAttribute(
        'aria-expanded',
        'false'
      )
      await expect(panel(page)).toHaveCount(0)

      // WHEN: the reader reopens the group and clicks a data row inside it
      await header.locator('td').first().click()
      await expect(header.locator('button[aria-expanded]')).toHaveAttribute('aria-expanded', 'true')
      const expanded = await expandRow(page, 'Bravo')

      // THEN: that row's record opens — grouping changes where a row sits, not
      // what clicking it means.
      await expect(expanded.getByLabel('name')).toHaveValue('Bravo')
      await expect(expanded.getByLabel('notes')).toHaveValue('Waiting on procurement.')

      // AND: the group is still open behind the panel, so expanding a row did not
      // also toggle the group it belongs to.
      await expect(header.locator('button[aria-expanded]')).toHaveAttribute('aria-expanded', 'true')
    }
  )

  test(
    'APP-PAGES-DATATABLE-ROWEXPAND-004: an editable cell and the selection checkbox keep their own clicks, and a plain cell expands',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: one row carrying three meanings at once — an editable `name` cell,
      // a selection checkbox, and an expand
      await startServerWithSchema(editableSelectableExpandApp)
      await executeQuery(DEAL_ROWS)
      await gridReady(page)

      // WHEN: the reader double-clicks the EDITABLE cell
      const alpha = await stableRow(page, 'Alpha')
      await cell(page, 'Alpha', 'name').dblclick()

      // THEN: the cell's editor opens and no record is expanded. The click
      // belongs to the cell, which stops it — the target decides, not the timing.
      //
      // Scoped to the edited CELL rather than counted across the row: this grid
      // shows selection checkboxes, so its row holds an `<input>` before any
      // editor exists, and a row-wide count would be satisfied by the checkbox
      // alone — the one control this assertion is not about.
      await expect(alpha.locator('[data-field="name"] input')).toHaveCount(1)
      await expect(panel(page)).toHaveCount(0)
      await page.keyboard.press('Escape')

      // WHEN: the reader clicks the selection CHECKBOX
      await row(page, 'Alpha').getByRole('checkbox').first().click()

      // THEN: the row is selected and no record is expanded. Selecting several
      // rows in order to act on them must not open a panel per click.
      await expect(row(page, 'Alpha').getByRole('checkbox').first()).toBeChecked()
      await expect(panel(page)).toHaveCount(0)

      // WHEN: the reader clicks a cell that owns no meaning of its own
      const expanded = await expandRow(page, 'Alpha')

      // THEN: the record expands. This is the assertion that keeps the two above
      // from being satisfied by an expand that never works at all.
      await expect(expanded.getByLabel('notes')).toHaveValue(
        'Needs a security review before signature.'
      )

      // AND: the selection made earlier survived — expanding a row is a read
      // gesture and must not clear a selection the reader is building.
      await page.keyboard.press('Escape')
      await expect(panel(page)).toBeHidden()
      await expect(row(page, 'Alpha').getByRole('checkbox').first()).toBeChecked()
    }
  )

  test(
    'APP-PAGES-DATATABLE-ROWEXPAND-005: a row is reachable by keyboard and Enter expands it, without adding a visible affordance',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a grid that expands rows
      await startServerWithSchema(derivedExpandApp)
      await executeQuery(DEAL_ROWS)
      await gridReady(page)

      // THEN: no per-row expand button was added. An affordance per row is the
      // clutter the target-based rule exists to avoid, and the row itself is
      // already the control — so the keyboard route must reuse it.
      const buttonsBefore = await page.getByRole('button').count()
      await expect(row(page, 'Alpha').getByRole('button')).toHaveCount(0)

      // WHEN: the row is focused and Enter pressed
      await row(page, 'Alpha').focus()
      await expect(row(page, 'Alpha')).toBeFocused()
      await page.keyboard.press('Enter')

      // THEN: the record expands — the same outcome the mouse produces
      const expanded = panel(page)
      await expect(expanded).toBeVisible()
      await expect(expanded.getByLabel('name')).toHaveValue('Alpha')

      // AND: closing it leaves the grid as it was, with no affordance added
      await page.keyboard.press('Escape')
      await expect(panel(page)).toBeHidden()
      await expect(page.getByRole('button')).toHaveCount(buttonsBefore)
    }
  )

  /**
   * The control for the hand-wired form.
   *
   * A grid can open a record through `onRowClick: openSheet` plus a sibling record-bound `drawer`.
   * `rowExpand` is a shorthand for that wiring, not a replacement for the component: the hand-wired
   * form can bind a DIFFERENT table from the grid's, bind a system detail endpoint, be shared by
   * two grids, and carry footer actions.
   *
   * It therefore asserts only the hand-wired path and never mentions `rowExpand`. Declaring BOTH
   * keys is refused at validation, pinned in the schema unit tests.
   */
  test(
    'APP-PAGES-DATATABLE-ROWEXPAND-006: the hand-wired onRowClick plus sibling record-bound drawer keeps working unchanged',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the hand-wired form, in three declarations
      await startServerWithSchema(handWiredApp)
      await executeQuery(DEAL_ROWS)
      await gridReady(page)

      // WHEN: a row is clicked
      await cell(page, 'Alpha', 'stage').click()

      // THEN: the sibling drawer opens on that record, showing the fields IT
      // declares — including `notes`, which the grid does not display
      const expanded = panel(page)
      await expect(expanded).toBeVisible()
      await expect(expanded.getByLabel('name')).toHaveValue('Alpha')
      await expect(expanded.getByLabel('notes')).toHaveValue(
        'Needs a security review before signature.'
      )

      // AND: the drawer's own list governs — it declares two of the five fields,
      // so a grid-side derivation leaking into the hand-wired path would be caught
      await expect(expanded.locator('[data-field="amount"]')).toHaveCount(0)

      // AND: it closes and reopens on another record
      await page.keyboard.press('Escape')
      await expect(panel(page)).toBeHidden()
      await cell(page, 'Charlie', 'stage').click()
      await expect(panel(page).getByLabel('name')).toHaveValue('Charlie')
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one pass over an expanding grid.
  // ==========================================================================
  test(
    'APP-PAGES-DATATABLE-ROWEXPAND-REGRESSION: a grid expands rows into their record while grouping, editing, selection and the keyboard keep their own gestures',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedUser,
      signIn,
    }) => {
      await startServerWithSchema(editableSelectableExpandApp)
      await executeQuery(DEAL_ROWS)
      await gridReady(page)

      await test.step('APP-PAGES-DATATABLE-ROWEXPAND-001: the panel shows every declared field, including one the grid omits', async () => {
        const expanded = await expandRow(page, 'Alpha')
        await expect(expanded.getByLabel('name')).toHaveValue('Alpha')
        await expect(expanded.getByLabel('notes')).toHaveValue(
          'Needs a security review before signature.'
        )
        await expect(expanded.locator('input, textarea, select')).toHaveCount(5)
        await page.keyboard.press('Escape')
        await expect(panel(page)).toBeHidden()
      })

      await test.step('APP-PAGES-DATATABLE-ROWEXPAND-004: an editable cell and the checkbox keep their own clicks', async () => {
        const alpha = await stableRow(page, 'Alpha')
        await cell(page, 'Alpha', 'name').dblclick()
        await expect(alpha.locator('[data-field="name"] input')).toHaveCount(1)
        await expect(panel(page)).toHaveCount(0)
        await page.keyboard.press('Escape')
        await row(page, 'Alpha').getByRole('checkbox').first().click()
        await expect(row(page, 'Alpha').getByRole('checkbox').first()).toBeChecked()
        await expect(panel(page)).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATATABLE-ROWEXPAND-005: Enter expands the focused row, adding no affordance', async () => {
        await expect(row(page, 'Bravo').getByRole('button')).toHaveCount(0)
        await row(page, 'Bravo').focus()
        await page.keyboard.press('Enter')
        await expect(panel(page)).toBeVisible()
        await expect(panel(page).getByLabel('name')).toHaveValue('Bravo')
        await page.keyboard.press('Escape')
        await expect(panel(page)).toBeHidden()
        // The selection built in the previous step survived the expand.
        await expect(row(page, 'Alpha').getByRole('checkbox').first()).toBeChecked()
      })

      await test.step('APP-PAGES-DATATABLE-ROWEXPAND-002: a narrowed read-only panel shows its own fields in its own order', async () => {
        await startServerWithSchema(narrowedExpandApp)
        await executeQuery([...RESEED, ...DEAL_ROWS])
        await gridReady(page)
        await cell(page, 'Alpha', 'stage').click()
        const expanded = page.getByRole('dialog', { name: 'Deal detail' })
        await expect(expanded).toBeVisible()
        const order = await expanded
          .locator('[data-field]')
          .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-field')))
        expect(order).toEqual(['notes', 'name'])
        await expect(expanded.locator('input, textarea, select')).toHaveCount(0)
        await page.keyboard.press('Escape')
      })

      await test.step('APP-PAGES-DATATABLE-ROWEXPAND-003: a group header collapses its group rather than expanding a record', async () => {
        await startServerWithSchema(groupedExpandApp)
        await executeQuery([...RESEED, ...DEAL_ROWS])
        await gridReady(page)
        const header = page.locator('[data-group-header][data-group="Prospect"]')
        await header.locator('td').first().click()
        await expect(header.locator('button[aria-expanded]')).toHaveAttribute(
          'aria-expanded',
          'false'
        )
        await expect(panel(page)).toHaveCount(0)
        await header.locator('td').first().click()
        const expanded = await expandRow(page, 'Bravo')
        await expect(expanded.getByLabel('name')).toHaveValue('Bravo')
        await page.keyboard.press('Escape')
      })

      await test.step('APP-PAGES-DATATABLE-ROWEXPAND-006: the hand-wired form still opens its own drawer', async () => {
        await startServerWithSchema(handWiredApp)
        await executeQuery([...RESEED, ...DEAL_ROWS])
        await gridReady(page)
        await cell(page, 'Alpha', 'stage').click()
        await expect(panel(page).getByLabel('notes')).toHaveValue(
          'Needs a security review before signature.'
        )
        await expect(panel(page).locator('[data-field="amount"]')).toHaveCount(0)
      })

      {
        await test.step('APP-PAGES-DATATABLE-ROWEXPAND-REGRESSION-2: an expand shows a member only what she may read and edits only what she may write', async () => {
          await startServerWithSchema(permissionedExpandApp, { freshDatabase: true })
          await executeQuery(
            "INSERT INTO deals (name, stage, cost_centre, margin_pct) VALUES ('Alpha', 'Won', 'FIN-204', 37)"
          )
          await createAuthenticatedMember({ email: 'omar@pipeline.example' })
        })

        await test.step('APP-PAGES-DATATABLE-ROWEXPAND-007: an expand names only the fields its reader may read and offers controls only for those she may write', async () => {
          expect(await (await page.request.get('/deals')).text()).not.toContain('margin_pct')
          await page.goto('/deals')
          const drawer = await expandRow(page, 'Alpha')
          await expect.poll(() => showsCostCentre(drawer)).toBe(true)
          await expect(
            drawer.locator('[name="cost_centre"]:not([disabled]):not([readonly])')
          ).toHaveCount(0)
          await expect(drawer.locator('[name="margin_pct"]')).toHaveCount(0)
        })
      }

      await test.step('APP-PAGES-DATATABLE-ROWEXPAND-REGRESSION-3 + APP-PAGES-DATATABLE-ROWEXPAND-008: a json field expands as its keys and values', async () => {
        await startServerWithSchema(jsonExpandApp, { freshDatabase: true })
        await executeQuery(JSON_DEAL_ROWS)
        await gridReady(page)
        const expanded = await expandRow(page, 'Charlie')
        await expectJsonEntry(expanded, 'Source', 'webinar')
        await expect(expanded).not.toContainText('[object Object]')
      })

      await test.step('APP-PAGES-DATATABLE-ROWEXPAND-009: an inline toggle draws the record as one full-width row under its row', async () => {
        await startServerWithSchema(inlineExpandApp({ canEdit: true }), { freshDatabase: true })
        await executeQuery(ACTIVITY_ROWS)
        await createAuthenticatedUser()
        await activityReady(page)
        const toggle = inlineToggle(page, 'Nightly backup')
        await toggle.click()
        await expect(toggle).toHaveAttribute('aria-expanded', 'true')
        const under = rowUnder(page, 'Nightly backup')
        await expect(under).toContainText('Backup of 212 MB written to the archive bucket.')
        const headerCells = await page.locator('thead tr').first().locator('th').count()
        expect(
          await under.locator('td').evaluate((cell) => (cell as HTMLTableCellElement).colSpan)
        ).toBe(headerCells)
        await toggle.focus()
        await page.keyboard.press('Enter')
        await expect(toggle).toHaveAttribute('aria-expanded', 'false')
        await page.keyboard.press('Space')
        await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      })

      await test.step('APP-PAGES-DATATABLE-ROWEXPAND-010: a second row closes the first by default', async () => {
        await inlineToggle(page, 'Published version 14').click()
        await expect(rowUnder(page, 'Published version 14')).toContainText('Three pages changed')
        await expect(inlineToggle(page, 'Nightly backup')).toHaveAttribute('aria-expanded', 'false')
      })

      await test.step('APP-PAGES-DATATABLE-ROWEXPAND-012: an edit saved in the inline row PATCHes its record', async () => {
        const id = await row(page, 'Restarted after an update').getAttribute('data-row-id')
        await inlineToggle(page, 'Restarted after an update').click()
        const under = rowUnder(page, 'Restarted after an update')
        await under.getByLabel('report').fill('Restarted in 4 seconds; verified.')
        const saved = page.waitForResponse(
          (response) =>
            response.request().method() === 'PATCH' &&
            new URL(response.url()).pathname === `/api/tables/activity/records/${id}`
        )
        await under.getByRole('button', { name: /save/i }).click()
        await saved
      })

      await test.step('APP-PAGES-DATATABLE-ROWEXPAND-011: an open inline row survives a re-read with the fresh values', async () => {
        await expect(page.locator('html[data-page-connection="connected"]')).toHaveCount(1)
        await completeReportElsewhere(
          page,
          'Restarted after an update',
          'Restarted in 4 seconds; verified twice.'
        )
        await expect(rowUnder(page, 'Restarted after an update')).toContainText('verified twice.', {
          timeout: 10_000,
        })
        await expect(inlineToggle(page, 'Restarted after an update')).toHaveAttribute(
          'aria-expanded',
          'true'
        )
      })

      await test.step('APP-PAGES-DATATABLE-ROWEXPAND-013: on a phone read as rows the record is drawn under its item', async () => {
        const app = inlineExpandApp({})
        await startServerWithSchema(
          {
            ...app,
            pages: [
              {
                ...app.pages[0],
                components: [{ ...app.pages[0].components[0], phoneLayout: 'rows' }],
              },
            ],
          },
          { freshDatabase: true }
        )
        await executeQuery(ACTIVITY_ROWS)
        const viewport = page.viewportSize()
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto('/activity')
        const items = page.locator('[data-table-phone-row]')
        await expect(items).toHaveCount(3)
        const publish = items.filter({ hasText: 'Published version 14' })
        await publish.locator('button[aria-expanded]').click()
        const report = page.getByText(
          'Three pages changed; the pricing table moved to its own page.'
        )
        await expect(report).toBeVisible()
        const [itemBox, reportBox, nextBox] = [
          await publish.boundingBox(),
          await report.boundingBox(),
          await items.filter({ hasText: 'Restarted after an update' }).boundingBox(),
        ]
        expect(reportBox!.y).toBeGreaterThanOrEqual(itemBox!.y + itemBox!.height - 1)
        expect(reportBox!.y + reportBox!.height).toBeLessThanOrEqual(nextBox!.y + 1)
        if (viewport !== null) await page.setViewportSize(viewport)
      })

      await test.step('APP-PAGES-DATATABLE-ROWEXPAND-014: on a phone a grid opening the rowExpand panel keeps its action column; one opening a page drops it', async () => {
        await startServerWithSchema(checkinApp, { freshDatabase: true })
        await executeQuery(CHECKIN_ROWS)
        const viewport = page.viewportSize()
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto('/checkin')
        const grid = page.getByRole('grid', { name: 'Check-in' })
        const lovelace = grid.getByRole('row').filter({ hasText: 'Lovelace' })
        await expect(lovelace).toBeVisible()
        await expect(grid.getByRole('columnheader', { name: 'Check in' })).toHaveCount(1)
        await lovelace.getByRole('button', { name: 'Present', exact: true }).click()
        await expect
          .poll(async () => {
            const result = await executeQuery('SELECT attendance FROM registrations WHERE id = 100')
            return result.rows[0]?.attendance
          })
          .toBe('present')
        await grid.getByRole('row').filter({ hasText: 'Hopper' }).getByText('Grace').click()
        await expect(page.getByRole('dialog', { name: 'Registration' })).toBeVisible()
        await page.keyboard.press('Escape')
        await page.goto('/checkin-pages')
        const byPage = page.getByRole('grid', { name: 'Check-in by page' })
        await expect(byPage.getByRole('row').filter({ hasText: 'Hopper' })).toBeVisible()
        await expect(byPage.getByRole('columnheader', { name: 'Check in' })).toHaveCount(0)
        await byPage.getByRole('row').filter({ hasText: 'Hopper' }).getByText('Grace').click()
        await expect(page).toHaveURL(/\/people\/101$/)
        if (viewport !== null) await page.setViewportSize(viewport)
      })

      // The inbox: one boot serves -019, -017, -015 and -016, each mark undone through the
      // records API where the next criterion needs the record unread again.
      const marks: string[] = []
      page.on('request', (sent) => {
        if (sent.method() === 'POST' && new URL(sent.url()).pathname.endsWith('/read')) {
          marks.push(new URL(sent.url()).pathname)
        }
      })
      let inbox: { readonly camille: string; readonly hugo: string } | undefined
      const filed = () => {
        expect(inbox).toBeDefined()
        return inbox as { readonly camille: string; readonly hugo: string }
      }

      await test.step('APP-PAGES-DATATABLE-ROWEXPAND-019: a create panel, a panel opened on a record that does not exist, and an inline expand mark nothing, while the next panel opened on an unread row marks it alone', async () => {
        await startServerWithSchema(
          {
            ...inboxApp,
            pages: [
              ...inboxApp.pages,
              {
                id: 'applications-timeline',
                name: 'applications-timeline',
                path: '/applications/timeline',
                meta: { lang: 'en-US', title: 'Timeline', description: 'Applications inline' },
                components: [
                  {
                    type: 'table',
                    dataSource: {
                      table: 'applications',
                      sort: [{ field: 'applicant', direction: 'asc' }],
                    },
                    columns: [
                      { field: 'applicant', label: 'Applicant' },
                      { field: 'position', label: 'Position' },
                    ],
                    rowExpand: { placement: 'inline' },
                  },
                ],
              },
              {
                id: 'applications-all',
                name: 'applications-all',
                path: '/applications/all',
                meta: { lang: 'en-US', title: 'All', description: 'Applications, every field' },
                components: [
                  {
                    type: 'table',
                    dataSource: {
                      table: 'applications',
                      sort: [{ field: 'applicant', direction: 'asc' }],
                    },
                    rowExpand: true,
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await createAuthenticatedMember(RECRUITER)
        await createAuthenticatedMember(COLLEAGUE)
        await createAuthenticatedAdmin(HEAD)
        inbox = await fileWeekApplications(request)
        await signIn(RECRUITER)
        await page.goto('/applications?record=new')
        await expect(panel(page)).toBeVisible()
        await expect(panel(page).getByLabel('applicant')).toHaveValue('')
        const missingRead = page.waitForResponse(
          (answer) =>
            answer.request().method() === 'GET' &&
            new URL(answer.url()).pathname === '/api/tables/applications/records/999'
        )
        await page.goto('/applications?record=999')
        expect((await missingRead).status()).toBe(404)
        await page.goto('/applications/timeline')
        await inlineToggle(page, 'Camille Roux').click()
        await expect(
          rowUnder(page, 'Camille Roux').getByText(
            'Six years building kitchens in solid oak; I can start in March.'
          )
        ).toBeVisible()
        await inboxReady(page)
        await row(page, 'Hugo Martin').getByText('Upholsterer').click()
        await expect.poll(() => isUnread(request, filed().hugo), { timeout: 10_000 }).toBe(false)
        expect(marks).toEqual([markOf(filed().hugo)])
        await page.keyboard.press('Escape')
      })

      await test.step('APP-PAGES-DATATABLE-ROWEXPAND-017: a grid that declares no columns over a table that tracks reading builds one column per field and none for the read state, which only the row marker shows, and its panel offers no control for it', async () => {
        await page.goto('/applications/all')
        await expect(row(page, 'Camille Roux')).toBeVisible()
        await expect(page.getByRole('columnheader', { name: 'Cover Letter' })).toBeVisible()
        await expect(page.getByRole('columnheader', { name: /unread/i })).toHaveCount(0)
        await expect(row(page, 'Camille Roux')).toHaveAttribute('data-unread', 'true')
        await expect(row(page, 'Hugo Martin')).not.toHaveAttribute('data-unread', 'true')
        await row(page, 'Camille Roux').getByText('Cabinet maker').click()
        await expect(panel(page).getByLabel('cover_letter')).toHaveValue(
          'Six years building kitchens in solid oak; I can start in March.'
        )
        await expect(panel(page).getByLabel(/unread/i)).toHaveCount(0)
        await page.keyboard.press('Escape')
        await expect.poll(() => isUnread(request, filed().camille), { timeout: 10_000 }).toBe(false)
        const undone = await request.delete(markOf(filed().camille))
        expect(undone.status(), await undone.text()).toBe(200)
      })

      await test.step('APP-PAGES-DATATABLE-ROWEXPAND-015: a grid over a table that tracks reading draws the rows its reader has not read as unread, and the rows she read without the marker', async () => {
        await inboxReady(page)
        await expect(row(page, 'Camille Roux')).toHaveAttribute('data-unread', 'true')
        await expect(row(page, 'Camille Roux')).toContainText('Unread')
        await expect(row(page, 'Hugo Martin')).not.toHaveAttribute('data-unread', 'true')
        await expect(row(page, 'Hugo Martin')).not.toContainText('Unread')
        expect(await firstCellWeight(page, 'Camille Roux')).toBeGreaterThan(
          await firstCellWeight(page, 'Hugo Martin')
        )
        await signIn(COLLEAGUE)
        await inboxReady(page)
        await expect(row(page, 'Camille Roux')).toHaveAttribute('data-unread', 'true')
        await expect(row(page, 'Hugo Martin')).toHaveAttribute('data-unread', 'true')
      })

      await test.step('APP-PAGES-DATATABLE-ROWEXPAND-016: opening a row in the panel marks its record read once, and the row loses its unread marker, while a panel over a table that does not track reading marks nothing', async () => {
        await signIn(RECRUITER)
        const undone = await request.delete(markOf(filed().hugo))
        expect(undone.status(), await undone.text()).toBe(200)
        const before = marks.length
        await inboxReady(page)
        await row(page, 'Camille Roux').getByText('Cabinet maker').click()
        await expect(panel(page).getByLabel('cover_letter')).toHaveValue(
          'Six years building kitchens in solid oak; I can start in March.'
        )
        await expect.poll(() => isUnread(request, filed().camille), { timeout: 10_000 }).toBe(false)
        await page.keyboard.press('Escape')
        await expect(panel(page)).toBeHidden()
        await expect(row(page, 'Camille Roux')).not.toHaveAttribute('data-unread', 'true')
        await expect(row(page, 'Hugo Martin')).toHaveAttribute('data-unread', 'true')
        await page.goto('/openings')
        await row(page, 'Cabinet maker').getByText('Workshop').click()
        await expect(panel(page).getByLabel('team')).toHaveValue('Workshop')
        await page.keyboard.press('Escape')
        await expect(panel(page)).toBeHidden()
        await expect(row(page, 'Cabinet maker')).not.toHaveAttribute('data-unread', 'true')
        await inboxReady(page)
        await row(page, 'Hugo Martin').getByText('Upholsterer').click()
        await expect.poll(() => isUnread(request, filed().hugo), { timeout: 10_000 }).toBe(false)
        expect(marks.slice(before)).toEqual([markOf(filed().camille), markOf(filed().hugo)])
      })

      await test.step('APP-PAGES-DATATABLE-ROWEXPAND-018: on tables that do not track reading, a field named unread and a relationship count named unread are drawn like any others: each its own column when the grid declares none, and no row drawn as unread', async () => {
        await startServerWithSchema(supportDeskApp, { freshDatabase: true })
        await createAuthenticatedMember(RECRUITER)
        await createAuthenticatedAdmin(HEAD)
        for (const fields of [
          { subject: 'Delivery date for order 4471', customer: 'Maison Vidal', unread: true },
          { subject: 'Invoice address change', customer: 'Garnier & Fils', unread: false },
        ]) {
          const created = await request.post('/api/tables/tickets/records', { data: { fields } })
          expect(created.status(), await created.text()).toBe(201)
        }
        const vidal = await request.post('/api/tables/customers/records', {
          data: { fields: { company: 'Maison Vidal' } },
        })
        const vidalId = ((await vidal.json()) as { readonly id: string | number }).id
        const garnier = await request.post('/api/tables/customers/records', {
          data: { fields: { company: 'Garnier & Fils' } },
        })
        expect(garnier.status(), await garnier.text()).toBe(201)
        await signIn(RECRUITER)
        const message = await request.post('/api/tables/messages/records', {
          data: { fields: { body: 'Order 4471 can leave on Friday.', customer: vidalId } },
        })
        expect(message.status(), await message.text()).toBe(201)
        await signIn(HEAD)
        const counted = await request.get(`/api/tables/customers/records/${vidalId}`)
        expect(
          ((await counted.json()) as { readonly fields: Record<string, unknown> }).fields['unread']
        ).toBe(1)
        await page.goto('/tickets')
        await expect(row(page, 'Delivery date for order 4471')).toBeVisible()
        await expect(page.getByRole('columnheader', { name: 'Unread' })).toBeVisible()
        await expect(row(page, 'Delivery date for order 4471')).not.toHaveAttribute(
          'data-unread',
          'true'
        )
        expect(await firstCellWeight(page, 'Delivery date for order 4471')).toBe(
          await firstCellWeight(page, 'Invoice address change')
        )
        await page.goto('/customers')
        await expect(row(page, 'Maison Vidal')).toBeVisible()
        await expect(page.getByRole('columnheader', { name: 'Unread' })).toHaveCount(0)
        await expect(row(page, 'Maison Vidal')).not.toHaveAttribute('data-unread', 'true')
        expect(await firstCellWeight(page, 'Maison Vidal')).toBe(
          await firstCellWeight(page, 'Garnier & Fils')
        )
      })
    }
  )
  // ── An expand under field permissions (US-PAGES-DATA-COMPONENTS-DATA-TABLE-ROW-EXPAND) ──
  //
  // An expand with no field list synthesizes one control per field of the table, and that list is
  // written into the page the grid's reader receives. It must name only the fields she may read —
  // what the records API answers her — and offer a control only for a field she may write; a field
  // she may read but not write shows its value, as the standalone drawer does
  // (APP-PAGES-RECORD-DRAWER-PERM-002).

  test(
    'APP-PAGES-DATATABLE-ROWEXPAND-007: an expand names only the fields its reader may read and offers controls only for those she may write',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a deal pipeline whose margin only an admin reads and whose cost
      // centre only an admin writes, and Omar, a member, signed in
      await startServerWithSchema(permissionedExpandApp)
      await executeQuery(
        "INSERT INTO deals (name, stage, cost_centre, margin_pct) VALUES ('Alpha', 'Won', 'FIN-204', 37)"
      )
      await createAuthenticatedMember({ email: 'omar@pipeline.example' })

      // AND: the records API answers Omar the deal without its margin
      const api = await page.request.get('/api/tables/deals/records')
      expect(api.status()).toBe(200)
      const body = (await api.json()) as {
        readonly records: ReadonlyArray<{ readonly fields: Readonly<Record<string, unknown>> }>
      }
      expect(body.records[0]?.fields['cost_centre']).toBe('FIN-204')
      expect(body.records[0]?.fields).not.toHaveProperty('margin_pct')

      // WHEN: he opens the pipeline page
      const html = await (await page.request.get('/deals')).text()

      // THEN: the margin is named nowhere in the page
      expect(html).not.toContain('margin_pct')

      // WHEN: he expands the Alpha row
      await page.goto('/deals')
      const drawer = await expandRow(page, 'Alpha')

      // THEN: he may still edit the deal name
      await expect(drawer.locator('[name="name"]:not([disabled]):not([readonly])')).toHaveCount(1)

      // AND: the cost centre shows FIN-204 with no editable control
      await expect.poll(() => showsCostCentre(drawer)).toBe(true)
      await expect(
        drawer.locator('[name="cost_centre"]:not([disabled]):not([readonly])')
      ).toHaveCount(0)

      // AND: the margin is not in his drawer at all
      await expect(drawer.locator('[name="margin_pct"]')).toHaveCount(0)
      await expect(drawer).not.toContainText('margin_pct')
    }
  )
})

/**
 * True when the drawer shows the cost centre FIN-204 — as text, or as the
 * value of the one control drawn for it.
 */
const showsCostCentre = async (drawer: Locator): Promise<boolean> => {
  if ((await drawer.innerText()).includes('FIN-204')) return true
  const control = drawer.locator('[name="cost_centre"]')
  return (await control.count()) === 1 && (await control.inputValue()) === 'FIN-204'
}

/**
 * A pipeline under field permissions (APP-PAGES-DATATABLE-ROWEXPAND-007): any
 * signed-in person reads and edits a deal, but only an admin reads its margin
 * and only an admin writes its cost centre. The expand declares no field list.
 */
const permissionedExpandApp = {
  name: 'data-table-row-expand-permissions-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'deals',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'stage', type: 'single-select', options: ['Prospect', 'Won'] },
        { name: 'cost_centre', type: 'single-line-text' },
        { name: 'margin_pct', type: 'integer' },
      ],
      permissions: {
        read: 'authenticated',
        update: 'authenticated',
        fields: [
          { field: 'margin_pct', read: ['admin'], write: ['admin'] },
          { field: 'cost_centre', write: ['admin'] },
        ],
      },
    },
  ],
  pages: [
    {
      id: 'deals',
      name: 'deals',
      path: '/deals',
      meta: PAGE_META,
      components: [
        {
          type: 'table',
          dataSource: { table: 'deals' },
          columns: [
            { field: 'name', label: 'Name' },
            { field: 'stage', label: 'Stage' },
          ],
          rowExpand: true,
        },
      ],
    },
  ],
} as const

// ---------------------------------------------------------------------------
// A json field expands as its keys and values (-008)
//
// A `json` field printed in an ordinary input would read "[object Object]". The derived expand
// draws it the way `renderAs: key-value` does — a term/definition list, each key a term over its
// value — read-only, since an input cannot edit a structure without losing it. It declares no
// `keyLabels`, so each key reads in sentence case, never raw: `source` reads "Source".
// ---------------------------------------------------------------------------

/**
 * The json entry whose term reads exactly `label` (the key in sentence case)
 * has the definition `value`: the term and the definition beside it, not a
 * `key: value` string, so a value printed under the wrong key cannot pass.
 */
async function expectJsonEntry(panel: Locator, label: string, value: string): Promise<void> {
  const term = panel.getByRole('term').filter({ hasText: new RegExp(`^${label}$`) })
  await expect(term).toBeVisible()
  await expect(term.locator('xpath=following-sibling::dd[1]')).toHaveText(value)
}

/** A deal pipeline whose deals carry the lead source as a json object. */
const jsonExpandApp = {
  name: 'data-table-row-expand-app',
  tables: [
    {
      name: 'deals',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'stage', type: 'single-select', options: ['Prospect', 'Won'] },
        { name: 'lead', type: 'json' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'deals',
      name: 'deals',
      path: '/deals',
      meta: PAGE_META,
      components: [
        {
          type: 'table',
          dataSource: { table: 'deals', sort: [{ field: 'name', direction: 'asc' }] },
          columns: [
            { field: 'name', label: 'Name' },
            { field: 'stage', label: 'Stage' },
          ],
          rowExpand: true,
        },
      ],
    },
  ],
} as const

const JSON_DEAL_ROWS = [
  `INSERT INTO deals (name, stage, lead) VALUES
     ('Alpha', 'Prospect', '{"source":"referral","score":7}'),
     ('Charlie', 'Won', '{"source":"webinar","score":9}')`,
]

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-ROW-EXPAND: a json field in a row expand', () => {
  test(
    'APP-PAGES-DATATABLE-ROWEXPAND-008: a derived expand draws a json field as its keys and values, never as [object Object]',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: deals whose `lead` json field holds where each came from
      await startServerWithSchema(jsonExpandApp)
      await executeQuery(JSON_DEAL_ROWS)
      await gridReady(page)

      // WHEN: the Alpha row is expanded
      const expanded = await expandRow(page, 'Alpha')

      // THEN (control): the panel shows the record's plain field
      await expect(expanded.getByLabel('name')).toHaveValue('Alpha')

      // THEN: the json field reads as a term/definition list, each key a term
      // over its value, the key in sentence case since no label is declared
      await expectJsonEntry(expanded, 'Source', 'referral')
      await expectJsonEntry(expanded, 'Score', '7')

      // AND: the object is never printed as JavaScript's default string
      await expect(expanded).not.toContainText('[object Object]')
    }
  )
})

// ---------------------------------------------------------------------------
// The record drawn under its row (-009 … -013, `rowExpand.placement: inline`)
//
// An app's activity log: what happened to it, newest first, each entry
// carrying a report a reader opens to see why. The panel beside the grid
// covers the timeline the reader is reading; `placement: inline` draws the
// same record as one full-width row directly under the expanded row instead.
//
// Every assertion addresses the expanded row by POSITION — the row that
// directly follows the toggled one — because "under the row" is the whole
// promise: a panel drawn anywhere else in the document would still contain
// the report's text.
// ---------------------------------------------------------------------------

const ACTIVITY_FIELDS = [
  { name: 'title', type: 'single-line-text' },
  { name: 'kind', type: 'single-select', options: ['Publish', 'Restart', 'Backup'] },
  { name: 'report', type: 'long-text' },
] as const

const ACTIVITY_PAGE_META = {
  lang: 'en-GB',
  title: 'Activity',
  description: 'What happened to the app',
} as const

const ACTIVITY_ROWS = [
  `INSERT INTO activity (title, kind, report) VALUES
     ('Published version 14', 'Publish', 'Three pages changed; the pricing table moved to its own page.'),
     ('Restarted after an update', 'Restart', 'Restarted in 4 seconds; no request was lost.'),
     ('Nightly backup', 'Backup', 'Backup of 212 MB written to the archive bucket.')`,
]

/** An activity grid whose rows open their report under themselves. */
const inlineExpandApp = (rowExpand: { readonly single?: boolean; readonly canEdit?: boolean }) =>
  ({
    name: 'data-table-inline-expand-app',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        name: 'activity',
        fields: ACTIVITY_FIELDS,
        permissions: { read: 'all', update: 'all' },
      },
    ],
    pages: [
      {
        id: 'activity',
        name: 'activity',
        path: '/activity',
        meta: ACTIVITY_PAGE_META,
        components: [
          {
            type: 'table',
            dataSource: {
              table: 'activity',
              sort: [{ field: 'title', direction: 'asc' }],
            },
            columns: [
              { field: 'title', label: 'Event' },
              { field: 'kind', label: 'Kind' },
            ],
            rowExpand: { placement: 'inline', fields: ['report'], ...rowExpand },
          },
        ],
      },
    ],
  }) as const

/** The toggle a row carries when its record opens inline. */
const inlineToggle = (page: Page, title: string): Locator =>
  row(page, title).locator('button[aria-expanded]')

/** The row directly under the row titled `title`. */
const rowUnder = (page: Page, title: string): Locator =>
  row(page, title).locator('xpath=following-sibling::tr[1]')

/**
 * Another person completes a report, through the records API: the page's live
 * connection brings the change to a signed-in reader (no key asks for it).
 */
const completeReportElsewhere = async (page: Page, title: string, report: string) => {
  const id = await row(page, title).getAttribute('data-row-id')
  const patched = await page.request.patch(`/api/tables/activity/records/${id}`, {
    data: { report },
  })
  expect(patched.ok()).toBe(true)
}

/** Open the activity log and wait for its three entries. */
const activityReady = async (page: Page): Promise<void> => {
  await page.goto('/activity')
  await expect(page.locator('[data-island="table"] table')).toBeVisible()
  await expect(page.locator('tbody tr[data-row-id]')).toHaveCount(3)
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-ROW-EXPAND: a record drawn under its row', () => {
  test(
    'APP-PAGES-DATATABLE-ROWEXPAND-009: with placement inline, a row toggle draws the record as one full-width row directly under it and reads aria-expanded true, and Enter or Space close and reopen it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the activity log, its rows opening their report inline
      await startServerWithSchema(inlineExpandApp({}))
      await executeQuery(ACTIVITY_ROWS)
      await activityReady(page)
      const toggle = inlineToggle(page, 'Nightly backup')
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')

      // WHEN: the reader presses the Nightly backup row's toggle
      await toggle.click()

      // THEN: the toggle says the row is expanded
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')

      // AND: the row directly under it holds the report — not a panel beside
      // the grid: no dialog opened, and the timeline is still all on screen
      const under = rowUnder(page, 'Nightly backup')
      await expect(under).toContainText('Backup of 212 MB written to the archive bucket.')
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(page.locator('tbody tr[data-row-id]')).toHaveCount(3)

      // AND: it keeps the table's structure — a row whose one cell spans every
      // column the header draws
      await expect(under).toHaveAttribute('role', 'row')
      const headerCells = await page.locator('thead tr').first().locator('th').count()
      await expect(under.locator('td, [role="cell"], [role="gridcell"]')).toHaveCount(1)
      expect(
        await under
          .locator('td, [role="cell"], [role="gridcell"]')
          .evaluate((cell) => (cell as HTMLTableCellElement).colSpan)
      ).toBe(headerCells)

      // WHEN: the reader closes it from the keyboard, with Enter on the toggle
      await toggle.focus()
      await page.keyboard.press('Enter')

      // THEN: the report row is gone and the toggle says so
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      await expect(page.getByText('Backup of 212 MB written to the archive bucket.')).toHaveCount(0)

      // WHEN: she reopens it with Space
      await page.keyboard.press('Space')

      // THEN: the report is back under its row
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      await expect(rowUnder(page, 'Nightly backup')).toContainText(
        'Backup of 212 MB written to the archive bucket.'
      )
    }
  )

  test(
    'APP-PAGES-DATATABLE-ROWEXPAND-010: with placement inline, expanding a second row closes the first by default, and single false lets both stay open',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the activity log with `single` left to its default
      await startServerWithSchema(inlineExpandApp({}))
      await executeQuery(ACTIVITY_ROWS)
      await activityReady(page)

      // WHEN: the reader expands the publish, then the restart
      await inlineToggle(page, 'Published version 14').click()
      await expect(rowUnder(page, 'Published version 14')).toContainText('Three pages changed')
      await inlineToggle(page, 'Restarted after an update').click()

      // THEN: the restart's report is open under it, and the publish's closed
      await expect(rowUnder(page, 'Restarted after an update')).toContainText(
        'Restarted in 4 seconds; no request was lost.'
      )
      await expect(inlineToggle(page, 'Published version 14')).toHaveAttribute(
        'aria-expanded',
        'false'
      )
      await expect(page.getByText('Three pages changed')).toHaveCount(0)

      // GIVEN: the same log declaring `single: false`
      await startServerWithSchema(inlineExpandApp({ single: false }))
      await activityReady(page)

      // WHEN: the reader expands the publish, then the restart
      await inlineToggle(page, 'Published version 14').click()
      await expect(rowUnder(page, 'Published version 14')).toContainText('Three pages changed')
      await inlineToggle(page, 'Restarted after an update').click()

      // THEN: both reports stay open, each under its own row
      await expect(rowUnder(page, 'Restarted after an update')).toContainText(
        'Restarted in 4 seconds; no request was lost.'
      )
      await expect(inlineToggle(page, 'Published version 14')).toHaveAttribute(
        'aria-expanded',
        'true'
      )
      await expect(rowUnder(page, 'Published version 14')).toContainText('Three pages changed')
    }
  )

  test(
    'APP-PAGES-DATATABLE-ROWEXPAND-011: on a grid following its table an expanded inline row stays open across a re-read and shows the fresh values',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the activity log, read by a signed-in reader, the backup expanded
      await startServerWithSchema(inlineExpandApp({}))
      await executeQuery(ACTIVITY_ROWS)
      await createAuthenticatedUser()
      await activityReady(page)
      await expect(page.locator('html[data-page-connection="connected"]')).toHaveCount(1)
      await inlineToggle(page, 'Nightly backup').click()
      await expect(rowUnder(page, 'Nightly backup')).toContainText('Backup of 212 MB')

      // WHEN: the backup's report is completed elsewhere
      await completeReportElsewhere(
        page,
        'Nightly backup',
        'Backup of 212 MB written to the archive bucket, then verified.'
      )
      // THEN: the row is still expanded, now with the fresh
      // report — a re-read that redraws the rows must not close what is open
      await expect(rowUnder(page, 'Nightly backup')).toContainText('then verified.', {
        timeout: 10_000,
      })
      await expect(inlineToggle(page, 'Nightly backup')).toHaveAttribute('aria-expanded', 'true')
    }
  )

  test(
    'APP-PAGES-DATATABLE-ROWEXPAND-012: with placement inline and canEdit, a field edited in the inline row is saved to the record through the same request the panel sends',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the activity log, its inline rows editable, read by a signed-in editor
      await startServerWithSchema(inlineExpandApp({ canEdit: true }))
      await executeQuery(ACTIVITY_ROWS)
      await createAuthenticatedUser()
      await activityReady(page)
      const id = await row(page, 'Restarted after an update').getAttribute('data-row-id')

      // WHEN: the reader expands the restart, rewrites its report and saves
      await inlineToggle(page, 'Restarted after an update').click()
      const under = rowUnder(page, 'Restarted after an update')
      const report = under.getByLabel('report')
      await expect(report).toHaveValue('Restarted in 4 seconds; no request was lost.')
      await report.fill('Restarted in 4 seconds after the 0.41 update; no request was lost.')
      const saved = page.waitForRequest(
        (request) =>
          request.method() === 'PATCH' &&
          new URL(request.url()).pathname === `/api/tables/activity/records/${id}`
      )
      await under.getByRole('button', { name: /save/i }).click()

      // THEN: the record is updated with one PATCH to its record route — the
      // path a panel's Save takes — and nothing else is written
      await saved
      await expect
        .poll(
          async () =>
            (await executeQuery(`SELECT report FROM activity WHERE id = ${id}`)).rows[0]?.report
        )
        .toBe('Restarted in 4 seconds after the 0.41 update; no request was lost.')
    }
  )

  test(
    'APP-PAGES-DATATABLE-ROWEXPAND-013: on a phone read as rows, an inline record is drawn under its item, before the next one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the activity log read as two-line rows on a 390 px phone
      const app = inlineExpandApp({})
      await startServerWithSchema({
        ...app,
        pages: [
          {
            ...app.pages[0],
            components: [{ ...app.pages[0].components[0], phoneLayout: 'rows' }],
          },
        ],
      })
      await executeQuery(ACTIVITY_ROWS)
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/activity')
      const items = page.locator('[data-table-phone-row]')
      await expect(items).toHaveCount(3)

      // WHEN: the reader expands the publish's item — the middle one, so an
      // item follows it (the log reads by title, the restart last)
      const publish = items.filter({ hasText: 'Published version 14' })
      const toggle = publish.locator('button[aria-expanded]')
      await toggle.click()

      // THEN: its report is drawn below the item and above the next one
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      const report = page.getByText('Three pages changed; the pricing table moved to its own page.')
      await expect(report).toBeVisible()
      const [itemBox, reportBox, nextBox] = [
        await publish.boundingBox(),
        await report.boundingBox(),
        await items.filter({ hasText: 'Restarted after an update' }).boundingBox(),
      ]
      expect(reportBox!.y).toBeGreaterThanOrEqual(itemBox!.y + itemBox!.height - 1)
      expect(reportBox!.y + reportBox!.height).toBeLessThanOrEqual(nextBox!.y + 1)

      // AND: nothing spills past the phone's width
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      )
      expect(overflow).toBeLessThanOrEqual(0)
    }
  )
})

// ── An expand beside an action column, on a phone (US-PAGES-DATA-COMPONENTS-DATA-TABLE-ROW-EXPAND) ──

/**
 * A check-in desk (APP-PAGES-DATATABLE-ROWEXPAND-014): each registration is marked present or
 * absent from a column of two buttons, and a tap on a row opens the person's record in the panel
 * `rowExpand` builds from the table's fields. Below `md` a grid whose row opens somewhere drops its
 * action columns, because the actions are meant to be reachable from what the row opens. The panel
 * `rowExpand` builds carries only fields, so a grid that opens it keeps its action columns: the two
 * buttons would otherwise be reachable from nowhere on a phone.
 *
 * `/checkin-pages` is the boundary: the same desk whose rows open each
 * person's own page through `onRowClick`, where the author decides what the
 * page offers, still drops its action column on a phone.
 */
const checkinColumns = [
  { field: 'last_name', label: 'Last name' },
  { field: 'first_name', label: 'First name' },
  {
    type: 'actions',
    label: 'Check in',
    actions: [
      {
        label: 'Present',
        action: {
          type: 'crud',
          operation: 'update',
          table: 'registrations',
          data: { attendance: 'present' },
        },
      },
      {
        label: 'Absent',
        action: {
          type: 'crud',
          operation: 'update',
          table: 'registrations',
          data: { attendance: 'absent' },
        },
      },
    ],
  },
  { field: 'attendance', label: 'Attendance' },
] as const

const checkinMeta = (title: string) =>
  ({ lang: 'en-GB', title, description: 'Workshop check-in' }) as const

const checkinApp = {
  name: 'data-table-row-expand-phone-actions-app',
  tables: [
    {
      id: 1,
      name: 'registrations',
      fields: [
        { id: 1, name: 'last_name', type: 'single-line-text' },
        { id: 2, name: 'first_name', type: 'single-line-text' },
        {
          id: 3,
          name: 'attendance',
          type: 'single-select',
          options: ['unknown', 'present', 'absent'],
          default: 'unknown',
        },
      ],
      permissions: { read: 'all', update: 'all' },
    },
  ],
  pages: [
    {
      name: 'checkin',
      path: '/checkin',
      meta: checkinMeta('Check-in'),
      components: [
        {
          type: 'table',
          props: { id: 'checkin', 'aria-label': 'Check-in' },
          phoneLayout: 'scroll',
          rowExpand: {
            title: 'Registration',
            fields: ['last_name', 'first_name', 'attendance'],
          },
          dataSource: { table: 'registrations' },
          columns: checkinColumns,
        },
      ],
    },
    {
      name: 'checkin-pages',
      path: '/checkin-pages',
      meta: checkinMeta('Check-in by page'),
      components: [
        {
          type: 'table',
          props: { 'aria-label': 'Check-in by page' },
          phoneLayout: 'scroll',
          onRowClick: { type: 'navigate', path: '/people/$record.id' },
          dataSource: { table: 'registrations' },
          columns: checkinColumns,
        },
      ],
    },
    {
      name: 'person',
      path: '/people/:id',
      meta: checkinMeta('Registration'),
      dataSource: { table: 'registrations', mode: 'single', param: 'id' },
      components: [{ type: 'text', element: 'h1', content: '$record.last_name' }],
    },
  ],
} as const

const CHECKIN_ROWS = [
  "INSERT INTO registrations (id, last_name, first_name) VALUES (100, 'Lovelace', 'Ada')",
  "INSERT INTO registrations (id, last_name, first_name) VALUES (101, 'Hopper', 'Grace')",
]

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-ROW-EXPAND: an expand beside an action column on a phone', () => {
  test(
    'APP-PAGES-DATATABLE-ROWEXPAND-014: below md, a grid whose rows open the rowExpand panel keeps its action column, while a grid whose rows open a page still drops it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the check-in desk with two registrations, read at 390 px, its
      // rows opening the expand panel and its Check in column holding Present
      // and Absent
      await startServerWithSchema(checkinApp)
      await executeQuery(CHECKIN_ROWS)
      await page.setViewportSize({ width: 390, height: 844 })

      // WHEN: the facilitator opens the desk on her phone
      await page.goto('/checkin')
      const grid = page.getByRole('grid', { name: 'Check-in' })
      await expect(grid.getByRole('row').filter({ hasText: 'Lovelace' })).toBeVisible()

      // THEN: the Check in column is still drawn, with both buttons on each row
      await expect(grid.getByRole('columnheader', { name: 'Check in' })).toHaveCount(1)
      const lovelace = grid.getByRole('row').filter({ hasText: 'Lovelace' })
      await expect(lovelace.getByRole('button', { name: 'Present', exact: true })).toHaveCount(1)
      await expect(lovelace.getByRole('button', { name: 'Absent', exact: true })).toHaveCount(1)

      // AND: marking Ada present from the phone saves it
      await lovelace.getByRole('button', { name: 'Present', exact: true }).click()
      await expect
        .poll(async () => {
          const result = await executeQuery('SELECT attendance FROM registrations WHERE id = 100')
          return result.rows[0]?.attendance
        })
        .toBe('present')

      // AND: a tap on the row still opens the person's record in the panel
      await grid.getByRole('row').filter({ hasText: 'Hopper' }).getByText('Grace').click()
      await expect(page.getByRole('dialog', { name: 'Registration' })).toBeVisible()
      await page.keyboard.press('Escape')

      // AND (control): on a wide screen the same desk draws the column too
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.reload()
      await expect(
        page.getByRole('grid', { name: 'Check-in' }).getByRole('columnheader', { name: 'Check in' })
      ).toHaveCount(1)

      // AND (boundary): the desk whose rows open each person's page drops the
      // column on the phone, and a tap opens the page
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/checkin-pages')
      const byPage = page.getByRole('grid', { name: 'Check-in by page' })
      await expect(byPage.getByRole('row').filter({ hasText: 'Hopper' })).toBeVisible()
      await expect(byPage.getByRole('columnheader', { name: 'Check in' })).toHaveCount(0)
      await byPage.getByRole('row').filter({ hasText: 'Hopper' }).getByText('Grace').click()
      await expect(page).toHaveURL(/\/people\/101$/)
    }
  )
})

// ── An inbox: rows read or unread per reader (US-PAGES-DATA-COMPONENTS-DATA-TABLE-ROW-EXPAND) ──

/**
 * A hiring desk whose applications table declares `readTracking`: each
 * recruiter works through the applications SHE has not opened. Nothing on the
 * page declares the marker: a grid over a table that tracks reading draws the
 * rows unread to its reader as unread, and the row-expand panel marks a record
 * read when it opens it. `/openings` is the boundary, a grid over a table that
 * does not track reading, whose panel must mark nothing.
 */
const HIRING_PASSWORD = 'HiringDesk2026!'
const RECRUITER = {
  email: 'theo.lemaire@studio.example',
  password: HIRING_PASSWORD,
  name: 'Théo Lemaire',
}
const COLLEAGUE = {
  email: 'lea.garnier@studio.example',
  password: HIRING_PASSWORD,
  name: 'Léa Garnier',
}
const HEAD = {
  email: 'ines.ferrand@studio.example',
  password: HIRING_PASSWORD,
  name: 'Inès Ferrand',
}

const inboxApp = {
  name: 'data-table-row-expand-inbox-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'applications',
      readTracking: true,
      fields: [
        { name: 'applicant', type: 'single-line-text' },
        { name: 'position', type: 'single-line-text' },
        { name: 'cover_letter', type: 'long-text' },
      ],
      permissions: { read: 'authenticated', create: 'authenticated' },
    },
    {
      name: 'openings',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'team', type: 'single-line-text' },
      ],
      permissions: { read: 'authenticated', create: 'authenticated' },
    },
  ],
  pages: [
    {
      id: 'applications',
      name: 'applications',
      path: '/applications',
      meta: { lang: 'en-US', title: 'Applications', description: 'Applications to the studio' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'applications', sort: [{ field: 'applicant', direction: 'asc' }] },
          columns: [
            { field: 'applicant', label: 'Applicant' },
            { field: 'position', label: 'Position' },
          ],
          rowExpand: true,
        },
      ],
    },
    {
      id: 'openings',
      name: 'openings',
      path: '/openings',
      meta: { lang: 'en-US', title: 'Openings', description: 'Open positions at the studio' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'openings', sort: [{ field: 'title', direction: 'asc' }] },
          columns: [
            { field: 'title', label: 'Title' },
            { field: 'team', label: 'Team' },
          ],
          rowExpand: true,
        },
      ],
    },
  ],
} as const

/**
 * A support desk whose tickets carry a checkbox "unread", ticked when the
 * customer's last email is still waiting, and whose customers count their
 * unread messages under the name "unread": neither table tracks reading, and
 * each grid declares no columns.
 */
const supportDeskApp = {
  name: 'support-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'tickets',
      fields: [
        { id: 1, name: 'subject', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'customer', type: 'single-line-text' as const },
        { id: 3, name: 'unread', type: 'checkbox' as const },
      ],
      permissions: { read: 'authenticated' as const, create: 'authenticated' as const },
    },
    {
      id: 2,
      name: 'customers',
      fields: [{ id: 1, name: 'company', type: 'single-line-text' as const, required: true }],
      permissions: { read: 'authenticated' as const, create: 'authenticated' as const },
    },
    {
      id: 3,
      name: 'messages',
      fields: [
        { id: 1, name: 'body', type: 'long-text' as const, required: true },
        {
          id: 2,
          name: 'customer',
          type: 'relationship' as const,
          relatedTable: 'customers',
          relationType: 'many-to-one',
          readState: { as: 'unread' },
        },
      ],
      permissions: { read: 'authenticated' as const, create: 'authenticated' as const },
    },
  ],
  pages: [
    {
      id: 'customers',
      name: 'customers',
      path: '/customers',
      meta: { lang: 'en-US', title: 'Customers', description: 'The desk customers' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'customers', sort: [{ field: 'company', direction: 'asc' }] },
        },
      ],
    },
    {
      id: 'tickets',
      name: 'tickets',
      path: '/tickets',
      meta: { lang: 'en-US', title: 'Tickets', description: 'The support queue' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'tickets', sort: [{ field: 'subject', direction: 'asc' }] },
          rowExpand: true,
        },
      ],
    },
  ],
} as const

/** The address that marks one application read (`POST`) or unread (`DELETE`). */
const markOf = (id: string): string => `/api/tables/applications/records/${id}/read`

/** The applications of the week, filed by whoever is signed in; answers their ids by first name. */
const fileWeekApplications = async (
  request: APIRequestContext
): Promise<{ readonly camille: string; readonly hugo: string }> => {
  const file = async (applicant: string, position: string, coverLetter: string) => {
    const filed = await request.post('/api/tables/applications/records', {
      data: { fields: { applicant, position, cover_letter: coverLetter } },
    })
    expect(filed.status(), await filed.text()).toBe(201)
    return String(((await filed.json()) as { readonly id: string | number }).id)
  }
  const opening = await request.post('/api/tables/openings/records', {
    data: { fields: { title: 'Cabinet maker', team: 'Workshop' } },
  })
  expect(opening.status(), await opening.text()).toBe(201)
  return {
    camille: await file(
      'Camille Roux',
      'Cabinet maker',
      'Six years building kitchens in solid oak; I can start in March.'
    ),
    hugo: await file(
      'Hugo Martin',
      'Upholsterer',
      'Trained at the Compagnons, I restore period chairs and sofas.'
    ),
  }
}

/** Whether one application is unread to the caller, as the records API answers her. */
const isUnread = async (request: APIRequestContext, id: string): Promise<unknown> => {
  const read = await request.get(`/api/tables/applications/records/${id}`)
  expect(read.status(), await read.text()).toBe(200)
  return ((await read.json()) as { readonly fields: Record<string, unknown> }).fields['unread']
}

/** The weight of the text in a row's first cell, as the browser computes it. */
const firstCellWeight = (page: Page, name: string): Promise<number> =>
  row(page, name)
    .getByRole('cell')
    .first()
    .evaluate((cell) => Number(getComputedStyle(cell).fontWeight))

/** Open the applications inbox and wait for its rows. */
const inboxReady = async (page: Page): Promise<void> => {
  await page.goto('/applications')
  await expect(row(page, 'Camille Roux')).toBeVisible()
  await expect(row(page, 'Hugo Martin')).toBeVisible()
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-ROW-EXPAND: an inbox whose rows are read or unread', () => {
  test(
    'APP-PAGES-DATATABLE-ROWEXPAND-015: a grid over a table that tracks reading draws the rows its reader has not read as unread, and the rows she read without the marker',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: two applications filed this week, and Théo already read Hugo's
      await startServerWithSchema(inboxApp)
      await createAuthenticatedMember(RECRUITER)
      await createAuthenticatedMember(COLLEAGUE)
      await createAuthenticatedAdmin(HEAD)
      const filed = await fileWeekApplications(request)
      await signIn(RECRUITER)
      expect(
        (await request.post(`/api/tables/applications/records/${filed.hugo}/read`)).status()
      ).toBe(200)

      // WHEN: Théo opens the inbox
      await inboxReady(page)

      // THEN: Camille's row is drawn unread, with an "Unread" a screen reader announces
      await expect(row(page, 'Camille Roux')).toHaveAttribute('data-unread', 'true')
      await expect(row(page, 'Camille Roux')).toContainText('Unread')

      // AND: Hugo's row, which he read, carries no marker
      await expect(row(page, 'Hugo Martin')).not.toHaveAttribute('data-unread', 'true')
      await expect(row(page, 'Hugo Martin')).not.toContainText('Unread')

      // AND: the unread row reads heavier than the read one
      expect(await firstCellWeight(page, 'Camille Roux')).toBeGreaterThan(
        await firstCellWeight(page, 'Hugo Martin')
      )

      // WHEN: Léa, who has read nothing, opens the same inbox
      await signIn(COLLEAGUE)
      await inboxReady(page)

      // THEN: both rows are unread to her: Théo's reading is his alone
      await expect(row(page, 'Camille Roux')).toHaveAttribute('data-unread', 'true')
      await expect(row(page, 'Hugo Martin')).toHaveAttribute('data-unread', 'true')
    }
  )

  test(
    'APP-PAGES-DATATABLE-ROWEXPAND-016: opening a row in the panel marks its record read once, and the row loses its unread marker, while a panel over a table that does not track reading marks nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: two applications Théo has not read, and every mark-read request the page sends
      await startServerWithSchema(inboxApp)
      await createAuthenticatedMember(RECRUITER)
      await createAuthenticatedAdmin(HEAD)
      const filed = await fileWeekApplications(request)
      await signIn(RECRUITER)
      const marks: string[] = []
      page.on('request', (sent) => {
        if (sent.method() === 'POST' && new URL(sent.url()).pathname.endsWith('/read')) {
          marks.push(new URL(sent.url()).pathname)
        }
      })
      await inboxReady(page)
      await expect(row(page, 'Camille Roux')).toHaveAttribute('data-unread', 'true')

      // WHEN: Théo opens Camille's application beside the list
      await row(page, 'Camille Roux').getByText('Cabinet maker').click()

      // THEN: the panel shows her application
      await expect(panel(page)).toBeVisible()
      await expect(panel(page).getByLabel('cover_letter')).toHaveValue(
        'Six years building kitchens in solid oak; I can start in March.'
      )

      // AND: the record is read to him, marked by exactly one request
      await expect.poll(() => isUnread(request, filed.camille), { timeout: 10_000 }).toBe(false)
      expect(marks).toEqual([`/api/tables/applications/records/${filed.camille}/read`])

      // WHEN: he closes the panel
      await page.keyboard.press('Escape')
      await expect(panel(page)).toBeHidden()

      // THEN: Camille's row has lost its marker, and Hugo's still carries it
      await expect(row(page, 'Camille Roux')).not.toHaveAttribute('data-unread', 'true')
      await expect(row(page, 'Camille Roux')).not.toContainText('Unread')
      await expect(row(page, 'Hugo Martin')).toHaveAttribute('data-unread', 'true')

      // AND: a reload draws it read
      await inboxReady(page)
      await expect(row(page, 'Camille Roux')).not.toHaveAttribute('data-unread', 'true')

      // WHEN: he opens an opening, on a grid whose table does not track reading
      await page.goto('/openings')
      await row(page, 'Cabinet maker').getByText('Workshop').click()

      // THEN: the panel shows it, and, once closed, its row carries no marker
      // (an open modal panel takes the grid out of the accessibility tree)
      await expect(panel(page).getByLabel('team')).toHaveValue('Workshop')
      await page.keyboard.press('Escape')
      await expect(panel(page)).toBeHidden()
      await expect(row(page, 'Cabinet maker')).not.toHaveAttribute('data-unread', 'true')

      // WHEN: he goes back to the inbox and opens Hugo's application, still unread to him
      await inboxReady(page)
      await row(page, 'Hugo Martin').getByText('Upholsterer').click()
      await expect.poll(() => isUnread(request, filed.hugo), { timeout: 10_000 }).toBe(false)

      // THEN: the page sent exactly two marks, Camille's then Hugo's: none for the opening,
      // and no late or repeated mark from an earlier panel
      expect(marks).toEqual([
        `/api/tables/applications/records/${filed.camille}/read`,
        `/api/tables/applications/records/${filed.hugo}/read`,
      ])
    }
  )

  test(
    'APP-PAGES-DATATABLE-ROWEXPAND-017: a grid that declares no columns over a table that tracks reading builds one column per field and none for the read state, which only the row marker shows, and its panel offers no control for it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedMember, signIn }) => {
      // GIVEN: the inbox table, listed on a page whose grid declares no columns, and Théo already read Hugo's application
      await startServerWithSchema({
        ...inboxApp,
        pages: [
          {
            id: 'applications',
            name: 'applications',
            path: '/applications',
            meta: {
              lang: 'en-US',
              title: 'Applications',
              description: 'Applications to the studio',
            },
            components: [
              {
                type: 'table',
                dataSource: {
                  table: 'applications',
                  sort: [{ field: 'applicant', direction: 'asc' }],
                },
                rowExpand: true,
              },
            ],
          },
        ],
      })
      await createAuthenticatedMember(RECRUITER)
      const filed = await fileWeekApplications(request)
      await signIn(RECRUITER)
      expect(
        (await request.post(`/api/tables/applications/records/${filed.hugo}/read`)).status()
      ).toBe(200)

      // WHEN: Théo opens the inbox
      await inboxReady(page)

      // THEN: the grid has a column for each of the table's fields
      await expect(page.getByRole('columnheader', { name: 'Applicant' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Position' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Cover Letter' })).toBeVisible()

      // AND: no column for the read state, and no cell printing it as true or false
      await expect(page.getByRole('columnheader', { name: /unread/i })).toHaveCount(0)
      await expect(
        row(page, 'Camille Roux').getByRole('cell', { name: 'true', exact: true })
      ).toHaveCount(0)
      await expect(
        row(page, 'Hugo Martin').getByRole('cell', { name: 'false', exact: true })
      ).toHaveCount(0)

      // AND: the row marker still tells the unread row from the read one
      await expect(row(page, 'Camille Roux')).toHaveAttribute('data-unread', 'true')
      await expect(row(page, 'Hugo Martin')).not.toHaveAttribute('data-unread', 'true')

      // WHEN: he opens Camille's application beside the list
      await row(page, 'Camille Roux').getByText('Cabinet maker').click()

      // THEN: the panel shows her fields and offers no control for the read state
      await expect(panel(page).getByLabel('cover_letter')).toHaveValue(
        'Six years building kitchens in solid oak; I can start in March.'
      )
      await expect(panel(page).getByLabel(/unread/i)).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-ROWEXPAND-018: on tables that do not track reading, no row is drawn as unread: a field named unread keeps its column when the grid declares none, and a row whose count named unread is above zero carries no marker',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: a support desk whose tickets carry a checkbox "unread", ticked when the
      // customer's last email is still waiting, and whose customers count their unread
      // messages under the name "unread", each listed by a grid that declares no columns
      await startServerWithSchema(supportDeskApp)
      await createAuthenticatedMember(RECRUITER)
      await createAuthenticatedAdmin(HEAD)
      for (const fields of [
        { subject: 'Delivery date for order 4471', customer: 'Maison Vidal', unread: true },
        { subject: 'Invoice address change', customer: 'Garnier & Fils', unread: false },
      ]) {
        const created = await request.post('/api/tables/tickets/records', { data: { fields } })
        expect(created.status(), await created.text()).toBe(201)
      }
      const customerIds: (string | number)[] = []
      for (const company of ['Maison Vidal', 'Garnier & Fils']) {
        const customer = await request.post('/api/tables/customers/records', {
          data: { fields: { company } },
        })
        expect(customer.status(), await customer.text()).toBe(201)
        customerIds.push(((await customer.json()) as { readonly id: string | number }).id)
      }
      // A colleague writes to Maison Vidal, so one message is unread to the head of the desk
      await signIn(RECRUITER)
      const message = await request.post('/api/tables/messages/records', {
        data: { fields: { body: 'Order 4471 can leave on Friday.', customer: customerIds[0] } },
      })
      expect(message.status(), await message.text()).toBe(201)
      await signIn(HEAD)
      const unreadOf = async (id: string | number | undefined): Promise<unknown> => {
        const read = await request.get(`/api/tables/customers/records/${id}`)
        expect(read.status(), await read.text()).toBe(200)
        return ((await read.json()) as { readonly fields: Record<string, unknown> }).fields[
          'unread'
        ]
      }
      // Control: Maison Vidal's row carries a count named "unread" above zero, Garnier's zero
      expect(await unreadOf(customerIds[0])).toBe(1)
      expect(await unreadOf(customerIds[1])).toBe(0)

      // WHEN: the head of the desk opens the queue
      await page.goto('/tickets')
      await expect(row(page, 'Delivery date for order 4471')).toBeVisible()
      await expect(row(page, 'Invoice address change')).toBeVisible()

      // THEN: the field has its own column beside the others
      await expect(page.getByRole('columnheader', { name: 'Subject' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Customer' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Unread' })).toBeVisible()

      // AND: no row is drawn as unread, the ticked one included
      await expect(row(page, 'Delivery date for order 4471')).not.toHaveAttribute(
        'data-unread',
        'true'
      )
      await expect(row(page, 'Invoice address change')).not.toHaveAttribute('data-unread', 'true')
      expect(await firstCellWeight(page, 'Delivery date for order 4471')).toBe(
        await firstCellWeight(page, 'Invoice address change')
      )

      // AND: the row holds no hidden "Unread" label: its only "Unread" is the column header
      await expect(
        row(page, 'Delivery date for order 4471').getByText('Unread', { exact: true })
      ).toHaveCount(0)

      // WHEN: she opens the customers
      await page.goto('/customers')
      await expect(row(page, 'Maison Vidal')).toBeVisible()
      await expect(row(page, 'Garnier & Fils')).toBeVisible()

      // THEN: the grid's columns are the table's declared fields: the count is not one
      await expect(page.getByRole('columnheader', { name: 'Company' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Unread' })).toHaveCount(0)

      // AND: the customer with an unread message is not drawn as an unread row
      await expect(row(page, 'Maison Vidal')).not.toHaveAttribute('data-unread', 'true')
      await expect(row(page, 'Maison Vidal').getByText('Unread', { exact: true })).toHaveCount(0)
      expect(await firstCellWeight(page, 'Maison Vidal')).toBe(
        await firstCellWeight(page, 'Garnier & Fils')
      )
    }
  )

  test(
    'APP-PAGES-DATATABLE-ROWEXPAND-019: a create panel, a panel opened on a record that does not exist, and an inline expand mark nothing, while the next panel opened on an unread row marks it alone',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the inbox, a second page listing the same applications with an inline expand,
      // two applications Théo has not read, and every mark-read request the page sends
      await startServerWithSchema({
        ...inboxApp,
        pages: [
          ...inboxApp.pages,
          {
            id: 'applications-timeline',
            name: 'applications-timeline',
            path: '/applications/timeline',
            meta: {
              lang: 'en-US',
              title: 'Applications timeline',
              description: 'Applications as a timeline',
            },
            components: [
              {
                type: 'table',
                dataSource: {
                  table: 'applications',
                  sort: [{ field: 'applicant', direction: 'asc' }],
                },
                columns: [
                  { field: 'applicant', label: 'Applicant' },
                  { field: 'position', label: 'Position' },
                ],
                rowExpand: { placement: 'inline' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedMember(RECRUITER)
      await createAuthenticatedAdmin(HEAD)
      const filed = await fileWeekApplications(request)
      await signIn(RECRUITER)
      const marks: string[] = []
      page.on('request', (sent) => {
        if (sent.method() === 'POST' && new URL(sent.url()).pathname.endsWith('/read')) {
          marks.push(new URL(sent.url()).pathname)
        }
      })

      // WHEN: Théo opens a new application from the inbox's address
      await page.goto('/applications?record=new')

      // THEN: the panel opens empty, to create one
      await expect(panel(page)).toBeVisible()
      await expect(panel(page).getByLabel('applicant')).toHaveValue('')

      // WHEN: he opens the address of an application that does not exist
      const missingRead = page.waitForResponse(
        (answer) =>
          answer.request().method() === 'GET' &&
          new URL(answer.url()).pathname === '/api/tables/applications/records/999'
      )
      await page.goto('/applications?record=999')

      // THEN: the panel's read of it answers 404
      expect((await missingRead).status()).toBe(404)

      // WHEN: he expands Camille's application inline on the timeline
      await page.goto('/applications/timeline')
      await inlineToggle(page, 'Camille Roux').click()

      // THEN: her cover letter is drawn under her row
      await expect(inlineToggle(page, 'Camille Roux')).toHaveAttribute('aria-expanded', 'true')
      await expect(
        rowUnder(page, 'Camille Roux').getByText(
          'Six years building kitchens in solid oak; I can start in March.'
        )
      ).toBeVisible()

      // WHEN: he then opens Hugo's application in the inbox's panel
      await inboxReady(page)
      await row(page, 'Hugo Martin').getByText('Upholsterer').click()
      await expect.poll(() => isUnread(request, filed.hugo), { timeout: 10_000 }).toBe(false)

      // THEN: the page sent one mark, Hugo's: none from the create panel, the missing record
      // or the inline expand, before or after
      expect(marks).toEqual([`/api/tables/applications/records/${filed.hugo}/read`])

      // AND: Camille's application, expanded inline, is still unread to him
      expect(await isUnread(request, filed.camille)).toBe(true)
    }
  )
})
