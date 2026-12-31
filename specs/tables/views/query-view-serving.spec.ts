/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for how a view written as a query is served.
 *
 * Source story: docs/user-stories/as-developer/tables/views.md
 *   -> US-TABLES-VIEWS-QUERY-SERVING
 *
 * A view has two modes: described by `filters`, `sorts` and `fields`, or
 * written as a SQL `query` (with or without `materialized`). A query is SQL the
 * operator wrote, and its output cannot carry the table's row rule or field
 * grants, so no road serves it as records: its records route, its definition,
 * the table's view list and `?view=` on the records list answer it exactly as a
 * view the table does not declare. The database still holds it, for the
 * operator's own SQL clients. The config refusals (a grant, a feed, a page
 * binding) live in `public-view-config.spec.ts` and `view-or-table-binding.spec.ts`.
 *
 * Every test here boots both engines in turn, SQLite then PostgreSQL, so the
 * file stays on the spawned server: one in-process worker binds one engine.
 */

/**
 * A sales ledger only an admin may read. `totals_by_status` is written as a
 * query (orders and revenue per status); `open_orders` is described by its
 * fields and a filter over the same table, the control that shows a view of
 * this table is served at all. The buyer notes appear in no view.
 */
const ledgerWithQueryViewApp = {
  name: 'sales-ledger',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'status', type: 'single-line-text' as const },
        { id: 3, name: 'amount', type: 'integer' as const },
        { id: 4, name: 'buyer_note', type: 'single-line-text' as const },
      ],
      permissions: {
        read: ['admin'] as readonly string[],
        create: ['admin'] as readonly string[],
      },
      views: [
        {
          id: 'totals_by_status',
          name: 'Totals by status',
          query:
            'SELECT status, COUNT(*) AS orders, SUM(amount) AS revenue FROM orders GROUP BY status',
        },
        {
          id: 'open_orders',
          name: 'Open orders',
          fields: ['title', 'status'],
          filters: { and: [{ field: 'status', operator: 'equals' as const, value: 'open' }] },
        },
      ],
    },
  ],
} as const

const LEDGER_ROWS = `
  INSERT INTO orders (id, title, status, amount, buyer_note) VALUES
  (100, 'Oak desk', 'open', 1200, 'Deliver to the back door'),
  (101, 'Brass lamp', 'open', 90, 'Gift wrap'),
  (102, 'Walnut chair', 'shipped', 300, 'Fragile')
`

/**
 * A shop's orders, readable by admins only, with a materialized view written
 * as a query (orders and revenue per status). `grant` is the only variable.
 */
const revenueMatviewApp = (grant?: { readonly read: readonly string[] }) => ({
  name: 'materialized-revenue',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const },
        { id: 2, name: 'status', type: 'single-line-text' as const },
        { id: 3, name: 'amount', type: 'integer' as const },
      ],
      permissions: { read: ['admin'] as readonly string[] },
      views: [
        {
          id: 'revenue_by_status',
          name: 'Revenue by status',
          query:
            'SELECT status, COUNT(*) AS orders, SUM(amount) AS revenue FROM orders GROUP BY status',
          materialized: true,
          ...(grant === undefined ? {} : { permissions: grant }),
        },
      ],
    },
  ],
})

type Engine = 'sqlite' | 'postgres'
const ENGINES: readonly Engine[] = ['sqlite', 'postgres']

/** A view id as the views API lists it. */
interface ListedView {
  readonly id: string
}

type Fixtures = Pick<
  ServerFixtures,
  'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedAdmin'
> & { readonly request: APIRequestContext }

