/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the table **inline add-row**: a trailing row under the
 * last record that creates a new record on its first commit.
 *
 * Source: src/presentation/islands/data-table/island/table-content.tsx
 *   → src/presentation/islands/data-table/body.tsx
 *   → src/presentation/islands/data-table/add-row.tsx
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-table.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-TABLE-ADD-ROW
 *
 * The trailing ROW is a keyboard-native way to create a record — no dialog, no context switch. It
 * shares the `canCreate` gate with every other create control of the page, and a role that may not
 * create sees no row at all: absent rather than disabled.
 *
 * THE CONTRACT. The DOM hooks these specs read: `tr[data-add-row]` the trailing row, always last in
 * `<tbody>` `[data-add-row] button` (role button) the resting "+ New row" trigger `tr[data-add-row]
 * td[data-field]` one activated cell per column, once opened
 *
 *   AR1  The trailing row is always the LAST row of `<tbody>`, above the
 *        summary footer, and exists whenever `canCreate` is true — even on an
 *        empty table.
 *   AR2  Activating it and committing a value creates a real record (POST,
 *        read back through the API) and the grid grows a FRESH trailing row.
 *   AR3  Escape on an unsaved trailing row discards it — no record, no
 *        partial write — and it returns to its resting state.
 *   AR4  A required column left empty refuses the commit, names the column in
 *        the error, and keeps whatever was already typed in the row.
 *   AR5  A `relationship` column in the trailing row opens the SAME searchable
 *        picker the grid already uses for an existing row's relationship cell
 *        (`record-picker-editor.tsx`) — not the create-record DIALOG's
 *        skip-relationship behaviour.
 *   AR6  `canCreate: false` removes the trailing row entirely (anti-enumeration
 *        — absent, not disabled), matching the rule of the page's other create controls.
 *   AR7  On a grouped grid, each group gets its OWN trailing row, and the
 *        group's value is prefilled into the field that drives the grouping.
 *   AR8  A `code` column in the trailing row accepts a multi-line snippet — the
 *        same CodeMirror surface an EXISTING row's `code` cell already opens.
 *
 * A CONTROL WORTH NAMING. `-006` asserts that a role that cannot create sees no row, which is
 * trivially true when NO role sees a row, so it also proves that the row DOES appear for an admin
 * on the identical config.
 *
 * NO SNAPSHOT ASSERTIONS. Every claim is read from `data-*` attributes, roles,
 * or the record written to the database — never from a pixel or an ARIA-tree
 * baseline.
 */

const FULL_ACCESS = { read: 'all', create: 'all', update: 'all', delete: 'all' } as const

/** A `deals` table with a linked `companies` table, for the relationship-cell spec. */
const dealsWithCompaniesApp = {
  name: 'datatable-add-row',
  tables: [
    {
      id: 2,
      name: 'companies',
      permissions: FULL_ACCESS,
      fields: [{ name: 'name', type: 'single-line-text' }],
    },
    {
      id: 1,
      name: 'deals',
      permissions: FULL_ACCESS,
      fields: [
        { name: 'name', type: 'single-line-text', required: true },
        {
          name: 'company',
          type: 'relationship',
          relatedTable: 'companies',
          relationType: 'many-to-one',
          displayField: 'name',
        },
        { name: 'amount', type: 'number' },
        { name: 'stage', type: 'single-line-text' },
      ],
    },
  ],
  pages: [
    {
      name: 'deals',
      path: '/deals',
      components: [
        {
          type: 'table',
          dataSource: { table: 'deals' },
          columns: [
            { field: 'name', label: 'Deal', editable: true },
            { field: 'company', label: 'Company', editable: true },
            { field: 'amount', label: 'Amount', editable: true },
            { field: 'stage', label: 'Stage', editable: true },
          ],
          summary: [{ field: 'amount', function: 'sum' }],
        },
      ],
    },
  ],
} as const

/** A four-row grid with no relationship column — the plain-CRUD baseline. */
const dealsApp = {
  name: 'datatable-add-row-plain',
  tables: [
    {
      id: 1,
      name: 'deals',
      permissions: FULL_ACCESS,
      fields: [
        { name: 'name', type: 'single-line-text', required: true },
        { name: 'amount', type: 'number' },
        { name: 'stage', type: 'single-line-text' },
      ],
    },
  ],
  pages: [
    {
      name: 'deals',
      path: '/deals',
      components: [
        {
          type: 'table',
          dataSource: { table: 'deals' },
          columns: [
            { field: 'name', label: 'Deal', editable: true },
            { field: 'amount', label: 'Amount', editable: true },
            { field: 'stage', label: 'Stage', editable: true },
          ],
        },
      ],
    },
  ],
} as const

/**
 * The same grid bound to a view of `deals` grouped by stage. Grouping is
 * configuration on the table — a view's `groupBy` — and the grid binds that
 * view; a page component declares no `groupBy` of its own. The admin
 * who opens it may write the table, so the view-bound grid keeps its trailing
 * rows.
 */
const groupedDealsApp = {
  ...dealsApp,
  tables: [
    {
      ...dealsApp.tables[0],
      views: [
        {
          id: 'deals_by_stage',
          name: 'Deals by stage',
          groupBy: { field: 'stage', direction: 'asc' },
        },
      ],
    },
  ],
  pages: [
    {
      ...dealsApp.pages[0],
      components: [
        {
          ...dealsApp.pages[0].components[0],
          dataSource: { table: 'deals', view: 'deals_by_stage' },
        },
      ],
    },
  ],
} as const

/** A grid carrying a `code` column, for the trailing row's own editor dispatch. */
const dealsWithSnippetApp = {
  name: 'datatable-add-row-code',
  tables: [
    {
      id: 1,
      name: 'deals',
      permissions: FULL_ACCESS,
      fields: [
        { name: 'name', type: 'single-line-text', required: true },
        { name: 'snippet', type: 'code', language: 'sql' },
      ],
    },
  ],
  pages: [
    {
      name: 'deals',
      path: '/deals',
      components: [
        {
          type: 'table',
          dataSource: { table: 'deals' },
          columns: [
            { field: 'name', label: 'Deal', editable: true },
            { field: 'snippet', label: 'Snippet', editable: true },
          ],
        },
      ],
    },
  ],
} as const

const seedDeals = async (executeQuery: (sql: string) => Promise<unknown>): Promise<void> => {
  await executeQuery(
    `INSERT INTO deals (name, amount, stage) VALUES
      ('Pilot rollout', 12000, 'prospect'),
      ('Annual renewal', 48000, 'won'),
      ('Scanner fleet', 7500, 'prospect')`
  )
}

/** The trailing row, however it currently renders (present or not). */
const addRow = (page: Page) => page.locator('tr[data-add-row]')

