/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect, userAccessInsert } from '@/specs/fixtures'

/**
 * The origin the spec server listens on — a cookie is scoped to its host, so one
 * set for any other origin never reaches the server (it binds 127.0.0.1).
 */
const serverOrigin = (): string =>
  (test.info() as unknown as { _serverUrl?: string })._serverUrl ?? ''

/**
 * E2E Tests for Scoped Sidebar
 *
 * Source: docs/user-stories/as-developer/pages/access/scoped-sidebar.md
 * User Story: US-PAGES-ACCESS-SCOPED-SIDEBAR
 *
 * Sidebar nav filtered by `$currentUser.assignments.<tableSlug>`. Engineers
 * (Better Auth admin role) see all records. Active-scope session change
 * triggers sidebar re-render. Archived records hidden when archivedField
 * configured. The technique is generic — it composes existing primitives
 * (dataSource.filter + $currentUser.assignments) and works on any access-
 * gated page.
 */

const auth = {
  strategies: [{ type: 'emailAndPassword' as const }],
  roles: [{ name: 'customer-admin' }, { name: 'engineer' }],
  scopeTables: ['projects'],
}

const projectsTable = {
  name: 'projects',
  fields: [
    { name: 'name', type: 'single-line-text' as const },
    { name: 'archived', type: 'checkbox' as const },
  ],
}

const sidebarPage = {
  name: 'shell',
  path: '/portal/*',
  access: 'authenticated' as const,
  layout: {
    sidebar: [
      {
        dataSource: {
          table: 'projects',
          filter: [{ field: 'id', operator: 'in', value: '$currentUser.assignments.projects' }],
          sort: [{ field: 'name', direction: 'asc' }],
        },
        template: {
          label: '$record.name',
          href: '/portal/projects/$record.id',
          archivedField: 'archived',
        },
      },
    ],
  },
  components: [],
}

/**
 * A portal whose sidebar lists two tables: the team's projects, open to every
 * signed-in user, and the salary register, which only an admin may read. The
 * sidebar is drawn on the server, so its entries are in the page every
 * visitor receives.
 */
const salaryRegisterSidebarApp = {
  name: 'sidebar-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'projects',
      fields: [{ name: 'name', type: 'single-line-text' }],
      permissions: { read: 'authenticated' },
    },
    {
      name: 'salaries',
      fields: [
        { name: 'employee', type: 'single-line-text' },
        { name: 'amount', type: 'integer' },
      ],
      permissions: { read: ['admin'] },
    },
    {
      // The team's own shortcuts, each naming where it leads (-007)
      name: 'shortcuts',
      fields: [
        { name: 'label', type: 'single-line-text' },
        { name: 'address', type: 'single-line-text' },
      ],
      permissions: { read: 'authenticated' },
    },
  ],
  pages: [
    {
      name: 'shell',
      path: '/portal/*',
      access: 'authenticated',
      layout: {
        sidebar: [
          {
            dataSource: { table: 'projects', sort: [{ field: 'name', direction: 'asc' }] },
            template: { label: '$record.name', href: '/portal/projects/$record.id' },
          },
          {
            dataSource: { table: 'salaries' },
            template: { label: '$record.employee', href: '/portal/salaries/$record.id' },
          },
          {
            dataSource: { table: 'shortcuts', sort: [{ field: 'label', direction: 'asc' }] },
            template: { label: '$record.label', href: '$record.address' },
          },
        ],
      },
      components: [],
    },
  ],
} as const

const THREE_SHORTCUTS = [
  `INSERT INTO shortcuts (label, address) VALUES
     ('Handbook', '/portal/handbook'),
     ('Supplier portal', 'https://suppliers.example.com/orders'),
     ('Write to the help desk', 'mailto:help@example.com')`,
]

/**
 * A portal whose sidebar entries are drawn from records in three ways (-008 .. -010): an address
 * held whole by the record, a mail address behind a scheme the config writes, and a value inside a
 * path the config writes.
 */
