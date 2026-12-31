/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * An HR team directory (APP-PAGES-DATA-029..032). A member is a line manager:
 * the table's row-level rule shows them only the people who report to them,
 * and two columns — `salary` and `performance_notes` — are readable by admins
 * alone. Two pages print one employee each: `/team/:id` is bound to the record
 * by a PAGE-level `dataSource: { mode: single }`, `/people/:slug` by a
 * `collection` declaration. Both print the salary line, so a value the visitor
 * may not read has an obvious place to leak into.
 */
const hrDirectorySchema = {
  name: 'hr-directory',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'employees',
      fields: [
        { name: 'name', type: 'single-line-text', required: true },
        { name: 'slug', type: 'single-line-text' },
        { name: 'job_title', type: 'single-line-text' },
        { name: 'manager_id', type: 'single-line-text' },
        { name: 'salary', type: 'integer' },
        { name: 'performance_notes', type: 'long-text' },
      ],
      permissions: {
        read: ['admin', 'member'],
        update: ['admin', 'member'],
        fields: [
          { field: 'salary', read: ['admin'] },
          { field: 'performance_notes', read: ['admin'] },
        ],
      },
      rowLevelPermissions: {
        read: { when: { field: 'manager_id', operator: 'eq', value: '$currentUser.id' } },
      },
    },
  ],
  pages: [
    {
      name: 'team-member',
      path: '/team/:id',
      meta: { lang: 'en-US', title: 'Team member', description: 'One person on your team' },
      dataSource: { table: 'employees', mode: 'single', param: 'id' },
      components: [
        { type: 'text', element: 'h1', content: '$record.name' },
        { type: 'text', props: { id: 'job-line' }, content: '$record.job_title' },
        { type: 'text', props: { id: 'salary-line' }, content: 'Salary: $record.salary' },
        {
          type: 'text',
          props: { id: 'review-line' },
          content: 'Review: $record.performance_notes',
        },
      ],
    },
    {
      name: 'person',
      path: '/people/:slug',
      meta: { lang: 'en-US', title: '$record.name', description: 'Team directory entry' },
      collection: { table: 'employees', slugField: 'slug' },
      components: [
        { type: 'text', element: 'h1', content: '$record.name' },
        { type: 'text', props: { id: 'salary-line' }, content: 'Salary: $record.salary' },
        {
          type: 'text',
          props: { id: 'review-line' },
          content: 'Review: $record.performance_notes',
        },
      ],
    },
  ],
} as const

/**
 * Jordan reports to the signed-in manager; Riley reports to someone else. The
 * salaries are six-digit figures that appear nowhere else on the page, so any
 * occurrence of one in the HTML is the column itself.
 */
const seedHrDirectory = async (executeQuery: ExecuteQueryFn, managerId: string): Promise<void> => {
  await executeQuery([
    `INSERT INTO employees (name, slug, job_title, manager_id, salary, performance_notes) VALUES ('Jordan Pike', 'jordan-pike', 'Staff engineer', '${managerId}', 187500, 'Flagged for a retention bonus in Q3')`,
    "INSERT INTO employees (name, slug, job_title, manager_id, salary, performance_notes) VALUES ('Riley Chen', 'riley-chen', 'Product designer', 'another-manager', 142000, 'Promotion case under review')",
  ])
}

/**
 * The same directory with one more page: `/team` lists the people the visitor
 * may see, each as a card whose salary line sits one level DOWN, inside a
 * container. The binding names no `fields`, so every column is read — the
 * shape an author writes when the list is "just the team".
 */
const hrTeamListSchema = {
  ...hrDirectorySchema,
  pages: [
    ...hrDirectorySchema.pages,
    {
      name: 'team',
      path: '/team',
      meta: { lang: 'en-US', title: 'My team', description: 'The people who report to you' },
      components: [
        {
          type: 'list',
          props: { id: 'team-list' },
          dataSource: { table: 'employees' },
          children: [
            { type: 'text', element: 'h2', content: '$record.name' },
            {
              type: 'container',
              children: [{ type: 'text', content: 'Salary: $record.salary' }],
            },
          ],
        },
      ],
    },
  ],
} as const

/**
 * E2E Tests for Permission-Aware Display
 *
 * Source: docs/user-stories/as-developer/pages/data-binding.md
 * User Story: US-PAGES-DATA-006
 */