/** The resting-state trigger inside the trailing row. */
const addRowTrigger = (page: Page) =>
  addRow(page).getByRole('button', { name: /new (row|record)/i })

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-ADD-ROW: Inline add row', () => {
  test(
    'APP-PAGES-DATATABLE-ADDROW-001: a trailing row sits last in the body, above the summary',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a grid with a summary footer, so "above the summary" is a real
      // constraint and not vacuously true
      await startServerWithSchema(dealsWithCompaniesApp)
      await seedDeals(executeQuery)

      // WHEN: the grid page loads
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')

      // GIVEN (control): the summary footer really is there
      await expect(page.locator('tfoot[data-summary="true"]')).toHaveCount(1)

      // THEN: exactly one trailing row exists.
      await expect(addRow(page)).toHaveCount(1)

      // AND: it is the LAST child of `<tbody>` — after every record, never
      // interleaved between them.
      const lastBodyRow = page.locator('tbody tr').last()
      await expect(lastBodyRow).toHaveAttribute('data-add-row', 'true')

      // AND: `<tbody>` itself precedes `<tfoot>` in the DOM, which is what
      // makes "above the summary" true rather than merely styled to look it.
      const bodyThenFoot = await page.evaluate(() => {
        const body = document.querySelector('tbody')
        const foot = document.querySelector('tfoot[data-summary="true"]')
        if (!body || !foot) return false
        return !!(body.compareDocumentPosition(foot) & Node.DOCUMENT_POSITION_FOLLOWING)
      })
      expect(bodyThenFoot).toBe(true)
    }
  )

  test(
    'APP-PAGES-DATATABLE-ADDROW-002: typing then committing creates a record and grows a fresh trailing row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      await startServerWithSchema(dealsApp)
      await seedDeals(executeQuery)
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')

      // GIVEN: three records exist before anything is typed
      const before = await (await request.get('/api/tables/1/records')).json()
      expect(before.records).toHaveLength(3)

      // WHEN: the trailing row is activated and a value is typed and committed
      await addRowTrigger(page).click()
      const nameInput = addRow(page).locator('td[data-field="name"] input')
      await expect(nameInput).toBeFocused()
      await nameInput.fill('Extension phase 2')
      await nameInput.press('Enter')

      // THEN: a FOURTH record exists, read back through the API — a repainted
      // row over an unwritten record is the "confident and wrong" shape this
      // suite exists to catch.
      await expect(async () => {
        const after = await (await request.get('/api/tables/1/records')).json()
        expect(after.records).toHaveLength(4)
        expect(after.records.at(-1).fields.name).toBe('Extension phase 2')
      }).toPass({ timeout: 10_000 })

      // AND: the grid grew a FRESH trailing row rather than leaving the
      // committed row as the new "last row forever" — exactly one still exists.
      await expect(addRow(page)).toHaveCount(1)
      await expect(addRowTrigger(page)).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-ADDROW-003: Escape discards the unsaved row without writing anything',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a grid with a trailing row
      await startServerWithSchema(dealsApp)
      await seedDeals(executeQuery)
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')

      // WHEN: the row is activated, a draft is typed, then abandoned with Escape
      await addRowTrigger(page).click()
      const nameInput = addRow(page).locator('td[data-field="name"] input')
      await nameInput.fill('this must never be written')
      await nameInput.press('Escape')

      // THEN: it returns to the resting trigger — not a blanked-but-still-open
      // input, which would look discarded while staying a live draft.
      await expect(addRowTrigger(page)).toBeVisible()

      // AND: nothing was written. No record exists with this row's text, and
      // the total count is unchanged.
      const after = await (await request.get('/api/tables/1/records')).json()
      expect(after.records).toHaveLength(3)
      expect(
        after.records.some((r: { fields: { name: string } }) =>
          r.fields.name.includes('never be written')
        )
      ).toBe(false)
    }
  )

  test(
    'APP-PAGES-DATATABLE-ADDROW-004: a missing required field refuses the commit, names the column, and keeps what was typed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: `name` (labelled "Deal") is the required column
      await startServerWithSchema(dealsApp)
      await seedDeals(executeQuery)
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')

      // WHEN: the row is activated, `amount` is filled but `name` is left
      // empty, and a commit is attempted from the filled cell
      await addRowTrigger(page).click()
      const amountInput = addRow(page).locator('td[data-field="amount"] input')
      await amountInput.fill('9800')
      await amountInput.press('Enter')

      // THEN: the refusal names the missing column, in the same wording the
      // rest of the suite already establishes (`${field.label} is required`,
      // `auth-form-validation.ts:31`).
      await expect(page.getByText(/Deal is required/i)).toBeVisible()

      // AND: nothing was created
      const after = await (await request.get('/api/tables/1/records')).json()
      expect(after.records).toHaveLength(3)

      // AND: the row stayed open with what was already typed — a refusal that
      // also erased the draft would punish the reader twice for one mistake.
      await expect(amountInput).toHaveValue('9800')
    }
  )

  test(
    'APP-PAGES-DATATABLE-ADDROW-005: a relationship column opens its record picker in the trailing row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: `company` links to `companies`, displayed by `name`
      await startServerWithSchema(dealsWithCompaniesApp)
      await seedDeals(executeQuery)
      await executeQuery("INSERT INTO companies (name) VALUES ('Acme Corp'), ('Lorem Scan SARL')")
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')

      // WHEN: the trailing row is activated and its `company` cell is opened
      await addRowTrigger(page).click()
      await addRow(page).locator('td[data-field="company"]').click()

      // THEN: the same searchable picker the grid already uses for an
      // existing row's relationship cell appears — `role="combobox"`, and its
      // placeholder names the declared `displayField`
      // (`record-picker-editor.tsx:93`), never a bare numeric id box.
      const search = page.getByRole('combobox')
      await expect(search).toBeVisible()
      await search.fill('Acme')
      await expect(page.getByRole('option', { name: 'Acme Corp' })).toBeVisible()

      // WHEN: the candidate is chosen and the row is completed and committed
      await page.getByRole('option', { name: 'Acme Corp' }).click()
      const nameInput = addRow(page).locator('td[data-field="name"] input')
      await nameInput.fill('Kiosk pilot')
      await nameInput.press('Enter')

      // THEN: the new record was created ALREADY LINKED — the foreign key,
      // not the label, is what got written.
      await expect(async () => {
        const records = (await (await request.get('/api/tables/1/records')).json()).records
        const created = records.find(
          (r: { fields: { name: string } }) => r.fields.name === 'Kiosk pilot'
        )
        expect(created).toBeDefined()
        expect(String(created.fields.company)).toBe('1')
      }).toPass({ timeout: 10_000 })
    }
  )

  // -------------------------------------------------------------------------
  // 008 — the trailing row's `code` cell
  //
  // An EXISTING row's `code` cell opens CodeMirror: `code` is in `WIDGET_EDITORS`
  // (`editors/editor-registry.tsx`) and `APP-PAGES-DATATABLE-CELLEDITOR-015` pins it. The TRAILING
  // row's `code` cell opens the same surface.
  //
  // ─── WHY IT MATTERS ────────────────────────────────────────────────────────
  //
  // An `<input type="text">` holds no newline. A grid that drew one here could CORRECT a stored
  // multi-line snippet and not CREATE one: the same operator, one row apart, would get two
  // different answers about whether a query can have a second line. That is the user-visible fact
  // this pins — not "the widget is wrong", which would pass on any editor at all.
  //
  // The assertion is the absence of `input[type=text]` in that cell, which
  // passes only once `code` opens a surface. The control is the `name` column in
  // the same row — a real text column, which must keep its text box. Without it,
  // "no text input" would also pass on a trailing row that failed to activate at
  // all.
  //
  // ─── FOUR CONSEQUENCES OF OPENING AN EDITOR HERE ───────────────────────────
  //
  // Opening the editor changes four things beyond the widget:
  //  - the resting cell's verb. `code` and `rich-text` are written, not chosen from, so both read
  //    "Write <column>…" where every other picked control reads "Pick <column>…".
  //  - Enter does not commit the row from that cell — it inserts a newline, because the keystroke
  //    belongs to the surface: a code cell whose Enter committed could not hold the second line
  //    this pins.
  //  - Escape KEEPS the draft in the code editor where it DISCARDS the row everywhere else in
  //    this file, `-003` included. `rich-text` does the same.
  //  - Tab does not advance from a picked control; `-009` of the cell-editor file records that
  //    rather than this one.
  // -------------------------------------------------------------------------

  test(
    'APP-PAGES-DATATABLE-ADDROW-008: a code column in the trailing row accepts a multi-line snippet',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a grid whose trailing row has to collect a `code` column
      await startServerWithSchema(dealsWithSnippetApp)
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')

      // WHEN: the trailing row is activated and its `snippet` cell is opened
      await addRowTrigger(page).click()
      await addRow(page).locator('td[data-field="snippet"]').click()

      // THEN (control): the plain text column beside it still draws a text box,
      // so the row IS active and the assertion below is about `code` rather than
      // about a row that never opened.
      await expect(
        addRow(page).locator('td[data-field="name"] input[type="text"]'),
        'the trailing row did not activate, so nothing below is about the code column'
      ).toHaveCount(1)

      // AND: the code cell is NOT a single-line text box. It is the same CodeMirror surface an
      // existing row's cell opens.
      await expect(
        addRow(page).locator('td[data-field="snippet"] input[type="text"]'),
        'a new row collects code in a text input, which cannot hold the newline the same column accepts one row up'
      ).toHaveCount(0)
      await expect(page.locator('.cm-editor')).toBeVisible()

      // WHEN: a two-line snippet is typed
      const surface = page.locator('.cm-editor .cm-content')
      await surface.click()
      await page.keyboard.type('SELECT name')
      await page.keyboard.press('Enter')
      await page.keyboard.type('FROM deals')

      // THEN: Enter opened a second line rather than committing the row — the
      // difference a text input cannot express at all.
      await expect(page.locator('.cm-editor .cm-line')).toHaveCount(2)
    }
  )

  test(
    'APP-PAGES-DATATABLE-ADDROW-006: canCreate: false removes the trailing row, not just disables it',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: only `admin` may create deals
      await startServerWithSchema({
        name: 'datatable-add-row-perms',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'deals',
            permissions: { read: 'all', create: ['admin'], update: 'all', delete: 'all' },
            fields: [
              { name: 'name', type: 'single-line-text', required: true },
              { name: 'amount', type: 'number' },
              { name: 'stage', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'deals',
            path: '/deals',
            components: [
              { type: 'table', dataSource: { table: 'deals' }, columns: [{ field: 'name' }] },
            ],
          },
        ],
      })
      await seedDeals(executeQuery)

      // GIVEN (control): an admin, who CAN create, sees the row — so a zero
      // count for the member below means "this role is exempt", not "the
      // feature never shipped".
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')
      await expect(addRow(page)).toHaveCount(1)

      // WHEN: a member without create access opens the same page
      await createAuthenticatedMember({ email: 'member@example.com', password: 'MemberPass123!' })
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')

      // THEN: no trailing row at all — absent, not present-but-disabled.
      // Anti-enumeration: a role never learns an action exists that it cannot
      // perform.
      await expect(addRow(page)).toHaveCount(0)

      // AND: a button to create a record follows the identical rule: this role is offered none.
      await expect(page.getByRole('button', { name: /new record/i })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-ADDROW-007: a grouped table gets one trailing row per group, prefilled with the group value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the grid binds a view of the deals grouped by `stage`
      await startServerWithSchema(groupedDealsApp)
      await seedDeals(executeQuery)
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')

      // GIVEN (control): grouping really did split the grid into two groups
      // (`prospect`, `won`), so a per-group row count below is not vacuous
      await expect(page.locator('tr[data-group-header="true"]')).toHaveCount(2)

      // THEN: TWO trailing rows exist — one per group — not one shared row
      // for the whole grid
      await expect(addRow(page)).toHaveCount(2)

      // WHEN: the trailing row under the `prospect` group is activated and
      // completed with only a name
      const prospectGroup = page.locator('tr[data-group-header="true"][data-group="prospect"]')
      const prospectAddRow = prospectGroup.locator('xpath=following-sibling::tr[@data-add-row][1]')
      await prospectAddRow.getByRole('button', { name: /new (row|record)/i }).click()
      const nameInput = prospectAddRow.locator('td[data-field="name"] input')
      await nameInput.fill('Regional rollout')
      await nameInput.press('Enter')

      // THEN: the created record carries `stage: 'prospect'` even though the
      // reader never typed it — the value came from the group it was created
      // in, the same way an Airtable/Notion grouped-add prefills the group.
      await expect(async () => {
        const records = (await (await request.get('/api/tables/1/records')).json()).records
        const created = records.find(
          (r: { fields: { name: string } }) => r.fields.name === 'Regional rollout'
        )
        expect(created).toBeDefined()
        expect(created.fields.stage).toBe('prospect')
      }).toPass({ timeout: 10_000 })
    }
  )

  // ==========================================================================
  // REGRESSION — the workflow: an operator adds three deals to a grouped grid
  // without ever leaving the trailing row, and is stopped once by validation.
  // ==========================================================================
  test(
    'APP-PAGES-DATATABLE-ADDROW-REGRESSION: an operator adds records inline, grouped and linked',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      await startServerWithSchema(dealsWithCompaniesApp)
      await seedDeals(executeQuery)
      await executeQuery("INSERT INTO companies (name) VALUES ('Acme Corp')")
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')

      await test.step('APP-PAGES-DATATABLE-ADDROW-001: the trailing row sits last, above the summary', async () => {
        await expect(addRow(page)).toHaveCount(1)
        const lastBodyRow = page.locator('tbody tr').last()
        await expect(lastBodyRow).toHaveAttribute('data-add-row', 'true')
      })

      await test.step('APP-PAGES-DATATABLE-ADDROW-005: a linked record is created already joined', async () => {
        await addRowTrigger(page).click()
        await addRow(page).locator('td[data-field="company"]').click()
        const search = page.getByRole('combobox')
        await search.fill('Acme')
        await page.getByRole('option', { name: 'Acme Corp' }).click()
        const nameInput = addRow(page).locator('td[data-field="name"] input')
        await nameInput.fill('Kiosk pilot')
        await nameInput.press('Enter')

        await expect(async () => {
          const records = (await (await request.get('/api/tables/1/records')).json()).records
          expect(records).toHaveLength(4)
        }).toPass({ timeout: 10_000 })
      })

      await test.step('APP-PAGES-DATATABLE-ADDROW-004: a required field left empty is refused and named', async () => {
        await addRowTrigger(page).click()
        const amountInput = addRow(page).locator('td[data-field="amount"] input')
        await amountInput.fill('5000')
        await amountInput.press('Enter')
        await expect(page.getByText(/Deal is required/i)).toBeVisible()
        const records = (await (await request.get('/api/tables/1/records')).json()).records
        expect(records).toHaveLength(4)
      })

      await test.step('APP-PAGES-DATATABLE-ADDROW-003: Escape discards the refused draft cleanly', async () => {
        const amountInput = addRow(page).locator('td[data-field="amount"] input')
        await amountInput.press('Escape')
        await expect(addRowTrigger(page)).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-ADDROW-002: a plain commit still grows a fresh trailing row', async () => {
        await addRowTrigger(page).click()
        const nameInput = addRow(page).locator('td[data-field="name"] input')
        await nameInput.fill('Onboarding pack')
        await nameInput.press('Enter')
        await expect(async () => {
          const records = (await (await request.get('/api/tables/1/records')).json()).records
          expect(records).toHaveLength(5)
        }).toPass({ timeout: 10_000 })
        await expect(addRow(page)).toHaveCount(1)
      })

      {
        await test.step('APP-PAGES-DATATABLE-ADDROW-REGRESSION-2: the trailing row honours role permissions, grouping and a written surface — APP-PAGES-DATATABLE-ADDROW-006: canCreate: false removes the trailing row, not just disables it', async () => {
          await startServerWithSchema(
            {
              name: 'datatable-add-row-perms-regression',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'deals',
                  permissions: { read: 'all', create: ['admin'], update: 'all', delete: 'all' },
                  fields: [
                    { name: 'name', type: 'single-line-text', required: true },
                    { name: 'amount', type: 'number' },
                    { name: 'stage', type: 'single-line-text' },
                  ],
                },
              ],
              pages: [
                {
                  name: 'deals',
                  path: '/deals',
                  components: [
                    {
                      type: 'table',
                      dataSource: { table: 'deals' },
                      columns: [{ field: 'name' }],
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await seedDeals(executeQuery)

          await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
          await page.goto('/deals')
          await waitForIslandReady(page, '[data-island="table"]')
          await expect(addRow(page)).toHaveCount(1)

          await createAuthenticatedMember({
            email: 'member@example.com',
            password: 'MemberPass123!',
          })
          await page.goto('/deals')
          await waitForIslandReady(page, '[data-island="table"]')
          await expect(addRow(page)).toHaveCount(0)
        })

        await test.step('APP-PAGES-DATATABLE-ADDROW-007: a grouped table gets one trailing row per group', async () => {
          await startServerWithSchema(groupedDealsApp)
          await seedDeals(executeQuery)
          await page.goto('/deals')
          await waitForIslandReady(page, '[data-island="table"]')

          await expect(page.locator('tr[data-group-header="true"]')).toHaveCount(2)
          await expect(addRow(page)).toHaveCount(2)

          const prospectGroup = page.locator('tr[data-group-header="true"][data-group="prospect"]')
          const prospectAddRow = prospectGroup.locator(
            'xpath=following-sibling::tr[@data-add-row][1]'
          )
          await prospectAddRow.getByRole('button', { name: /new (row|record)/i }).click()
          const nameInput = prospectAddRow.locator('td[data-field="name"] input')
          await nameInput.fill('Regional rollout')
          await nameInput.press('Enter')

          await expect(async () => {
            const records = (await (await request.get('/api/tables/1/records')).json()).records
            const created = records.find(
              (r: { fields: { name: string } }) => r.fields.name === 'Regional rollout'
            )
            expect(created).toBeDefined()
            expect(created.fields.stage).toBe('prospect')
          }).toPass({ timeout: 10_000 })
        })

        await test.step('APP-PAGES-DATATABLE-ADDROW-008: a code column in the trailing row accepts a multi-line snippet', async () => {
          // The `deals` table carries `amount` and `stage` here where the
          // standalone `-008` app does not. A re-boot inside one test KEEPS the
          // database, so a config that merely omits the columns the step above
          // declared is read as a request to DROP them — which the migration
          // guard refuses outright ("requires confirmation ... allowDestructive").
          // Declaring the union is additive and boots; the page still draws only
          // the two columns this criterion is about.
          await startServerWithSchema({
            ...dealsWithSnippetApp,
            tables: [
              {
                ...dealsWithSnippetApp.tables[0],
                fields: [
                  ...dealsWithSnippetApp.tables[0].fields,
                  { name: 'amount', type: 'number' },
                  { name: 'stage', type: 'single-line-text' },
                ],
              },
            ],
          })
          await page.goto('/deals')
          await waitForIslandReady(page, '[data-island="table"]')

          await addRowTrigger(page).click()
          await addRow(page).locator('td[data-field="snippet"]').click()

          // The control: the plain text column beside it still draws a text box,
          // so the row IS active and what follows is about `code` rather than
          // about a row that never opened.
          await expect(
            addRow(page).locator('td[data-field="name"] input[type="text"]'),
            'the trailing row did not activate, so nothing below is about the code column'
          ).toHaveCount(1)
          await expect(
            addRow(page).locator('td[data-field="snippet"] input[type="text"]')
          ).toHaveCount(0)
          await expect(page.locator('.cm-editor')).toBeVisible()

          const surface = page.locator('.cm-editor .cm-content')
          await surface.click()
          await page.keyboard.type('SELECT name')
          await page.keyboard.press('Enter')
          await page.keyboard.type('FROM deals')

          // Enter opened a second line rather than committing the row — the
          // difference a text input cannot express at all.
          await expect(page.locator('.cm-editor .cm-line')).toHaveCount(2)
        })
      }

      {
        await test.step('APP-PAGES-DATATABLE-ADDROW-REGRESSION-3: the trailing row offers only what its reader may write', async () => {
          await startServerWithSchema(addRowPermissionsApp, { freshDatabase: true })
          await createAuthenticatedMember({ email: 'omar@pipeline.example' })
        })

        await test.step('APP-PAGES-DATATABLE-ADDROW-009: the trailing row offers an input only for the fields its reader may write', async () => {
          await page.goto('/deals')
          await waitForIslandReady(page, '[data-island="table"]')
          await addRowTrigger(page).click()
          await expect(addRow(page).locator('td[data-field="name"] input')).toBeVisible()
          await expect(
            addRow(page).locator(
              'td[data-field="cost_centre"] :is(input, select, textarea, [role="combobox"])'
            )
          ).toHaveCount(0)
        })
      }

      await test.step('APP-PAGES-DATATABLE-ADDROW-011: an empty state offers no create button to a reader who may not create', async () => {
        await startServerWithSchema(emptySuppliersApp, { freshDatabase: true })
        await createAuthenticatedMember({ email: 'noe.apprenti@atelier-leclerc.example' })
        await page.goto('/suppliers')
        await waitForIslandReady(page, '[data-island="table"]')
        await expect(emptyStateRow(page)).toContainText('Suppliers has no records yet')
        await expect(emptyStateRow(page).getByRole('button')).toHaveCount(0)
        await expect(addRow(page)).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATATABLE-ADDROW-010: an empty table offers its first record from the empty state, a button named for the record', async () => {
        await createAuthenticatedAdmin({
          email: 'marion.leclerc@atelier-leclerc.example',
          password: 'Menuiserie2026!',
        })
        await page.goto('/suppliers')
        await waitForIslandReady(page, '[data-island="table"]')
        const firstRecord = emptyStateRow(page).getByRole('button', {
          name: 'New supplier',
          exact: true,
        })
        await expect(firstRecord).toBeVisible()
        await firstRecord.focus()
        await page.keyboard.press('Enter')
        const name = addRow(page).locator('td[data-field="name"] input')
        await expect(name).toBeFocused()
        await name.fill('Scierie Moreau')
        await name.press('Enter')
        await expect(async () => {
          const read = await (await page.request.get('/api/tables/1/records')).json()
          expect(read.records).toHaveLength(1)
          expect(read.records[0].fields.name).toBe('Scierie Moreau')
        }).toPass({ timeout: 10_000 })
        await expect(page.locator('tbody tr', { hasText: 'Scierie Moreau' })).toBeVisible()
        await expect(page.getByText('Suppliers has no records yet')).toHaveCount(0)

        await page.goto('/price-lists')
        await waitForIslandReady(page, '[data-island="table"]')
        await expect(
          emptyStateRow(page).getByRole('button', { name: 'New record', exact: true })
        ).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-ADDROW-013: a grid whose filter leaves several values possible gives the record typed in it none of them', async () => {
        await startServerWithSchema(invoiceLinesApp, { freshDatabase: true })
        await executeQuery(
          "INSERT INTO invoices (title) VALUES ('Office plants, May'), ('Watering visits, June')"
        )
        await executeQuery(
          "INSERT INTO invoice_lines (label, quantity, invoice) VALUES ('Ficus', 2, 1), ('Weekly visit', 4, 2)"
        )
        await page.goto('/recent-lines')
        await waitForIslandReady(page, '[data-island="table"]')
        await expect(lineRows(page)).toHaveCount(2)
        await typeLine(page, 'Plant food', '1')
        await expect.poll(() => lineOf(page, 'Plant food')).toMatchObject({ quantity: 1 })
        expect((await lineOf(page, 'Plant food'))?.['invoice'] ?? null).toBeNull()
      })

      await test.step('APP-PAGES-DATATABLE-ADDROW-012: a line typed in a grid that shows the lines of one record belongs to that record, from the first line on', async () => {
        await executeQuery("INSERT INTO invoices (title) VALUES ('Repotting, July')")
        await page.goto('/invoices/3')
        await waitForIslandReady(page, '[data-island="table"]')
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Repotting, July')
        await typeLine(page, 'Clay pots', '6')
        await expect(page.locator('tbody tr', { hasText: 'Clay pots' })).toBeVisible()
        await expect.poll(() => lineOf(page, 'Clay pots')).toMatchObject({ invoice: '3' })

        await typeLine(page, 'Potting soil', '2')
        await expect.poll(() => lineOf(page, 'Potting soil')).toMatchObject({ invoice: '3' })
        await page.reload()
        await waitForIslandReady(page, '[data-island="table"]')
        await expect(lineRows(page)).toHaveCount(2)

        await page.goto('/invoices/1')
        await waitForIslandReady(page, '[data-island="table"]')
        await expect(lineRows(page)).toHaveCount(1)
        await expect(lineRows(page)).toContainText('Ficus')
      })

      await test.step('APP-PAGES-DATATABLE-ADDROW-015: a record typed in a grid that reads through a view takes the values the view leaves possible, the reader herself included, and stays in the grid', async () => {
        await startServerWithSchema(leadsByViewApp, { freshDatabase: true })
        const { user: lena } = await createAuthenticatedMember({ email: 'lena@agency.example' })
        await page.goto('/my-leads')
        await waitForIslandReady(page, '[data-island="table"]')
        await typeLead(page, 'Halden Print')
        await expect
          .poll(() => leadOf(page, 'Halden Print'))
          .toMatchObject({ stage: 'Lead', owner: expect.anything() })
        expect(JSON.stringify((await leadOf(page, 'Halden Print'))?.['owner'])).toContain(lena.id)
        await page.reload()
        await waitForIslandReady(page, '[data-island="table"]')
        await expect(lineRows(page)).toHaveCount(1)
        await expect(lineRows(page)).toContainText('Halden Print')
      })

      await test.step('APP-PAGES-DATATABLE-ADDROW-016: a grid that reads through a view leaving several values possible gives a new record none of them, and one whose value the reader may not write creates the record without it', async () => {
        await page.goto('/leads-and-clients')
        await waitForIslandReady(page, '[data-island="table"]')
        await typeLead(page, 'Moor Bakery')
        await expect.poll(() => leadOf(page, 'Moor Bakery')).toBeDefined()
        expect((await leadOf(page, 'Moor Bakery'))?.['stage'] ?? null).toBeNull()

        await page.goto('/lyon')
        await waitForIslandReady(page, '[data-island="table"]')
        await typeLead(page, 'Quai Studio')
        await expect.poll(() => leadOf(page, 'Quai Studio')).toBeDefined()
        expect((await leadOf(page, 'Quai Studio'))?.['office'] ?? null).toBeNull()
      })
    }
  )

  // ── The trailing row under field permissions (US-PAGES-DATA-COMPONENTS-DATA-TABLE-ADD-ROW) ──
  //
  // The records API refuses a create that writes a field its caller may not
  // write, so the trailing row must not offer an input for one. The deal name,
  // which the reader may write, is the control that the row opens at all.

  test(
    'APP-PAGES-DATATABLE-ADDROW-009: the trailing row offers an input only for the fields its reader may write',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: a deal grid showing the name and the cost centre, and Omar, a
      // member who may create deals but not write their cost centre
      await startServerWithSchema(addRowPermissionsApp)
      await createAuthenticatedMember({ email: 'omar@pipeline.example' })

      // AND: the records API lists deals to Omar
      expect((await page.request.get('/api/tables/deals/records')).status()).toBe(200)

      // WHEN: he opens the trailing row
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')
      await addRowTrigger(page).click()

      // THEN: he may type the deal name
      await expect(addRow(page).locator('td[data-field="name"] input')).toBeVisible()

      // AND: the cost centre offers no input
      await expect(
        addRow(page).locator(
          'td[data-field="cost_centre"] :is(input, select, textarea, [role="combobox"])'
        )
      ).toHaveCount(0)
    }
  )

  // ── The first record of an empty table (APP-PAGES-DATATABLE-ADDROW-010, -011) ──
  //
  // DEC-1812. An empty grid's « Suppliers has no records yet » carries the next step itself: a
  // button named for the record, under the message, that opens the SAME trailing row. The trailing
  // row's own quiet « + New row » stays where it is, below.

  test(
    'APP-PAGES-DATATABLE-ADDROW-010: an empty table offers its first record from the empty state, a button named for the record that opens the trailing row ready to type',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a joinery's two empty tables, suppliers (which declares its
      // singular label) and price lists (which does not), and the admin, who may
      // create in both
      await startServerWithSchema(emptySuppliersApp)
      await createAuthenticatedAdmin({
        email: 'marion.leclerc@atelier-leclerc.example',
        password: 'Menuiserie2026!',
      })

      // WHEN: she opens the suppliers grid
      await page.goto('/suppliers')
      await waitForIslandReady(page, '[data-island="table"]')

      // THEN: the empty state says the table is empty, and under the message
      // offers the next step, named for the record
      const emptyState = emptyStateRow(page)
      await expect(emptyState).toContainText('Suppliers has no records yet')
      const firstRecord = emptyState.getByRole('button', { name: 'New supplier', exact: true })
      await expect(firstRecord).toBeVisible()

      // WHEN: she reaches it by keyboard and presses Enter
      await firstRecord.focus()
      await expect(firstRecord).toBeFocused()
      await page.keyboard.press('Enter')

      // THEN: the trailing row is open, its first control focused, ready to type
      const name = addRow(page).locator('td[data-field="name"] input')
      await expect(name).toBeFocused()

      // WHEN: she types the first supplier and commits it
      await name.fill('Scierie Moreau')
      await name.press('Enter')

      // THEN: the supplier exists, read back through the API, and the grid shows
      // it instead of the empty state
      await expect(async () => {
        const read = await (await page.request.get('/api/tables/1/records')).json()
        expect(read.records).toHaveLength(1)
        expect(read.records[0].fields.name).toBe('Scierie Moreau')
      }).toPass({ timeout: 10_000 })
      await expect(page.locator('tbody tr', { hasText: 'Scierie Moreau' })).toBeVisible()
      await expect(page.getByText('Suppliers has no records yet')).toHaveCount(0)

      // WHEN: she opens the price lists grid, whose table declares no singular label
      await page.goto('/price-lists')
      await waitForIslandReady(page, '[data-island="table"]')

      // THEN: the button reads « New record », never a name guessed from the plural
      await expect(
        emptyStateRow(page).getByRole('button', { name: 'New record', exact: true })
      ).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-ADDROW-011: the empty state offers no create button to a reader who may not create, nor on a grid a search emptied',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: the empty suppliers table, which a viewer may read but not add to
      await startServerWithSchema(emptySuppliersApp)
      await createAuthenticatedViewer({
        email: 'noe.apprenti@atelier-leclerc.example',
        password: 'Copeau2026!',
      })

      // WHEN: the viewer opens the suppliers grid
      await page.goto('/suppliers')
      await waitForIslandReady(page, '[data-island="table"]')

      // THEN: the message is there (the control: this is the empty state) …
      await expect(emptyStateRow(page)).toContainText('Suppliers has no records yet')

      // … and it stands alone: no button, and no trailing row either
      await expect(emptyStateRow(page).getByRole('button')).toHaveCount(0)
      await expect(addRow(page)).toHaveCount(0)

      // GIVEN: one supplier now, and the admin, who may create
      await executeQuery("INSERT INTO suppliers (name, city) VALUES ('Scierie Moreau', 'Laval')")
      await createAuthenticatedAdmin({
        email: 'marion.leclerc@atelier-leclerc.example',
        password: 'Menuiserie2026!',
      })
      await page.goto('/suppliers')
      await waitForIslandReady(page, '[data-island="table"]')
      await expect(page.locator('tbody tr', { hasText: 'Scierie Moreau' })).toBeVisible()

      // WHEN: she searches for a supplier the table does not hold
      await page.getByRole('searchbox', { name: 'Search suppliers' }).fill('Quincaillerie')

      // THEN: the grid is empty because of the search, and says so …
      await expect(page.locator('tbody tr', { hasText: 'Scierie Moreau' })).toHaveCount(0)
      await expect(emptyStateRow(page)).toContainText('No records found')

      // … with no create button: an empty search says nothing about the table
      await expect(emptyStateRow(page).getByRole('button')).toHaveCount(0)
    }
  )

  // ── A grid of one record's lines (APP-PAGES-DATATABLE-ADDROW-012, -013) ──
  //
  // The lines of an invoice, shown on the invoice's own page, are a grid whose
  // filter names that invoice. A line typed there belongs to it: the place says
  // so, as a group's row says its group (-007). Grouping by the invoice does not
  // stand in for it: an invoice with no line yet has no group, so no row to type
  // in. -013 is the guard: only a filter that names one value says where a new
  // record belongs.

  test(
    'APP-PAGES-DATATABLE-ADDROW-012: a line typed in a grid that shows the lines of one record belongs to that record, from the first line on',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: two invoices, the second one still with no line, and a page per
      // invoice showing its own lines
      await startServerWithSchema(invoiceLinesApp)
      await executeQuery("INSERT INTO invoices (title) VALUES ('Office plants, May')")
      await executeQuery("INSERT INTO invoices (title) VALUES ('Watering visits, June')")
      await executeQuery(
        "INSERT INTO invoice_lines (label, quantity, invoice) VALUES ('Ficus', 2, 1)"
      )

      // WHEN: the empty invoice is opened and its first line is typed
      await page.goto('/invoices/2')
      await waitForIslandReady(page, '[data-island="table"]')
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Watering visits, June')
      await typeLine(page, 'Weekly visit', '4')

      // THEN: the line is that invoice's, though no column asked for it
      await expect(page.locator('tbody tr', { hasText: 'Weekly visit' })).toBeVisible()
      await expect.poll(() => lineOf(page, 'Weekly visit')).toMatchObject({ invoice: '2' })

      // WHEN: a second line is typed under it
      await typeLine(page, 'Plant food', '1')

      // THEN: it is that invoice's too, and both are still there after a reload
      await expect.poll(() => lineOf(page, 'Plant food')).toMatchObject({ invoice: '2' })
      await page.reload()
      await waitForIslandReady(page, '[data-island="table"]')
      await expect(lineRows(page)).toHaveCount(2)

      // AND: the other invoice holds its own line and nothing else
      await page.goto('/invoices/1')
      await waitForIslandReady(page, '[data-island="table"]')
      await expect(lineRows(page)).toHaveCount(1)
      await expect(lineRows(page)).toContainText('Ficus')
    }
  )

  test(
    'APP-PAGES-DATATABLE-ADDROW-013: a grid whose filter leaves several values possible gives the record typed in it none of them',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a grid of the lines of two invoices at once, and one line of each
      await startServerWithSchema(invoiceLinesApp)
      await executeQuery("INSERT INTO invoices (title) VALUES ('Office plants, May')")
      await executeQuery("INSERT INTO invoices (title) VALUES ('Watering visits, June')")
      await executeQuery(
        "INSERT INTO invoice_lines (label, quantity, invoice) VALUES ('Ficus', 2, 1), ('Weekly visit', 4, 2)"
      )
      await page.goto('/recent-lines')
      await waitForIslandReady(page, '[data-island="table"]')
      await expect(lineRows(page)).toHaveCount(2)

      // WHEN: a line is typed in it
      await typeLine(page, 'Plant food', '1')

      // THEN: the line exists and belongs to neither: nothing says which one is meant
      await expect.poll(() => lineOf(page, 'Plant food')).toMatchObject({ quantity: 1 })
      expect((await lineOf(page, 'Plant food'))?.['invoice'] ?? null).toBeNull()
    }
  )

  // The same rule for a grid that reads through a view of its table: the view's
  // own filter is what the page shows, so it says where a new record belongs.

  test(
    'APP-PAGES-DATATABLE-ADDROW-015: a record typed in a grid that reads through a view takes the values the view leaves possible, the reader herself included, and stays in the grid',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: a sales team, a page of the leads of whoever reads it, and Lena
      await startServerWithSchema(leadsByViewApp)
      const { user: lena } = await createAuthenticatedMember({ email: 'lena@agency.example' })

      // WHEN: she types a lead in her own list
      await page.goto('/my-leads')
      await waitForIslandReady(page, '[data-island="table"]')
      await typeLead(page, 'Halden Print')

      // THEN: it is a lead, and hers, though no column of the grid says so
      await expect
        .poll(() => leadOf(page, 'Halden Print'))
        .toMatchObject({ stage: 'Lead', owner: expect.anything() })
      expect(JSON.stringify((await leadOf(page, 'Halden Print'))?.['owner'])).toContain(lena.id)

      // THEN: it is still in her list after a reload
      await page.reload()
      await waitForIslandReady(page, '[data-island="table"]')
      await expect(lineRows(page)).toHaveCount(1)
      await expect(lineRows(page)).toContainText('Halden Print')
    }
  )

  test(
    'APP-PAGES-DATATABLE-ADDROW-016: a grid that reads through a view leaving several values possible gives a new record none of them, and one whose value the reader may not write creates the record without it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: a page of the contacts that are leads or clients, a page of the
      // contacts of the Lyon office, which a member reads but does not write, and Lena
      await startServerWithSchema(leadsByViewApp)
      await createAuthenticatedMember({ email: 'lena@agency.example' })

      // WHEN: she types a contact among the leads and clients
      await page.goto('/leads-and-clients')
      await waitForIslandReady(page, '[data-island="table"]')
      await typeLead(page, 'Moor Bakery')

      // THEN: it exists, and is neither a lead nor a client: nothing says which
      await expect.poll(() => leadOf(page, 'Moor Bakery')).toBeDefined()
      expect((await leadOf(page, 'Moor Bakery'))?.['stage'] ?? null).toBeNull()

      // WHEN: she types a contact in the Lyon list
      await page.goto('/lyon')
      await waitForIslandReady(page, '[data-island="table"]')
      await typeLead(page, 'Quai Studio')

      // THEN: it exists, with no office: a value she may not write is not sent
      await expect.poll(() => leadOf(page, 'Quai Studio')).toBeDefined()
      expect((await leadOf(page, 'Quai Studio'))?.['office'] ?? null).toBeNull()
    }
  )
})

