/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Auto-Save: Save Mode Configuration
 *
 * Source: docs/user-stories/as-developer/pages/interactivity/auto-save.md
 * User Story: US-PAGES-INTERACTIVITY-AUTO-SAVE-001
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion - Exhaustive validation
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

test.describe('US-PAGES-INTERACTIVITY-AUTO-SAVE-001: Save Mode Configuration', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec)
  // ============================================================================

  test(
    'APP-AUTOSAVE-001: autoSave.saveMode auto enables debounced auto-save on table',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a table with autoSave.saveMode: 'auto'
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

      // WHEN: user edits a cell inline
      await page.goto('/orders')
      const cell = page.locator('td[data-field="name"]').first()
      await cell.dblclick()
      const input = cell.locator('input')
      await input.fill('Updated Alpha')
      // Wait for debounce
      await page.waitForTimeout(600)

      // THEN: the change is automatically persisted to the database
      const result = await executeQuery('SELECT name FROM orders LIMIT 1')
      expect(result.rows[0].name).toBe('Updated Alpha')
    }
  )

  test(
    'APP-AUTOSAVE-002: autoSave.saveMode onBlur triggers save when field loses focus',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a table with autoSave.saveMode: 'onBlur'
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
                autoSave: { saveMode: 'onBlur' },
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO orders (name) VALUES ('Alpha')")

      // WHEN: user edits a cell and blurs
      await page.goto('/orders')
      const cell = page.locator('td[data-field="name"]').first()
      await cell.dblclick()
      const input = cell.locator('input')
      await input.fill('Updated Alpha')
      await input.blur()
      await page.waitForTimeout(200)

      // THEN: the change is persisted
      const result = await executeQuery('SELECT name FROM orders LIMIT 1')
      expect(result.rows[0].name).toBe('Updated Alpha')
    }
  )

  test(
    'APP-AUTOSAVE-003: autoSave.saveMode manual requires explicit save action',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a table with autoSave.saveMode: 'manual'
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
                autoSave: { saveMode: 'manual' },
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO orders (name) VALUES ('Alpha')")

      // WHEN: user edits a cell but does not confirm
      await page.goto('/orders')
      const cell = page.locator('td[data-field="name"]').first()
      await cell.dblclick()
      const input = cell.locator('input')
      await input.fill('Updated Alpha')
      await page.waitForTimeout(600)

      // THEN: the change is NOT persisted (requires confirmation)
      const result = await executeQuery('SELECT name FROM orders LIMIT 1')
      expect(result.rows[0].name).toBe('Alpha')
    }
  )

  test(
    'APP-AUTOSAVE-004: default saveMode is manual when autoSave is omitted',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a table without autoSave configured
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
                // No autoSave — should behave as manual
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO orders (name) VALUES ('Alpha')")

      // WHEN: user edits a cell without confirming
      await page.goto('/orders')
      const cell = page.locator('td[data-field="name"]').first()
      await cell.dblclick()
      const input = cell.locator('input')
      await input.fill('Updated Alpha')
      await page.waitForTimeout(600)

      // THEN: the change is NOT persisted
      const result = await executeQuery('SELECT name FROM orders LIMIT 1')
      expect(result.rows[0].name).toBe('Alpha')
    }
  )

  test(
    'APP-AUTOSAVE-005: schema validation rejects invalid saveMode values',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a table with an invalid saveMode value
      // WHEN: the schema is validated
      // THEN: it should reject with a validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              name: 'orders',
              fields: [{ name: 'name', type: 'single-line-text' }],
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
                  autoSave: { saveMode: 'invalid-mode' },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow()
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ============================================================================

  test(
    'APP-AUTOSAVE-SAVEMODE-REGRESSION: save mode configuration workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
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
          {
            name: 'orders_blur',
            fields: [{ name: 'name', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            name: 'orders_manual',
            fields: [{ name: 'name', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            name: 'orders_default',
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
                columns: [
                  { field: 'name', editable: true },
                  { field: 'status', editable: true },
                ],
                autoSave: { saveMode: 'auto' },
              },
            ],
          },
          {
            name: 'Orders Blur',
            path: '/orders-blur',
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders_blur' },
                columns: [{ field: 'name', editable: true }],
                autoSave: { saveMode: 'onBlur' },
              },
            ],
          },
          {
            name: 'Orders Manual',
            path: '/orders-manual',
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders_manual' },
                columns: [{ field: 'name', editable: true }],
                autoSave: { saveMode: 'manual' },
              },
            ],
          },
          {
            name: 'Orders Default',
            path: '/orders-default',
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders_default' },
                columns: [{ field: 'name', editable: true }],
                // No autoSave — must behave as manual
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO orders (name, status) VALUES ('Alpha', 'pending')")
      await executeQuery("INSERT INTO orders_blur (name) VALUES ('Alpha')")
      await executeQuery("INSERT INTO orders_manual (name) VALUES ('Alpha')")
      await executeQuery("INSERT INTO orders_default (name) VALUES ('Alpha')")

      await test.step('APP-AUTOSAVE-001: auto saveMode persists after debounce', async () => {
        await page.goto('/orders')
        const cell = page.locator('td[data-field="name"]').first()
        await cell.dblclick()
        const input = cell.locator('input')
        await input.fill('Updated Alpha')
        // 500ms debounce + editor mount + PATCH round-trip + Postgres commit on
        // the 4-worker CI runner can exceed a 600ms budget under load; 1500ms
        // is ~3x the debounce window and leaves comfortable headroom without
        // changing the auto-save defaults that other specs depend on.
        await page.waitForTimeout(1500)
        const result = await executeQuery('SELECT name FROM orders LIMIT 1')
        expect(result.rows[0].name).toBe('Updated Alpha')
      })

      await test.step('APP-AUTOSAVE-002: onBlur saveMode persists when the editor loses focus', async () => {
        await page.goto('/orders-blur')
        const cell = page.locator('td[data-field="name"]').first()
        await cell.dblclick()
        const input = cell.locator('input')
        await input.fill('Blurred Alpha')
        await input.blur()
        await expect
          .poll(
            async () =>
              (await executeQuery('SELECT name FROM orders_blur LIMIT 1')).rows[0].name as string,
            { timeout: 10_000 }
          )
          .toBe('Blurred Alpha')
      })

      await test.step('APP-AUTOSAVE-003: manual saveMode leaves the edit unpersisted without an explicit save', async () => {
        await page.goto('/orders-manual')
        const cell = page.locator('td[data-field="name"]').first()
        await cell.dblclick()
        const input = cell.locator('input')
        await input.fill('Never Saved')
        await page.waitForTimeout(1500)
        const result = await executeQuery('SELECT name FROM orders_manual LIMIT 1')
        expect(result.rows[0].name).toBe('Alpha')
      })

      await test.step('APP-AUTOSAVE-004: omitting autoSave behaves like manual — the edit is not persisted', async () => {
        await page.goto('/orders-default')
        const cell = page.locator('td[data-field="name"]').first()
        await cell.dblclick()
        const input = cell.locator('input')
        await input.fill('Never Saved')
        await page.waitForTimeout(1500)
        const result = await executeQuery('SELECT name FROM orders_default LIMIT 1')
        expect(result.rows[0].name).toBe('Alpha')
      })

      await test.step('APP-AUTOSAVE-005: an unknown saveMode value is rejected at boot', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                name: 'orders',
                fields: [{ name: 'name', type: 'single-line-text' }],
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
                    autoSave: { saveMode: 'invalid-mode' },
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow()
      })
    }
  )
})
