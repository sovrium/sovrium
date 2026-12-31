/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Copy Rows to Clipboard
 *
 * Source: docs/user-stories/as-end-user/clipboard-operations.md
 * User Story: US-CLIPBOARD-OPERATIONS-002
 */

test.describe('US-PAGES-INTERACTIVITY-CLIPBOARD-OPERATIONS-002: Copy Rows to Clipboard', () => {
  // Clipboard read/write requires explicit permission grants in Chromium.
  test.beforeEach(async ({ page }) => {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  })

  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-CLIPBOARD-006: selected rows + Ctrl+C copies TSV with header row to clipboard',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A table with existing records and two rows selected
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'employees',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'department', type: 'single-line-text' },
              { name: 'salary', type: 'number' },
            ],
          },
        ],
        pages: [
          {
            name: 'employees-list',
            path: '/employees',
            meta: { lang: 'en-US', title: 'Employees', description: 'Employee list' },
            components: [
              {
                type: 'table',
                props: { id: 'employees-table' },
                dataSource: { table: 'employees', mode: 'list' },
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

      await executeQuery([
        "INSERT INTO employees (name, department, salary) VALUES ('Eva Chen', 'Engineering', 95000)",
        "INSERT INTO employees (name, department, salary) VALUES ('Tom Hall', 'Marketing', 72000)",
        "INSERT INTO employees (name, department, salary) VALUES ('Sara Kim', 'Design', 80000)",
      ])

      // WHEN: User navigates to the table, selects Eva and Tom, then presses Ctrl+C
      await page.goto('/employees')
      await page.locator('#employees-table').getByText('Eva Chen').click()
      await page
        .locator('#employees-table')
        .getByText('Tom Hall')
        .click({ modifiers: ['Shift'] })
      await page.keyboard.press('Control+c')

      // THEN: Clipboard contains TSV with header row and the two selected rows
      const clipboardText = await page.evaluate(() => navigator.clipboard.readText())
      const lines = clipboardText.trim().split('\n')
      expect(lines[0]).toContain('name')
      expect(lines[0]).toContain('department')
      expect(lines[0]).toContain('salary')
      expect(lines[1]).toContain('Eva Chen')
      expect(lines[1]).toContain('Engineering')
      expect(lines[2]).toContain('Tom Hall')
      expect(lines[2]).toContain('Marketing')
    }
  )

  test(
    'APP-CLIPBOARD-007: single cell focus + Ctrl+C copies cell value as plain text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A table with a cell focused (not entire rows selected)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'employees',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'department', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'employees-list',
            path: '/employees',
            meta: { lang: 'en-US', title: 'Employees', description: 'Employee list' },
            components: [
              {
                type: 'table',
                props: { id: 'employees-table' },
                dataSource: { table: 'employees', mode: 'list' },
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

      await executeQuery([
        "INSERT INTO employees (name, department) VALUES ('Eva Chen', 'Engineering')",
      ])

      // WHEN: User clicks on a single cell (department for Eva) and presses Ctrl+C
      await page.goto('/employees')
      const departmentCell = page
        .locator('#employees-table')
        .getByRole('cell', { name: 'Engineering' })
      await departmentCell.click()
      await page.keyboard.press('Control+c')

      // THEN: Only the cell value "Engineering" is copied as plain text
      const clipboardText = await page.evaluate(() => navigator.clipboard.readText())
      expect(clipboardText.trim()).toBe('Engineering')
    }
  )

  test(
    'APP-CLIPBOARD-008: copied TSV pastes correctly into external spreadsheet',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Rows copied from a Sovrium table as TSV
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'tasks',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'priority', type: 'single-select', options: ['Low', 'Medium', 'High'] },
              { name: 'due_date', type: 'date' },
            ],
          },
        ],
        pages: [
          {
            name: 'tasks-list',
            path: '/tasks',
            meta: { lang: 'en-US', title: 'Tasks', description: 'Task list' },
            components: [
              {
                type: 'table',
                props: { id: 'tasks-table' },
                dataSource: { table: 'tasks', mode: 'list' },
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

      await executeQuery([
        "INSERT INTO tasks (title, priority, due_date) VALUES ('Ship v2', 'High', '2026-05-15')",
        "INSERT INTO tasks (title, priority, due_date) VALUES ('Write docs', 'Medium', '2026-05-20')",
      ])

      // WHEN: User selects both rows and copies
      await page.goto('/tasks')
      await page.locator('#tasks-table').getByText('Ship v2').click()
      await page
        .locator('#tasks-table')
        .getByText('Write docs')
        .click({ modifiers: ['Shift'] })
      await page.keyboard.press('Control+c')

      // THEN: The clipboard data is valid TSV with tab-separated fields and newline rows
      const clipboardText = await page.evaluate(() => navigator.clipboard.readText())
      const lines = clipboardText.trim().split('\n')
      expect(lines).toHaveLength(3) // header + 2 data rows
      for (const line of lines) {
        const columns = line.split('\t')
        expect(columns).toHaveLength(3) // title, priority, due_date
      }
      expect(lines[1]).toContain('Ship v2')
      expect(lines[1]).toContain('High')
      expect(lines[2]).toContain('Write docs')
      expect(lines[2]).toContain('Medium')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-CLIPBOARD-COPY-REGRESSION: user can complete full copy-to-clipboard workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      await test.step('Setup: Start server with table and seed records', async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              name: 'employees',
              fields: [
                { name: 'name', type: 'single-line-text' },
                { name: 'department', type: 'single-line-text' },
                { name: 'salary', type: 'number' },
              ],
            },
          ],
          pages: [
            {
              name: 'employees-list',
              path: '/employees',
              meta: { lang: 'en-US', title: 'Employees', description: 'Employee list' },
              components: [
                {
                  type: 'table',
                  props: { id: 'employees-table' },
                  dataSource: { table: 'employees', mode: 'list' },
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

        await executeQuery([
          "INSERT INTO employees (name, department, salary) VALUES ('Eva Chen', 'Engineering', 95000)",
          "INSERT INTO employees (name, department, salary) VALUES ('Tom Hall', 'Marketing', 72000)",
        ])

        await page.goto('/employees')
      })

      await test.step('APP-CLIPBOARD-006: Selected rows + Ctrl+C copies TSV with headers', async () => {
        await page.locator('#employees-table').getByText('Eva Chen').click()
        await page
          .locator('#employees-table')
          .getByText('Tom Hall')
          .click({ modifiers: ['Shift'] })
        await page.keyboard.press('Control+c')
        const clipboardText = await page.evaluate(() => navigator.clipboard.readText())
        expect(clipboardText).toContain('name')
        expect(clipboardText).toContain('Eva Chen')
        expect(clipboardText).toContain('Tom Hall')
      })

      await test.step('APP-CLIPBOARD-007: Single cell focus copies cell value only', async () => {
        const cell = page.locator('#employees-table').getByRole('cell', { name: 'Engineering' })
        await cell.click()
        await page.keyboard.press('Control+c')
        const clipboardText = await page.evaluate(() => navigator.clipboard.readText())
        expect(clipboardText.trim()).toBe('Engineering')
      })

      await test.step('APP-CLIPBOARD-008: Copied TSV has correct column structure', async () => {
        await page.locator('#employees-table').getByText('Eva Chen').click()
        await page
          .locator('#employees-table')
          .getByText('Tom Hall')
          .click({ modifiers: ['Shift'] })
        await page.keyboard.press('Control+c')
        const clipboardText = await page.evaluate(() => navigator.clipboard.readText())
        const lines = clipboardText.trim().split('\n')
        expect(lines).toHaveLength(3)
        for (const line of lines) {
          expect(line.split('\t')).toHaveLength(3)
        }
      })
    }
  )
})