test.describe('US-PAGES-DATA-COMPONENTS-DATA-BINDING-006: Permission-Aware Display', () => {
  test(
    'APP-PAGES-DATA-023: data binding respects table-level read permissions',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: auth configured, table with read permissions restricted to admin and member
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            name: 'posts',
            fields: [{ name: 'title', type: 'single-line-text' }],
            permissions: { read: ['admin', 'member'] },
          },
        ],
        pages: [
          {
            name: 'posts',
            path: '/posts',
            meta: { lang: 'en-US', title: 'Posts', description: 'All posts' },
            components: [
              {
                type: 'list',
                props: { id: 'posts-list' },
                dataSource: { table: 'posts' },
                children: [{ type: 'text', props: { id: 'post-title' }, content: '$record.title' }],
              },
            ],
          },
        ],
      })

      await executeQuery(["INSERT INTO posts (title) VALUES ('Secret Post')"])

      // WHEN: an unauthenticated user navigates to the posts page
      await page.goto('/posts')

      // THEN: the data list should not render any records (permission denied)
      await expect(page.locator('#posts-list [id="post-title"]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATA-024: unauthorized table access returns 404 not 403',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: auth configured, table restricted to admin only
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            name: 'secrets',
            fields: [{ name: 'value', type: 'single-line-text' }],
            permissions: { read: ['admin'] },
          },
        ],
        pages: [
          {
            name: 'secrets',
            path: '/secrets',
            access: 'authenticated',
            meta: { lang: 'en-US', title: 'Secrets', description: 'Admin secrets' },
            components: [
              {
                type: 'list',
                props: { id: 'secrets-list' },
                dataSource: { table: 'secrets' },
              },
            ],
          },
        ],
      })

      // WHEN: an unauthenticated user attempts to access the restricted page
      const response = await page.goto('/secrets')

      // THEN: the server should return 404 (not 403) to prevent enumeration
      expect(response?.status()).toBe(404)
    }
  )

  test(
    'APP-PAGES-DATA-025: field-level permissions filter out restricted fields',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: a table with field-level read permissions (salary restricted to admin)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            name: 'employees',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'salary', type: 'integer' },
            ],
            permissions: {
              read: ['admin', 'member'],
              fields: [{ field: 'salary', read: ['admin'] }],
            },
          },
        ],
        pages: [
          {
            name: 'employees',
            path: '/employees',
            meta: { lang: 'en-US', title: 'Employees', description: 'Employee list' },
            components: [
              {
                type: 'list',
                props: { id: 'employee-list' },
                dataSource: { table: 'employees', fields: ['name', 'salary'] },
                children: [
                  { type: 'text', props: { id: 'emp-name' }, content: '$record.name' },
                  { type: 'text', props: { id: 'emp-salary' }, content: '$record.salary' },
                ],
              },
            ],
          },
        ],
      })

      await executeQuery(["INSERT INTO employees (name, salary) VALUES ('Alice', 50000)"])

      await createAuthenticatedMember({
        email: 'member@example.com',
        password: 'memberpass123',
        name: 'Member User',
      })

      // WHEN: a non-admin (member) user navigates to the employees page
      await page.goto('/employees')

      // THEN: the name field should be visible but salary field should be filtered out
      await expect(page.locator('#employee-list [id="emp-name"]').first()).toBeVisible()
      await expect(page.locator('#employee-list [id="emp-salary"]')).toHaveCount(0)
    }
  )

  // ============================================================================
  // A page bound to one record prints only what the visitor may read
  // (US-PAGES-DATA-COMPONENTS-DATA-BINDING-006, APP-PAGES-DATA-029..032)
  //
  // The component-level binding above already drops a child naming a
  // restricted column (APP-PAGES-DATA-025). A PAGE-level `dataSource:
  // { mode: single }` and a `collection` page resolve their record before any
  // per-visitor plan exists, so their `$record.*` tokens must answer the same
  // three gates the records API applies: table read, row-level read, and
  // field-level read. Every assertion reads the raw HTML the server sends —
  // a value hidden by CSS or removed after hydration has still been disclosed.
  // ============================================================================

  test(
    'APP-PAGES-DATA-029: a page bound to one record never prints a field the visitor may not read, and prints it for an admin',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: a manager signed in, and one of their reports whose salary and
      // review notes are readable by admins only
      await startServerWithSchema(hrDirectorySchema)
      const { user: manager } = await createAuthenticatedMember({
        email: 'maya.okafor@example.com',
        password: 'ManagerPass123!',
        name: 'Maya Okafor',
      })
      await seedHrDirectory(executeQuery, manager.id)

      // WHEN: the manager opens the page bound to that employee
      const managerView = await page.request.get('/team/1')
      const managerHtml = await managerView.text()

      // THEN: the page answers with the fields the manager may read...
      expect(managerView.status()).toBe(200)
      expect(managerHtml).toContain('Jordan Pike')
      expect(managerHtml).toContain('Staff engineer')
      // ...and neither restricted value, nor its unresolved token, is in the HTML
      expect(managerHtml).not.toContain('187500')
      expect(managerHtml).not.toContain('Flagged for a retention bonus in Q3')
      expect(managerHtml).not.toContain('$record.salary')
      expect(managerHtml).not.toContain('$record.performance_notes')

      // WHEN: an admin opens the same page
      await createAuthenticatedAdmin({
        email: 'hr.admin@example.com',
        password: 'HrAdminPass123!',
        name: 'HR Admin',
      })
      const adminHtml = await (await page.request.get('/team/1')).text()

      // THEN: the admin, who may read both columns, sees both values
      expect(adminHtml).toContain('187500')
      expect(adminHtml).toContain('Flagged for a retention bonus in Q3')
    }
  )

  test(
    'APP-PAGES-DATA-030: a page bound to a record the row-level rule hides from the visitor answers 404',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a manager signed in, and Riley, who reports to another manager
      await startServerWithSchema(hrDirectorySchema)
      const { user: manager } = await createAuthenticatedMember({
        email: 'maya.okafor@example.com',
        password: 'ManagerPass123!',
        name: 'Maya Okafor',
      })
      await seedHrDirectory(executeQuery, manager.id)

      // WHEN: the manager opens the page bound to Riley's record
      const response = await page.request.get('/team/2')

      // THEN: the page answers 404, exactly as for a record that does not
      // exist, and prints nothing of the hidden record
      expect(response.status()).toBe(404)
      const html = await response.text()
      expect(html).not.toContain('Riley Chen')
      expect(html).not.toContain('Product designer')
    }
  )

  test(
    'APP-PAGES-DATA-031: a page bound to a record of a table the visitor may not read answers 404',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: Jordan's record exists, and a viewer — a role the table's read
      // permission does not name — is signed in
      await startServerWithSchema(hrDirectorySchema)
      const { user: manager } = await createAuthenticatedMember({
        email: 'maya.okafor@example.com',
        password: 'ManagerPass123!',
        name: 'Maya Okafor',
      })
      await seedHrDirectory(executeQuery, manager.id)
      await createAuthenticatedViewer({
        email: 'sam.intern@example.com',
        password: 'ViewerPass123!',
        name: 'Sam Intern',
      })

      // WHEN: the viewer opens the page bound to Jordan's record
      const response = await page.request.get('/team/1')

      // THEN: the page answers 404 and prints nothing of the record
      expect(response.status()).toBe(404)
      const html = await response.text()
      expect(html).not.toContain('Jordan Pike')
      expect(html).not.toContain('Staff engineer')
    }
  )

  test(
    'APP-PAGES-DATA-032: a collection page never prints a field the visitor may not read',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a manager signed in, and Jordan, who reports to them
      await startServerWithSchema(hrDirectorySchema)
      const { user: manager } = await createAuthenticatedMember({
        email: 'maya.okafor@example.com',
        password: 'ManagerPass123!',
        name: 'Maya Okafor',
      })
      await seedHrDirectory(executeQuery, manager.id)

      // WHEN: the manager opens Jordan's directory entry
      const response = await page.request.get('/people/jordan-pike')
      const html = await response.text()

      // THEN: the entry renders Jordan's name...
      expect(response.status()).toBe(200)
      expect(html).toContain('Jordan Pike')
      // ...and neither admin-only value, nor its unresolved token, is in the HTML
      expect(html).not.toContain('187500')
      expect(html).not.toContain('Flagged for a retention bonus in Q3')
      expect(html).not.toContain('$record.salary')
      expect(html).not.toContain('$record.performance_notes')
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 3 @spec tests - covers: table permissions, 404 enumeration, field-level permissions
  // ============================================================================

  test(
    'APP-PAGES-DATA-PERMISSION-REGRESSION: user can verify full permission-aware display workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedMember,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      request,
      createAuthenticatedUser,
    }) => {
      await test.step('Setup: Start server with permission-restricted tables', async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
          tables: [
            {
              name: 'posts',
              fields: [{ name: 'title', type: 'single-line-text' }],
              permissions: { read: ['admin', 'member'] },
            },
            {
              name: 'secrets',
              fields: [{ name: 'value', type: 'single-line-text' }],
              permissions: { read: ['admin'] },
            },
            {
              name: 'employees',
              fields: [
                { name: 'name', type: 'single-line-text' },
                { name: 'salary', type: 'integer' },
              ],
              permissions: {
                read: ['admin', 'member'],
                fields: [{ field: 'salary', read: ['admin'] }],
              },
            },
          ],
          pages: [
            {
              name: 'posts',
              path: '/posts',
              meta: { lang: 'en-US', title: 'Posts', description: 'All posts' },
              components: [
                {
                  type: 'list',
                  props: { id: 'posts-list' },
                  dataSource: { table: 'posts' },
                  children: [
                    {
                      type: 'text',
                      props: { id: 'post-title' },
                      content: '$record.title',
                    },
                  ],
                },
              ],
            },
            {
              name: 'secrets',
              path: '/secrets',
              access: 'authenticated',
              meta: {
                lang: 'en-US',
                title: 'Secrets',
                description: 'Admin secrets',
              },
              components: [
                {
                  type: 'list',
                  props: { id: 'secrets-list' },
                  dataSource: { table: 'secrets' },
                },
              ],
            },
            {
              name: 'employees',
              path: '/employees',
              meta: {
                lang: 'en-US',
                title: 'Employees',
                description: 'Employee list',
              },
              components: [
                {
                  type: 'list',
                  props: { id: 'employee-list' },
                  dataSource: { table: 'employees', fields: ['name', 'salary'] },
                  children: [
                    {
                      type: 'text',
                      props: { id: 'emp-name' },
                      content: '$record.name',
                    },
                    {
                      type: 'text',
                      props: { id: 'emp-salary' },
                      content: '$record.salary',
                    },
                  ],
                },
              ],
            },
          ],
        })

        await executeQuery([
          "INSERT INTO posts (title) VALUES ('Secret Post')",
          "INSERT INTO employees (name, salary) VALUES ('Alice', 50000)",
        ])
      })

      await test.step('APP-PAGES-DATA-023: Respect table-level read permissions', async () => {
        await page.goto('/posts')
        await expect(page.locator('#posts-list [id="post-title"]')).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATA-024: Return 404 not 403 for unauthorized access', async () => {
        const response = await page.goto('/secrets')
        expect(response?.status()).toBe(404)
      })

      await test.step('APP-PAGES-DATA-025: Filter out restricted fields for non-admin', async () => {
        await createAuthenticatedMember({
          email: 'member@example.com',
          password: 'memberpass123',
          name: 'Member User',
        })
        await page.goto('/employees')
        await expect(page.locator('#employee-list [id="emp-name"]').first()).toBeVisible()
        await expect(page.locator('#employee-list [id="emp-salary"]')).toHaveCount(0)
      })

      {
        await test.step('APP-PAGES-DATA-RECORD-PERMISSION-REGRESSION: pages bound to one record print only what each visitor may read', async () => {
          await startServerWithSchema(hrDirectorySchema, { freshDatabase: true })
          const { user: manager } = await createAuthenticatedMember({
            email: 'maya.okafor@example.com',
            password: 'ManagerPass123!',
            name: 'Maya Okafor',
          })
          await seedHrDirectory(executeQuery, manager.id)
        })

        await test.step('APP-PAGES-DATA-030: a record the row-level rule hides answers 404', async () => {
          const response = await page.request.get('/team/2')
          expect(response.status()).toBe(404)
          expect(await response.text()).not.toContain('Riley Chen')
        })

        await test.step('APP-PAGES-DATA-032: a collection page prints no restricted value', async () => {
          const html = await (await page.request.get('/people/jordan-pike')).text()
          expect(html).toContain('Jordan Pike')
          expect(html).not.toContain('187500')
          expect(html).not.toContain('Flagged for a retention bonus in Q3')
        })

        await test.step('APP-PAGES-DATA-029: a bound page prints no restricted value, and prints it for an admin', async () => {
          const managerHtml = await (await page.request.get('/team/1')).text()
          expect(managerHtml).toContain('Jordan Pike')
          expect(managerHtml).not.toContain('187500')
          expect(managerHtml).not.toContain('$record.salary')
          await createAuthenticatedAdmin({
            email: 'hr.admin@example.com',
            password: 'HrAdminPass123!',
            name: 'HR Admin',
          })
          const adminHtml = await (await page.request.get('/team/1')).text()
          expect(adminHtml).toContain('187500')
        })

        await test.step('APP-PAGES-DATA-031: a table the visitor may not read answers 404', async () => {
          await createAuthenticatedViewer({
            email: 'sam.intern@example.com',
            password: 'ViewerPass123!',
            name: 'Sam Intern',
          })
          const response = await page.request.get('/team/1')
          expect(response.status()).toBe(404)
          expect(await response.text()).not.toContain('Jordan Pike')
        })
      }

      {
        await test.step('APP-PAGES-DATA-LIST-PERMISSION-REGRESSION: a list prints only the rows and fields each visitor may read', async () => {
          await startServerWithSchema(hrTeamListSchema, { freshDatabase: true })
          const { user: manager } = await createAuthenticatedMember({
            email: 'maya.okafor@example.com',
            password: 'ManagerPass123!',
            name: 'Maya Okafor',
          })
          await seedHrDirectory(executeQuery, manager.id)
        })

        await test.step('APP-PAGES-DATA-037: a list prints only the rows the row-level rule shows the visitor', async () => {
          const html = await (await page.request.get('/team')).text()
          expect(html).toContain('Jordan Pike')
          expect(html).not.toContain('Riley Chen')
        })

        await test.step('APP-PAGES-DATA-038: a list never prints a field the visitor may not read, however deep in its row template', async () => {
          const managerHtml = await (await page.request.get('/team')).text()
          expect(managerHtml).not.toContain('187500')
          expect(managerHtml).not.toContain('$record.salary')
          await createAuthenticatedAdmin({
            email: 'hr.admin@example.com',
            password: 'HrAdminPass123!',
            name: 'HR Admin',
          })
          expect(await (await page.request.get('/team')).text()).toContain('Salary: 187500')
        })
      }

      {
        await test.step('APP-PAGES-DATA-TRASH-REGRESSION: a manager never sees a former report in the trash on any page', async () => {
          await startServerWithSchema(hrTrashSchema, { freshDatabase: true })
          const { user: manager } = await createAuthenticatedMember({
            email: 'maya.okafor@example.com',
            password: 'ManagerPass123!',
            name: 'Maya Okafor',
          })
          await seedTeamWithLeaver(executeQuery, manager.id)
        })

        await test.step('APP-PAGES-DATA-040: the page-level single binding answers a trashed record 404', async () => {
          const response = await page.request.get('/team/101')
          expect(response.status()).toBe(404)
          expect(await response.text()).not.toContain('Casey Morgan')
        })

        await test.step('APP-PAGES-DATA-041: a single-mode component draws nothing of a trashed record', async () => {
          expect(await (await page.request.get('/badge/101')).text()).not.toContain('Casey Morgan')
        })

        await test.step('APP-PAGES-DATA-042: a list prints no trashed record', async () => {
          const html = await (await page.request.get('/team')).text()
          expect(html).toContain('Jordan Pike')
          expect(html).not.toContain('Casey Morgan')
        })
      }

      {
        await test.step('APP-PAGES-DATA-FIRST-READABLE-REGRESSION: a manager opens the record page with no route parameter and meets her own report', async () => {
          await startServerWithSchema(hrMyReportSchema, { freshDatabase: true })
          const { user: manager } = await createAuthenticatedMember({
            email: 'maya.okafor@example.com',
            password: 'ManagerPass123!',
            name: 'Maya Okafor',
          })
          await executeQuery([
            "INSERT INTO employees (id, name, slug, job_title, manager_id) VALUES (100, 'Riley Chen', 'riley-chen', 'Product designer', 'another-manager')",
            `INSERT INTO employees (id, name, slug, job_title, manager_id) VALUES (101, 'Jordan Pike', 'jordan-pike', 'Staff engineer', '${manager.id}')`,
            `INSERT INTO employees (id, name, slug, job_title, manager_id) VALUES (102, 'Sam Ortiz', 'sam-ortiz', 'Support lead', '${manager.id}')`,
          ])
        })

        await test.step('APP-PAGES-DATA-045: the first record she may read is drawn, past a hidden first row', async () => {
          const response = await page.request.get('/my-report')
          expect(response.status()).toBe(200)
          const html = await response.text()
          expect(html).toContain('Jordan Pike')
          expect(html).not.toContain('Riley Chen')
          expect(html).not.toContain('Sam Ortiz')
        })
      }

      {
        await test.step('APP-PAGES-DATA-UNDECLARED-TABLE-REGRESSION: a signed-out visitor reads on a page no row of a table the records API refuses her', async () => {
          await startServerWithSchema(undeclaredListingsSchema, { freshDatabase: true })
          await seedListings(executeQuery)
        })

        await test.step('APP-PAGES-DATA-043: a list prints a signed-out visitor no row of an undeclared table', async () => {
          expect(await (await request.get('/listings')).text()).not.toContain(
            '14 Harbour Kettle Row'
          )
        })

        await test.step('APP-PAGES-DATA-044: a search list hands a signed-out visitor no row of an undeclared table', async () => {
          expect(await (await request.get('/find')).text()).not.toContain('14 Harbour Kettle Row')
        })
      }

      {
        await test.step('APP-PAGES-DATA-HIDDEN-ROW-COLLECTION-REGRESSION: a member cannot tell a sealed court file from a missing one by its page', async () => {
          await startServerWithSchema(courtCollectionApp, { freshDatabase: true })
          await executeQuery(SEED_COLLECTION_COURT_FILES)
          await createAuthenticatedMember({ email: 'theo@registry.example' })
        })

        await test.step('APP-PAGES-DATA-046: a hidden row answers as a missing one', async () => {
          const missing = await comparablePage(page, '/files/999')
          const sealed = await comparablePage(page, '/files/101')
          expect(sealed.status).toBe(404)
          expect(sealed.body).toBe(missing.body)
        })
      }

      {
        await test.step('APP-PAGES-DATA-ASSIGNMENT-SCOPE-REGRESSION: an assigned engineer reads on a page only what the records API lets her read', async () => {
          await startServerWithSchema(agencyVaultApp, { freshDatabase: true })
          await seedAgencyVault(executeQuery, createAuthenticatedUser)
        })

        await test.step('APP-PAGES-DATA-047: a secret her assignment role cannot open answers as a missing one', async () => {
          expect((await comparablePage(page, '/clients/c1')).body).toContain('Acme')
          const missing = await comparablePage(page, '/secrets/99999')
          const secret = await comparablePage(page, '/secrets/7')
          expect(secret.status).toBe(404)
          expect(secret.body).toBe(missing.body)
          expect(secret.body).not.toContain('TOPSECRET-7f3a')
        })
      }

      {
        const accounts = { createAuthenticatedMember, createAuthenticatedAdmin }

        await test.step('APP-PAGES-DATA-103: a grid, a filter bar, a gallery and a drawer name to their reader only the fields she may read', async () => {
          await startServerWithSchema(removalsApp, { freshDatabase: true })
          await executeQuery(REMOVALS_DEPOT)
          await executeQuery(REMOVALS_JOBS)
          await executeQuery(REMOVALS_QUOTES)
          await expectListsNameReadableFields(page, accounts)
        })

        await test.step('APP-PAGES-DATA-104: a record page leaves out the parts on a field its reader may not read, and keeps the button writing one she may write', async () => {
          await expectRecordPageNamesReadableFields(page, accounts)
        })
      }
    }
  )

  // ── A list over the directory (US-PAGES-DATA-COMPONENTS-DATA-BINDING-006) ──
  //
  // A list draws its rows on the server, so the rows and values it prints are
  // in the HTML every visitor receives. It must print what the records API
  // would answer the same visitor: the rows the row-level rule shows her, and
  // no column she may not read, however deep in the row template it is named.

  test(
    'APP-PAGES-DATA-037: a list prints only the rows the row-level rule shows the visitor',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a manager signed in; Jordan reports to her, Riley to another manager
      await startServerWithSchema(hrTeamListSchema)
      const { user: manager } = await createAuthenticatedMember({
        email: 'maya.okafor@example.com',
        password: 'ManagerPass123!',
        name: 'Maya Okafor',
      })
      await seedHrDirectory(executeQuery, manager.id)

      // WHEN: she opens her team list
      const response = await page.request.get('/team')
      const html = await response.text()

      // THEN: the list prints Jordan, as the records API lists her...
      expect(response.status()).toBe(200)
      expect(html).toContain('Jordan Pike')
      const records = (await (await page.request.get('/api/tables/employees/records')).json()) as {
        readonly records: ReadonlyArray<{ readonly fields: { readonly name: string } }>
      }
      expect(records.records.map((r) => r.fields.name)).toEqual(['Jordan Pike'])

      // AND: nothing of Riley's record is in the page
      expect(html).not.toContain('Riley Chen')
      expect(html).not.toContain('Product designer')
    }
  )

  test(
    'APP-PAGES-DATA-038: a list never prints a field the visitor may not read, however deep in its row template',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: a manager signed in, and her report Jordan, whose salary only an
      // admin may read
      await startServerWithSchema(hrTeamListSchema)
      const { user: manager } = await createAuthenticatedMember({
        email: 'maya.okafor@example.com',
        password: 'ManagerPass123!',
        name: 'Maya Okafor',
      })
      await seedHrDirectory(executeQuery, manager.id)

      // WHEN: she opens her team list
      const managerHtml = await (await page.request.get('/team')).text()

      // THEN: Jordan is listed, and no salary nor its unresolved token is in the page
      expect(managerHtml).toContain('Jordan Pike')
      expect(managerHtml).not.toContain('187500')
      expect(managerHtml).not.toContain('142000')
      expect(managerHtml).not.toContain('$record.salary')

      // WHEN: an admin opens the same list
      await createAuthenticatedAdmin({
        email: 'hr.admin@example.com',
        password: 'HrAdminPass123!',
        name: 'HR Admin',
      })
      const adminHtml = await (await page.request.get('/team')).text()

      // THEN: the admin, who may read the column, sees the salary line
      expect(adminHtml).toContain('Salary: 187500')
    }
  )
})