/** API-TABLES-VIEW-RECORDS-024 on one engine, shared by the @spec and the regression. */
const expectQueryViewAnsweredAsUndeclared = async (
  {
    request,
    startServerWithSchema,
    executeQuery,
    createAuthenticatedAdmin,
    createAuthenticatedMember,
  }: Fixtures & Pick<ServerFixtures, 'createAuthenticatedMember'>,
  databaseEngine: Engine
) => {
  // GIVEN: the sales ledger, readable by admins only, with three orders
  await startServerWithSchema(ledgerWithQueryViewApp, { databaseEngine })
  await executeQuery(LEDGER_ROWS)

  // WHEN: a visitor with no session asks for the query view's rows
  const visitorMissing = await request.get('/api/tables/orders/views/no_such_view/records')
  const visitorRows = await request.get('/api/tables/orders/views/totals_by_status/records')
  // THEN: the same answer as for a view that is not declared
  expect(visitorRows.status(), databaseEngine).toBe(visitorMissing.status())
  expect(await visitorRows.json()).toEqual(await visitorMissing.json())

  // GIVEN: Ana, an admin, who reads the whole ledger
  await createAuthenticatedAdmin({ email: `ana-${databaseEngine}@ledger.example` })

  // POSITIVE CONTROL: the table and the view described by its fields both
  // serve her, so a 404 below is about the query view, not about her
  const table = await request.get('/api/tables/orders/records')
  expect(table.status(), databaseEngine).toBe(200)
  expect(await table.text()).toContain('Oak desk')
  const described = await request.get('/api/tables/orders/views/open_orders/records')
  expect(described.status(), databaseEngine).toBe(200)
  expect(await described.text()).toContain('Oak desk')
  const missingDefinition = await request.get('/api/tables/orders/views/no_such_view')
  const missingRows = await request.get('/api/tables/orders/views/no_such_view/records')
  expect(missingDefinition.status()).toBe(404)
  expect(missingRows.status()).toBe(404)

  // WHEN: she asks for the definition and the rows of the view written as a query
  const definition = await request.get('/api/tables/orders/views/totals_by_status')
  const rows = await request.get('/api/tables/orders/views/totals_by_status/records')

  // THEN: both answer exactly as a view that does not exist
  expect(definition.status(), databaseEngine).toBe(404)
  expect(await definition.json()).toEqual(await missingDefinition.json())
  expect(rows.status(), databaseEngine).toBe(404)
  expect(await rows.json()).toEqual(await missingRows.json())

  // AND: no row of the ledger was served in place of the query's
  const rowsText = await rows.text()
  expect(rowsText).not.toContain('Oak desk')
  expect(rowsText).not.toContain('Deliver to the back door')

  // AND: the view list names the described view and leaves the query view out
  const list = await request.get('/api/tables/orders/views')
  expect(list.status(), databaseEngine).toBe(200)
  expect(((await list.json()) as ListedView[]).map((view) => view.id)).toEqual(['open_orders'])

  // WHEN: Malo, a member the table refuses, asks for the same rows
  await createAuthenticatedMember({ email: `malo-${databaseEngine}@ledger.example` })
  const memberMissing = await request.get('/api/tables/orders/views/no_such_view/records')
  const memberRows = await request.get('/api/tables/orders/views/totals_by_status/records')

  // THEN: the same 404 as a view that does not exist, and no row
  expect(memberRows.status(), databaseEngine).toBe(404)
  expect(await memberRows.json()).toEqual(await memberMissing.json())
  expect(await memberRows.text()).not.toContain('Oak desk')
}

/** API-TABLES-VIEW-RECORDS-025 on one engine, shared by the @spec and the regression. */
const expectQueryViewRefusedOnRecordsList = async (
  { request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }: Fixtures,
  databaseEngine: Engine
) => {
  // GIVEN: the sales ledger with three orders, and Ana, an admin
  await startServerWithSchema(ledgerWithQueryViewApp, { databaseEngine })
  await executeQuery(LEDGER_ROWS)
  await createAuthenticatedAdmin({ email: `ana-list-${databaseEngine}@ledger.example` })

  // POSITIVE CONTROL: `?view=` naming the described view narrows the list to
  // the open orders, so the parameter is read on this route
  const described = await request.get('/api/tables/orders/records?view=open_orders')
  expect(described.status(), databaseEngine).toBe(200)
  const describedText = await described.text()
  expect(describedText).toContain('Oak desk')
  expect(describedText).not.toContain('Walnut chair')
  const missing = await request.get('/api/tables/orders/records?view=no_such_view')
  expect(missing.status(), databaseEngine).toBe(404)

  // WHEN: she asks the records list for the view written as a query
  const response = await request.get('/api/tables/orders/records?view=totals_by_status')

  // THEN: the same 404 as a view that does not exist, the message naming the
  // view asked for as it names any undeclared one
  expect(response.status(), databaseEngine).toBe(404)
  const missingBody = (await missing.json()) as { readonly message: string }
  expect(await response.json()).toEqual({
    ...missingBody,
    message: missingBody.message.replace('no_such_view', 'totals_by_status'),
  })

  // AND: the table's rows were not served in its place
  const text = await response.text()
  expect(text).not.toContain('Oak desk')
  expect(text).not.toContain('Walnut chair')
}

