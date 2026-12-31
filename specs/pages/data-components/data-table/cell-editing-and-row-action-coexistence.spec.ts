/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Data Table Cell Editing and Row Action Coexistence
 *
 * Source: src/domain/models/app/pages/components/data-table.ts
 *
 * This file owns what happens when TWO affordances land on the same row: an editable cell and a row
 * action, across the `groupBy` x `onRowClick` shape space (APP-PAGES-DATATABLE-057..061). The
 * one-affordance surface lives in interactions-and-configuration.spec.ts. The contract is stated in
 * the banner below; APP-PAGES-DATATABLE-060 is the control against over-correction.
 */

// ============================================================================
// GRID SHAPE SPACE: inline editing + row action under `groupBy` x `onRowClick`
// ============================================================================
//
// THE CONTRACT. A grid's cell body is the EDITING
// surface; the row action is discriminated by TARGET, not by TIMING:
//
//   R1  A click that originates inside an EDITABLE cell does not trigger the
//       row action. Double-click there enters edit mode.
//   R2  Non-editable cells and row chrome keep whole-row click. A grid with no
//       editable column keeps it everywhere.
//   R3  A row is keyboard-reachable when `onRowClick` is configured; Enter
//       fires the row action.
//   R4  An editable cell is keyboard-reachable; Enter (or F2) opens the editor,
//       and that keypress does not also fire R3.
//   R5  `groupBy` is a RENDERING STRATEGY, not a feature switch. Every rule
//       above holds identically whether or not the grid is grouped.
//
// WHY TARGET AND NOT A DEBOUNCE. A debounce taxes every row click with ~250ms
// of latency to serve the minority case, and makes the primary navigation feel
// broken to protect editing. It is also nondeterministic — the outcome depends
// on how fast the user clicked, which is precisely the kind of race that makes
// a suite flaky. Target discrimination is deterministic, costs nothing at
// runtime, and matches what a user already expects from a spreadsheet grid:
// the cells are where you type, and opening the record is a different gesture.
//
// R3/R4 deliberately add NO visible element: a row action and an editable cell are made reachable
// by keyboard by making the existing elements focusable, not by introducing a gutter affordance.
//
// The `off/off` shape (no `groupBy`, no `onRowClick`) is pinned by APP-PAGES-DATATABLE-011 and is
// not re-asserted here; the specs below cover the three other shapes plus the keyboard contract.
// The grouped shape has its own cases because the grid draws grouped and flat rows through two
// renderers (`src/presentation/islands/data-table/body.tsx`), and both owe the same rules.
// ============================================================================

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-GROUPED-EDITING: Cell editing and row action coexistence', () => {
  test(
    'APP-PAGES-DATATABLE-057: a grouped grid still edits inline and persists the edit',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a grouped grid whose `name` column is editable
      await startServerWithSchema({
        name: 'datatable-grouped-edit',
        tables: [
          {
            id: 1,
            name: 'products',
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'sku', type: 'single-line-text' },
              { name: 'category', type: 'single-line-text' },
            ],
            views: [
              {
                id: 'products_by_category',
                name: 'products_by_category',
                groupBy: { field: 'category', direction: 'asc' },
              },
            ],
          },
        ],
        pages: [
          {
            name: 'products',
            path: '/products',
            components: [
              {
                type: 'table',
                dataSource: { table: 'products', view: 'products_by_category' },
                columns: [
                  { field: 'name', label: 'Name', editable: true },
                  { field: 'sku', label: 'SKU' },
                  { field: 'category', label: 'Category' },
                ],
              },
            ],
          },
        ],
      })
      await executeQuery(
        "INSERT INTO products (name, sku, category) VALUES ('Widget', 'SKU-1', 'tools')"
      )

      await page.goto('/products')
      await waitForIslandReady(page, '[data-island="table"]')

      // GIVEN (control): the grid really is grouped — otherwise this spec would
      // pass by silently exercising the flat renderer it is meant to indict.
      await expect(page.locator('[data-group-header]')).not.toHaveCount(0)

      // WHEN: an editable cell is double-clicked and a new value committed
      const nameCell = page.locator('td[data-field="name"]').first()
      await nameCell.dblclick()
      const editor = nameCell.locator('input, textarea, [contenteditable="true"]')
      await expect(editor).toBeVisible()
      await editor.fill('Widget XL')
      await editor.press('Enter')

      // THEN: the edit reached the DATABASE, not merely the cell. Read it back
      // through the API — a repainted cell over an unwritten row is exactly the
      // "confident and wrong" shape this suite exists to catch.
      await expect(async () => {
        const record = await (await request.get('/api/tables/1/records/1')).json()
        expect(record.fields.name).toBe('Widget XL')
        expect(typeof record.fields.name).toBe('string')
        // AND: nothing else was written. A set-clause that rebuilds the whole
        // row would pass a value assertion while quietly clobbering siblings.
        expect(record.fields.sku).toBe('SKU-1')
        expect(record.fields.category).toBe('tools')
      }).toPass({ timeout: 10_000 })

      // AND: grouped rows carry the same row identity as flat ones: `data-row-id`, the hook R3
      // needs in order to address a row at all.
      await expect(page.locator('tbody tr[data-row-id]')).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-DATATABLE-058: an editable cell double-click edits instead of firing onRowClick',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an UNGROUPED grid that configures both an editable column and a
      // navigating row click — R1 in isolation, with grouping held out so a
      // failure here can only mean the coexistence conflict.
      await startServerWithSchema({
        name: 'datatable-click-coexist',
        tables: [
          {
            id: 1,
            name: 'products',
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'category', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'products',
            path: '/products',
            components: [
              {
                type: 'table',
                dataSource: { table: 'products' },
                columns: [
                  { field: 'name', label: 'Name', editable: true },
                  { field: 'category', label: 'Category' },
                ],
                onRowClick: { type: 'navigate', path: '/products/$record.id' },
              },
            ],
          },
          {
            name: 'product-detail',
            path: '/products/:id',
            components: [{ type: 'text', element: 'h1', content: 'Detail' }],
          },
        ],
      })
      await executeQuery("INSERT INTO products (name, category) VALUES ('Widget', 'tools')")

      await page.goto('/products')
      await waitForIslandReady(page, '[data-island="table"]')

      // WHEN: the editable cell is double-clicked
      const nameCell = page.locator('td[data-field="name"]').first()
      await nameCell.dblclick()

      // THEN: the editor opens AND the grid did not navigate away. Asserting the URL is what
      // distinguishes "editing is broken" from "editing was pre-empted" by the first click of the
      // double-click.
      await expect(page).toHaveURL('/products')
      await expect(nameCell.locator('input, textarea, [contenteditable="true"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-059: a grouped grid with a row action both edits and expands',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the shape an inventory app ships — grouped AND wired to a drawer.
      await startServerWithSchema({
        name: 'datatable-grouped-drawer',
        tables: [
          {
            id: 1,
            name: 'products',
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'category', type: 'single-line-text' },
            ],
            views: [
              {
                id: 'products_by_category_2',
                name: 'products_by_category_2',
                groupBy: { field: 'category', direction: 'asc' },
              },
            ],
          },
        ],
        pages: [
          {
            name: 'products',
            path: '/products',
            components: [
              {
                type: 'table',
                dataSource: { table: 'products', view: 'products_by_category_2' },
                columns: [
                  { field: 'name', label: 'Name', editable: true },
                  { field: 'category', label: 'Category' },
                ],
                onRowClick: { action: 'openSheet', component: 'record-detail' },
              },
              {
                type: 'sheet',
                id: 'record-detail',
                props: { width: 600, position: 'right' },
                children: [
                  {
                    type: 'form',
                    dataSource: { table: 'products', mode: 'single', param: 'id' },
                    fields: [{ field: 'name', label: 'Name' }],
                  },
                ],
              },
            ],
          },
          {
            // The CONTROL page: byte-identical wiring with `groupBy` removed.
            // Without it a red assertion below could equally mean the drawer
            // config is wrong, and the spec would indict grouping for a fault
            // it does not have.
            name: 'products-flat',
            path: '/products-flat',
            components: [
              {
                type: 'table',
                dataSource: { table: 'products' },
                columns: [
                  { field: 'name', label: 'Name', editable: true },
                  { field: 'category', label: 'Category' },
                ],
                onRowClick: { action: 'openSheet', component: 'record-detail-flat' },
              },
              {
                type: 'sheet',
                id: 'record-detail-flat',
                props: { width: 600, position: 'right' },
                children: [
                  {
                    type: 'form',
                    dataSource: { table: 'products', mode: 'single', param: 'id' },
                    fields: [{ field: 'name', label: 'Name' }],
                  },
                ],
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO products (name, category) VALUES ('Widget', 'tools')")

      // GIVEN (control): the same drawer wiring DOES open on an ungrouped grid.
      // Asserted in-test so a red assertion below can only mean `groupBy`.
      await page.goto('/products-flat')
      await waitForIslandReady(page, '[data-island="table"]')
      await page.locator('td[data-field="category"]').first().click()
      await expect(page.getByRole('dialog')).toBeVisible()

      await page.goto('/products')
      await waitForIslandReady(page, '[data-island="table"]')
      await expect(page.locator('[data-group-header]')).not.toHaveCount(0)

      // WHEN: a NON-editable cell is clicked
      await page.locator('td[data-field="category"]').first().click()

      // THEN: the drawer opens (R2 + R5)
      await expect(page.getByRole('dialog')).toBeVisible()

      // WHEN: the drawer is dismissed and the editable cell double-clicked
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toHaveCount(0)
      const nameCell = page.locator('td[data-field="name"]').first()
      await nameCell.dblclick()

      // THEN: the editor opens and the drawer did NOT re-open (R1 + R5)
      await expect(nameCell.locator('input, textarea, [contenteditable="true"]')).toBeVisible()
      await expect(page.getByRole('dialog')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-060: a non-editable cell still fires the row action',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the CONTROL for R1/R2. Suppressing the row action for any grid carrying an editable
      // column would satisfy every spec above while breaking navigation for every real grid.
      await startServerWithSchema({
        name: 'datatable-rowclick-control',
        tables: [
          {
            id: 1,
            name: 'products',
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'category', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'mixed',
            path: '/mixed',
            components: [
              {
                type: 'table',
                dataSource: { table: 'products' },
                columns: [
                  { field: 'name', label: 'Name', editable: true },
                  { field: 'category', label: 'Category' },
                ],
                onRowClick: { type: 'navigate', path: '/products/$record.id' },
              },
            ],
          },
          {
            name: 'readonly',
            path: '/readonly',
            components: [
              {
                type: 'table',
                dataSource: { table: 'products' },
                columns: [
                  { field: 'name', label: 'Name' },
                  { field: 'category', label: 'Category' },
                ],
                onRowClick: { type: 'navigate', path: '/products/$record.id' },
              },
            ],
          },
          {
            name: 'product-detail',
            path: '/products/:id',
            components: [{ type: 'text', element: 'h1', content: 'Detail' }],
          },
        ],
      })
      await executeQuery("INSERT INTO products (name, category) VALUES ('Widget', 'tools')")

      // WHEN: a NON-editable cell is clicked on a grid that also has an
      // editable column
      await page.goto('/mixed')
      await waitForIslandReady(page, '[data-island="table"]')
      await page.locator('td[data-field="category"]').first().click()

      // THEN: the row action still fires — R1 scopes to the editable cell, not
      // to the row and not to the grid.
      await expect(page).toHaveURL('/products/1')

      // WHEN: a grid declares NO editable column at all
      await page.goto('/readonly')
      await waitForIslandReady(page, '[data-island="table"]')
      await page.locator('td[data-field="name"]').first().click()

      // THEN: whole-row click is untouched.
      await expect(page).toHaveURL('/products/1')
    }
  )

  test(
    'APP-PAGES-DATATABLE-061: editing and the row action are both reachable by keyboard',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a grid offering both affordances. Settling the coexistence contract by TARGET only
      // works if both targets can be reached without a mouse.
      await startServerWithSchema({
        name: 'datatable-keyboard',
        tables: [
          {
            id: 1,
            name: 'products',
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'category', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'products',
            path: '/products',
            components: [
              {
                type: 'table',
                dataSource: { table: 'products' },
                columns: [
                  { field: 'name', label: 'Name', editable: true },
                  { field: 'category', label: 'Category' },
                ],
                onRowClick: { type: 'navigate', path: '/products/$record.id' },
              },
            ],
          },
          {
            name: 'product-detail',
            path: '/products/:id',
            components: [{ type: 'text', element: 'h1', content: 'Detail' }],
          },
        ],
      })
      await executeQuery("INSERT INTO products (name, category) VALUES ('Widget', 'tools')")

      await page.goto('/products')
      await waitForIslandReady(page, '[data-island="table"]')

      // WHEN: an editable cell is focused and Enter pressed
      const nameCell = page.locator('td[data-field="name"]').first()
      await nameCell.focus()
      await page.keyboard.press('Enter')

      // THEN: the editor opens (R4) and the row action did NOT also fire —
      // the cell's keypress must not bubble to the row's.
      await expect(nameCell.locator('input, textarea, [contenteditable="true"]')).toBeVisible()
      await expect(page).toHaveURL('/products')
      await page.keyboard.press('Escape')

      // WHEN: the row's keyboard route is taken and Enter pressed. A row whose
      // action navigates holds a real link, in its first field column, and that
      // link is the row's one tab stop (the row itself is then not focusable)
      const rowLink = page.locator('tbody tr[data-row-id]').first().getByRole('link')
      await rowLink.focus()
      await page.keyboard.press('Enter')

      // THEN: the row action fires (R3)
      await expect(page).toHaveURL('/products/1')
    }
  )

  // ==========================================================================
  // A SEPARATE @regression beside APP-PAGES-DATATABLE-INTERACTIONS-REGRESSION, since a grouped grid
  // whose rows carry two affordances is its own workflow.
  // ==========================================================================
  test(
    'APP-PAGES-DATATABLE-GROUPED-EDITING-REGRESSION: an operator edits and expands rows in a grouped grid',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: one grouped grid wired to a drawer, with one editable column —
      // the shape a real inventory app ships.
      await startServerWithSchema({
        name: 'datatable-grouped-editing-regression',
        tables: [
          {
            id: 1,
            name: 'products',
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'sku', type: 'single-line-text' },
              { name: 'category', type: 'single-line-text' },
              { name: 'status', type: 'single-line-text' },
            ],
            views: [
              {
                id: 'products_by_category_3',
                name: 'products_by_category_3',
                groupBy: { field: 'category', direction: 'asc' },
              },
            ],
          },
        ],
        pages: [
          {
            name: 'products',
            path: '/products',
            components: [
              {
                type: 'table',
                dataSource: { table: 'products', view: 'products_by_category_3' },
                columns: [
                  { field: 'name', label: 'Name', editable: true },
                  { field: 'sku', label: 'SKU' },
                  { field: 'category', label: 'Category' },
                  {
                    type: 'actions',
                    label: 'Actions',
                    actions: [
                      {
                        label: 'Archive',
                        action: {
                          type: 'crud',
                          operation: 'update',
                          table: 'products',
                          data: { status: 'archived' },
                        },
                      },
                    ],
                  },
                ],
                onRowClick: { action: 'openSheet', component: 'record-detail' },
              },
              {
                type: 'sheet',
                id: 'record-detail',
                props: { width: 600, position: 'right' },
                children: [
                  {
                    type: 'form',
                    dataSource: { table: 'products', mode: 'single', param: 'id' },
                    fields: [{ field: 'name', label: 'Name' }],
                  },
                ],
              },
            ],
          },
        ],
      })
      await executeQuery(
        "INSERT INTO products (name, sku, category) VALUES ('Widget', 'SKU-1', 'tools')"
      )
      await page.goto('/products')
      await waitForIslandReady(page, '[data-island="table"]')

      const nameCell = page.locator('td[data-field="name"]').first()

      await test.step('APP-PAGES-DATATABLE-057: a grouped grid edits inline and persists', async () => {
        await expect(page.locator('[data-group-header]')).not.toHaveCount(0)
        await expect(page.locator('tbody tr[data-row-id]')).toHaveCount(1)
        await nameCell.dblclick()
        const editor = nameCell.locator('input, textarea, [contenteditable="true"]')
        await expect(editor).toBeVisible()
        await editor.fill('Widget XL')
        await editor.press('Enter')
        await expect(async () => {
          const record = await (await request.get('/api/tables/1/records/1')).json()
          expect(record.fields.name).toBe('Widget XL')
          expect(typeof record.fields.name).toBe('string')
          expect(record.fields.sku).toBe('SKU-1')
        }).toPass({ timeout: 10_000 })
      })

      await test.step('APP-PAGES-DATATABLE-058: the double-click edited rather than firing the row action', async () => {
        await expect(page.getByRole('dialog')).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATATABLE-059: a grouped grid still expands the record', async () => {
        await page.locator('td[data-field="category"]').first().click()
        await expect(page.getByRole('dialog')).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog')).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATATABLE-060: a non-editable cell still reaches the row action', async () => {
        await page.locator('td[data-field="sku"]').first().click()
        await expect(page.getByRole('dialog')).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog')).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATATABLE-061: both affordances are reachable by keyboard', async () => {
        await nameCell.focus()
        await page.keyboard.press('Enter')
        await expect(nameCell.locator('input, textarea, [contenteditable="true"]')).toBeVisible()
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await page.keyboard.press('Escape')

        await page.locator('tbody tr[data-row-id]').first().focus()
        await page.keyboard.press('Enter')
        await expect(page.getByRole('dialog')).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-077: a row action runs instead of the row click', async () => {
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog')).toHaveCount(0)

        await page.getByRole('button', { name: 'Archive' }).first().click()

        // The drawer this row opens on any other cell stays shut, and the
        // action the operator actually pressed is the one that ran.
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await expect
          .poll(async () => {
            const result = await executeQuery('SELECT status FROM products WHERE id = 1')
            return result.rows[0]?.status
          })
          .toBe('archived')
      })
    }
  )
})

// ============================================================================
// THE THIRD AFFORDANCE PAIR: `onRowClick` + a row-ACTION column
// ============================================================================
//
// R1..R5 above discriminate the row action from an EDITABLE CELL. This is the same rule one column
// over: an actions column is a set of BUTTONS, and a press on one of them must never be converted
// into the row's navigation.
//
//   R6  A click that originates inside an ACTIONS cell runs that action and
//       does NOT fire `onRowClick`. A button is a more specific target than the
//       row that contains it, exactly as an editable cell is under R1.
//
// It is a platform contract about a combination ANY app config can declare, so it lives in this
// file, which owns what happens when two affordances land on one row. The action cluster claims its
// own clicks in `src/presentation/islands/data-table/data-row.tsx`, where R1 lives too.
// ============================================================================

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-GROUPED-EDITING: row actions under onRowClick', () => {
  test(
    'APP-PAGES-DATATABLE-077: a row action runs its own action rather than the row navigation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a grid carrying BOTH a row navigation and an actions column — the shape every
      // directory with row actions reaches for
      await startServerWithSchema({
        name: 'datatable-rowclick-action',
        tables: [
          {
            id: 1,
            name: 'products',
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'status', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'catalog',
            path: '/catalog',
            components: [
              {
                type: 'table',
                dataSource: { table: 'products' },
                columns: [
                  { field: 'name', label: 'Name' },
                  { field: 'status', label: 'Status' },
                  {
                    type: 'actions',
                    label: 'Actions',
                    actions: [
                      {
                        label: 'Archive',
                        action: {
                          type: 'crud',
                          operation: 'update',
                          table: 'products',
                          data: { status: 'archived' },
                        },
                      },
                    ],
                  },
                ],
                onRowClick: { type: 'navigate', path: '/products/$record.id' },
              },
            ],
          },
          {
            name: 'product-detail',
            path: '/products/:id',
            components: [{ type: 'text', element: 'h1', content: 'Detail' }],
          },
        ],
      })
      await executeQuery("INSERT INTO products (name, status) VALUES ('Widget', 'active')")

      // ─── POSITIVE CONTROL, FIRST ─────────────────────────────────────────
      //
      // `onRowClick` is wired and DOES navigate from an ordinary cell. Without
      // this, "the action did not navigate" would be satisfied by a grid whose
      // row click never worked at all — which is the over-correction R6 must
      // not license, and the same trap `-060` exists to catch for R1.
      await page.goto('/catalog')
      await waitForIslandReady(page, '[data-island="table"]')
      await page.locator('td[data-field="name"]').first().click()
      await expect(page).toHaveURL('/products/1')

      // WHEN: the row's own action button is pressed instead
      await page.goto('/catalog')
      await waitForIslandReady(page, '[data-island="table"]')
      await page.getByRole('button', { name: 'Archive' }).first().click()

      // THEN: the operator is still on the grid.
      await expect(page).toHaveURL('/catalog')

      // AND: the action actually RAN. Asserting only "did not navigate" would be satisfied by a
      // button that does nothing at all.
      await expect
        .poll(async () => {
          const result = await executeQuery('SELECT status FROM products WHERE id = 1')
          return result.rows[0]?.status
        })
        .toBe('archived')
    }
  )
})
