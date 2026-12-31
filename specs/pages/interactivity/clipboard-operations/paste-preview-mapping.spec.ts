/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Paste Preview and Column Mapping
 *
 * Source: docs/user-stories/as-end-user/clipboard-operations.md
 * User Story: US-CLIPBOARD-OPERATIONS-003
 */

test.describe('US-PAGES-INTERACTIVITY-CLIPBOARD-OPERATIONS-003: Paste Preview and Mapping', () => {
  // Clipboard read/write requires explicit browser permissions in Playwright.
  test.beforeEach(async ({ page }) => {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  })

  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-CLIPBOARD-009: preview dialog shows first 10 rows with column mapping dropdown per column',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A table and TSV data with 15 rows
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'inventory',
            fields: [
              { name: 'sku', type: 'single-line-text' },
              { name: 'product', type: 'single-line-text' },
              { name: 'quantity', type: 'number' },
            ],
          },
        ],
        pages: [
          {
            name: 'inventory-list',
            path: '/inventory',
            meta: { lang: 'en-US', title: 'Inventory', description: 'Inventory list' },
            components: [
              {
                type: 'table',
                props: { id: 'inventory-table' },
                dataSource: { table: 'inventory', mode: 'list' },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({
        email: 'warehouse@example.com',
        password: 'SecurePass123!',
        name: 'Warehouse Manager',
      })

      // WHEN: User pastes 15 rows of TSV data
      await page.goto('/inventory')
      await page.locator('#inventory-table tbody').click()

      const header = 'sku\tproduct\tquantity'
      const rows = Array.from(
        { length: 15 },
        (_, i) => `SKU-${i + 1}\tProduct ${i + 1}\t${(i + 1) * 10}`
      )
      const tsvData = [header, ...rows].join('\n')
      await page.evaluate((data) => navigator.clipboard.writeText(data), tsvData)
      await page.keyboard.press('Control+v')

      // THEN: The preview dialog shows exactly 10 rows (not all 15) and 3 mapping dropdowns
      const dialog = page.getByRole('dialog', { name: /paste preview/i })
      await expect(dialog).toBeVisible()
      const previewRows = dialog.locator('tbody tr')
      await expect(previewRows).toHaveCount(10)
      const mappingDropdowns = dialog.getByRole('combobox')
      await expect(mappingDropdowns).toHaveCount(3)
      // exact: true — "SKU-1" is a substring of "SKU-10".."SKU-15", which would
      // otherwise trip Playwright's strict-mode multi-match guard.
      await expect(dialog.getByText('SKU-1', { exact: true })).toBeVisible()
      await expect(dialog.getByText('SKU-10', { exact: true })).toBeVisible()
    }
  )

  test(
    'APP-CLIPBOARD-010: changing column mapping updates preview to show values in new target field',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A paste preview with TSV column "item" mapped to field "sku"
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'inventory',
            fields: [
              { name: 'sku', type: 'single-line-text' },
              { name: 'product', type: 'single-line-text' },
              { name: 'quantity', type: 'number' },
            ],
          },
        ],
        pages: [
          {
            name: 'inventory-list',
            path: '/inventory',
            meta: { lang: 'en-US', title: 'Inventory', description: 'Inventory list' },
            components: [
              {
                type: 'table',
                props: { id: 'inventory-table' },
                dataSource: { table: 'inventory', mode: 'list' },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({
        email: 'warehouse@example.com',
        password: 'SecurePass123!',
        name: 'Warehouse Manager',
      })

      await page.goto('/inventory')
      await page.locator('#inventory-table tbody').click()

      const tsvData = 'item\tcount\nBolt M6\t500\nNut M6\t1200'
      await page.evaluate((data) => navigator.clipboard.writeText(data), tsvData)
      await page.keyboard.press('Control+v')

      const dialog = page.getByRole('dialog', { name: /paste preview/i })
      await expect(dialog).toBeVisible()

      // WHEN: User changes the first column mapping from "sku" to "product"
      const firstDropdown = dialog.getByRole('combobox').nth(0)
      await firstDropdown.selectOption('product')

      // THEN: The preview column header updates to show "product" as the target
      await expect(dialog.locator('thead th').nth(0)).toContainText('product')
    }
  )

  test(
    'APP-CLIPBOARD-011: selecting "Skip this column" excludes it from import',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A paste preview dialog with 3 TSV columns
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'full_name', type: 'single-line-text' },
              { name: 'email', type: 'email' },
            ],
          },
        ],
        pages: [
          {
            name: 'contacts-list',
            path: '/contacts',
            meta: { lang: 'en-US', title: 'Contacts', description: 'Contact list' },
            components: [
              {
                type: 'table',
                props: { id: 'contacts-table' },
                dataSource: { table: 'contacts', mode: 'list' },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({
        email: 'alice@example.com',
        password: 'SecurePass123!',
        name: 'Alice',
      })

      await page.goto('/contacts')
      await page.locator('#contacts-table tbody').click()

      // TSV has an extra "phone" column that doesn't exist in the table
      const tsvData = 'full_name\temail\tphone\nAna Ruiz\tana@corp.example\t+1-555-1234'
      await page.evaluate((data) => navigator.clipboard.writeText(data), tsvData)
      await page.keyboard.press('Control+v')

      const dialog = page.getByRole('dialog', { name: /paste preview/i })
      await expect(dialog).toBeVisible()

      // WHEN: User selects "Skip this column" for the phone column
      const thirdDropdown = dialog.getByRole('combobox').nth(2)
      await thirdDropdown.selectOption('skip')

      // And clicks Paste
      await page.getByRole('button', { name: /paste/i }).click()
      // The dialog closes only after the batch create resolves — wait for it
      // so the records query below does not race the async POST.
      await expect(dialog).toBeHidden()

      // THEN: The created record has name and email but no phone data persisted
      const recordsResponse = await request.get('/api/tables/contacts/records')
      const { records } = await recordsResponse.json()
      expect(records).toHaveLength(1)
      expect(records[0].fields.full_name).toBe('Ana Ruiz')
      expect(records[0].fields.email).toBe('ana@corp.example')
    }
  )

  test(
    'APP-CLIPBOARD-012: clicking Cancel creates nothing and closes the dialog',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A paste preview dialog is open with valid TSV data
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'full_name', type: 'single-line-text' },
              { name: 'email', type: 'email' },
            ],
          },
        ],
        pages: [
          {
            name: 'contacts-list',
            path: '/contacts',
            meta: { lang: 'en-US', title: 'Contacts', description: 'Contact list' },
            components: [
              {
                type: 'table',
                props: { id: 'contacts-table' },
                dataSource: { table: 'contacts', mode: 'list' },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({
        email: 'alice@example.com',
        password: 'SecurePass123!',
        name: 'Alice',
      })

      await page.goto('/contacts')
      await page.locator('#contacts-table tbody').click()

      const tsvData = 'full_name\temail\nJohn Smith\tjohn@test.example'
      await page.evaluate((data) => navigator.clipboard.writeText(data), tsvData)
      await page.keyboard.press('Control+v')
      await expect(page.getByRole('dialog', { name: /paste preview/i })).toBeVisible()

      // WHEN: User clicks Cancel
      await page.getByRole('button', { name: /cancel/i }).click()

      // THEN: The dialog closes and no records were created
      await expect(page.getByRole('dialog', { name: /paste preview/i })).toBeHidden()
      const recordsResponse = await request.get('/api/tables/contacts/records')
      const { records } = await recordsResponse.json()
      expect(records).toHaveLength(0)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-CLIPBOARD-PREVIEW-REGRESSION: user can complete full paste preview and mapping workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedUser }) => {
      await test.step('Setup: Start server with table', async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              name: 'contacts',
              fields: [
                { name: 'full_name', type: 'single-line-text' },
                { name: 'email', type: 'email' },
              ],
            },
          ],
          pages: [
            {
              name: 'contacts-list',
              path: '/contacts',
              meta: { lang: 'en-US', title: 'Contacts', description: 'Contact list' },
              components: [
                {
                  type: 'table',
                  props: { id: 'contacts-table' },
                  dataSource: { table: 'contacts', mode: 'list' },
                },
              ],
            },
          ],
        })

        await createAuthenticatedUser({
          email: 'alice@example.com',
          password: 'SecurePass123!',
          name: 'Alice',
        })

        await page.goto('/contacts')
      })

      await test.step('APP-CLIPBOARD-009: Preview shows first 10 rows with mapping', async () => {
        await page.locator('#contacts-table tbody').click()
        const header = 'full_name\temail'
        const rows = Array.from({ length: 12 }, (_, i) => `Person ${i + 1}\tp${i + 1}@test.example`)
        const tsvData = [header, ...rows].join('\n')
        await page.evaluate((data) => navigator.clipboard.writeText(data), tsvData)
        await page.keyboard.press('Control+v')
        const dialog = page.getByRole('dialog', { name: /paste preview/i })
        await expect(dialog).toBeVisible()
        await expect(dialog.locator('tbody tr')).toHaveCount(10)
        await expect(dialog.getByRole('combobox')).toHaveCount(2)
      })

      await test.step('APP-CLIPBOARD-012: Cancel creates nothing and closes dialog', async () => {
        await page.getByRole('button', { name: /cancel/i }).click()
        await expect(page.getByRole('dialog', { name: /paste preview/i })).toBeHidden()
        const recordsResponse = await request.get('/api/tables/contacts/records')
        const { records } = await recordsResponse.json()
        expect(records).toHaveLength(0)
      })

      await test.step('APP-CLIPBOARD-010 + APP-CLIPBOARD-011: Change mapping and skip column, then paste', async () => {
        await page.locator('#contacts-table tbody').click()
        const tsvData = 'name\tmail\tphone\nAna Ruiz\tana@corp.example\t+1-555-0001'
        await page.evaluate((data) => navigator.clipboard.writeText(data), tsvData)
        await page.keyboard.press('Control+v')
        const dialog = page.getByRole('dialog', { name: /paste preview/i })
        await dialog.getByRole('combobox').nth(0).selectOption('full_name')
        await dialog.getByRole('combobox').nth(1).selectOption('email')
        await dialog.getByRole('combobox').nth(2).selectOption('skip')
        await page.getByRole('button', { name: /paste/i }).click()
        // Wait for the dialog to close so the records query does not race the
        // async batch-create POST.
        await expect(dialog).toBeHidden()
        const recordsResponse = await request.get('/api/tables/contacts/records')
        const { records } = await recordsResponse.json()
        expect(records).toHaveLength(1)
        expect(records[0].fields.full_name).toBe('Ana Ruiz')
      })

      // APP-CLIPBOARD-010 and APP-CLIPBOARD-011 are exercised together at line 344 ("APP-CLIPBOARD-010 & 011: Change mapping and skip column, then paste") — no separate placeholders needed since the combined step asserts both AC behaviours.
    }
  )
})