/**
 * A trashed record on a server-rendered page (`APP-PAGES-DATA-040` to `-042`).
 *
 * The records API answers a trashed record as a record that does not exist —
 * `404` by id, absent from a list. A page that draws a record on the server
 * must answer the same: the page-level single binding (`/team/:id`), a
 * component bound in `single` mode (`/badge/:id`), and a list (`/team`), as a
 * `collection` page (`/people/:slug`) does.
 */
const hrTrashSchema = {
  ...hrTeamListSchema,
  pages: [
    ...hrTeamListSchema.pages,
    {
      name: 'badge',
      path: '/badge/:id',
      meta: { lang: 'en-US', title: 'Badge', description: 'An employee badge' },
      components: [
        {
          type: 'container',
          props: { id: 'badge-card' },
          dataSource: { table: 'employees', mode: 'single', param: 'id' },
          children: [{ type: 'text', element: 'h2', content: '$record.name' }],
        },
      ],
    },
  ],
} as const

/**
 * Jordan and Casey both report to the signed-in manager; Casey has left and
 * her record is in the trash.
 */
const seedTeamWithLeaver = async (executeQuery: ExecuteQueryFn, managerId: string) => {
  await executeQuery([
    `INSERT INTO employees (id, name, slug, job_title, manager_id) VALUES (100, 'Jordan Pike', 'jordan-pike', 'Staff engineer', '${managerId}')`,
    `INSERT INTO employees (id, name, slug, job_title, manager_id, deleted_at) VALUES (101, 'Casey Morgan', 'casey-morgan', 'Departed contractor', '${managerId}', NOW())`,
  ])
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-BINDING-006: a trashed record is drawn on no page', () => {
  test(
    'APP-PAGES-DATA-040: a page bound to one record by its page-level single binding answers a trashed record as the records API does, and prints nothing of it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a manager signed in, and Casey, her former report, in the trash
      await startServerWithSchema(hrTrashSchema)
      const { user: manager } = await createAuthenticatedMember({
        email: 'maya.okafor@example.com',
        password: 'ManagerPass123!',
        name: 'Maya Okafor',
      })
      await seedTeamWithLeaver(executeQuery, manager.id)

      // AND (control): the records API answers Casey 404 and Jordan 200, and
      // Jordan's page prints him
      expect((await page.request.get('/api/tables/employees/records/101')).status()).toBe(404)
      expect((await page.request.get('/api/tables/employees/records/100')).status()).toBe(200)
      expect(await (await page.request.get('/team/100')).text()).toContain('Jordan Pike')

      // WHEN: she opens Casey's page
      const response = await page.request.get('/team/101')

      // THEN: it answers 404, as the records API does, and prints nothing of her
      expect(response.status()).toBe(404)
      const html = await response.text()
      expect(html).not.toContain('Casey Morgan')
      expect(html).not.toContain('Departed contractor')
    }
  )

  test(
    'APP-PAGES-DATA-041: a component bound to one record in single mode draws nothing of a trashed record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a manager signed in, and Casey, her former report, in the trash
      await startServerWithSchema(hrTrashSchema)
      const { user: manager } = await createAuthenticatedMember({
        email: 'maya.okafor@example.com',
        password: 'ManagerPass123!',
        name: 'Maya Okafor',
      })
      await seedTeamWithLeaver(executeQuery, manager.id)

      // AND (control): Jordan's badge prints his name
      expect(await (await page.request.get('/badge/100')).text()).toContain('Jordan Pike')

      // WHEN: she opens Casey's badge
      const html = await (await page.request.get('/badge/101')).text()

      // THEN: nothing of Casey's record is in the page
      expect(html).not.toContain('Casey Morgan')
    }
  )

  test(
    'APP-PAGES-DATA-042: a list prints no trashed record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a manager signed in, Jordan on her team and Casey in the trash
      await startServerWithSchema(hrTrashSchema)
      const { user: manager } = await createAuthenticatedMember({
        email: 'maya.okafor@example.com',
        password: 'ManagerPass123!',
        name: 'Maya Okafor',
      })
      await seedTeamWithLeaver(executeQuery, manager.id)

      // AND (control): the records API lists her Jordan alone
      const records = (await (await page.request.get('/api/tables/employees/records')).json()) as {
        readonly records: ReadonlyArray<{ readonly fields: { readonly name: string } }>
      }
      expect(records.records.map((r) => r.fields.name)).toEqual(['Jordan Pike'])

      // WHEN: she opens her team list
      const html = await (await page.request.get('/team')).text()

      // THEN: the list prints Jordan and nothing of Casey
      expect(html).toContain('Jordan Pike')
      expect(html).not.toContain('Casey Morgan')
    }
  )
})

