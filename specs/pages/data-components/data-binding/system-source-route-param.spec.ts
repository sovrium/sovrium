/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, emptyAppTables } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for ROUTE-PARAMETER binding on a system rows source.
 *
 * Source: src/domain/models/app/pages/components/system-source.ts
 * Source: src/domain/models/app/pages/components/data-source.ts
 * Source: src/domain/models/app/pages/route-param-ref.ts
 * Source: src/domain/models/app/pages/page-binding-validation.ts
 *
 * A system rows source names a read endpoint. With a static endpoint alone, a page listing "the
 * rows of whatever the URL names" could not be expressed in config.
 *
 * Two bindings express it, and this file locks both:
 *
 *  1. `dataSource.system.param` substitutes the matched route segment into the
 *     endpoint's `:placeholder`, so ONE page definition reads a different
 *     collection per URL.
 *  2. `dataSource.filter[].value: '$param.<name>'` substitutes it into a filter
 *     instead, so ONE page definition scopes a DB-table binding per URL. It sits
 *     beside the `$currentUser.*` reference already in that position and
 *     resolves the same way — server-side, per request.
 *
 * Both names must be declared by the page's own `path`; a name with no matching
 * `:segment` is a decode error rather than a request to a literal `:group`.
 */

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Route Param Admin' }

/**
 * Two declared collections and ONE page that lists whichever the URL names. The
 * endpoint carries `:group`; `param: 'group'` says the matched segment fills it.
 */
const routeParamApp = {
  name: 'system-source-route-param-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  // Explicit table ids, because the REGRESSION below boots a SECOND app against
  // the SAME database. Table identity is the declared `id`, and an omitted one
  // is assigned by POSITION — so `filterParamApp`'s first table would be read as
  // a RENAME of `alpha`, dropping its `name` column and failing the boot on a
  // destructive-operation guard that has nothing to do with route params.
  tables: [
    { id: 1, name: 'alpha', fields: [{ name: 'name', type: 'single-line-text' }] },
    { id: 2, name: 'beta', fields: [{ name: 'name', type: 'single-line-text' }] },
  ],
  pages: [
    {
      id: 'browse',
      name: 'browse',
      path: '/items/:group',
      meta: { lang: 'en-US', title: 'Browse', description: 'Rows of the named collection' },
      components: [
        {
          type: 'list',
          props: { id: 'group-rows' },
          dataSource: {
            system: {
              endpoint: '/api/tables/:group/records',
              param: 'group',
              rowsKey: 'records',
            },
          },
          listDisplay: {
            itemTemplate: { title: '$record.name' },
            emptyMessage: 'No rows',
          },
        },
      ],
    },
  ],
} as const

/**
 * The FILTER half: a DB-table binding scoped by the route segment. Server
 * rendered, so it needs no session — which also keeps this case independent of
 * the endpoint-substitution one above.
 */
const filterParamApp = {
  name: 'filter-route-param-app',
  tables: [
    {
      // Distinct from `routeParamApp`'s ids — see the note there.
      id: 3,
      name: 'tasks',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'owner', type: 'single-line-text' },
      ],
      permissions: { read: 'all' },
    },
  ],
  pages: [
    {
      id: 'team',
      name: 'team',
      path: '/team/:owner',
      meta: { lang: 'en-US', title: 'Team', description: "One member's tasks" },
      components: [
        {
          type: 'list',
          props: { id: 'owner-tasks' },
          dataSource: {
            table: 'tasks',
            filter: [{ field: 'owner', operator: 'eq', value: '$param.owner' }],
          },
          children: [{ type: 'text', content: '$record.title' }],
        },
      ],
    },
  ],
} as const

const seedCollections = async (executeQuery: ExecuteQueryFn) =>
  executeQuery([
    "INSERT INTO alpha (name) VALUES ('Alpha One')",
    "INSERT INTO alpha (name) VALUES ('Alpha Two')",
    "INSERT INTO beta (name) VALUES ('Beta One')",
  ])

