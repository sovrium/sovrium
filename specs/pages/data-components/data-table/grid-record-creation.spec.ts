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
 * E2E Tests for the create controls a data grid offers, and the permission
 * gate that decides whether they are offered.
 *
 * Source: src/presentation/islands/data-table/add-row.tsx (the trailing row)
 *         src/presentation/render/resolve/data-source-modes.ts (`_canCreate`)
 *
 * A grid draws one create control of its own — the add-row line at the foot of its body — and every
 * other create control is a page component composed beside it: a button opening a sheet
 * (`openSheet`), or a button opening the import dialog for one table (`openImport`), which is drawn
 * only for a reader the table lets create records. The subject is a WRITE affordance whose whole
 * contract is a three-state permission gate (no auth → offered; auth + may create → offered; auth +
 * may not, or unknown → absent), decided by `_canCreate`.
 *
 * The typing-and-committing half of the add-row line is
 * `inline-add-row.spec.ts`'s; this file owns WHO is offered it.
 */

/** The Import button composed beside the posts grid. */
const IMPORT_POSTS = {
  type: 'button',
  content: 'Import CSV',
  action: { action: 'openImport', table: 'posts' },
} as const

/**
 * APP-PAGES-DATATABLE-087 .. -091 — a small public blog.
 *
 * Posts are readable by everyone and written by editors and admins. The home page wraps the posts
 * grid in a layout section, the way every hand-written landing page does; `/archive` draws the same
 * grid at the top level. The guestbook is the open case: anyone may sign it.
 */
const publicBlogApp = {
  name: 'public-blog',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    defaultRole: 'editor',
    roles: [{ name: 'editor', description: 'Writes and publishes posts', level: 30 }],
  },
  tables: [
    {
      name: 'posts',
      permissions: {
        read: 'all',
        create: ['admin', 'editor'],
        update: ['admin', 'editor'],
        delete: ['admin'],
      },
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'status', type: 'single-line-text' },
      ],
    },
    {
      name: 'guestbook',
      permissions: { read: 'all', create: 'all' },
      fields: [
        { name: 'visitor', type: 'single-line-text' },
        { name: 'message', type: 'single-line-text' },
      ],
    },
  ],
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Field notes', description: 'Latest articles' },
      components: [
        {
          type: 'container',
          element: 'section',
          children: [
            { type: 'text', element: 'h1', content: 'Field notes' },
            IMPORT_POSTS,
            {
              type: 'table',
              dataSource: { table: 'posts' },
              columns: [
                { field: 'title', label: 'Title' },
                { field: 'status', label: 'Status' },
              ],
            },
          ],
        },
      ],
    },
    {
      name: 'archive',
      path: '/archive',
      meta: { lang: 'en-US', title: 'Archive', description: 'Every article' },
      components: [
        IMPORT_POSTS,
        {
          type: 'table',
          dataSource: { table: 'posts' },
          columns: [
            { field: 'title', label: 'Title' },
            { field: 'status', label: 'Status' },
          ],
        },
      ],
    },
    {
      name: 'guestbook',
      path: '/guestbook',
      meta: { lang: 'en-US', title: 'Guestbook', description: 'Say hello' },
      components: [
        {
          type: 'button',
          content: 'Import CSV',
          action: { action: 'openImport', table: 'guestbook' },
        },
        {
          type: 'table',
          dataSource: { table: 'guestbook' },
          columns: [
            { field: 'visitor', label: 'Visitor' },
            { field: 'message', label: 'Message' },
          ],
        },
      ],
    },
  ],
} as const

const BLOG_SEED = [
  "INSERT INTO posts (title, status) VALUES ('Why we self-host our analytics', 'published')",
  "INSERT INTO posts (title, status) VALUES ('Notes from the spring meetup', 'published')",
  "INSERT INTO guestbook (visitor, message) VALUES ('Ines', 'Lovely write-up on analytics')",
]

/**
 * The create controls on a page: the grid's own add-row line, and the Import
 * button composed beside it, which is drawn only for a reader who may create.
 */