/**
 * A single-record binding with no route parameter shows the first record the
 * visitor may read (`APP-PAGES-DATA-045`). Its binding names no `param` and the
 * path has no segment, so the page draws "the" record of the table — and under
 * a row-level rule that is the first record the rule shows this visitor, not
 * the table's first row whatever the rule says.
 */
const hrMyReportSchema = {
  ...hrDirectorySchema,
  pages: [
    ...hrDirectorySchema.pages,
    {
      name: 'my-report',
      path: '/my-report',
      meta: { lang: 'en-US', title: 'My report', description: 'The person who reports to you' },
      components: [
        {
          type: 'container',
          props: { id: 'report-card' },
          dataSource: { table: 'employees', mode: 'single' },
          children: [{ type: 'text', element: 'h2', content: '$record.name' }],
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-DATA-COMPONENTS-DATA-BINDING-006: a single record with no route parameter is the first one the visitor may read', () => {
  test(
    'APP-PAGES-DATA-045: a single-record binding with no route parameter draws the first record the visitor may read, past a first row the row-level rule hides from her',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a manager signed in; the table's first row is Riley, who reports
      // to someone else, then Jordan and Sam, her own reports
      await startServerWithSchema(hrMyReportSchema)
      const { user: manager } = await createAuthenticatedMember({
        email: 'maya.okafor@example.com',
        password: 'ManagerPass123!',
        name: 'Maya Okafor',
      })
      await executeQuery([
        "INSERT INTO employees (id, name, slug, job_title, manager_id) VALUES (100, 'Riley Chen', 'riley-chen', 'Product designer', 'another-manager')",
        `INSERT INTO employees (id, name, slug, job_title, manager_id) VALUES (101, 'Jordan Pike', 'jordan-pike', 'Staff engineer', '${manager.id}')`,
        `INSERT INTO employees (id, name, slug, job_title, manager_id) VALUES (102, 'Sam Ortiz', 'sam-ortiz', 'Support lead', '${manager.id}')`,
      ])

      // WHEN: she opens the page bound to "the" record of the table
      const response = await page.request.get('/my-report')
      const html = await response.text()

      // THEN: it draws Jordan, the first record she may read, and nothing of Riley
      expect(response.status()).toBe(200)
      expect(html).toContain('Jordan Pike')
      expect(html).not.toContain('Riley Chen')

      // AND (control): not Sam, her later report — "first" is the table's
      // order, so Riley really is the row the rule skipped
      expect(html).not.toContain('Sam Ortiz')
    }
  )
})

/**
 * A table with no permissions block, in an app with auth
 * (`APP-PAGES-DATA-043`, `-044`).
 *
 * The records API answers a signed-out visitor `401` for such a table: an app with auth reads an
 * undeclared table as closed to guests. The pages follow the API, so a server-rendered list or
 * search page gives a signed-out visitor none of its rows; an author who wants them public declares
 * `read: 'all'`.
 */
const undeclaredListingsSchema = {
  name: 'property-listings',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'listings',
      fields: [
        { name: 'address', type: 'single-line-text' as const },
        { name: 'asking_price', type: 'integer' as const },
      ],
    },
  ],
  pages: [
    {
      name: 'listings',
      path: '/listings',
      meta: { lang: 'en-US', title: 'Listings', description: 'Homes for sale' },
      components: [
        {
          type: 'list' as const,
          props: { id: 'listing-list' },
          dataSource: { table: 'listings' },
          children: [{ type: 'text' as const, element: 'h2' as const, content: '$record.address' }],
        },
      ],
    },
    {
      name: 'find',
      path: '/find',
      meta: { lang: 'en-US', title: 'Find a home', description: 'Search homes for sale' },
      components: [
        {
          type: 'list' as const,
          props: { id: 'listing-search' },
          dataSource: { table: 'listings', mode: 'search' as const, searchFields: ['address'] },
          children: [{ type: 'text' as const, element: 'h2' as const, content: '$record.address' }],
        },
      ],
    },
  ],
} as const