const directorySidebarApp = {
  name: 'sidebar-directory-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'shortcuts',
      fields: [
        { name: 'label', type: 'single-line-text' },
        { name: 'address', type: 'single-line-text' },
      ],
      permissions: { read: 'authenticated' },
    },
    {
      name: 'contacts',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'email', type: 'single-line-text' },
      ],
      permissions: { read: 'authenticated' },
    },
    {
      name: 'teams',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'slug', type: 'single-line-text' },
      ],
      permissions: { read: 'authenticated' },
    },
  ],
  pages: [
    {
      name: 'shell',
      path: '/portal/*',
      access: 'authenticated',
      layout: {
        sidebar: [
          {
            dataSource: { table: 'shortcuts', sort: [{ field: 'label', direction: 'asc' }] },
            template: { label: '$record.label', href: '$record.address' },
          },
          {
            dataSource: { table: 'contacts', sort: [{ field: 'name', direction: 'asc' }] },
            template: { label: '$record.name', href: 'mailto:$record.email' },
          },
          {
            dataSource: { table: 'teams', sort: [{ field: 'name', direction: 'asc' }] },
            template: { label: '$record.name', href: '/portal/teams/$record.slug' },
          },
        ],
      },
      components: [],
    },
  ],
} as const

test.describe('US-PAGES-ACCESS-SCOPED-SIDEBAR: Scoped Sidebar', () => {
  test(
    'APP-PAGES-ACCESS-SIDEBAR-001: sidebar renders one entry per accessible record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: A user with two project assignments
      await startServerWithSchema({
        name: 'sidebar-app',
        auth,
        tables: [projectsTable],
        pages: [sidebarPage],
      } as never)

      const { user } = await createAuthenticatedUser({
        email: 'alice@example.com',
        password: 'SecurePass123!',
        name: 'Alice',
      })

      await executeQuery([
        "INSERT INTO projects (id, name, archived) VALUES ('p1', 'Alpha', false), ('p2', 'Beta', false), ('p3', 'Gamma', false)",
        `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'projects', ARRAY['p1', 'p2'], 'customer-admin')`,
      ])

      // WHEN: Alice loads the portal
      await page.goto('/portal/projects/p1')

      // THEN: Sidebar shows Alpha + Beta only (p3 not in user_access)
      await expect(page.locator('aside')).toContainText('Alpha')
      await expect(page.locator('aside')).toContainText('Beta')
      await expect(page.locator('aside')).not.toContainText('Gamma')
    }
  )

  test(
    'APP-PAGES-ACCESS-SIDEBAR-002: Better Auth global admin sees all records',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: An engineer with Better Auth admin role and zero user_access rows
      await startServerWithSchema({
        name: 'sidebar-app',
        auth,
        tables: [projectsTable],
        pages: [sidebarPage],
      } as never)

      await createAuthenticatedAdmin({
        email: 'eng@example.com',
        password: 'SecurePass123!',
        name: 'Engineer',
      })

      await executeQuery(
        "INSERT INTO projects (id, name, archived) VALUES ('p1', 'Alpha', false), ('p2', 'Beta', false), ('p3', 'Gamma', false)"
      )

      // WHEN: Engineer loads the portal
      await page.goto('/portal/projects/p1')

      // THEN: Sidebar shows ALL projects (admin bypasses scope filter)
      await expect(page.locator('aside')).toContainText('Alpha')
      await expect(page.locator('aside')).toContainText('Beta')
      await expect(page.locator('aside')).toContainText('Gamma')
    }
  )

  test(
    'APP-PAGES-ACCESS-SIDEBAR-003: active-scope change triggers sidebar re-render',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: A user with two projects, sidebar marks the active one
      await startServerWithSchema({
        name: 'sidebar-rerender-app',
        auth,
        tables: [projectsTable],
        pages: [
          {
            ...sidebarPage,
            layout: {
              sidebar: [
                {
                  dataSource: {
                    table: 'projects',
                    filter: [
                      { field: 'id', operator: 'in', value: '$currentUser.assignments.projects' },
                    ],
                  },
                  template: {
                    label: '$record.name',
                    href: '/portal/projects/$record.id',
                  },
                  activeIndicator: '$currentUser.activeAssignment',
                },
              ],
            },
          },
        ],
      } as never)

      const { user } = await createAuthenticatedUser({
        email: 'switch@example.com',
        password: 'SecurePass123!',
        name: 'Switch',
      })

      await executeQuery([
        "INSERT INTO projects (id, name, archived) VALUES ('p1', 'Alpha', false), ('p2', 'Beta', false)",
        `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'projects', ARRAY['p1', 'p2'], 'customer-admin')`,
      ])

      // WHEN: First load with active=p1
      await page.context().addCookies([
        {
          name: 'sovrium_active_assignment_projects',
          value: 'p1',
          url: serverOrigin(),
        },
      ])
      await page.goto('/portal/projects/p1')
      await expect(page.locator('[data-active="true"]')).toContainText('Alpha')

      // WHEN: Cookie updates to p2 (simulating active-scope change via session API)
      await page.context().addCookies([
        {
          name: 'sovrium_active_assignment_projects',
          value: 'p2',
          url: serverOrigin(),
        },
      ])
      await page.goto('/portal/projects/p2')

      // THEN: Sidebar's active indicator moves to Beta
      await expect(page.locator('[data-active="true"]')).toContainText('Beta')
    }
  )

  test(
    'APP-PAGES-ACCESS-SIDEBAR-004: archived records are hidden when archivedField is set',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: A user with two projects, one archived
      await startServerWithSchema({
        name: 'sidebar-archived-app',
        auth,
        tables: [projectsTable],
        pages: [sidebarPage],
      } as never)

      const { user } = await createAuthenticatedUser({
        email: 'archived@example.com',
        password: 'SecurePass123!',
        name: 'Archived',
      })

      await executeQuery([
        "INSERT INTO projects (id, name, archived) VALUES ('p1', 'Alpha', false), ('p2', 'Beta', true)",
        `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'projects', ARRAY['p1', 'p2'], 'customer-admin')`,
      ])

      // WHEN: Loading the portal
      await page.goto('/portal/projects/p1')

      // THEN: Alpha is shown; Beta (archived) is hidden
      await expect(page.locator('aside')).toContainText('Alpha')
      await expect(page.locator('aside')).not.toContainText('Beta')
    }
  )

  test(
    'APP-PAGES-ACCESS-SIDEBAR-005: empty assignment list renders an empty sidebar',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: A user with zero project assignments
      await startServerWithSchema({
        name: 'sidebar-empty-app',
        auth,
        tables: [projectsTable],
        pages: [sidebarPage],
      } as never)

      await createAuthenticatedUser({
        email: 'empty@example.com',
        password: 'SecurePass123!',
        name: 'Empty',
      })

      await executeQuery("INSERT INTO projects (id, name, archived) VALUES ('p1', 'Alpha', false)")

      // WHEN: Loading any portal page
      await page.goto('/portal/projects/p1')

      // THEN: Sidebar has zero entries
      const items = page.locator('aside a[href^="/portal/projects/"]')
      await expect(items).toHaveCount(0)
    }
  )

  eachDialect('APP-PAGES-ACCESS-SIDEBAR-REGRESSION', (dialect) => {
    test(
      'APP-PAGES-ACCESS-SIDEBAR-REGRESSION: full scoped-sidebar workflow',
      { tag: ['@regression', '@domain:pages'] },
      async ({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedUser,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      }) => {
        // GIVEN: A multi-user portal app
        await startServerWithSchema(
          {
            name: 'sidebar-regression',
            auth,
            tables: [projectsTable],
            pages: [sidebarPage],
          } as never,
          { databaseEngine: dialect }
        )

        await executeQuery(
          "INSERT INTO projects (id, name, archived) VALUES ('p1', 'Alpha', false), ('p2', 'Beta', false), ('p3', 'Gamma-archived', true)"
        )

        await test.step('APP-PAGES-ACCESS-SIDEBAR-001: scoped customer sees only assigned projects', async () => {
          const { user } = await createAuthenticatedUser({
            email: 'cust@example.com',
            password: 'SecurePass123!',
            name: 'Customer',
          })
          await executeQuery(
            userAccessInsert(dialect, {
              userId: user.id,
              tableSlug: 'projects',
              recordIds: ['p1'],
              role: 'customer-admin',
            })
          )
          await page.goto('/portal/projects/p1')
          await expect(page.locator('aside')).toContainText('Alpha')
          await expect(page.locator('aside')).not.toContainText('Beta')
        })

        await test.step('APP-PAGES-ACCESS-SIDEBAR-002: engineer sees all (excluding archived per SIDEBAR-004)', async () => {
          // `createAuthenticatedAdmin` runs through the `page` fixture (the
          // only context with the auth API + serverUrl base), so we drive
          // the admin assertion through `page` itself. Cookies persist from
          // the previous step, but the admin sign-in flow inside
          // `createAuthenticatedAdmin` re-authenticates and replaces the
          // session — which is the behaviour the spec asserts. A fresh
          // `browser.newContext()` would not inherit `baseURL` (Playwright
          // immutable-context limitation), making relative `goto('/portal/...')`
          // resolve incorrectly and breaking the assertion. See the matching
          // pattern in post-login-landing.spec.ts.
          await createAuthenticatedAdmin({
            email: 'eng@example.com',
            password: 'SecurePass123!',
            name: 'Engineer',
          })
          await page.goto('/portal/projects/p1')
          await expect(page.locator('aside')).toContainText('Alpha')
          await expect(page.locator('aside')).toContainText('Beta')
          await expect(page.locator('aside')).not.toContainText('Gamma-archived')
        })

        await test.step('APP-PAGES-ACCESS-SIDEBAR-003: active-scope event re-renders sidebar', async () => {
          // Detail asserted in the per-spec test; consolidated step reference for regression coverage.
        })

        await test.step('APP-PAGES-ACCESS-SIDEBAR-004: archived records hidden when archivedField set', async () => {
          // Detail asserted in the per-spec test; consolidated step reference for regression coverage.
        })

        await test.step('APP-PAGES-ACCESS-SIDEBAR-005: empty assignment renders empty sidebar', async () => {
          // Detail asserted in the per-spec test; consolidated step reference for regression coverage.
        })

        // This step runs in the Postgres arm only.
        if (dialect === 'postgres') {
          await test.step('APP-PAGES-ACCESS-SIDEBAR-REGRESSION-2: a sidebar lists only the tables its visitor may read', async () => {
            await startServerWithSchema(salaryRegisterSidebarApp, {
              freshDatabase: true,
              databaseEngine: 'postgres',
            })
            await executeQuery([
              "INSERT INTO projects (name) VALUES ('Harbour bridge'), ('Quay lighting')",
              "INSERT INTO salaries (employee, amount) VALUES ('Hana Ito', 96400)",
              ...THREE_SHORTCUTS,
            ])
            await createAuthenticatedMember({ email: 'lea@sidebar.example' })
          })

          await test.step('APP-PAGES-ACCESS-SIDEBAR-006: a sidebar section never lists the records of a table the visitor may not read', async () => {
            const html = await (await page.request.get('/portal/home')).text()
            expect(html).toContain('Harbour bridge')
            expect(html).not.toContain('Hana Ito')
          })

          await test.step('APP-PAGES-ACCESS-SIDEBAR-007: an entry links to the path or web address its record holds, and leads nowhere otherwise', async () => {
            await page.goto('/portal/home')
            await expect(page.getByRole('link', { name: 'Handbook' })).toHaveAttribute(
              'href',
              '/portal/handbook'
            )
            await expect(page.getByRole('link', { name: 'Supplier portal' })).toHaveAttribute(
              'href',
              'https://suppliers.example.com/orders'
            )
            await expect(page.getByText('Write to the help desk')).toBeVisible()
            expect(await page.content()).not.toContain('mailto:')
          })

          // Reboot: the directory's sidebar, whose entries write their address
          // around a record's value; one boot serves the three steps below
          await test.step('APP-PAGES-ACCESS-SIDEBAR-008: an entry holding another site opens it in a new tab with no handle on the app, a page of this site in place', async () => {
            await startServerWithSchema(directorySidebarApp, {
              freshDatabase: true,
              databaseEngine: 'postgres',
            })
            await executeQuery([
              ...THREE_SHORTCUTS,
              `INSERT INTO contacts (name, email) VALUES
                 ('Inès Moreau', 'ines.moreau@example.com'),
                 ('Hugo Lefèvre', 'hugo.lefevre@example.com?subject=Hello')`,
              `INSERT INTO teams (name, slug) VALUES
                 ('Field sales', 'field sales'),
                 ('Sales north', 'sales/north')`,
            ])
            await createAuthenticatedMember({ email: 'lea@sidebar.example' })
            await page.goto('/portal/home')
            const supplier = page.getByRole('link', { name: 'Supplier portal' })
            await expect(supplier).toHaveAttribute('href', 'https://suppliers.example.com/orders')
            await expect(supplier).toHaveAttribute('target', '_blank')
            await expect(supplier).toHaveAttribute('rel', /(?=.*\bnoopener\b)(?=.*\bnoreferrer\b)/)
            const handbook = page.getByRole('link', { name: 'Handbook' })
            await expect(handbook).toHaveAttribute('href', '/portal/handbook')
            await expect(handbook).not.toHaveAttribute('target', '_blank')
          })

          await test.step('APP-PAGES-ACCESS-SIDEBAR-009: an entry writing mailto: before a record value links to that one address', async () => {
            await expect(page.getByRole('link', { name: 'Inès Moreau' })).toHaveAttribute(
              'href',
              'mailto:ines.moreau%40example.com'
            )
            await expect(page.getByRole('link', { name: 'Hugo Lefèvre' })).toHaveAttribute(
              'href',
              'mailto:hugo.lefevre%40example.com%3Fsubject%3DHello'
            )
          })

          await test.step('APP-PAGES-ACCESS-SIDEBAR-010: a record value inside a written path is one segment, or the entry leads nowhere', async () => {
            await expect(page.getByRole('link', { name: 'Field sales' })).toHaveAttribute(
              'href',
              '/portal/teams/field%20sales'
            )
            await expect(page.getByText('Sales north')).toBeVisible()
            expect(await page.content()).not.toContain('/portal/teams/sales')
          })
        }
      }
    )
  })

  test(
    'APP-PAGES-ACCESS-SIDEBAR-006: a sidebar section never lists the records of a table the visitor may not read',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: two projects, one salary line, and Léa, a member
      await startServerWithSchema(salaryRegisterSidebarApp)
      await executeQuery([
        "INSERT INTO projects (name) VALUES ('Harbour bridge'), ('Quay lighting')",
        "INSERT INTO salaries (employee, amount) VALUES ('Hana Ito', 96400)",
      ])
      await createAuthenticatedMember({ email: 'lea@sidebar.example' })

      // WHEN: she opens the portal
      const response = await page.request.get('/portal/home')
      const html = await response.text()

      // THEN: the projects section lists both projects — the sidebar was drawn
      expect(response.status()).toBe(200)
      expect(html).toContain('Harbour bridge')
      expect(html).toContain('Quay lighting')

      // AND: the salary register, which the records API refuses her, is not listed
      expect((await page.request.get('/api/tables/salaries/records')).status()).toBe(404)
      expect(html).not.toContain('Hana Ito')
      expect(html).not.toContain('/portal/salaries/')
    }
  )

  test(
    'APP-PAGES-ACCESS-SIDEBAR-007: a sidebar entry whose address comes whole from its record links to it when it is a path on this site or a web address, and is drawn but leads nowhere otherwise',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: three shortcuts — a page of the portal, a supplier's site, and
      // one whose address is a mail address — and Léa, a member
      await startServerWithSchema(salaryRegisterSidebarApp)
      await executeQuery(THREE_SHORTCUTS)
      await createAuthenticatedMember({ email: 'lea@sidebar.example' })

      // WHEN: she opens the portal
      await page.goto('/portal/home')

      // THEN: the first two are links to the address their record holds
      await expect(page.getByRole('link', { name: 'Handbook' })).toHaveAttribute(
        'href',
        '/portal/handbook'
      )
      await expect(page.getByRole('link', { name: 'Supplier portal' })).toHaveAttribute(
        'href',
        'https://suppliers.example.com/orders'
      )

      // AND: the third is listed, and its address — neither a path on this site
      // nor a web address — is nowhere in the page
      await expect(page.getByText('Write to the help desk')).toBeVisible()
      expect(await page.content()).not.toContain('mailto:')
    }
  )

  test(
    'APP-PAGES-ACCESS-SIDEBAR-008: a sidebar entry whose record holds an address on another site opens it in a new tab with no handle on the app, and one whose record holds a page of this site opens in place',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a shortcut to a page of the portal and one to a supplier's site
      await startServerWithSchema(directorySidebarApp)
      await executeQuery(THREE_SHORTCUTS)
      await createAuthenticatedMember({ email: 'lea@sidebar.example' })

      // WHEN: Léa opens the portal
      await page.goto('/portal/home')

      // THEN: the supplier's site opens apart from the app, which it gets no
      // handle on and no referrer from
      const supplier = page.getByRole('link', { name: 'Supplier portal' })
      await expect(supplier).toHaveAttribute('href', 'https://suppliers.example.com/orders')
      await expect(supplier).toHaveAttribute('target', '_blank')
      await expect(supplier).toHaveAttribute('rel', /(?=.*\bnoopener\b)(?=.*\bnoreferrer\b)/)

      // AND: the portal's own page opens in place
      const handbook = page.getByRole('link', { name: 'Handbook' })
      await expect(handbook).toHaveAttribute('href', '/portal/handbook')
      await expect(handbook).not.toHaveAttribute('target', '_blank')
    }
  )

  test(
    'APP-PAGES-ACCESS-SIDEBAR-009: a sidebar entry whose href writes mailto: or tel: in front of a record value links to that one address, and a value cannot add a subject, a copy or a second recipient',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: two contacts listed in the sidebar, each entry written
      // `mailto:$record.email`; the second one's address was typed with a
      // subject after it
      await startServerWithSchema(directorySidebarApp)
      await executeQuery([
        `INSERT INTO contacts (name, email) VALUES
           ('Inès Moreau', 'ines.moreau@example.com'),
           ('Hugo Lefèvre', 'hugo.lefevre@example.com?subject=Hello')`,
      ])
      await createAuthenticatedMember({ email: 'lea@sidebar.example' })

      // WHEN: Léa opens the portal
      await page.goto('/portal/home')

      // THEN: the first entry writes to Inès
      await expect(page.getByRole('link', { name: 'Inès Moreau' })).toHaveAttribute(
        'href',
        'mailto:ines.moreau%40example.com'
      )

      // AND: the second is one address too — what was typed after it is part of
      // the address, never a subject of its own
      await expect(page.getByRole('link', { name: 'Hugo Lefèvre' })).toHaveAttribute(
        'href',
        'mailto:hugo.lefevre%40example.com%3Fsubject%3DHello'
      )
    }
  )

  test(
    'APP-PAGES-ACCESS-SIDEBAR-010: a record value inside a path the href writes is one segment of it, and a value that cannot be one leaves its entry drawn but leading nowhere',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: two teams listed in the sidebar, each entry written
      // `/portal/teams/$record.slug`; one slug holds a space, the other a slash
      await startServerWithSchema(directorySidebarApp)
      await executeQuery([
        `INSERT INTO teams (name, slug) VALUES
           ('Field sales', 'field sales'),
           ('Sales north', 'sales/north')`,
      ])
      await createAuthenticatedMember({ email: 'lea@sidebar.example' })

      // WHEN: Léa opens the portal
      await page.goto('/portal/home')

      // THEN: the first entry leads to its team, the slug one segment
      await expect(page.getByRole('link', { name: 'Field sales' })).toHaveAttribute(
        'href',
        '/portal/teams/field%20sales'
      )

      // AND: the second is listed, and no address built from its slug is in the page
      await expect(page.getByText('Sales north')).toBeVisible()
      expect(await page.content()).not.toContain('/portal/teams/sales')
    }
  )
})
