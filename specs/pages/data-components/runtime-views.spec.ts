/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Runtime Sort Configuration
 *
 * Source: docs/user-stories/as-end-user/pages/data-components/runtime-views.md
 * User Story: US-PAGES-DATA-COMPONENTS-RUNTIME-VIEWS
 *
 * A reader sorts a grid by its column headers. A grid draws no controls of its own, so header
 * sorting is its runtime sort.
 */

test.describe('US-PAGES-DATA-COMPONENTS-RUNTIME-VIEWS: Runtime Sort Configuration', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-RUNTIME-VIEWS-008: clicking column header toggles sort direction',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A table with sortable columns and multiple records
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'projects',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'budget', type: 'number' },
              { name: 'created_at', type: 'date' },
            ],
          },
        ],
        pages: [
          {
            name: 'project-list',
            path: '/projects',
            meta: { lang: 'en-US', title: 'Projects', description: 'Project list' },
            components: [
              {
                type: 'table',
                props: { id: 'project-table' },
                dataSource: { table: 'projects', mode: 'list' },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'alice@example.com', password: 'Pass1234!' })

      await executeQuery([
        "INSERT INTO projects (name, budget, created_at) VALUES ('Alpha', 50000, '2024-01-10')",
        "INSERT INTO projects (name, budget, created_at) VALUES ('Beta', 20000, '2024-03-15')",
        "INSERT INTO projects (name, budget, created_at) VALUES ('Gamma', 80000, '2024-02-20')",
      ])

      // WHEN: User clicks the "name" column header once (ascending)
      await page.goto('/projects')
      await page.getByRole('columnheader', { name: 'name' }).click()

      // THEN: Records are sorted ascending by name (Alpha, Beta, Gamma)
      const firstRow = page.locator('#project-table tbody tr').first()
      await expect(firstRow).toContainText('Alpha')

      // WHEN: User clicks the "name" column header again (descending)
      await page.getByRole('columnheader', { name: 'name' }).click()

      // THEN: Records are sorted descending by name (Gamma, Beta, Alpha)
      await expect(firstRow).toContainText('Gamma')

      // WHEN: User clicks the "name" column header a third time (unsorted)
      await page.getByRole('columnheader', { name: 'name' }).click()

      // THEN: Records return to their original order
      await expect(firstRow).toContainText('Alpha')
    }
  )

  test(
    'APP-RUNTIME-VIEWS-010: column headers display sort direction arrow',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A table with sortable columns
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'tasks',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'priority', type: 'number' },
            ],
          },
        ],
        pages: [
          {
            name: 'task-list',
            path: '/tasks',
            meta: { lang: 'en-US', title: 'Tasks', description: 'Task list' },
            components: [
              {
                type: 'table',
                props: { id: 'task-table' },
                dataSource: { table: 'tasks', mode: 'list' },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'alice@example.com', password: 'Pass1234!' })

      await executeQuery([
        "INSERT INTO tasks (title, priority) VALUES ('Fix bug', 1)",
        "INSERT INTO tasks (title, priority) VALUES ('Add feature', 2)",
      ])

      // WHEN: User clicks the "priority" column header to sort ascending
      await page.goto('/tasks')
      await page.getByRole('columnheader', { name: 'priority' }).click()

      // THEN: An ascending arrow indicator is visible on the sorted column
      const header = page.getByRole('columnheader', { name: 'priority' })
      await expect(
        header.locator('[aria-label="sorted ascending"]').or(header.locator('.sort-asc'))
      ).toBeVisible()

      // WHEN: User clicks again for descending
      await page.getByRole('columnheader', { name: 'priority' }).click()

      // THEN: A descending arrow indicator replaces the ascending one
      await expect(
        header.locator('[aria-label="sorted descending"]').or(header.locator('.sort-desc'))
      ).toBeVisible()
    }
  )

  test(
    'APP-RUNTIME-VIEWS-011: a sort a visitor without an account picks lasts for the visit only — a reload shows the configured order and nothing is stored',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a public task grid whose binding orders the rows by title, opened
      // by a visitor who is not signed in (a signed-in reader's sort is kept:
      // US-PAGES-DATA-COMPONENTS-VIEW-STATE)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'tasks',
            permissions: { read: 'all' },
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'status', type: 'single-select', options: ['todo', 'in-progress', 'done'] },
              { name: 'priority', type: 'number' },
            ],
          },
        ],
        pages: [
          {
            name: 'task-list',
            path: '/tasks',
            meta: { lang: 'en-US', title: 'Tasks', description: 'Task list' },
            components: [
              {
                type: 'table',
                props: { id: 'task-table' },
                dataSource: {
                  table: 'tasks',
                  mode: 'list',
                  sort: [{ field: 'title', direction: 'asc' }],
                },
              },
            ],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO tasks (title, status, priority) VALUES ('Archive invoices', 'todo', 3)",
        "INSERT INTO tasks (title, status, priority) VALUES ('Book venue', 'todo', 1)",
        "INSERT INTO tasks (title, status, priority) VALUES ('Call supplier', 'in-progress', 2)",
      ])

      // Every write the page makes is recorded: a sort that is "stored nowhere"
      // must not reach the server either
      const writes: string[] = []
      page.on('request', (request) => {
        if (request.method() !== 'GET') writes.push(`${request.method()} ${request.url()}`)
      })

      // WHEN: the visitor sorts by priority in the grid
      await page.goto('/tasks')
      const firstRow = page.locator('#task-table tbody tr').first()
      await expect(firstRow).toContainText('Archive invoices')
      await page.getByRole('columnheader', { name: 'priority' }).click()

      // THEN: the sort applies for this visit
      await expect(firstRow).toContainText('Book venue')

      // AND: nothing about it was written to the server, nor to the browser's
      // storage
      expect(writes.filter((w) => w.includes('/api/'))).toEqual([])
      const stored = await page.evaluate(() =>
        JSON.stringify({ ...localStorage, ...sessionStorage })
      )
      expect(stored).not.toContain('priority')

      // WHEN: the reader reloads the page
      await page.reload()

      // THEN: the grid shows the order its configuration declares, not hers
      await expect(page.locator('#task-table tbody tr').first()).toContainText('Archive invoices')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-RUNTIME-VIEWS-SORT-REGRESSION: user can complete full runtime sort workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery, signOut }) => {
      await test.step('Setup: Start server with sortable table', async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              name: 'projects',
              permissions: { read: 'all' },
              fields: [
                { name: 'name', type: 'single-line-text' },
                {
                  name: 'department',
                  type: 'single-select',
                  options: ['engineering', 'design', 'sales'],
                },
                { name: 'budget', type: 'number' },
              ],
            },
          ],
          pages: [
            {
              name: 'project-list',
              path: '/projects',
              meta: { lang: 'en-US', title: 'Projects', description: 'Project list' },
              components: [
                {
                  type: 'table',
                  props: { id: 'project-table' },
                  dataSource: { table: 'projects', mode: 'list' },
                },
              ],
            },
          ],
        })

        await createAuthenticatedUser({ email: 'alice@example.com', password: 'Pass1234!' })

        await executeQuery([
          "INSERT INTO projects (name, department, budget) VALUES ('Alpha', 'engineering', 50000)",
          "INSERT INTO projects (name, department, budget) VALUES ('Beta', 'design', 20000)",
          "INSERT INTO projects (name, department, budget) VALUES ('Gamma', 'engineering', 80000)",
          "INSERT INTO projects (name, department, budget) VALUES ('Delta', 'sales', 35000)",
        ])
      })

      await test.step('APP-RUNTIME-VIEWS-008: Column header click toggles sort', async () => {
        await page.goto('/projects')
        await page.getByRole('columnheader', { name: 'name' }).click()
        await expect(page.locator('#project-table tbody tr').first()).toContainText('Alpha')
        await page.getByRole('columnheader', { name: 'name' }).click()
        await expect(page.locator('#project-table tbody tr').first()).toContainText('Gamma')
      })

      await test.step('APP-RUNTIME-VIEWS-010: Sort direction indicator on column', async () => {
        await page.getByRole('columnheader', { name: 'department' }).click()
        await expect(page.locator('#project-table tbody tr').first()).toContainText('Beta') // design first
        const header = page.getByRole('columnheader', { name: 'department' })
        await expect(
          header.locator('[aria-label*="sorted"]').or(header.locator('.sort-asc,.sort-desc'))
        ).toBeVisible()
      })

      await test.step('APP-RUNTIME-VIEWS-011: a sort a visitor picks lasts for the visit only', async () => {
        // A signed-in reader's sort is kept (US-PAGES-DATA-COMPONENTS-VIEW-STATE): the
        // visit-only sort is a visitor's
        await signOut()
        await page.goto('/projects')
        await page.getByRole('columnheader', { name: 'department' }).click()
        await expect(page.locator('#project-table tbody tr').first()).toContainText('Beta')
        await page.reload()
        // The binding declares no sort, so the reload shows insertion order
        await expect(page.locator('#project-table tbody tr').first()).toContainText('Alpha')
      })
    }
  )
})