const seedListings = (executeQuery: ExecuteQueryFn) =>
  executeQuery(
    "INSERT INTO listings (address, asking_price) VALUES ('14 Harbour Kettle Row', 485000), ('3 Marmalade Mill Lane', 312000)"
  )

test.describe('US-PAGES-DATA-COMPONENTS-DATA-BINDING-006: a page gives a signed-out visitor no row the records API refuses her', () => {
  test(
    'APP-PAGES-DATA-043: in an app with auth, a list over a table with no permissions block prints a signed-out visitor none of its rows, as the records API refuses her',
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: an app with auth whose listings declare no permissions
      await startServerWithSchema(undeclaredListingsSchema)
      await seedListings(executeQuery)

      // AND (control): the records API refuses a signed-out visitor the table
      expect((await request.get('/api/tables/listings/records')).status()).toBe(401)

      // WHEN: a signed-out visitor opens the listings page
      const response = await request.get('/listings')
      const html = await response.text()

      // THEN: the page answers, and prints none of the listings
      expect(response.status()).toBe(200)
      expect(html).not.toContain('14 Harbour Kettle Row')
      expect(html).not.toContain('3 Marmalade Mill Lane')
    }
  )

  test(
    'APP-PAGES-DATA-044: in an app with auth, a search list over a table with no permissions block hands a signed-out visitor none of its rows, as the records API refuses her',
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: an app with auth whose listings declare no permissions
      await startServerWithSchema(undeclaredListingsSchema)
      await seedListings(executeQuery)

      // AND (control): the records API refuses a signed-out visitor the table
      expect((await request.get('/api/tables/listings/records')).status()).toBe(401)

      // WHEN: a signed-out visitor opens the search page
      const response = await request.get('/find')
      const html = await response.text()

      // THEN: the page answers, and neither its island nor its markup carries a listing
      expect(response.status()).toBe(200)
      expect(html).not.toContain('14 Harbour Kettle Row')
      expect(html).not.toContain('3 Marmalade Mill Lane')
    }
  )
})

/**
 * A collection page answers a row the read rule hides from its visitor as a
 * missing row (`APP-PAGES-DATA-046`).
 *
 * A court registry hides sealed files from members: the collection page addressed
 * to a sealed file answers the `404` of a file that does not exist.
 */