/** APP-TABLES-VIEWS-033 on one engine, shared by the @spec and the regression. */
const expectMaterializedQueryViewHeldButNotServed = async (
  { request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }: Fixtures,
  databaseEngine: Engine
) => {
  // GIVEN/WHEN: the materialized revenue view granted to members
  // THEN: the config is refused with the sentence naming the view and its table
  await expect(
    startServerWithSchema(revenueMatviewApp({ read: ['member'] }), { databaseEngine })
  ).rejects.toThrow(
    /View "revenue_by_status" of table "orders": a view written as a query is never served as records, so it takes no permissions and cannot be public\./
  )

  // GIVEN: the same view with no permissions block, which boots, and three orders
  await startServerWithSchema(revenueMatviewApp(), { databaseEngine })
  await executeQuery(
    `INSERT INTO orders (id, reference, status, amount) VALUES (100, 'ORD-100', 'open', 1200), (101, 'ORD-101', 'open', 90), (102, 'ORD-102', 'shipped', 300)`
  )

  // THEN: the database holds the view for the operator's own SQL clients
  // (SQLite has no materialized view, so it holds a plain one)
  const catalog = await executeQuery(
    databaseEngine === 'sqlite'
      ? `SELECT name FROM sqlite_master WHERE type = 'view' AND name = 'revenue_by_status'`
      : `SELECT matviewname AS name FROM pg_matviews WHERE matviewname = 'revenue_by_status'`
  )
  expect(catalog.rowCount, databaseEngine).toBe(1)

  // GIVEN: Ana, an admin, who reads every order (POSITIVE CONTROL)
  await createAuthenticatedAdmin({ email: `ana-mat-${databaseEngine}@shop.example` })
  const table = await request.get('/api/tables/orders/records')
  expect(table.status(), databaseEngine).toBe(200)
  expect(await table.text()).toContain('ORD-100')
  const missing = await request.get('/api/tables/orders/views/no_such_view/records')
  expect(missing.status(), databaseEngine).toBe(404)

  // WHEN: she asks for the materialized view's rows
  const rows = await request.get('/api/tables/orders/views/revenue_by_status/records')

  // THEN: the same 404 as a view that does not exist, and no order in its place
  expect(rows.status(), databaseEngine).toBe(404)
  expect(await rows.json()).toEqual(await missing.json())
  expect(await rows.text()).not.toContain('ORD-100')
}

test.describe('US-TABLES-VIEWS-QUERY-SERVING: a view written as a query is not served as records', () => {
  test(
    'API-TABLES-VIEW-RECORDS-024: a view written as a query answers its records route, its definition and the view list as a view the table does not declare, for an admin, a member and a visitor, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      for (const databaseEngine of ENGINES) {
        // GIVEN: the sales ledger, readable by admins only
        // WHEN: a visitor, an admin and a member ask for the query view
        // THEN: each gets the answer of a view the table does not declare
        await expectQueryViewAnsweredAsUndeclared(
          {
            request,
            startServerWithSchema,
            executeQuery,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
          },
          databaseEngine
        )
      }
    }
  )

  test(
    'API-TABLES-VIEW-RECORDS-025: the records list asked for a view written as a query answers as for a view the table does not declare, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      for (const databaseEngine of ENGINES) {
        // GIVEN: the sales ledger and an admin
        // WHEN: she asks the records list for the query view with `?view=`
        // THEN: the 404 of an undeclared view, and no row of the table
        await expectQueryViewRefusedOnRecordsList(
          { request, startServerWithSchema, executeQuery, createAuthenticatedAdmin },
          databaseEngine
        )
      }
    }
  )

  test(
    'APP-TABLES-VIEWS-033: a materialized view written as a query takes no permissions and is not served as records, while the database still holds it, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      for (const databaseEngine of ENGINES) {
        // GIVEN: a materialized revenue view written as a query
        // WHEN: it declares a grant, then none, and an admin asks for its rows
        // THEN: the grant is refused, and the view is held but not served
        await expectMaterializedQueryViewHeldButNotServed(
          { request, startServerWithSchema, executeQuery, createAuthenticatedAdmin },
          databaseEngine
        )
      }
    }
  )

  test(
    'APP-TABLES-VIEWS-QUERY-SERVING-REGRESSION: an operator keeps a view written as a query for her own SQL clients and no records road serves it',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // Six boots: each step boots its app on a fresh database
      const fresh: ServerFixtures['startServerWithSchema'] = (schema, options) =>
        startServerWithSchema(schema, { ...options, freshDatabase: true })
      const fixtures = {
        request,
        startServerWithSchema: fresh,
        executeQuery,
        createAuthenticatedAdmin,
      }

      await test.step('API-TABLES-VIEW-RECORDS-024: the records route, the definition and the view list answer a query view as undeclared', async () => {
        await expectQueryViewAnsweredAsUndeclared(
          { ...fixtures, createAuthenticatedMember },
          'postgres'
        )
      })

      await test.step('API-TABLES-VIEW-RECORDS-025: the records list answers a query view as undeclared', async () => {
        await expectQueryViewRefusedOnRecordsList(fixtures, 'postgres')
      })

      await test.step('APP-TABLES-VIEWS-033: a materialized query view is held by the database but takes no grant and is not served', async () => {
        for (const databaseEngine of ENGINES) {
          await expectMaterializedQueryViewHeldButNotServed(fixtures, databaseEngine)
        }
      })
    }
  )
})