test.describe('US-PAGES-DATA-COMPONENTS-DATA-BINDING-SYSTEM-ROUTE-PARAM: system source route param', () => {
  test(
    'APP-PAGES-SYSTEM-ROUTE-PARAM-001: the matched route segment reaches the endpoint, which is never requested with a literal :placeholder',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: one page whose system source endpoint carries `:group`
      await startServerWithSchema(routeParamApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedCollections(executeQuery)

      const requested: string[] = []
      page.on('request', (request) => {
        if (request.url().includes('/api/tables/')) requested.push(request.url())
      })

      // WHEN: the page is loaded at /items/alpha
      await page.goto('/items/alpha')
      await expect(page.locator('#group-rows')).toBeVisible()

      // THEN: the substituted path was requested, and the raw placeholder never was
      await expect
        .poll(() => requested.some((url) => url.includes('/api/tables/alpha/records')))
        .toBe(true)
      expect(requested.filter((url) => url.includes(':group'))).toEqual([])
    }
  )

  test(
    'APP-PAGES-SYSTEM-ROUTE-PARAM-002: one page definition lists a different collection per URL',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: two seeded collections behind the same page definition
      await startServerWithSchema(routeParamApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedCollections(executeQuery)

      // WHEN: the page is loaded at /items/alpha
      await page.goto('/items/alpha')

      // THEN: it shows the alpha rows and none of beta's
      await expect(page.locator('#group-rows')).toContainText('Alpha One')
      await expect(page.locator('#group-rows')).toContainText('Alpha Two')
      await expect(page.locator('#group-rows')).not.toContainText('Beta One')

      // WHEN: the SAME page definition is loaded at /items/beta
      await page.goto('/items/beta')

      // THEN: it shows beta's row and none of alpha's — the binding, not the page, changed
      await expect(page.locator('#group-rows')).toContainText('Beta One')
      await expect(page.locator('#group-rows')).not.toContainText('Alpha One')
    }
  )

  test(
    'APP-PAGES-SYSTEM-ROUTE-PARAM-003: a $param filter reference scopes a DB-table binding per URL',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: tasks owned by two people, and one page filtered on :owner
      await startServerWithSchema(filterParamApp)
      await executeQuery([
        "INSERT INTO tasks (title, owner) VALUES ('Draft the brief', 'alice')",
        "INSERT INTO tasks (title, owner) VALUES ('Review the brief', 'alice')",
        "INSERT INTO tasks (title, owner) VALUES ('Ship the release', 'bob')",
      ])

      // WHEN: the page is loaded for alice
      await page.goto('/team/alice')

      // THEN: only alice's tasks render
      await expect(page.locator('#owner-tasks')).toContainText('Draft the brief')
      await expect(page.locator('#owner-tasks')).toContainText('Review the brief')
      await expect(page.locator('#owner-tasks')).not.toContainText('Ship the release')

      // WHEN: the same page is loaded for bob
      await page.goto('/team/bob')

      // THEN: only bob's task renders
      await expect(page.locator('#owner-tasks')).toContainText('Ship the release')
      await expect(page.locator('#owner-tasks')).not.toContainText('Draft the brief')
    }
  )

  test(
    'APP-PAGES-SYSTEM-ROUTE-PARAM-004: a param the page path does not declare is refused at boot, naming the param and the path',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a system source binding a param the path never declares
      const boot = startServerWithSchema({
        name: 'undeclared-route-param-app',
        tables: [
          {
            name: 'alpha',
            fields: [{ name: 'name', type: 'single-line-text' }],
            permissions: { read: 'all' },
          },
        ],
        pages: [
          {
            id: 'browse',
            name: 'browse',
            path: '/items/:group',
            meta: { lang: 'en-US', title: 'Browse', description: 'Rows' },
            components: [
              {
                type: 'list',
                props: { id: 'group-rows' },
                dataSource: {
                  system: { endpoint: '/api/tables/:groups/records', param: 'groups' },
                },
                listDisplay: { itemTemplate: { title: '$record.name' } },
              },
            ],
          },
        ],
      })

      // THEN: the app refuses to start, and says which name and which path disagree
      await expect(boot).rejects.toThrow(/groups/)
      await expect(boot).rejects.toThrow(/\/items\/:group/)
    }
  )

  test(
    'APP-PAGES-SYSTEM-ROUTE-PARAM-REGRESSION: a route-parameter-bound page reads a different collection per URL and refuses an undeclared param',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      await startServerWithSchema(routeParamApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedCollections(executeQuery)

      const requested: string[] = []
      page.on('request', (request) => {
        if (request.url().includes('/api/tables/')) requested.push(request.url())
      })

      await test.step('APP-PAGES-SYSTEM-ROUTE-PARAM-001: the substituted path is requested, never the placeholder', async () => {
        await page.goto('/items/alpha')
        await expect(page.locator('#group-rows')).toBeVisible()
        await expect
          .poll(() => requested.some((url) => url.includes('/api/tables/alpha/records')))
          .toBe(true)
        expect(requested.filter((url) => url.includes(':group'))).toEqual([])
      })

      await test.step('APP-PAGES-SYSTEM-ROUTE-PARAM-002: the same page lists a different collection per URL', async () => {
        await expect(page.locator('#group-rows')).toContainText('Alpha One')
        await page.goto('/items/beta')
        await expect(page.locator('#group-rows')).toContainText('Beta One')
        await expect(page.locator('#group-rows')).not.toContainText('Alpha One')
      })

      await test.step('APP-PAGES-SYSTEM-ROUTE-PARAM-003: a $param filter scopes a DB-table binding per URL', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema(filterParamApp)
        await executeQuery([
          "INSERT INTO tasks (title, owner) VALUES ('Draft the brief', 'alice')",
          "INSERT INTO tasks (title, owner) VALUES ('Ship the release', 'bob')",
        ])
        await page.goto('/team/alice')
        await expect(page.locator('#owner-tasks')).toContainText('Draft the brief')
        await expect(page.locator('#owner-tasks')).not.toContainText('Ship the release')
      })

      await test.step('APP-PAGES-SYSTEM-ROUTE-PARAM-004: an undeclared param is refused at boot', async () => {
        // Clear the previous app's rows so the refusal below is the param's, not a
        // refusal to drop a populated table this config no longer declares.
        await emptyAppTables(executeQuery)
        const boot = startServerWithSchema({
          name: 'undeclared-route-param-regression-app',
          tables: [
            {
              name: 'alpha',
              fields: [{ name: 'name', type: 'single-line-text' }],
              permissions: { read: 'all' },
            },
          ],
          pages: [
            {
              id: 'browse',
              name: 'browse',
              path: '/items/:group',
              meta: { lang: 'en-US', title: 'Browse', description: 'Rows' },
              components: [
                {
                  type: 'list',
                  props: { id: 'group-rows' },
                  dataSource: {
                    system: { endpoint: '/api/tables/:groups/records', param: 'groups' },
                  },
                  listDisplay: { itemTemplate: { title: '$record.name' } },
                },
              ],
            },
          ],
        })
        await expect(boot).rejects.toThrow(/groups/)
      })
    }
  )
})