const courtCollectionApp = {
  name: 'court-registry',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'court_files',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'clearance', type: 'single-line-text' as const },
      ],
      permissions: { read: 'authenticated' as const },
      rowLevelPermissions: {
        read: { when: { field: 'clearance', operator: 'neq' as const, value: 'sealed' } },
      },
    },
  ],
  pages: [
    {
      name: 'court-file',
      path: '/files/:id',
      collection: { table: 'court_files', slugField: 'id' },
      meta: { lang: 'en-US', title: 'Court file', description: 'One court file' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.title' }],
    },
  ],
} as const

const SEED_COLLECTION_COURT_FILES =
  "INSERT INTO court_files (id, title, clearance) VALUES (100, 'Harbor lease dispute', 'open'), (101, 'Witness protection order', 'sealed')"

/** A served page with its per-request tokens blanked, so two answers compare. */
const comparablePage = async (page: Page, path: string) => {
  const response = await page.request.get(path)
  const body = (await response.text()).replace(/nonce="[^"]*"/g, 'nonce=""')
  return { status: response.status(), body }
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-BINDING-006: a collection page answers a hidden row as a missing one', () => {
  test(
    'APP-PAGES-DATA-046: a collection page addressed to a row the read rule hides from its visitor answers exactly as one addressed to a missing row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: an open and a sealed court file, and Théo, a member
      await startServerWithSchema(courtCollectionApp)
      await executeQuery(SEED_COLLECTION_COURT_FILES)
      await createAuthenticatedMember({ email: 'theo@registry.example' })

      // AND (control): the open file's page prints it, and the records API
      // answers the sealed file as a missing one
      const open = await comparablePage(page, '/files/100')
      expect(open.status).toBe(200)
      expect(open.body).toContain('Harbor lease dispute')
      expect((await page.request.get('/api/tables/court_files/records/101')).status()).toBe(404)

      // AND (control): a file that does not exist answers 404
      const missing = await comparablePage(page, '/files/999')
      expect(missing.status).toBe(404)

      // WHEN: Théo opens the sealed file's page
      const sealed = await comparablePage(page, '/files/101')

      // THEN: the answer is the missing file's — status and page
      expect(sealed.status).toBe(404)
      expect(sealed.body).toBe(missing.body)
    }
  )
})

/**
 * An agency's vault (APP-PAGES-DATA-047). `engineer` is an ordinary custom
 * role. Clients are scoped by assignment: the `clients` table declares a
 * row-level rule, so the role a member's assignment gives counts there and the
 * rule picks her client. The `secrets` table grants `read` to `engineer` and
 * declares no rule, so that same assignment role opens nothing there — the
 * records API answers a secret as missing, and its page must answer the same.
 */
const agencyVaultApp = {
  name: 'agency-vault',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }] as const,
    roles: [{ name: 'engineer', level: 40 }],
    scopeTables: ['clients'],
  },
  tables: [
    {
      id: 1,
      name: 'clients',
      primaryKey: { type: 'text' as const, field: 'id' as const },
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
      permissions: { read: ['admin', 'engineer'] },
      rowLevelPermissions: {
        read: {
          when: {
            field: 'id',
            operator: 'in' as const,
            value: '$currentUser.assignments.clients',
          },
        },
      },
    },
    {
      id: 2,
      name: 'secrets',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'secret_value', type: 'single-line-text' as const },
      ],
      permissions: { read: ['admin', 'engineer'] },
    },
  ],
  pages: [
    {
      name: 'client-detail',
      path: '/clients/:id',
      access: 'authenticated' as const,
      dataSource: { table: 'clients', mode: 'single' as const, param: 'id' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.name' }],
    },
    {
      name: 'secret-detail',
      path: '/secrets/:id',
      access: 'authenticated' as const,
      dataSource: { table: 'secrets', mode: 'single' as const, param: 'id' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: '$record.label' },
        { type: 'text' as const, element: 'p' as const, content: '$record.secret_value' },
      ],
    },
  ],
}

/** Mia, a member assigned the client Acme as an engineer, and one secret granted to engineers. */
const seedAgencyVault = async (
  executeQuery: ExecuteQueryFn,
  createAuthenticatedUser: (data: {
    email: string
    password: string
    name: string
  }) => Promise<{ user: { id: string } }>
) => {
  const { user: mia } = await createAuthenticatedUser({
    email: 'mia@agency.example',
    password: 'SecurePass123!',
    name: 'Mia Member',
  })
  await executeQuery([
    `INSERT INTO clients (id, name) VALUES ('c1', 'Acme')`,
    `INSERT INTO secrets (id, label, secret_value) VALUES (7, 'Production database', 'TOPSECRET-7f3a')`,
    `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${mia.id}', 'clients', ARRAY['c1'], 'engineer')`,
  ])
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-BINDING-006: an assignment role opens on a page only the tables the records API opens it', () => {
  test(
    'APP-PAGES-DATA-047: a page bound to a record of a table with no row-level rule, readable only through a role an assignment gives, answers exactly as one addressed to a missing record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Mia, a member assigned the client Acme as an engineer, and a
      // secret the vault grants to engineers
      await startServerWithSchema(agencyVaultApp)
      await seedAgencyVault(executeQuery, createAuthenticatedUser)

      // AND (control): her assignment applies on the client's page, a table with a row-level rule
      const client = await comparablePage(page, '/clients/c1')
      expect(client.status).toBe(200)
      expect(client.body).toContain('Acme')

      // AND (control): the records API answers the secret as missing
      expect((await page.request.get('/api/tables/secrets/records/7')).status()).toBe(404)
      const missing = await comparablePage(page, '/secrets/99999')
      expect(missing.status).toBe(404)

      // WHEN: she opens the secret's page
      const secret = await comparablePage(page, '/secrets/7')

      // THEN: the page answers exactly as a missing secret's, and prints nothing of it
      expect(secret.status).toBe(404)
      expect(secret.body).toBe(missing.body)
      expect(secret.body).not.toContain('TOPSECRET-7f3a')
      expect(secret.body).not.toContain('Production database')
    }
  )
})

// ============================================================================
// A page names only the fields its reader may read
// (US-PAGES-DATA-COMPONENTS-DATA-BINDING-006, APP-PAGES-DATA-103, -104)
//
// A removals firm. A crew member reads every job, but its profit and the head
// office's gate code are for the admin; she may leave a word in `crew_word`,
// which only the admin reads. A quote's price is no crew's either: the view that
// shows her the quotes sent lists their client alone. The pages are written once, for both of them.
// ============================================================================

const jobsData = { table: 'jobs' } as const

