/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for `page.redirectToFirst` — answer a bare collection path with its
 * first object.
 *
 * Source: src/domain/models/app/pages/page.ts
 * Source: src/domain/models/app/pages/page-binding-validation.ts
 *
 * A collection path with one obvious "open this" destination per object has
 * nothing useful to show at the bare path: the navigation already lists the
 * objects, so a picker there is a second copy of it. `redirectToFirst` answers
 * that path with a **302 to the first resolved row** instead, filling
 * `hrefTemplate`'s `{field}` placeholders from it.
 *
 * The interesting case is the EMPTY one. A redirect with no row to point at
 * could 302 to a broken path or loop; instead the page renders, so its own empty
 * state is what the operator sees. That is the behaviour this file pins hardest,
 * because it is the one a naive implementation gets wrong.
 */

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Redirect Admin' }

const redirectApp = {
  name: 'redirect-to-first-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [{ name: 'products', fields: [{ name: 'name', type: 'single-line-text' }] }],
  pages: [
    {
      id: 'products-index',
      name: 'products-index',
      path: '/products',
      meta: { lang: 'en-US', title: 'Products', description: 'All products' },
      redirectToFirst: { hrefTemplate: '/products/{name}' },
      components: [
        {
          type: 'list',
          props: { id: 'product-list' },
          dataSource: {
            system: { endpoint: '/api/tables/products/records', rowsKey: 'records' },
          },
          listDisplay: {
            itemTemplate: { title: '$record.name' },
            emptyMessage: 'No products yet',
          },
        },
      ],
    },
    {
      id: 'product-detail',
      name: 'product-detail',
      path: '/products/:name',
      meta: { lang: 'en-US', title: 'Product', description: 'One product' },
      components: [{ type: 'text', props: { id: 'detail' }, content: 'Product detail' }],
    },
  ],
} as const

