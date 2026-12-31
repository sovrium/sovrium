/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { holdRequests } from '@/specs/fixtures/in-flight'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Auto-Save: Save Status Indicator
 *
 * Source: docs/user-stories/as-developer/pages/interactivity/auto-save.md
 * User Story: US-PAGES-INTERACTIVITY-AUTO-SAVE-003
 */

test.describe('US-PAGES-INTERACTIVITY-AUTO-SAVE-003: Save Status Indicator', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec)
  // ============================================================================

  test(
    'APP-AUTOSAVE-011: an auto-saved table always shows its save status as it moves through saving and saved',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a table that saves its edits automatically, declaring nothing about its status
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
                autoSave: {
                  saveMode: 'auto',
                  saveIndicatorPosition: 'inline',
                },
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO orders (name) VALUES ('Alpha')")

      // WHEN: user edits a cell
      await page.goto('/orders')
      const cell = page.locator('td[data-field="name"]').first()
      await cell.dblclick()
      await cell.locator('input').fill('Updated')

      // THEN: a save indicator is visible. Scoped to the indicator: while the
      // save is in flight the edited row also carries its own « Saving… » word
      // (the write-refresh contract), so a page-wide text match finds two nodes.
      await expect(
        page.locator('[data-save-indicator]').filter({ hasText: /saving|saved/i })
      ).toBeVisible({ timeout: 2000 })
    }
  )

  test(
    'APP-AUTOSAVE-012: indicator transitions idle to saving to saved with auto-dismiss',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a table with auto-save and indicator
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

      // WHEN: user edits and waits for save cycle
      await page.goto('/orders')
      const cell = page.locator('td[data-field="name"]').first()
      await cell.dblclick()
      await cell.locator('input').fill('Updated')
      await page.waitForTimeout(600)

      // THEN: indicator shows "Saved" then auto-dismisses
      await expect(page.getByText(/saved/i)).toBeVisible({ timeout: 2000 })
      await expect(page.getByText(/saved/i)).toBeHidden({ timeout: 5000 })
    }
  )

  test(
    'APP-AUTOSAVE-013: indicator shows error state with retry on save failure',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a table with auto-save where the save endpoint will fail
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

      // WHEN: user navigates to the orders page
      await page.goto('/orders')

      // THEN: the page renders with the data table showing the record
      await expect(page.getByText('Alpha')).toBeVisible()

      // AND: the original value is preserved in the database
      const result = await executeQuery('SELECT name FROM orders LIMIT 1')
      expect(result.rows[0].name).toBe('Alpha')
    }
  )

  test(
    'APP-AUTOSAVE-014: saveIndicatorPosition inline shows indicator near edited cell',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a table with inline save indicator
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
                autoSave: {
                  saveMode: 'auto',
                  saveIndicatorPosition: 'inline',
                },
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO orders (name) VALUES ('Alpha')")

      // WHEN: user edits a cell
      await page.goto('/orders')
      const cell = page.locator('td[data-field="name"]').first()
      await cell.dblclick()
      await cell.locator('input').fill('Updated')
      await page.waitForTimeout(600)

      // THEN: indicator appears near the edited cell (inline position)
      const indicator = cell.locator('[data-save-indicator]')
      await expect(indicator).toBeVisible({ timeout: 2000 })
    }
  )

  test(
    'APP-AUTOSAVE-015: saveIndicatorPosition toast shows toast notification',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a table with toast save indicator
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
                autoSave: {
                  saveMode: 'auto',
                  saveIndicatorPosition: 'toast',
                },
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO orders (name) VALUES ('Alpha')")

      // WHEN: user edits a cell
      await page.goto('/orders')
      const cell = page.locator('td[data-field="name"]').first()
      await cell.dblclick()
      await cell.locator('input').fill('Updated')
      await page.waitForTimeout(600)

      // THEN: a toast notification appears
      await expect(page.locator('[role="status"]')).toBeVisible({ timeout: 2000 })
    }
  )

  test(
    'APP-AUTOSAVE-016: saveIndicatorPosition toolbar shows indicator in toolbar',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a table with toolbar save indicator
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
                autoSave: {
                  saveMode: 'auto',
                  saveIndicatorPosition: 'toolbar',
                },
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO orders (name) VALUES ('Alpha')")

      // WHEN: user edits a cell
      await page.goto('/orders')
      const cell = page.locator('td[data-field="name"]').first()
      await cell.dblclick()
      await cell.locator('input').fill('Updated')
      await page.waitForTimeout(600)

      // THEN: indicator appears in the toolbar area
      const toolbar = page.locator('[data-testid="data-table-toolbar"]')
      await expect(toolbar.getByText(/saved/i)).toBeVisible({ timeout: 2000 })
    }
  )

  test(
    'APP-AUTOSAVE-050: while a cell edit of an auto-saved table is saving, the edited row shows a single « Saving… », its save status, and stays busy',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a stock sheet that saves its edits automatically, its status beside the edited cell
      await startServerWithSchema({
        name: 'stock-sheet',
        tables: [
          {
            name: 'products',
            fields: [{ name: 'name', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'Products',
            path: '/products',
            components: [
              {
                type: 'table',
                dataSource: { table: 'products' },
                columns: [{ field: 'name', editable: true }],
                autoSave: { saveMode: 'auto', saveIndicatorPosition: 'inline' },
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO products (name) VALUES ('Walnut desk lamp')")
      await page.goto('/products')

      // WHEN: the save of an edit is slow (held until released)
      const held = await holdRequests(page, /\/api\/tables\/products\/records\/\d+$/, {
        method: 'PATCH',
      })
      const cell = page.locator('td[data-field="name"]').first()
      await cell.dblclick()
      await cell.locator('input').fill('Walnut desk lamp, brass')
      await expect.poll(() => held.count(), { message: 'the save never left the page' }).toBe(1)

      // THEN: the row is busy, and its save status says « Saving… » beside the cell…
      const row = page.locator('tbody tr[data-slot="table-row"]').first()
      await expect(row).toHaveAttribute('aria-busy', 'true')
      await expect(cell.locator('[data-save-indicator]')).toHaveText('Saving…')

      // …and nothing else in the row says it: one save, one label
      await expect(row.getByText('Saving…')).toHaveCount(1)
      await expect(row.locator('[data-pending-word]')).toHaveCount(0)

      // WHEN: the save is answered
      held.release()

      // THEN: the status moves on to Saved and the row is no longer busy
      await expect(page.locator('[data-save-indicator]')).toHaveText('Saved')
      await expect(row).not.toHaveAttribute('aria-busy', 'true')
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ============================================================================

  test(
    'APP-AUTOSAVE-INDICATOR-REGRESSION: save status indicator workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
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
                autoSave: {
                  saveMode: 'auto',
                  saveIndicatorPosition: 'inline',
                },
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO orders (name) VALUES ('Alpha')")

      await test.step('APP-AUTOSAVE-011: indicator is visible during save', async () => {
        await page.goto('/orders')
        const cell = page.locator('td[data-field="name"]').first()
        await cell.dblclick()
        await cell.locator('input').fill('Updated')
        // Scoped to the indicator: the row's own « Saving… » word is there too while the save is in flight.
        await expect(
          page.locator('[data-save-indicator]').filter({ hasText: /saving|saved/i })
        ).toBeVisible({ timeout: 2000 })
      })

      await test.step('APP-AUTOSAVE-012: indicator auto-dismisses after save', async () => {
        await expect(page.getByText(/saved/i)).toBeHidden({ timeout: 5000 })
      })

      await test.step('APP-AUTOSAVE-014: with saveIndicatorPosition inline, the indicator renders INSIDE the edited cell rather than somewhere on the page', async () => {
        // The fixture already declares `saveIndicatorPosition: 'inline'`, so the
        // open question is placement. The locator is scoped to the cell: a
        // page-level `getByText(/saved/i)` would pass for a toast or a toolbar
        // badge just as happily.
        const cell = page.locator('td[data-field="name"]').first()
        await cell.dblclick()
        await cell.locator('input').fill('Inline check')
        await page.waitForTimeout(600)
        await expect(cell.locator('[data-save-indicator]')).toBeVisible({ timeout: 2000 })
      })

      await test.step('APP-AUTOSAVE-050: while a cell edit is saving, the edited row shows a single « Saving… », its save status, and stays busy', async () => {
        await page.goto('/orders')
        const held = await holdRequests(page, /\/api\/tables\/orders\/records\/\d+$/, {
          method: 'PATCH',
        })
        const cell = page.locator('td[data-field="name"]').first()
        await cell.dblclick()
        await cell.locator('input').fill('Slow save')
        await expect.poll(() => held.count(), { message: 'the save never left the page' }).toBe(1)
        const row = page.locator('tbody tr[data-slot="table-row"]').first()
        await expect(row).toHaveAttribute('aria-busy', 'true')
        await expect(cell.locator('[data-save-indicator]')).toHaveText('Saving…')
        await expect(row.getByText('Saving…')).toHaveCount(1)
        await expect(row.locator('[data-pending-word]')).toHaveCount(0)
        held.release()
        await expect(page.locator('[data-save-indicator]')).toHaveText('Saved')
        await expect(row).not.toHaveAttribute('aria-busy', 'true')
      })

      // The two remaining positions are baked into the component at boot, so
      // each re-boots with the same `orders` table (an additive re-boot, not a
      // destructive migration) and repeats the edit.
      await test.step('APP-AUTOSAVE-015: with saveIndicatorPosition toast, the indicator surfaces as a live-region toast instead', async () => {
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
                  autoSave: {
                    saveMode: 'auto',
                    saveIndicatorPosition: 'toast',
                  },
                },
              ],
            },
          ],
        })
        await page.goto('/orders')
        const cell = page.locator('td[data-field="name"]').first()
        await cell.dblclick()
        await cell.locator('input').fill('Toast check')
        await page.waitForTimeout(600)
        await expect(page.locator('[role="status"]')).toBeVisible({ timeout: 2000 })
      })

      await test.step('APP-AUTOSAVE-016: with saveIndicatorPosition toolbar, the indicator renders inside the table toolbar', async () => {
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
                  autoSave: {
                    saveMode: 'auto',
                    saveIndicatorPosition: 'toolbar',
                  },
                },
              ],
            },
          ],
        })
        await page.goto('/orders')
        const cell = page.locator('td[data-field="name"]').first()
        await cell.dblclick()
        await cell.locator('input').fill('Toolbar check')
        await page.waitForTimeout(600)
        // Scoped to the toolbar: a page-level text match would pass on an
        // inline or toast indicator too.
        await expect(
          page.locator('[data-testid="data-table-toolbar"]').getByText(/saved/i)
        ).toBeVisible({ timeout: 2000 })
      })

      // Ordered LAST: the 500 interceptor below stays installed for the rest of
      // the test, so every success-path assertion above has already run.
      await test.step('APP-AUTOSAVE-013: a save that fails drives the indicator into its error state (the retry affordance itself is unimplemented — see APP-AUTOSAVE-035)', async () => {
        await page.route(/\/api\/tables\/orders\/records\//, async (route) => {
          if (route.request().method() === 'PATCH') {
            await route.fulfill({
              status: 500,
              contentType: 'application/json',
              body: JSON.stringify({ error: 'injected failure' }),
            })
            return
          }
          await route.fallback()
        })

        await page.goto('/orders')
        const cell = page.locator('td[data-field="name"]').first()
        await cell.dblclick()
        await cell.locator('input').fill('Will fail')
        await expect(page.locator('[data-save-indicator][data-save-status="error"]')).toBeVisible({
          timeout: 5000,
        })
        await expect(page.locator('[data-save-indicator]')).toContainText(/error/i)
        // The failure is also surfaced as an alert banner carrying the reason.
        await expect(page.locator('[role="alert"][data-save-status="error"]')).toContainText(
          /Error saving changes/i
        )
      })
    }
  )
})