const removalsApp = {
  name: 'removals',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'depots',
      fields: [
        { id: 1, name: 'town', type: 'single-line-text' as const },
        { id: 2, name: 'gate_code', type: 'single-line-text' as const },
      ],
      permissions: {
        read: ['admin', 'member'],
        fields: [{ field: 'gate_code', read: ['admin'] }],
      },
    },
    {
      id: 2,
      name: 'jobs',
      fields: [
        { id: 1, name: 'client', type: 'single-line-text' as const },
        { id: 2, name: 'stage', type: 'single-line-text' as const },
        { id: 3, name: 'crates', type: 'integer' as const },
        { id: 4, name: 'profit_left', type: 'integer' as const },
        { id: 5, name: 'crew_word', type: 'single-line-text' as const },
        {
          id: 6,
          name: 'depot',
          type: 'relationship' as const,
          relatedTable: 'depots',
          relationType: 'many-to-one' as const,
          displayField: 'town',
        },
        {
          id: 7,
          name: 'way_in',
          type: 'lookup' as const,
          relationshipField: 'depot',
          relatedField: 'gate_code',
        },
      ],
      permissions: {
        read: ['admin', 'member'],
        update: ['admin', 'member'],
        fields: [
          { field: 'profit_left', read: ['admin'], write: ['admin'] },
          { field: 'crew_word', read: ['admin'], write: ['admin', 'member'] },
        ],
      },
    },
    {
      id: 3,
      name: 'quotes',
      fields: [
        { id: 1, name: 'client', type: 'single-line-text' as const },
        { id: 2, name: 'price_asked', type: 'integer' as const },
      ],
      permissions: { read: ['admin'] },
      views: [
        {
          id: 'sent',
          name: 'Sent',
          fields: ['client'],
          permissions: { read: ['admin', 'member'] },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'jobs-list',
      path: '/jobs',
      access: 'authenticated' as const,
      components: [
        {
          type: 'table' as const,
          dataSource: jobsData,
          columns: [
            { field: 'client', label: 'Client' },
            { field: 'crates', label: 'Crates' },
            { field: 'depot', label: 'From', displayField: 'gate_code' },
            { field: 'way_in', label: 'Way in' },
          ],
          summary: [
            { field: 'crates', function: 'sum' as const, label: 'All crates' },
            { field: 'profit_left', function: 'sum' as const, label: 'All profits' },
          ],
        },
      ],
    },
    {
      name: 'quotes',
      path: '/quotes',
      access: 'authenticated' as const,
      components: [
        {
          type: 'filter-bar' as const,
          publishes: { bindTo: 'quotes' },
          fields: [
            { name: 'client', label: 'Whose quote', kind: 'text' as const },
            { name: 'price_asked', label: 'What we ask', kind: 'number' as const },
          ],
        },
        {
          type: 'select' as const,
          publishes: { bindTo: 'quotes', field: 'price_asked', operator: 'gt' as const },
          options: [{ label: 'The big ones', value: '1000' }],
        },
        {
          type: 'table' as const,
          dataSource: { table: 'quotes', view: 'sent', bindTo: 'quotes', sharedFilter: {} },
          columns: [{ field: 'client', label: 'Client' }],
        },
      ],
    },
    {
      name: 'depot-room',
      path: '/depot-room',
      access: 'authenticated' as const,
      components: [
        {
          type: 'sheet' as const,
          id: 'depot-room',
          title: 'The depot room',
          dataSource: { table: 'depots' },
          children: [
            { type: 'text' as const, content: 'Pick up the keys first' },
            {
              type: 'chart' as const,
              dataSource: jobsData,
              chartType: 'bar' as const,
              xAxis: { field: 'profit_left' },
              chartAggregate: { function: 'count' as const, groupBy: 'profit_left' },
            },
          ],
        },
      ],
    },
    {
      name: 'job-cards',
      path: '/job-cards',
      access: 'authenticated' as const,
      components: [
        {
          type: 'gallery' as const,
          dataSource: jobsData,
          galleryCard: {
            children: [
              { type: 'text' as const, element: 'h3' as const, content: '$record.client' },
              {
                type: 'text' as const,
                element: 'p' as const,
                content: 'Worth a call',
                visibility: { record: { field: 'profit_left', gt: 500 } },
              },
            ],
          },
        },
      ],
    },
    {
      name: 'to-chase',
      path: '/to-chase',
      access: 'authenticated' as const,
      components: [
        {
          type: 'tabs' as const,
          panels: [
            {
              id: 'good',
              label: 'Good ones',
              count: {
                table: 'jobs',
                filter: [{ field: 'profit_left', operator: 'gt' as const, value: 500 }],
              },
            },
          ],
          children: [{ type: 'text' as const, content: 'Ring before noon' }],
        },
        {
          type: 'table' as const,
          dataSource: {
            table: 'jobs',
            filter: [{ field: 'profit_left', operator: 'gt' as const, value: 500 }],
          },
          columns: [{ field: 'client', label: 'Worth our while' }],
        },
        {
          type: 'table' as const,
          dataSource: {
            table: 'jobs',
            sort: [{ field: 'profit_left', direction: 'desc' as const }],
          },
          columns: [
            { field: 'client', label: 'Whom to call' },
            {
              type: 'actions' as const,
              label: 'Steps',
              actions: [
                {
                  label: 'Called them',
                  action: {
                    type: 'crud' as const,
                    operation: 'update' as const,
                    table: 'jobs',
                    data: { stage: 'called' },
                  },
                },
                {
                  label: 'Write it off',
                  action: {
                    type: 'crud' as const,
                    operation: 'update' as const,
                    table: 'jobs',
                    data: { profit_left: 0 },
                  },
                },
              ],
            },
          ],
        },
        {
          type: 'gallery' as const,
          dataSource: jobsData,
          galleryCard: {
            children: [
              { type: 'text' as const, element: 'h3' as const, content: '$record.client' },
              {
                type: 'button' as const,
                content: 'Thank them warmly',
                visibleWhen: { field: 'profit_left', gt: 500 },
                action: { type: 'navigate' as const, path: '/jobs' },
              },
            ],
          },
        },
      ],
    },
    {
      name: 'job',
      path: '/jobs/:id',
      access: 'authenticated' as const,
      dataSource: { table: 'jobs', mode: 'single' as const, param: 'id' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: '$record.client' },
        {
          type: 'text' as const,
          content: 'Nothing earned yet',
          visibility: { record: { field: 'profit_left', isEmpty: true } },
        },
        {
          type: 'button' as const,
          content: 'Close at a loss',
          action: {
            type: 'crud' as const,
            operation: 'update' as const,
            table: 'jobs',
            data: { stage: 'closed', profit_left: 0 },
          },
        },
        {
          type: 'button' as const,
          content: 'Say it went well',
          action: {
            type: 'crud' as const,
            operation: 'update' as const,
            table: 'jobs',
            data: { stage: 'done', crew_word: 'All went well' },
          },
        },
        {
          type: 'description-list' as const,
          items: [
            { term: 'Boxes to carry', field: 'crates' },
            { term: 'Left for us', field: 'profit_left' },
            { term: 'Word from the crew', detail: '$record.crew_word' },
            { term: 'Way through the gate', field: 'way_in' },
          ],
        },
      ],
    },
    {
      name: 'quote',
      path: '/quotes/:id',
      access: 'authenticated' as const,
      dataSource: { table: 'quotes', view: 'sent', mode: 'single' as const, param: 'id' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: '$record.client' },
        {
          type: 'text' as const,
          content: 'No price yet',
          visibility: { record: { field: 'price_asked', isEmpty: true } },
        },
      ],
    },
  ],
}

const REMOVALS_DEPOT = `INSERT INTO depots (town, gate_code) VALUES ('Lille', 'GATE-4471')`
const REMOVALS_QUOTES = `INSERT INTO quotes (client, price_asked) VALUES ('Atelier Perrin', 2400), ('Maison Colas', NULL)`
const REMOVALS_JOBS = `INSERT INTO jobs (client, stage, crates, profit_left, depot) VALUES ('Atelier Perrin', 'planned', 40, 900, 1), ('Maison Colas', 'planned', 25, NULL, 1)`

/** What the pages would say of the fields a crew member may neither read nor fill in. */
const FOR_THE_ADMIN = {
  '/jobs': ['profit_left', 'gate_code', 'way_in', 'All profits', 'Way in'],
  '/quotes': ['price_asked', 'What we ask', 'The big ones'],
  '/job-cards': ['profit_left', 'Worth a call'],
  '/depot-room': ['profit_left'],
  '/to-chase': ['profit_left', 'Worth our while', 'Write it off', 'Thank them warmly'],
  '/jobs/1': [
    'profit_left',
    'Close at a loss',
    'Left for us',
    'Word from the crew',
    'Way through the gate',
  ],
} as const

/** A job with no profit written, and a quote with no price: what each page says of it. */
const EMPTY_FOR_THE_ADMIN = {
  '/jobs/2': ['profit_left', 'Nothing earned yet'],
  '/quotes/2': ['No price yet'],
} as const

type RemovalsPage = keyof typeof FOR_THE_ADMIN | keyof typeof EMPTY_FOR_THE_ADMIN