test.describe('US-PAGES-NAVIGATION-REDIRECT-TO-FIRST: First-Object Redirect', () => {
  test(
    'APP-PAGES-FIRST-OBJECT-REDIRECT-001: a bare collection path answers 302 to its first row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: two products, the first being "anvil"
      await startServerWithSchema(redirectApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await executeQuery([
        "INSERT INTO products (name) VALUES ('anvil')",
        "INSERT INTO products (name) VALUES ('bolt')",
      ])

      // WHEN: the bare collection path is requested without following redirects
      const response = await page.request.get('/products', { maxRedirects: 0 })

      // THEN: it answers a 302 whose Location is the first row through hrefTemplate
      expect(response.status()).toBe(302)
      expect(response.headers()['location']).toBe('/products/anvil')
    }
  )

  test(
    'APP-PAGES-FIRST-OBJECT-REDIRECT-002: following the bare path lands on the first object',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: a seeded collection
      await startServerWithSchema(redirectApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await executeQuery(["INSERT INTO products (name) VALUES ('anvil')"])

      // WHEN: a browser navigates to the bare path
      await page.goto('/products')

      // THEN: it ends up on the detail route, not on the index
      await expect(page).toHaveURL(/\/products\/anvil$/)
      await expect(page.locator('#detail')).toBeVisible()
    }
  )

  test(
    // NOTE ON THIS TEST'S GREEN: it is the only one here that would pass if `redirectToFirst` were
    // inert, because "renders the page" is also what a page with no redirect at all does. Read it
    // as the CONTROL that pins the empty case — never as evidence the redirect works.
    // -001 and -002 are the discriminating pair.
    'APP-PAGES-FIRST-OBJECT-REDIRECT-003: an empty collection renders the page and its empty state instead of redirecting',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the same page with NO rows behind it
      await startServerWithSchema(redirectApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the bare collection path is requested
      const response = await page.request.get('/products', { maxRedirects: 0 })

      // THEN: it answers 200 — no row means no target, and a dead redirect is worse
      expect(response.status()).toBe(200)

      // AND: the page shows the empty state its author wrote
      await page.goto('/products')
      await expect(page).toHaveURL(/\/products$/)
      await expect(page.locator('#product-list')).toContainText('No products yet')
    }
  )

  test(
    'APP-PAGES-FIRST-OBJECT-REDIRECT-REGRESSION: a collection page redirects to its first object and renders when empty',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery, createAuthenticatedMember }) => {
      await startServerWithSchema(redirectApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      await test.step('APP-PAGES-FIRST-OBJECT-REDIRECT-003: an empty collection renders instead of redirecting', async () => {
        const response = await page.request.get('/products', { maxRedirects: 0 })
        expect(response.status()).toBe(200)
        await page.goto('/products')
        await expect(page.locator('#product-list')).toContainText('No products yet')
      })

      await test.step('APP-PAGES-FIRST-OBJECT-REDIRECT-001: a seeded collection answers 302 to its first row', async () => {
        await executeQuery([
          "INSERT INTO products (name) VALUES ('anvil')",
          "INSERT INTO products (name) VALUES ('bolt')",
        ])
        const response = await page.request.get('/products', { maxRedirects: 0 })
        expect(response.status()).toBe(302)
        expect(response.headers()['location']).toBe('/products/anvil')
      })

      await test.step('APP-PAGES-FIRST-OBJECT-REDIRECT-002: following it lands on the first object', async () => {
        await page.goto('/products')
        await expect(page).toHaveURL(/\/products\/anvil$/)
        await expect(page.locator('#detail')).toBeVisible()
      })

      {
        await test.step('APP-PAGES-FIRST-OBJECT-REDIRECT-REGRESSION-2: the redirect lands only on a row its visitor may read', async () => {
          await startServerWithSchema(scopedRedirectApp, { freshDatabase: true })
          const { user: maya } = await createAuthenticatedMember({
            email: 'maya.okafor@example.com',
            password: 'ManagerPass123!',
            name: 'Maya Okafor',
          })
          await executeQuery([
            "INSERT INTO employees (name, slug, manager_id) VALUES ('Riley Chen', 'riley-chen', 'another-manager')",
            `INSERT INTO employees (name, slug, manager_id) VALUES ('Jordan Pike', 'jordan-pike', '${maya.id}')`,
            "INSERT INTO cases (title, slug) VALUES ('Dismissal hearing', 'dismissal-hearing-pike')",
          ])
        })

        await test.step('APP-PAGES-FIRST-OBJECT-REDIRECT-004: the redirect skips a row the row-level rule hides from the visitor', async () => {
          const response = await page.request.get('/team', { maxRedirects: 0 })
          expect(response.status()).toBe(302)
          expect(response.headers()['location']).toBe('/team/jordan-pike')
        })

        await test.step('APP-PAGES-FIRST-OBJECT-REDIRECT-005: a table she may not read offers no first object, and the page renders', async () => {
          const response = await page.request.get('/cases', { maxRedirects: 0 })
          expect(response.status()).toBe(200)
          const html = await response.text()
          expect(html).toContain('No open case')
          expect(html).not.toContain('dismissal-hearing-pike')
        })
      }
    }
  )

  // ── The first object a visitor may read ──────────────────────────────────
  //
  // The redirect names a row in its Location header, so the row it picks is
  // disclosed to whoever asks — whether or not the page would ever show it to
  // them. It must pick the first row the records API would list the visitor:
  // a row the table's row-level rule hides from her is skipped, a table she may
  // not read offers no row at all, and with no row left the page renders.
  //
  // DEC-256 point 64.

  test(
    'APP-PAGES-FIRST-OBJECT-REDIRECT-004: the redirect skips a row the row-level rule hides from the visitor',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: Maya, a manager, signed in; Riley reports to another manager and
      // is the table's first row, Jordan reports to Maya
      await startServerWithSchema(scopedRedirectApp)
      const { user: maya } = await createAuthenticatedMember({
        email: 'maya.okafor@example.com',
        password: 'ManagerPass123!',
        name: 'Maya Okafor',
      })
      await executeQuery([
        "INSERT INTO employees (name, slug, manager_id) VALUES ('Riley Chen', 'riley-chen', 'another-manager')",
        `INSERT INTO employees (name, slug, manager_id) VALUES ('Jordan Pike', 'jordan-pike', '${maya.id}')`,
      ])

      // AND: the records API lists her Jordan alone
      const records = (await (await page.request.get('/api/tables/employees/records')).json()) as {
        readonly records: ReadonlyArray<{ readonly fields: { readonly slug: string } }>
      }
      expect(records.records.map((r) => r.fields.slug)).toEqual(['jordan-pike'])

      // WHEN: she opens the bare team path
      const response = await page.request.get('/team', { maxRedirects: 0 })

      // THEN: it answers 302 to Jordan, the first row she may read — never Riley
      expect(response.status()).toBe(302)
      expect(response.headers()['location']).toBe('/team/jordan-pike')
    }
  )

  test(
    'APP-PAGES-FIRST-OBJECT-REDIRECT-005: a table the visitor may not read offers no first object, and the page renders',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: a disciplinary case on a table only an admin may read, and Omar,
      // a member, signed in
      await startServerWithSchema(scopedRedirectApp)
      await executeQuery([
        "INSERT INTO cases (title, slug) VALUES ('Dismissal hearing', 'dismissal-hearing-pike')",
      ])
      await createAuthenticatedMember({ email: 'omar@example.com', password: 'MemberPass123!' })

      // AND: the records API refuses him the table
      expect((await page.request.get('/api/tables/cases/records')).status()).toBe(404)

      // WHEN: he opens the bare cases path
      const response = await page.request.get('/cases', { maxRedirects: 0 })

      // THEN: the page renders its own empty state, naming no case
      expect(response.status()).toBe(200)
      expect(response.headers()['location']).toBeUndefined()
      const html = await response.text()
      expect(html).toContain('No open case')
      expect(html).not.toContain('dismissal-hearing-pike')

      // AND (control): an admin, who may read the case, is redirected to it
      await createAuthenticatedAdmin({ email: 'hr.admin@example.com', password: 'AdminPass123!' })
      const admin = await page.request.get('/cases', { maxRedirects: 0 })
      expect(admin.status()).toBe(302)
      expect(admin.headers()['location']).toBe('/cases/dismissal-hearing-pike')
    }
  )
})