/** Type one contact in the trailing row and commit it. */
const typeLead = async (page: Page, name: string): Promise<void> => {
  await addRowTrigger(page).click()
  const input = addRow(page).locator('td[data-field="name"] input')
  await input.fill(name)
  await input.press('Enter')
}

/** The fields of the contact named `name`, read back through the API. */
const leadOf = async (page: Page, name: string): Promise<Record<string, unknown> | undefined> => {
  const read = (await (await page.request.get('/api/tables/contacts/records')).json()) as {
    records: readonly { fields: Record<string, unknown> }[]
  }
  return read.records.find((record) => record.fields['name'] === name)?.fields
}

/** A page whose grid reads the contacts through one of their views, showing the name alone. */
const contactsPage = (name: string, view: string) => ({
  name,
  path: `/${name}`,
  components: [
    {
      type: 'table' as const,
      dataSource: { table: 'contacts', view },
      columns: [{ field: 'name', label: 'Name', editable: true }],
    },
  ],
})

/** A sales team whose pages read the contacts through views (APP-PAGES-DATATABLE-ADDROW-015, -016). */
const leadsByViewApp = {
  name: 'datatable-add-row-views',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'contacts',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'stage', type: 'single-select' as const, options: ['Lead', 'Client'] },
        { id: 3, name: 'owner', type: 'user' as const },
        { id: 4, name: 'office', type: 'single-line-text' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
        fields: [{ field: 'office', write: ['admin'] }],
      },
      views: [
        {
          id: 'my_leads',
          name: 'My leads',
          fields: ['name'],
          filters: {
            and: [
              { field: 'stage', operator: 'equals', value: 'Lead' },
              { and: [{ field: 'owner', operator: 'equals', value: '$currentUser.id' }] },
            ],
          },
        },
        {
          id: 'leads_and_clients',
          name: 'Leads and clients',
          fields: ['name'],
          filters: {
            or: [
              { field: 'stage', operator: 'equals', value: 'Lead' },
              { field: 'stage', operator: 'equals', value: 'Client' },
            ],
          },
        },
        {
          id: 'lyon',
          name: 'Lyon',
          fields: ['name'],
          filters: { and: [{ field: 'office', operator: 'equals', value: 'Lyon' }] },
        },
      ],
    },
  ],
  pages: [
    contactsPage('my-leads', 'my_leads'),
    contactsPage('leads-and-clients', 'leads_and_clients'),
    contactsPage('lyon', 'lyon'),
  ],
}