/** The page as served, before any script runs: its markup, its data block, its settings. */
const servedRemovalsPage = async (page: Page, path: RemovalsPage): Promise<string> => {
  const response = await page.request.get(path)
  expect(response.status(), path).toBe(200)
  return (await response.text()).replaceAll('&quot;', '"')
}

const wordsIn = (html: string, words: readonly string[]) =>
  words.filter((word) => html.includes(word))

type RemovalsAccounts = {
  readonly createAuthenticatedMember: (user: { email: string }) => Promise<unknown>
  readonly createAuthenticatedAdmin: (user: { email: string }) => Promise<unknown>
}

/** The control: the admin is served every part, each of `paths` naming all its words. */
const expectAdminServedEveryPart = async (page: Page, paths: readonly RemovalsPage[]) => {
  for (const path of paths) {
    const words = { ...FOR_THE_ADMIN, ...EMPTY_FOR_THE_ADMIN }[path]
    expect(wordsIn(await servedRemovalsPage(page, path), words), path).toEqual([...words])
  }
}

/** APP-PAGES-DATA-103, shared by the @spec and the regression: the app is up. */
const expectListsNameReadableFields = async (page: Page, accounts: RemovalsAccounts) => {
  // WHEN: a crew member opens the jobs
  await page.context().clearCookies()
  await accounts.createAuthenticatedMember({ email: 'ana.ferreira-list@removals.example' })
  for (const path of ['/jobs', '/quotes', '/job-cards', '/depot-room', '/to-chase'] as const) {
    // THEN: neither the markup, the data, nor the reads the page plans name a closed field
    expect(wordsIn(await servedRemovalsPage(page, path), FOR_THE_ADMIN[path]), path).toEqual([])
  }

  // AND: the grid shows her both jobs, their depot's town and the total of the crates
  await page.goto('/jobs')
  const grid = page.locator('[data-island="table"]')
  const perrin = grid.getByRole('row').filter({ hasText: 'Atelier Perrin' })
  await expect(perrin).toContainText('Lille')
  await expect(grid.getByRole('row').filter({ hasText: 'Maison Colas' })).toBeVisible()
  await expect(grid.getByRole('columnheader', { name: 'From' })).toBeVisible()
  await expect(grid).toContainText('All crates')
  await expect(grid).toContainText('65')
  // AND: she may filter the quotes by client, and each job has its card
  expect(await servedRemovalsPage(page, '/quotes')).toContain('Whose quote')
  expect(await servedRemovalsPage(page, '/depot-room')).toContain('Pick up the keys first')
  await page.goto('/job-cards')
  await expect(page.getByRole('heading', { name: 'Maison Colas' })).toBeVisible()
  // AND: the grid that sorts on the profit shows her both jobs, and the step she may take
  await page.goto('/to-chase')
  await expect(page.getByRole('tab', { name: 'Good ones' })).toHaveText('Good ones')
  const toCall = page.locator('[data-island="table"]').filter({ hasText: 'Whom to call' })
  await expect(toCall.getByRole('row').filter({ hasText: 'Atelier Perrin' })).toBeVisible()
  await expect(toCall.getByRole('row').filter({ hasText: 'Maison Colas' })).toBeVisible()
  await expect(toCall.getByRole('button', { name: 'Called them' }).first()).toBeVisible()

  // WHEN: the admin opens the same pages
  // THEN: every part is there
  await page.context().clearCookies()
  await accounts.createAuthenticatedAdmin({ email: 'marc.olivier-list@removals.example' })
  await expectAdminServedEveryPart(page, [
    '/jobs',
    '/quotes',
    '/job-cards',
    '/depot-room',
    '/to-chase',
  ])
  await page.goto('/to-chase')
  await expect(page.getByRole('tab', { name: 'Good ones' })).toContainText('1')
}

/** APP-PAGES-DATA-104, shared by the @spec and the regression: the app is up. */
const expectRecordPageNamesReadableFields = async (page: Page, accounts: RemovalsAccounts) => {
  // WHEN: a crew member opens a job
  await page.context().clearCookies()
  await accounts.createAuthenticatedMember({ email: 'ana.ferreira-job@removals.example' })
  // THEN: no step and no line on a field she may neither read nor fill in
  expect(wordsIn(await servedRemovalsPage(page, '/jobs/1'), FOR_THE_ADMIN['/jobs/1'])).toEqual([])
  // AND: no line about a field being empty, when the field is not hers to read
  for (const path of ['/jobs/2', '/quotes/2'] as const) {
    const html = await servedRemovalsPage(page, path)
    expect(html, path).toContain('Maison Colas')
    expect(wordsIn(html, EMPTY_FOR_THE_ADMIN[path]), path).toEqual([])
  }
  await page.goto('/jobs/1')
  await expect(page.getByRole('heading', { name: 'Atelier Perrin' })).toBeVisible()
  await expect(page.getByText('Boxes to carry')).toBeVisible()

  // AND: the step filling in a field she may write is hers to take
  const press = page.waitForResponse((r) => r.request().method() === 'PATCH')
  await page.getByRole('button', { name: 'Say it went well' }).click()
  expect((await press).status()).toBe(200)

  // WHEN: the admin opens the same job
  // THEN: every part is there, with the word the crew left
  await page.context().clearCookies()
  await accounts.createAuthenticatedAdmin({ email: 'marc.olivier-job@removals.example' })
  await expectAdminServedEveryPart(page, ['/jobs/1', '/jobs/2', '/quotes/2'])
  await page.goto('/jobs/1')
  await expect(page.getByText('All went well')).toBeVisible()
}

/** Both databases: what a page names is the same on each. */
const REMOVALS_DATABASES = ['sqlite', 'postgres'] as const

/** An in-process worker keeps the first database it boots, so SQLite takes a server of its own. */
const onDatabase = (databaseEngine: (typeof REMOVALS_DATABASES)[number]) =>
  databaseEngine === 'sqlite' ? { databaseEngine, mode: 'spawn' as const } : { databaseEngine }

test.describe('US-PAGES-DATA-COMPONENTS-DATA-BINDING-006: a page names only the fields its reader may read', () => {
  test(
    'APP-PAGES-DATA-103: a grid, a filter bar, a control that filters, a tab that counts and a gallery name to their reader only the fields she may read, a grid with a total on another field keeps its rows and its other totals, and an admin is served every part',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      for (const databaseEngine of REMOVALS_DATABASES) {
        // GIVEN: the jobs of a removals firm, whose profit and gate code are the admin's
        await startServerWithSchema(removalsApp, {
          ...onDatabase(databaseEngine),
          freshDatabase: true,
        })
        await executeQuery(REMOVALS_DEPOT)
        await executeQuery(REMOVALS_JOBS)
        await executeQuery(REMOVALS_QUOTES)

        // WHEN: a crew member, then the admin, opens the jobs and their cards
        // THEN: she is told the fields she may read, and the admin all of them
        await expectListsNameReadableFields(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
        })
      }
    }
  )

  test(
    'APP-PAGES-DATA-104: a record page leaves out for its reader the line of a field she may not read and the button writing one she may neither read nor write, and keeps the button writing one she may write; an admin is served them all',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      for (const databaseEngine of REMOVALS_DATABASES) {
        // GIVEN: a page for one job, with lines and buttons on fields of every kind
        await startServerWithSchema(removalsApp, {
          ...onDatabase(databaseEngine),
          freshDatabase: true,
        })
        await executeQuery(REMOVALS_DEPOT)
        await executeQuery(REMOVALS_JOBS)
        await executeQuery(REMOVALS_QUOTES)

        // WHEN: a crew member, then the admin, opens it
        // THEN: she is served the lines she may read and the step she may take
        await expectRecordPageNamesReadableFields(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
        })
      }
    }
  )
})