const createControls = (page: Page) => ({
  importRows: page.getByRole('button', { name: 'Import CSV', exact: true }),
  addRow: page.locator('tr[data-add-row]'),
})

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-TOOLBAR-CREATE: Grid record creation', () => {
  // ── The create gate ── A grid's own create control is its add-row line, a DEFAULT affordance
  // gated on the table's `create` permission for the current role: drawn when the role may create,
  // absent when it may not (anti-enumeration — the API answers an unauthorized create 404, and the
  // UI never offers the action). An Import button composed beside the grid follows the same rule.

  test(
    'APP-PAGES-DATATABLE-055: a reader who may create is offered the grid add-row line and the Import button composed beside it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a contacts grid whose table grants create to the admin role,
      // and an Import button for the same table composed beside it
      await startServerWithSchema({
        name: 'datatable-create-flow',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'contacts',
            permissions: {
              read: ['admin'],
              create: ['admin'],
              update: ['admin'],
              delete: ['admin'],
            },
            fields: [
              { name: 'email', type: 'single-line-text' },
              { name: 'name', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'contacts',
            path: '/contacts',
            meta: { lang: 'fr-FR', title: 'Contacts', description: 'Contacts' },
            components: [
              {
                type: 'button',
                content: 'Import CSV',
                action: { action: 'openImport', table: 'contacts' },
              },
              {
                type: 'table',
                dataSource: { table: 'contacts' },
                columns: [{ field: 'email' }, { field: 'name' }],
              },
            ],
          },
        ],
      })
      await executeQuery(
        "INSERT INTO contacts (email, name) VALUES ('ada@example.com', 'Ada Lovelace')"
      )
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'AdminPass123!',
        name: 'Create Admin',
      })

      // WHEN: the admin opens the page and the grid renders
      await page.goto('/contacts')
      await waitForIslandReady(page, '[data-island="table"]')
      await expect(
        page.locator('td[data-field="email"], [role="cell"][data-field="email"]').first()
      ).toContainText('ada@example.com')

      // THEN: both create controls are offered — the grid's add-row line and
      // the Import button beside it (the positive control of the gate the
      // specs below withhold them by)
      const controls = createControls(page)
      await expect(controls.addRow).toHaveCount(1)
      await expect(controls.importRows).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-DATATABLE-056: a role without create permission is not offered the add-row line (anti-enumeration)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a table over a `contacts` table whose create permission is
      // restricted to admin (the member role can READ but not CREATE)
      await startServerWithSchema({
        name: 'datatable-create-gated',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'contacts',
            permissions: {
              read: ['admin', 'member'],
              create: ['admin'],
              update: ['admin'],
              delete: ['admin'],
            },
            fields: [
              { name: 'email', type: 'single-line-text' },
              { name: 'name', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'contacts',
            path: '/contacts',
            meta: { lang: 'fr-FR', title: 'Contacts', description: 'Contacts' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'contacts' },
                columns: [{ field: 'email' }, { field: 'name' }],
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO contacts (email, name) VALUES ('seed@example.com', 'Seed')")
      await createAuthenticatedMember({
        email: 'member@example.com',
        password: 'memberpass123',
        name: 'Member User',
      })

      // WHEN: the member (read but no create) opens the page and the grid renders
      await page.goto('/contacts')
      await waitForIslandReady(page, '[data-island="table"]')
      await expect(
        page.locator('td[data-field="email"], [role="cell"][data-field="email"]').first()
      ).toContainText('seed@example.com')

      // THEN: the create affordance is NOT offered — the grid draws no add-row
      // line (the UI never offers an action the role cannot perform; the API
      // would also 404 an unauthorized create)
      await expect(createControls(page).addRow).toHaveCount(0)
    }
  )

  /**
   * PINS: `data-source-modes.ts` — the render-time create gate that stamps
   * `_canCreate` into a table island's props.
   *
   * `_canCreate` is spread into `props` on the very next line; `_` is this file's convention for an
   * engine-stamped island prop (`_dataSourceBound`, two functions above, is named the same way).
   * APP-PAGES-DATATABLE-055 and -056 depend on it.
   *
   * The gate resolves the caller's EFFECTIVE roles (`SessionInfo.effectiveRoles`,
   * `buildEffectiveRoles(role, groups)`), so a `group:<name>` entry in `permissions.create` grants
   * the add-row line as a role does. The CRUD-form render gate in the same layer
   * (`page-crud-gating.tsx` — `gateCaller`) reads the caller the same way.
   *
   * It gates an AFFORDANCE: the API decides the create itself. A permission the config grants and
   * the UI never surfaces is indistinguishable, to the person using it, from a permission that was
   * never granted.
   *
   * ORACLE: the rendered add-row line, not the prop. Asserting `_canCreate` in
   * the island payload would pass against a build that stamped it correctly
   * and then ignored it.
   */
  test(
    'APP-PAGES-DATATABLE-067: a group: create grant offers the add-row line',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: a table over a `contacts` table readable by members but
      // whose CREATE grant names `group:ops` and never a bare `member` — so
      // only the group overlay can offer the add-row line. Read stays role-based so
      // the grid itself renders for the member either way; that keeps the
      // assertion about the create affordance alone.
      await startServerWithSchema({
        name: 'datatable-group-create',
        auth: { strategies: [{ type: 'emailAndPassword' }], groups: [{ name: 'ops' }] },
        tables: [
          {
            name: 'contacts',
            permissions: {
              read: ['admin', 'member'],
              create: ['admin', 'group:ops'],
              update: ['admin'],
              delete: ['admin'],
            },
            fields: [
              { name: 'email', type: 'single-line-text' },
              { name: 'name', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'contacts',
            path: '/contacts',
            meta: { lang: 'fr-FR', title: 'Contacts', description: 'Contacts' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'contacts' },
                columns: [{ field: 'email' }, { field: 'name' }],
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO contacts (email, name) VALUES ('seed@example.com', 'Seed')")

      // Admin first — `org-team-seeder` grants org `owner` to the very first
      // member only, and `add-team-member` below is owner work.
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'Admin123!' })
      const { user } = await createAuthenticatedUser({
        email: 'ops@example.com',
        password: 'Pass123!',
        name: 'Ops',
      })
      await signIn({ email: 'admin@example.com', password: 'Admin123!' })
      // The grant is ASSERTED, not assumed: a grant that did not land would leave the member
      // outside `ops`, and the create-gate assertion below would take the blame for a setup step.
      const listTeams = await request.get('/api/auth/organization/list-teams')
      expect(listTeams.status()).toBe(200)
      const teams = await listTeams.json()
      const teamId = teams.teams.find((t: { name: string }) => t.name === 'ops')?.id
      expect(teamId).toBeDefined()
      const addMember = await request.post('/api/auth/organization/add-team-member', {
        data: { teamId, userId: user.id },
      })
      expect(addMember.ok()).toBe(true)
      await signIn({ email: 'ops@example.com', password: 'Pass123!' })

      // POSITIVE CONTROL: the group grant really does permit this member to
      // create — proven through the records API, whose create gate resolves
      // effective roles. Without this, a missing add-row line below would be
      // equally well explained by a group membership that never took effect,
      // and the spec would be measuring its own fixture.
      const apiCreate = await request.post('/api/tables/contacts/records', {
        data: { fields: { email: 'via-api@example.com', name: 'Via API' } },
      })
      expect(apiCreate.status()).toBe(201)

      // WHEN: the same member opens the page and the grid renders.
      await page.goto('/contacts')
      await waitForIslandReady(page, '[data-island="table"]')
      await expect(
        page.locator('td[data-field="email"], [role="cell"][data-field="email"]').first()
      ).toContainText('seed@example.com')

      // THEN: the create affordance IS offered: `_canCreate`
      // (`src/presentation/render/resolve/data-source-modes.ts`) reads the caller's groups as well
      // as her role.
      await expect(createControls(page).addRow).toHaveCount(1)
    }
  )

  /**
   * CREATE-AFFORDANCE POLARITY
   *
   * The island decides its create control with `!isSystemSource && props.canCreate !== false`:
   * "undefined → button offered (no-auth full-access model)".
   *
   * An app with no auth configured has no roles to check, so withholding the button would leave it
   * uncreatable. -069 is the control that pins it.
   *
   * The operator console offers the create control to every role that may open it: an admin-tier
   * role may create in every table (`hasCreatePermission`), and `/_admin` is answered to admin-tier
   * roles only.
   *
   * The contract is THREE-state:
   *
   *   | auth configured | role may create | add-row |
   *   |-----------------|-----------------|---------|
   *   | no              | n/a             | OFFERED |
   *   | yes             | yes             | OFFERED |
   *   | yes             | no OR unknown   | ABSENT  |
   *
   * `APP-PAGES-DATATABLE-056` covers row 2-vs-3 for a table with an EXPLICIT `create` grant, -068
   * the UNDECLARED case, and -069 row 1.
   *
   * The two defaults differ in direction, and `data-source-modes.ts` states why: withholding the
   * create control from a no-auth app would break it, whereas withholding inline editing merely
   * keeps it read-only.
   *
   * The server decides the POST either way: this pair is about what the page offers.
   */
  test(
    'APP-PAGES-DATATABLE-068: a table granting read but declaring NO create grant does not offer the add-row line to an authenticated role',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: an auth-enabled app whose table grants READ to everyone and
      // declares no `create` grant at all — so create is denied to every role by
      // the deny-by-default rule. This is the shape most apps' tables
      // have.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'contacts',
            permissions: { read: 'all' },
            fields: [{ name: 'name', type: 'single-line-text' }],
          },
        ],
        pages: [
          {
            name: 'contacts',
            path: '/contacts',
            meta: { lang: 'en-US', title: 'Contacts', description: 'Contacts' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'contacts' },
                columns: [{ field: 'name' }],
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO contacts (name) VALUES ('Rosa Delgado')")
      await createAuthenticatedMember({
        email: 'member@example.com',
        password: 'memberpass123',
        name: 'Member User',
      })

      // WHEN: the member opens the grid
      await page.goto('/contacts')

      // POSITIVE CONTROL: the grid really rendered and the member really can READ, so the absence
      // below is about the create gate and not about a failed load or a 404'd fetch.
      await expect(page.getByRole('table')).toContainText('Rosa Delgado')

      // THEN: no create affordance. Offering it promises an operation the server
      // will refuse, and the operator only discovers that after typing a row.
      await expect(createControls(page).addRow).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-069: an app with NO auth configured still offers the add-row line — the full-access default survives',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the SAME table shape with auth switched off entirely. No roles
      // exist, so there is no permission question to answer.
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'contacts',
            fields: [{ name: 'name', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'contacts',
            path: '/contacts',
            meta: { lang: 'en-US', title: 'Contacts', description: 'Contacts' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'contacts' },
                columns: [{ field: 'name' }],
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO contacts (name) VALUES ('Rosa Delgado')")

      // WHEN: a visitor opens the grid
      await page.goto('/contacts')
      await expect(page.getByRole('table')).toContainText('Rosa Delgado')

      // THEN: the create affordance IS offered. The resolver distinguishes "not permitted" from "no
      // permission model at all": withholding the line whenever `canCreate` is absent would strip
      // it from every no-auth app and template.
      await expect(createControls(page).addRow).toHaveCount(1)
    }
  )

  // ==========================================================================
  // A VISITOR WHO CANNOT CREATE IS SHOWN NOTHING TO CREATE WITH (-087 .. -091)
  //
  // `posts` grants create to admin and editor only, so an anonymous visitor on the public home page
  // is offered no way to create, and the records API answers her create 401. The decision is
  // STAMPED on every grid, top-level (`withWritePermissionGates`, `data-source-modes.ts`) or nested
  // one layout container down (`stampNestedIslands`), since an island with no stamp reads as an app
  // with no auth (-069).
  //
  // The grid's own create control is the add-row line; the Import button is composed beside the
  // grid (`openImport`) and follows the same permission. The `create: all` case for an anonymous
  // visitor is NOT pinned here.
  // ==========================================================================

  test(
    'APP-PAGES-DATATABLE-087: an anonymous visitor on a public grid that only editors may create in is shown no add-row line and no Import button, and a create is refused',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the public blog, whose home page draws the posts grid inside a
      // layout section, with two published posts
      await startServerWithSchema(publicBlogApp)
      await executeQuery(BLOG_SEED)

      // WHEN: a visitor who never signed in opens the home page
      await page.goto('/')
      await waitForIslandReady(page, '[data-island="table"]')

      // POSITIVE CONTROL: the grid read works, so every absence below is about
      // the create gate and not an empty or unmounted grid
      await expect(page.getByRole('table')).toContainText('Why we self-host our analytics')

      // THEN: nothing on the page invites the visitor to create a post
      const controls = createControls(page)
      await expect(controls.importRows).toHaveCount(0)
      await expect(controls.addRow).toHaveCount(0)

      // AND: the server refuses the create the page does not offer
      const refused = await page.request.post('/api/tables/posts/records', {
        data: { title: 'Unsolicited post', status: 'published' },
      })
      expect(refused.status()).toBe(401)
    }
  )

  test(
    'APP-PAGES-DATATABLE-088: a signed-in member without the create grant is shown no add-row line and no Import button, and a create is refused',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the public blog, and a reader signed in with the built-in member
      // role, which `posts` does not name in its create grant
      await startServerWithSchema(publicBlogApp)
      await executeQuery(BLOG_SEED)
      await createAuthenticatedMember({
        email: 'reader@fieldnotes.example',
        password: 'ReaderPass123!',
        name: 'Camille Reader',
      })

      // WHEN: the member opens the archive, where the grid sits at the top level
      await page.goto('/archive')
      await waitForIslandReady(page, '[data-island="table"]')
      await expect(page.getByRole('table')).toContainText('Notes from the spring meetup')

      // THEN: neither the add-row line nor the Import button is drawn
      const controls = createControls(page)
      await expect(controls.importRows).toHaveCount(0)
      await expect(controls.addRow).toHaveCount(0)

      // AND: the server refuses the create, as it refuses any operation a
      // signed-in role does not hold — with a 404, never a 403
      const refused = await page.request.post('/api/tables/posts/records', {
        data: { title: 'Member draft', status: 'draft' },
      })
      expect(refused.status()).toBe(404)
    }
  )

  test(
    'APP-PAGES-DATATABLE-089: an admin on the same public grid is offered the add-row line and the Import button, and the create succeeds',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the public blog, and its admin signed in
      await startServerWithSchema(publicBlogApp)
      await executeQuery(BLOG_SEED)
      await createAuthenticatedAdmin({
        email: 'admin@fieldnotes.example',
        password: 'AdminPass123!',
        name: 'Noor Admin',
      })

      // WHEN: the admin opens the home page, where the grid is nested
      await page.goto('/')
      await waitForIslandReady(page, '[data-island="table"]')
      await expect(page.getByRole('table')).toContainText('Why we self-host our analytics')

      // THEN (positive control for -087): both controls are drawn. Without it, withholding the
      // controls from everyone would pass -087.
      const controls = createControls(page)
      await expect(controls.importRows).toHaveCount(1)
      await expect(controls.addRow).toHaveCount(1)

      // AND: the create the controls offer is one the server accepts
      const created = await page.request.post('/api/tables/posts/records', {
        data: { title: 'Release notes for the autumn', status: 'draft' },
      })
      expect(created.status()).toBe(201)
    }
  )

  test(
    'APP-PAGES-DATATABLE-090: a table whose create grant is all offers the add-row line and the Import button to a signed-in member, and the create succeeds',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the guestbook, which anyone may sign, and a member signed in —
      // a role the posts table would refuse
      await startServerWithSchema(publicBlogApp)
      await executeQuery(BLOG_SEED)
      await createAuthenticatedMember({
        email: 'guest@fieldnotes.example',
        password: 'GuestPass123!',
        name: 'Tomas Guest',
      })

      // WHEN: the member opens the guestbook
      await page.goto('/guestbook')
      await waitForIslandReady(page, '[data-island="table"]')
      await expect(page.getByRole('table')).toContainText('Lovely write-up on analytics')

      // THEN (positive control for the open grant): both controls are drawn. Without it, tying the
      // controls to a role LIST would pass -087 and -088 while hiding creation from every open
      // table.
      const controls = createControls(page)
      await expect(controls.importRows).toHaveCount(1)
      await expect(controls.addRow).toHaveCount(1)

      const created = await page.request.post('/api/tables/guestbook/records', {
        data: { visitor: 'Tomas', message: 'Signed from the grid' },
      })
      expect(created.status()).toBe(201)
    }
  )

  /**
   * ORACLE: the server's stamped decision, beside the raw HTML.
   *
   * The server-rendered skeleton draws no add-row line for any caller, so "the HTML carries no
   * add-row line" alone could never fail — the line appears only when the island reads its payload.
   * What the server DOES decide, in the HTML it sends, is the island's `canCreate`: that is the one
   * fact that determines whether the hydrated grid draws its create control. The composed Import
   * button, by contrast, is server-rendered, so its absence is read in the markup. -087 asserts the
   * drawn result; this asserts that the decision is made on the server and shipped explicitly,
   * rather than left for the browser to default.
   */
  test(
    'APP-PAGES-DATATABLE-091: the HTML an anonymous visitor receives states that the grid may not create, and carries neither the add-row line nor the Import button',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the public blog, whose home page nests the posts grid
      await startServerWithSchema(publicBlogApp)
      await executeQuery(BLOG_SEED)

      // WHEN: an anonymous visitor fetches the home page, before any script runs
      const response = await page.request.get('/')
      expect(response.status()).toBe(200)
      const html = await response.text()

      // THEN (control): this is the real page, and it ships the posts grid for
      // its island to mount (the rows themselves are fetched by the island)
      expect(html).toContain('Field notes')
      expect(html).toContain('data-island="table"')

      // THEN: neither control is in the markup
      expect(html).not.toContain('data-add-row')
      const payload = await page.evaluate((markup) => {
        const doc = new DOMParser().parseFromString(markup, 'text/html')
        const buttons = Array.from(doc.querySelectorAll('button')).map((b) => b.textContent ?? '')
        const island = doc.querySelector('[data-island="table"]')
        const props = JSON.parse(island?.getAttribute('data-island-props') ?? '{}') as Record<
          string,
          unknown
        >
        return { buttons, canCreate: props['canCreate'] }
      }, html)
      expect(payload.buttons.filter((label) => /Import|New row/.test(label))).toEqual([])

      // AND: the island is told, by the server, that this visitor may not create
      expect(payload.canCreate).toBe(false)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // One boot serves the three create-gate shapes that share an auth-enabled app:
  // create granted (-055), create granted to admin only (-056), and create
  // declared nowhere at all (-068). Each step navigates to its own page and
  // works against its own table, so no step can mask another.
  // -067 and -069 need their own boots and keep their own split regressions below.
  // ============================================================================

  test(
    'APP-PAGES-DATATABLE-TOOLBAR-CREATE-REGRESSION: the grid create affordance is offered, gated, and withheld by default',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      page,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
      request,
      createAuthenticatedUser,
      signIn,
    }) => {
      await test.step('Setup: boot server with the three create-gate table/page pairs', async () => {
        const publicPerms = { read: 'all', create: 'all', update: 'all', delete: 'all' } as const

        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            // DATATABLE-055: create granted → add-row line and Import offered.
            {
              name: 'contacts_055',
              permissions: publicPerms,
              fields: [
                { name: 'email', type: 'single-line-text' },
                { name: 'name', type: 'single-line-text' },
              ],
            },
            // DATATABLE-056: create gated (read all, create admin-only) → member
            // is NOT offered the add-row line (anti-enumeration).
            {
              name: 'contacts_056',
              permissions: { read: 'all', create: ['admin'], update: ['admin'], delete: ['admin'] },
              fields: [
                { name: 'email', type: 'single-line-text' },
                { name: 'name', type: 'single-line-text' },
              ],
            },
            // DATATABLE-068: read granted to all, `create` DECLARED NOWHERE. This
            // is the UNDECLARED case, distinct from -056's explicit admin-only
            // grant: deny-by-default must withhold the add-row line from every role.
            {
              name: 'contacts_068',
              permissions: { read: 'all' },
              fields: [{ name: 'name', type: 'single-line-text' }],
            },
          ],
          pages: [
            // DATATABLE-055: create granted, Import composed beside the grid.
            {
              name: 'datatable-055',
              path: '/datatable-055',
              meta: { lang: 'fr-FR', title: 'Contacts', description: 'Contacts' },
              components: [
                {
                  type: 'button' as const,
                  content: 'Import CSV',
                  action: { action: 'openImport' as const, table: 'contacts_055' },
                },
                {
                  type: 'table' as const,
                  dataSource: { table: 'contacts_055' },
                  columns: [{ field: 'email' }, { field: 'name' }],
                },
              ],
            },
            // DATATABLE-056: create gated (member denied the add-row line).
            {
              name: 'datatable-056',
              path: '/datatable-056',
              meta: { lang: 'fr-FR', title: 'Contacts', description: 'Contacts' },
              components: [
                {
                  type: 'table' as const,
                  dataSource: { table: 'contacts_056' },
                  columns: [{ field: 'email' }, { field: 'name' }],
                },
              ],
            },
            // DATATABLE-068: no `create` grant declared at all.
            {
              name: 'datatable-068',
              path: '/datatable-068',
              meta: { lang: 'fr-FR', title: 'Contacts', description: 'Contacts' },
              components: [
                {
                  type: 'table' as const,
                  dataSource: { table: 'contacts_068' },
                  columns: [{ field: 'name' }],
                },
              ],
            },
          ],
        })
      })

      await test.step('Sign in as admin so the create-granted step has full table access', async () => {
        await createAuthenticatedAdmin({
          email: 'toolbar-create-admin@example.com',
          password: 'adminPass123',
          name: 'Toolbar Create Admin',
        })
      })

      await test.step('APP-PAGES-DATATABLE-055: a reader who may create is offered the grid add-row line and the Import button composed beside it', async () => {
        // The signed-in admin (regression session) has create access (publicPerms).
        await executeQuery(
          "INSERT INTO contacts_055 (email, name) VALUES ('grace@example.com', 'Grace Hopper')"
        )
        await page.goto('/datatable-055')
        await waitForIslandReady(page, '[data-island="table"]')
        await expect(
          page.locator('td[data-field="email"], [role="cell"][data-field="email"]').first()
        ).toContainText('grace@example.com')
        await expect(createControls(page).addRow).toHaveCount(1)
        await expect(createControls(page).importRows).toHaveCount(1)
      })

      await test.step('APP-PAGES-DATATABLE-056: a role without create permission is not offered the add-row line (anti-enumeration)', async () => {
        // contacts_056 grants read to all but create to admin only. Switch from the
        // admin session to a member to exercise the create-denied path.
        await executeQuery(
          "INSERT INTO contacts_056 (email, name) VALUES ('seed056@example.com', 'Seed 056')"
        )
        await signOut()
        await createAuthenticatedMember({
          email: 'member056@example.com',
          password: 'memberpass123',
          name: 'Member 056',
        })

        await page.goto('/datatable-056')
        await waitForIslandReady(page, '[data-island="table"]')
        await expect(
          page.locator('td[data-field="email"], [role="cell"][data-field="email"]').first()
        ).toContainText('seed056@example.com')
        // The member (read but no create) is NOT offered the create affordance.
        await expect(createControls(page).addRow).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATATABLE-068: a table granting read but declaring NO create grant does not offer the add-row line to an authenticated role', async () => {
        // contacts_068 grants read to all and declares no `create` key at all —
        // the UNDECLARED case, which -056 (explicit admin-only grant) does not
        // reach. Reuses the member session signed in by the -056 step above.
        await executeQuery("INSERT INTO contacts_068 (name) VALUES ('Rosa Delgado')")

        await page.goto('/datatable-068')
        await waitForIslandReady(page, '[data-island="table"]')

        // POSITIVE CONTROL: the grid really rendered and the member really can
        // READ, so the absence below is about the create gate and not about a
        // failed load or a 404'd fetch.
        await expect(page.getByRole('table')).toContainText('Rosa Delgado')

        // THEN: no create affordance. Offering it promises an operation the
        // server will refuse, discovered only after typing a row.
        await expect(createControls(page).addRow).toHaveCount(0)
      })

      {
        await test.step('APP-PAGES-DATATABLE-TOOLBAR-CREATE-REGRESSION-2: the render-time create gate honours a group: grant', async () => {
          await startServerWithSchema(
            {
              name: 'datatable-group-create',
              auth: { strategies: [{ type: 'emailAndPassword' }], groups: [{ name: 'ops' }] },
              tables: [
                {
                  name: 'contacts',
                  permissions: {
                    read: ['admin', 'member'],
                    create: ['admin', 'group:ops'],
                    update: ['admin'],
                    delete: ['admin'],
                  },
                  fields: [
                    { name: 'email', type: 'single-line-text' },
                    { name: 'name', type: 'single-line-text' },
                  ],
                },
              ],
              pages: [
                {
                  name: 'contacts',
                  path: '/contacts',
                  meta: { lang: 'fr-FR', title: 'Contacts', description: 'Contacts' },
                  components: [
                    {
                      type: 'table',
                      dataSource: { table: 'contacts' },
                      columns: [{ field: 'email' }, { field: 'name' }],
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await executeQuery(
            "INSERT INTO contacts (email, name) VALUES ('seed@example.com', 'Seed')"
          )
          await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'Admin123!' })
          const { user } = await createAuthenticatedUser({
            email: 'ops@example.com',
            password: 'Pass123!',
            name: 'Ops',
          })
          await signIn({ email: 'admin@example.com', password: 'Admin123!' })
          // The grant is ASSERTED, not assumed — same reason as the @spec above.
          const listTeams = await request.get('/api/auth/organization/list-teams')
          expect(listTeams.status()).toBe(200)
          const teams = await listTeams.json()
          const teamId = teams.teams.find((t: { name: string }) => t.name === 'ops')?.id
          expect(teamId).toBeDefined()
          const addMember = await request.post('/api/auth/organization/add-team-member', {
            data: { teamId, userId: user.id },
          })
          expect(addMember.ok()).toBe(true)
          await signIn({ email: 'ops@example.com', password: 'Pass123!' })

          // Shared positive control: the grant really does permit this member to
          // create, proven through the group-AWARE records create gate.
          const apiCreate = await request.post('/api/tables/contacts/records', {
            data: { fields: { email: 'via-api@example.com', name: 'Via API' } },
          })
          expect(apiCreate.status()).toBe(201)
        })

        await test.step('APP-PAGES-DATATABLE-067: a group: create grant offers the add-row line', async () => {
          await page.goto('/contacts')
          await waitForIslandReady(page, '[data-island="table"]')
          await expect(createControls(page).addRow).toHaveCount(1)
        })
      }

      {
        await test.step('APP-PAGES-DATATABLE-TOOLBAR-CREATE-REGRESSION-3: with no auth configured the create gate stays fail-open', async () => {
          // GIVEN: no `auth` key whatsoever. No roles exist, so there is no
          // permission question for the resolver to answer.
          await startServerWithSchema(
            {
              name: 'datatable-no-auth',
              tables: [
                {
                  name: 'contacts',
                  fields: [{ name: 'name', type: 'single-line-text' }],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
              ],
              pages: [
                {
                  name: 'contacts',
                  path: '/contacts',
                  meta: { lang: 'fr-FR', title: 'Contacts', description: 'Contacts' },
                  components: [
                    {
                      type: 'table',
                      dataSource: { table: 'contacts' },
                      columns: [{ field: 'name' }],
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await executeQuery("INSERT INTO contacts (name) VALUES ('Rosa Delgado')")
        })

        await test.step('APP-PAGES-DATATABLE-069: an app with NO auth configured still offers the add-row line — the full-access default survives', async () => {
          await page.goto('/contacts')
          await waitForIslandReady(page, '[data-island="table"]')

          // POSITIVE CONTROL: the grid rendered and read really works, so the
          // presence asserted below is about the create gate, not a lucky load.
          await expect(page.getByRole('table')).toContainText('Rosa Delgado')

          // THEN: the create affordance IS offered. The resolver distinguishes "not permitted" from
          // "no permission model at all": withholding the line whenever `canCreate` is absent would
          // strip it from every no-auth app and template.
          await expect(createControls(page).addRow).toHaveCount(1)
        })
      }

      {
        const { controls } =
          await test.step('APP-PAGES-DATATABLE-VISITOR-CREATE-REGRESSION: a visitor who cannot create is shown nothing to create with, and one who can is shown all of it', async () => {
            await startServerWithSchema(publicBlogApp, { freshDatabase: true })
            await executeQuery(BLOG_SEED)
            const controls = createControls(page)

            return { controls }
          })

        await test.step('APP-PAGES-DATATABLE-087: an anonymous visitor on a public grid that only editors may create in is shown no add-row line and no Import button, and a create is refused', async () => {
          await page.goto('/')
          await waitForIslandReady(page, '[data-island="table"]')
          await expect(page.getByRole('table')).toContainText('Why we self-host our analytics')
          await expect(controls.importRows).toHaveCount(0)
          await expect(controls.addRow).toHaveCount(0)
          const refused = await page.request.post('/api/tables/posts/records', {
            data: { title: 'Unsolicited post', status: 'published' },
          })
          expect(refused.status()).toBe(401)
        })

        await test.step('APP-PAGES-DATATABLE-091: the HTML an anonymous visitor receives states that the grid may not create, and carries neither the add-row line nor the Import button', async () => {
          const html = await (await page.request.get('/')).text()
          expect(html).toContain('data-island="table"')
          expect(html).not.toContain('data-add-row')
          expect(html).not.toContain('Import CSV')
          const canCreate = await page.evaluate((markup) => {
            const doc = new DOMParser().parseFromString(markup, 'text/html')
            const island = doc.querySelector('[data-island="table"]')
            return (
              JSON.parse(island?.getAttribute('data-island-props') ?? '{}') as Record<
                string,
                unknown
              >
            )['canCreate']
          }, html)
          expect(canCreate).toBe(false)
        })

        await test.step('APP-PAGES-DATATABLE-088: a signed-in member without the create grant is shown no add-row line and no Import button, and a create is refused', async () => {
          await createAuthenticatedMember({
            email: 'reader@fieldnotes.example',
            password: 'ReaderPass123!',
            name: 'Camille Reader',
          })
          await page.goto('/archive')
          await waitForIslandReady(page, '[data-island="table"]')
          await expect(page.getByRole('table')).toContainText('Notes from the spring meetup')
          await expect(controls.importRows).toHaveCount(0)
          await expect(controls.addRow).toHaveCount(0)
          const refused = await page.request.post('/api/tables/posts/records', {
            data: { title: 'Member draft', status: 'draft' },
          })
          expect(refused.status()).toBe(404)
        })

        await test.step('APP-PAGES-DATATABLE-090: a table whose create grant is all offers the add-row line and the Import button to a signed-in member, and the create succeeds', async () => {
          await page.goto('/guestbook')
          await waitForIslandReady(page, '[data-island="table"]')
          await expect(page.getByRole('table')).toContainText('Lovely write-up on analytics')
          await expect(controls.importRows).toHaveCount(1)
          await expect(controls.addRow).toHaveCount(1)
          const created = await page.request.post('/api/tables/guestbook/records', {
            data: { visitor: 'Camille', message: 'Signed from the grid' },
          })
          expect(created.status()).toBe(201)
        })

        await test.step('APP-PAGES-DATATABLE-089: an admin on the same public grid is offered the add-row line and the Import button, and the create succeeds', async () => {
          await signOut()
          await createAuthenticatedAdmin({
            email: 'admin@fieldnotes.example',
            password: 'AdminPass123!',
            name: 'Noor Admin',
          })
          await page.goto('/')
          await waitForIslandReady(page, '[data-island="table"]')
          await expect(page.getByRole('table')).toContainText('Why we self-host our analytics')
          await expect(controls.importRows).toHaveCount(1)
          await expect(controls.addRow).toHaveCount(1)
          const created = await page.request.post('/api/tables/posts/records', {
            data: { title: 'Release notes for the autumn', status: 'draft' },
          })
          expect(created.status()).toBe(201)
        })
      }

      {
        await test.step('APP-PAGES-DATATABLE-READ-ONLY-REGRESSION: an admin reads a grid declared readOnly without a create or edit control', async () => {
          await startServerWithSchema(readOnlyArchiveApp, { freshDatabase: true })
          for (const statement of BLOG_SEED) await executeQuery(statement)
          await createAuthenticatedAdmin({
            email: 'admin@fieldnotes.example',
            password: 'AdminPass123!',
            name: 'Noor Admin',
          })
        })

        await test.step('APP-PAGES-DATATABLE-100: no create or edit control, and a composed search box still narrows the grid', async () => {
          await page.goto('/archive')
          await waitForIslandReady(page, '[data-island="table"]')
          await expect(createControls(page).addRow).toHaveCount(0)
          await expect(page.getByRole('grid')).toHaveCount(0)
          await page.getByRole('searchbox', { name: 'Search posts' }).fill('spring')
          await expect(page.getByText('Why we self-host our analytics')).toHaveCount(0)
        })
      }
    }
  )
})

/**
 * The blog, its archive grid declared `readOnly`, with a search box composed
 * above it publishing the reader's query on the grid's channel.
 */
const readOnlyArchiveApp = {
  ...publicBlogApp,
  pages: publicBlogApp.pages.map((entry) =>
    entry.name === 'archive'
      ? {
          ...entry,
          components: [
            {
              type: 'search-input',
              placeholder: 'Search posts',
              publishes: { bindTo: 'archive', param: 'q' },
            },
            {
              type: 'table',
              props: { 'aria-label': 'Archive' },
              dataSource: { table: 'posts', bindTo: 'archive', sharedFilter: {} },
              readOnly: true,
              columns: [
                { field: 'title', label: 'Title' },
                { field: 'status', label: 'Status' },
              ],
            },
          ],
        }
      : entry
  ),
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-TOOLBAR-CREATE: a read-only grid', () => {
  test(
    'APP-PAGES-DATATABLE-100: a grid declared readOnly offers an admin no add-row line and no editable cell, is still narrowed by a search box composed beside it, and leaves the records API unchanged',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the blog's admin, who may create and edit posts
      await startServerWithSchema(readOnlyArchiveApp)
      for (const statement of BLOG_SEED) await executeQuery(statement)
      await createAuthenticatedAdmin({
        email: 'admin@fieldnotes.example',
        password: 'AdminPass123!',
        name: 'Noor Admin',
      })

      // AND (control): the home grid, not declared readOnly, offers her its add-row line
      await page.goto('/')
      await waitForIslandReady(page, '[data-island="table"]')
      await expect(createControls(page).addRow).toHaveCount(1)

      // WHEN: she opens the archive, whose grid is declared readOnly
      await page.goto('/archive')
      await waitForIslandReady(page, '[data-island="table"]')

      // THEN: she reads the posts
      await expect(page.getByText('Why we self-host our analytics')).toBeVisible()

      // AND: the grid offers no row to create and no cell to edit
      await expect(createControls(page).addRow).toHaveCount(0)
      await expect(page.getByRole('grid')).toHaveCount(0)
      await expect(page.getByRole('table', { name: 'Archive' })).toBeVisible()

      // WHEN: she searches from the box composed above the grid
      await page.getByRole('searchbox', { name: 'Search posts' }).fill('spring')

      // THEN: readOnly hid nothing composed beside the grid — the box still
      // narrows it to the matching post
      await expect(page.getByText('Notes from the spring meetup')).toBeVisible()
      await expect(page.getByText('Why we self-host our analytics')).toHaveCount(0)

      // AND: the records API still takes a record from her — the grid is a reading, not a grant
      const created = await page.request.post('/api/tables/posts/records', {
        data: { title: 'Release notes for the autumn', status: 'draft' },
      })
      expect(created.status()).toBe(201)
    }
  )
})
