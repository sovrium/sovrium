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
 * E2E Tests for Auto-Save: Data Table Auto-Save
 *
 * Source: docs/user-stories/as-developer/pages/interactivity/auto-save.md
 * User Story: US-PAGES-INTERACTIVITY-AUTO-SAVE-004
 */

test.describe('US-PAGES-INTERACTIVITY-AUTO-SAVE-004: Data Table Auto-Save', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec)
  // ============================================================================

  test(
    'APP-AUTOSAVE-017: data table with auto saveMode persists cell edit after debounce',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A data table page with auto-save mode and an existing order record
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'status', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'Orders',
            path: '/orders',
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                columns: [
                  { field: 'name', editable: true },
                  { field: 'status', editable: true },
                ],
                autoSave: { saveMode: 'auto' },
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO orders (name, status) VALUES ('Alpha', 'pending')")

      // WHEN: user edits a cell and waits for debounce
      await page.goto('/orders')
      const cell = page.locator('td[data-field="name"]').first()
      await cell.dblclick()
      await cell.locator('input').fill('Beta')
      await page.waitForTimeout(1500)

      // THEN: the change is persisted
      const result = await executeQuery('SELECT name FROM orders LIMIT 1')
      expect(result.rows[0].name).toBe('Beta')
    }
  )

  test(
    'APP-AUTOSAVE-018: only the changed cell value is sent in update payload',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A data table page with auto-save and a record having name and status fields
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'status', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'Orders',
            path: '/orders',
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                columns: [
                  { field: 'name', editable: true },
                  { field: 'status', editable: true },
                ],
                autoSave: { saveMode: 'auto' },
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO orders (name, status) VALUES ('Alpha', 'pending')")

      // WHEN: user edits only the name cell
      await page.goto('/orders')
      const cell = page.locator('td[data-field="name"]').first()
      await cell.dblclick()
      await cell.locator('input').fill('Beta')
      await page.waitForTimeout(1500)

      // THEN: status remains unchanged (only name was in the payload)
      const result = await executeQuery('SELECT name, status FROM orders LIMIT 1')
      expect(result.rows[0].name).toBe('Beta')
      expect(result.rows[0].status).toBe('pending')
    }
  )

  test(
    'APP-AUTOSAVE-019: multiple cells edited rapidly batch into per-row saves',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A data table page with auto-save and a record with name and status columns
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'status', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'Orders',
            path: '/orders',
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                columns: [
                  { field: 'name', editable: true },
                  { field: 'status', editable: true },
                ],
                autoSave: { saveMode: 'auto' },
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO orders (name, status) VALUES ('Alpha', 'pending')")

      // WHEN: user edits name, then immediately edits status on same row
      await page.goto('/orders')
      const nameCell = page.locator('td[data-field="name"]').first()
      await nameCell.dblclick()
      await nameCell.locator('input').fill('Beta')
      await nameCell.locator('input').press('Tab')

      const statusCell = page.locator('td[data-field="status"]').first()
      await statusCell.locator('input').fill('shipped')
      await page.waitForTimeout(1500)

      // THEN: both changes are persisted
      const result = await executeQuery('SELECT name, status FROM orders LIMIT 1')
      expect(result.rows[0].name).toBe('Beta')
      expect(result.rows[0].status).toBe('shipped')
    }
  )

  test(
    'APP-AUTOSAVE-020: editing different row flushes pending save for previous row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A data table page with auto-save and two separate order records
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [{ name: 'name', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'Orders',
            path: '/orders',
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                columns: [{ field: 'name', editable: true }],
                autoSave: { saveMode: 'auto' },
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO orders (name) VALUES ('Alpha')")
      await executeQuery("INSERT INTO orders (name) VALUES ('Beta')")

      // WHEN: user edits row 1, then clicks on row 2 before debounce
      await page.goto('/orders')
      const row1Cell = page.locator('td[data-field="name"]').first()
      await row1Cell.dblclick()
      await row1Cell.locator('input').fill('Updated Alpha')

      const row2Cell = page.locator('td[data-field="name"]').nth(1)
      await row2Cell.dblclick()
      await page.waitForTimeout(200)

      // THEN: row 1 change was flushed immediately
      const result = await executeQuery("SELECT name FROM orders WHERE name = 'Updated Alpha'")
      expect(result.rows).toHaveLength(1)
    }
  )

  test(
    'APP-AUTOSAVE-021: auto-save respects column-level editable false',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A data table page where the "total" column has editable set to false
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'total', type: 'number' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'Orders',
            path: '/orders',
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                columns: [
                  { field: 'name', editable: true },
                  { field: 'total', editable: false },
                ],
                autoSave: { saveMode: 'auto' },
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO orders (name, total) VALUES ('Alpha', 100)")

      // WHEN: user tries to double-click the non-editable total cell
      await page.goto('/orders')
      const totalCell = page.locator('td[data-field="total"]').first()
      await totalCell.dblclick()

      // THEN: no input field appears (cell is not editable)
      await expect(totalCell.locator('input')).toBeHidden()
    }
  )

  test(
    'APP-AUTOSAVE-022: auto-save respects table-level permissions — a member denied UPDATE gets the value without an editor, and a direct PATCH 404s leaving the row untouched',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: A data table whose UPDATE is admin-only while READ stays open to
      // any signed-in caller, and whose column the author declares editable.
      //
      // Both grants are required, and `read` is NOT redundant. Declaring ANY
      // operation makes the block GATING, so every operation left out is denied
      // to non-admins — the documented omitted-operation default
      // (`omittedOperationIsOpen`, domain/validators/permission-evaluators.ts;
      // user story `as-developer/tables/permissions.md` § "The omitted-operation
      // default"). A bare `permissions: { update: ['admin'] }` therefore denies
      // the member READ as well, no row renders at all, and the cell this
      // criterion is about is never reached. That is correct engine behaviour,
      // not a bug to route around: granting `read` explicitly is how an author
      // says "gate writes, not reads".
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'orders',
            fields: [{ name: 'name', type: 'single-line-text' }],
            permissions: { read: 'authenticated', update: ['admin'] },
          },
        ],
        pages: [
          {
            name: 'Orders',
            path: '/orders',
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                columns: [{ field: 'name', editable: true }],
                autoSave: { saveMode: 'auto' },
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO orders (name) VALUES ('Alpha')")
      const recordId = (await executeQuery('SELECT id FROM orders LIMIT 1')).rows[0].id as number
      await createAuthenticatedMember({ email: 'member@example.com' })

      // WHEN: a member (non-admin) opens the grid and double-clicks the cell.
      // The island must be hydrated first: before it mounts, no cell carries an
      // editor for ANY reader, so an absent editor would prove nothing.
      await page.goto('/orders')
      await waitForIslandReady(page, '[data-island="table"]')
      const cell = page.locator('td[data-field="name"]').first()
      await expect(cell).toHaveText('Alpha')
      await cell.dblclick()

      // THEN: the page offers her the value without an editor, whatever the
      // column declares — the table's `update` refuses her.
      await expect(cell.locator('input, textarea, [contenteditable="true"]')).toHaveCount(0)
      await expect(cell).toHaveText('Alpha')

      // AND: going around the page changes nothing. The same record is
      // readable to her over the API (so a 404 below is the update gate, not a
      // wrong path), and a direct PATCH through the page's own session answers
      // 404, not 403: standing rule S1 (anti-enumeration) — an authz denial on a
      // record route returns a generic 404 so a caller cannot use the status to
      // discover that the row exists (`checkTableUpdatePermissionWithRole`,
      // presentation/api/tables/record-update-handler.ts).
      const read = await page.request.get(`/api/tables/orders/records/${recordId}`)
      expect(read.status()).toBe(200)
      const patch = await page.request.patch(`/api/tables/orders/records/${recordId}`, {
        data: { fields: { name: 'Hacked' } },
      })
      expect(patch.status()).toBe(404)

      // AND: the row is untouched.
      const result = await executeQuery('SELECT name FROM orders LIMIT 1')
      expect(result.rows[0].name).toBe('Alpha')
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ============================================================================

  test(
    'APP-AUTOSAVE-DATATABLE-REGRESSION: data table auto-save workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      const baseTables = [
        {
          name: 'orders',
          fields: [
            { name: 'name', type: 'single-line-text' },
            { name: 'status', type: 'single-line-text' },
            { name: 'total', type: 'number' },
          ],
        },
        { name: 'orders_rows', fields: [{ name: 'name', type: 'single-line-text' }] },
      ]

      await startServerWithSchema({
        name: 'test-app',
        // No auth in this boot: the tables say outright that a visitor writes them.
        tables: baseTables.map((table) => ({
          ...table,
          permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
        })),
        pages: [
          {
            name: 'Orders',
            path: '/orders',
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                columns: [
                  { field: 'name', editable: true },
                  { field: 'status', editable: true },
                  { field: 'total', editable: false },
                ],
                autoSave: { saveMode: 'auto' },
              },
            ],
          },
          {
            name: 'Orders Rows',
            path: '/orders-rows',
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders_rows' },
                columns: [{ field: 'name', editable: true }],
                autoSave: { saveMode: 'auto' },
              },
            ],
          },
        ],
      })
      await executeQuery(
        "INSERT INTO orders (name, status, total) VALUES ('Alpha', 'pending', 100)"
      )
      await executeQuery("INSERT INTO orders_rows (name) VALUES ('Alpha')")
      await executeQuery("INSERT INTO orders_rows (name) VALUES ('Beta')")

      await test.step('APP-AUTOSAVE-017: cell edit persists after debounce', async () => {
        await page.goto('/orders')
        const cell = page.locator('td[data-field="name"]').first()
        await cell.dblclick()
        await cell.locator('input').fill('Beta')
        await page.waitForTimeout(1500)
        const result = await executeQuery('SELECT name FROM orders LIMIT 1')
        expect(result.rows[0].name).toBe('Beta')
      })

      await test.step('APP-AUTOSAVE-018: only changed field is updated', async () => {
        const result = await executeQuery('SELECT status, total FROM orders LIMIT 1')
        expect(result.rows[0].status).toBe('pending')
        // PostgreSQL returns DECIMAL columns as strings — coerce for comparison
        expect(Number(result.rows[0].total)).toBe(100)
      })

      await test.step('APP-AUTOSAVE-021: non-editable cell cannot be edited', async () => {
        const totalCell = page.locator('td[data-field="total"]').first()
        await totalCell.dblclick()
        await expect(totalCell.locator('input')).toBeHidden()
      })

      await test.step('APP-AUTOSAVE-019: two cells edited back-to-back on the same row both persist', async () => {
        await page.goto('/orders')
        const nameCell = page.locator('td[data-field="name"]').first()
        await nameCell.dblclick()
        await nameCell.locator('input').fill('Gamma')
        await nameCell.locator('input').press('Tab')

        const statusCell = page.locator('td[data-field="status"]').first()
        await statusCell.locator('input').fill('shipped')
        await expect
          .poll(
            async () => {
              const r = await executeQuery('SELECT name, status FROM orders LIMIT 1')
              return `${r.rows[0].name}/${r.rows[0].status}`
            },
            { timeout: 10_000 }
          )
          .toBe('Gamma/shipped')
      })

      await test.step('APP-AUTOSAVE-020: moving to another row flushes the first row while its debounce is still pending', async () => {
        await page.goto('/orders-rows')
        const row1Cell = page.locator('td[data-field="name"]').first()
        await row1Cell.dblclick()
        await row1Cell.locator('input').fill('Updated Alpha')

        // The 500 ms wait has not elapsed — nothing should be written yet.
        const early = await executeQuery(
          "SELECT count(*)::int AS n FROM orders_rows WHERE name = 'Updated Alpha'"
        )
        expect((early.rows[0] as { n: number }).n).toBe(0)

        const row2Cell = page.locator('td[data-field="name"]').nth(1)
        await row2Cell.dblclick()
        await expect
          .poll(
            async () =>
              (
                await executeQuery(
                  "SELECT count(*)::int AS n FROM orders_rows WHERE name = 'Updated Alpha'"
                )
              ).rows[0].n as number,
            { timeout: 4000 }
          )
          .toBe(1)
      })

      await test.step('APP-AUTOSAVE-022: a member denied UPDATE by table permissions gets the value without an editor, a direct PATCH 404s, and the row stays untouched', async () => {
        // Re-boot on the SAME two tables in the SAME order and with the SAME
        // field lists — only `permissions` and `auth` are added, so table
        // identity is positionally unchanged and the re-boot is not read as a
        // destructive column drop.
        //
        // Both grants are required and `read` is NOT redundant: declaring ANY
        // operation makes the block GATING, so every omitted operation is
        // denied to non-admins (`omittedOperationIsOpen`,
        // domain/validators/permission-evaluators.ts). A bare
        // `{ update: ['admin'] }` would deny the member READ as well, no row
        // would render, and the save path under test would never be reached.
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              ...baseTables[0]!,
              permissions: { read: 'authenticated', update: ['admin'] },
            },
            baseTables[1]!,
          ],
          pages: [
            {
              name: 'Orders',
              path: '/orders',
              components: [
                {
                  type: 'table',
                  dataSource: { table: 'orders' },
                  columns: [{ field: 'name', editable: true }],
                  autoSave: { saveMode: 'auto' },
                },
              ],
            },
          ],
        })

        // The `orders` row carries whatever the earlier steps left on it. Read
        // it back as the baseline rather than assuming a literal, so the
        // "unchanged" assertion below is a real invariant on THIS row and not a
        // restatement of a seed value.
        const before = await executeQuery('SELECT id, name FROM orders LIMIT 1')
        const recordId = before.rows[0].id as number
        const nameBefore = before.rows[0].name as string

        await createAuthenticatedMember({ email: 'autosave-member@example.com' })

        // The island must be hydrated before the absence is read: before it
        // mounts, no cell carries an editor for any reader.
        await page.goto('/orders')
        await waitForIslandReady(page, '[data-island="table"]')
        const cell = page.locator('td[data-field="name"]').first()
        await expect(cell).toHaveText(nameBefore)
        await cell.dblclick()
        await expect(cell.locator('input, textarea, [contenteditable="true"]')).toHaveCount(0)
        await expect(cell).toHaveText(nameBefore)

        // Readable over the API (so the 404 below is the update gate, not a
        // wrong path); a direct PATCH answers 404, not 403 — standing rule S1
        // (anti-enumeration).
        const read = await page.request.get(`/api/tables/orders/records/${recordId}`)
        expect(read.status()).toBe(200)
        const patch = await page.request.patch(`/api/tables/orders/records/${recordId}`, {
          data: { fields: { name: 'Hacked' } },
        })
        expect(patch.status()).toBe(404)

        // AND: the row is untouched — the rejected write reached no storage.
        const after = await executeQuery('SELECT name FROM orders LIMIT 1')
        expect(after.rows[0].name).toBe(nameBefore)
        expect(after.rows[0].name).not.toBe('Hacked')
      })
    }
  )
})