/**
 * Two collections redirecting to their first object
 * (APP-PAGES-FIRST-OBJECT-REDIRECT-004, -005): a team every manager reads,
 * each seeing only the people who report to her, and a case register only an
 * admin may read. Both are bound by a page-level `dataSource` in `list` mode.
 */
const scopedRedirectApp = {
  name: 'scoped-redirect-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'employees',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'slug', type: 'single-line-text' },
        { name: 'manager_id', type: 'single-line-text' },
      ],
      permissions: { read: ['admin', 'member'] },
      rowLevelPermissions: {
        read: { when: { field: 'manager_id', operator: 'eq', value: '$currentUser.id' } },
      },
    },
    {
      name: 'cases',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'slug', type: 'single-line-text' },
      ],
      permissions: { read: ['admin'] },
    },
  ],
  pages: [
    {
      name: 'team',
      path: '/team',
      meta: { lang: 'en-US', title: 'Team', description: 'Your team' },
      dataSource: { table: 'employees', mode: 'list' },
      redirectToFirst: { hrefTemplate: '/team/{slug}' },
      components: [{ type: 'text', content: 'Nobody reports to you yet' }],
    },
    {
      name: 'team-member',
      path: '/team/:slug',
      meta: { lang: 'en-US', title: 'Team member', description: 'One person' },
      components: [{ type: 'text', content: 'Team member' }],
    },
    {
      name: 'cases',
      path: '/cases',
      meta: { lang: 'en-US', title: 'Cases', description: 'Open cases' },
      dataSource: { table: 'cases', mode: 'list' },
      redirectToFirst: { hrefTemplate: '/cases/{slug}' },
      components: [{ type: 'text', content: 'No open case' }],
    },
    {
      name: 'case',
      path: '/cases/:slug',
      meta: { lang: 'en-US', title: 'Case', description: 'One case' },
      components: [{ type: 'text', content: 'Case' }],
    },
  ],
} as const