/** A record's own rows, without the empty state and the trailing row. */
const lineRows = (page: Page) =>
  page.locator('table tbody tr:not([data-add-row]):has(td[data-field])')

/** Type one line in the trailing row and commit it. */
const typeLine = async (page: Page, label: string, quantity: string): Promise<void> => {
  await addRowTrigger(page).click()
  await addRow(page).locator('td[data-field="label"] input').fill(label)
  const amount = addRow(page).locator('td[data-field="quantity"] input')
  await amount.fill(quantity)
  await amount.press('Enter')
}

/** The fields of the invoice line bearing `label`, read back through the API. */
const lineOf = async (page: Page, label: string): Promise<Record<string, unknown> | undefined> => {
  const read = (await (await page.request.get('/api/tables/invoice_lines/records')).json()) as {
    records: readonly { fields: Record<string, unknown> }[]
  }
  return read.records.find((record) => record.fields['label'] === label)?.fields
}

/**
 * Invoices and their lines (APP-PAGES-DATATABLE-ADDROW-012, -013): one page per
 * invoice whose grid holds that invoice's lines, and one grid over the lines of
 * two invoices.
 */
const invoiceLinesApp = {
  name: 'datatable-add-row-lines',
  tables: [
    {
      id: 1,
      name: 'invoices',
      permissions: FULL_ACCESS,
      fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
    },
    {
      id: 2,
      name: 'invoice_lines',
      permissions: FULL_ACCESS,
      fields: [
        { id: 1, name: 'label', type: 'single-line-text', required: true },
        { id: 2, name: 'quantity', type: 'number' },
        {
          id: 3,
          name: 'invoice',
          type: 'relationship',
          relatedTable: 'invoices',
          relationType: 'many-to-one',
          displayField: 'title',
        },
      ],
    },
  ],
  pages: [
    {
      name: 'invoice',
      path: '/invoices/:id',
      dataSource: { table: 'invoices', mode: 'single', param: 'id' },
      components: [
        { type: 'text', element: 'h1', content: '$record.title' },
        {
          type: 'table',
          dataSource: {
            table: 'invoice_lines',
            filter: [{ field: 'invoice', operator: 'eq', value: '$record.id' }],
          },
          columns: [
            { field: 'label', label: 'Line', editable: true },
            { field: 'quantity', label: 'Quantity', editable: true },
          ],
        },
      ],
    },
    {
      name: 'recent-lines',
      path: '/recent-lines',
      components: [
        {
          type: 'table',
          dataSource: {
            table: 'invoice_lines',
            filter: [{ field: 'invoice', operator: 'in', value: ['1', '2'] }],
          },
          columns: [
            { field: 'label', label: 'Line', editable: true },
            { field: 'quantity', label: 'Quantity', editable: true },
          ],
        },
      ],
    },
  ],
} as const

/** The first body row of an empty grid: the one holding its message. */
const emptyStateRow = (page: Page) => page.locator('tbody tr:not([data-add-row])').first()

/**
 * A joinery's empty suppliers and price lists (APP-PAGES-DATATABLE-ADDROW-010,
 * -011): an admin may add to both, a viewer may only read. Suppliers declares
 * its singular label and a search box above its grid; price lists declares no
 * label.
 */
const emptySuppliersApp = {
  name: 'joinery-empty-suppliers',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'suppliers',
      label: 'Supplier',
      labelPlural: 'Suppliers',
      fields: [
        { name: 'name', type: 'single-line-text', required: true },
        { name: 'city', type: 'single-line-text' },
      ],
      permissions: { read: 'authenticated', create: ['admin'], update: ['admin'] },
    },
    {
      id: 2,
      name: 'price_lists',
      fields: [{ name: 'title', type: 'single-line-text' }],
      permissions: { read: 'authenticated', create: ['admin'], update: ['admin'] },
    },
  ],
  pages: [
    {
      name: 'suppliers',
      path: '/suppliers',
      meta: { lang: 'en-GB', title: 'Suppliers', description: 'Timber and hardware suppliers' },
      components: [
        {
          type: 'search-input',
          placeholder: 'Search suppliers',
          publishes: { bindTo: 'suppliers', param: 'q' },
        },
        {
          type: 'table',
          dataSource: { table: 'suppliers', bindTo: 'suppliers', sharedFilter: {} },
          columns: [
            { field: 'name', label: 'Name' },
            { field: 'city', label: 'City' },
          ],
        },
      ],
    },
    {
      name: 'price-lists',
      path: '/price-lists',
      meta: { lang: 'en-GB', title: 'Price lists', description: 'Supplier price lists' },
      components: [{ type: 'table', dataSource: { table: 'price_lists' } }],
    },
  ],
} as const

/**
 * A pipeline under field permissions (APP-PAGES-DATATABLE-ADDROW-009): every signed-in person reads,
 * creates and edits deals, but only an admin writes the cost centre, and only
 * an admin reads or writes the margin.
 */
const addRowPermissionsApp = {
  name: 'deal-field-permissions',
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
        create: 'authenticated',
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
      name: 'deals',
      path: '/deals',
      meta: { lang: 'en-US', title: 'Deals', description: 'Deal pipeline' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'deals' },
          columns: [
            { field: 'name', label: 'Name' },
            { field: 'cost_centre', label: 'Cost centre' },
          ],
        },
      ],
    },
  ],
} as const
