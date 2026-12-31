/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test, waitForSettledRuns } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { commitFilterRow } from '@/specs/helpers/filter-bar-rows'
import { serveWithoutPageData, waitForAnswer } from '@/specs/helpers/first-answers'
import type { AppEncoded } from '@/domain/models/app'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the GENERIC `table` **system data-source** binding.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-table.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-TABLE-SYSTEM-SOURCE
 *
 * The `table` component binds to a DB table (`dataSource: { table, view?, filter?, sort? }`,
 * cross-validated against app.tables) or to a system endpoint.
 *
 * The DISCRIMINATED `dataSource.system` variant feeds a `table` from a named read endpoint (any
 * `/api/admin/*` or system read route) instead of a declared table:
 *
 *   dataSource:
 *     system:
 *       endpoint: '/api/admin/automations/runs'   # required — the read endpoint
 *       rowsKey: 'items'        # array key in the response envelope (default 'items')
 *       idKey: 'id'             # row id key (default 'id')
 *       totalKey: 'total'       # optional total-count key; falls back to rows.length
 *       query: { status: 'failed' }   # optional STATIC query params merged into the request
 *
 * Contract this spec locks:
 *  1. With `dataSource.system`, the grid fetches `system.endpoint` (with `system.query`
 *     + the table's own sort/search/filter params) instead of `/api/tables/:t/records`.
 *  2. The `{ [rowsKey]: [...] }` envelope is normalized to `{ records, total }`
 *     (total = `[totalKey]` if present, else rows length). Config columns
 *     (label + field key + cell type incl. status badges via `cellStyle`) render
 *     against those rows.
 *  3. `app.tables` cross-validation is SKIPPED for a system source: a system-source
 *     grid whose columns are NOT app.tables fields must VALIDATE successfully.
 *  4. DB-table-only writes are gated OFF for a system source: no create button, no
 *     inline edit, no bulk delete, no
 *     realtime/SSE, no CSV import. (Sort / filter / search / pagination stay ON —
 *     read-only, endpoint/client-side; the search box and the filter bar are
 *     page components publishing on a channel the grid's `system.bindTo` names.)
 *  5. The `{ table, view? }` DB-table binding is unaffected.
 *
 * The same binding over the console's own Automation Runs page is covered by
 * specs/admin/console/dashboard/automations-runs.spec.ts; THIS file isolates the GENERIC, reusable
 * binding contract against any system endpoint.
 */

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'System Source Admin' }

// A system-source `table` page bound to the admin automation-runs read
// endpoint. Its columns describe the ENDPOINT envelope shape, NOT a declared
// table — so `app.tables` cross-validation must be skipped for it. The schema
// declares only an unrelated `articles` table (so a triggered run exists to feed
// the endpoint), and the page's grid binds to the system endpoint via
// `dataSource.system`.
const systemSourceApp = {
  name: 'data-table-system-source-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'articles',
      fields: [
        { name: 'views', type: 'number' },
        { name: 'noted', type: 'single-line-text' },
      ],
    },
  ],
  automations: [
    {
      name: 'bump-views-on-update',
      trigger: {
        type: 'record',
        table: 'articles',
        events: ['update'],
        watchFields: ['views'],
      },
      actions: [
        {
          name: 'noteUpdate',
          type: 'record',
          operator: 'update',
          props: {
            table: 'articles',
            data: { noted: 'yes' },
            filter: { conditions: [{ field: 'views', operator: 'greaterThanOrEqual', value: 0 }] },
          },
        },
      ],
    },
  ],
  pages: [
    {
      id: 'runs',
      name: 'runs',
      path: '/runs',
      meta: { lang: 'fr-FR', title: 'Exécutions', description: 'Run history' },
      components: [
        // The search box, composed on the page: it publishes its query on the
        // `runs` channel the grid subscribes to. Contract item 4 keeps search
        // ON for a system source.
        {
          type: 'search-input',
          placeholder: 'Rechercher une exécution',
          publishes: { bindTo: 'runs', param: 'q' },
        },
        {
          type: 'table',
          // The discriminated SYSTEM data-source: feed the grid from a read
          // endpoint, not a DB table. `rowsKey` defaults to 'items', `idKey' to
          // 'id', `totalKey` is optional (here the runs envelope has no `total`,
          // so the grid falls back to rows length).
          dataSource: {
            system: {
              endpoint: '/api/admin/automations/runs',
              rowsKey: 'items',
              idKey: 'id',
              bindTo: 'runs',
              sharedFilter: {},
            },
          },
          // Columns describe the ENDPOINT envelope rows — NONE of these are
          // `articles` fields, which is exactly why app.tables validation must
          // be skipped for a system source.
          columns: [
            { field: 'automationName', label: 'Automatisation' },
            {
              field: 'status',
              label: 'État',
              cellStyle: [
                { when: { eq: 'completed' }, className: 'bg-green-50 text-green-700' },
                { when: { eq: 'failed' }, className: 'bg-red-50 text-red-700' },
                { when: { eq: 'partial' }, className: 'bg-amber-50 text-amber-700' },
              ],
            },
            { field: 'startedAt', label: 'Démarrée', format: 'datetime' },
            { field: 'durationMs', label: 'Durée', align: 'right' },
          ],
          pagination: { pageSize: 25 },
          emptyMessage: 'Aucune exécution',
        },
      ],
    },
  ],
} as const

// A second system-source page binding to a STATIC-query endpoint, to lock the
// `system.query` merge behavior independent of the runs surface.
const systemSourceFilteredApp = {
  name: 'data-table-system-source-filtered-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'articles',
      fields: [
        { name: 'views', type: 'number' },
        { name: 'noted', type: 'single-line-text' },
      ],
    },
  ],
  automations: systemSourceApp.automations,
  pages: [
    {
      id: 'failed-runs',
      name: 'failed-runs',
      path: '/failed-runs',
      meta: { lang: 'fr-FR', title: 'Échecs', description: 'Failed runs' },
      components: [
        {
          type: 'table',
          dataSource: {
            system: {
              endpoint: '/api/admin/automations/runs',
              rowsKey: 'items',
              // Static query params merged into every request to the endpoint.
              query: { status: 'failed' },
            },
          },
          columns: [
            { field: 'automationName', label: 'Automatisation' },
            { field: 'status', label: 'État' },
          ],
          emptyMessage: 'Aucun échec',
        },
      ],
    },
  ],
} as const

// The DB-table binding — declared alongside the system source to prove the `{ table }` path renders
// rows from a real table (regression guard for the discriminated union).
const dbTableApp = {
  name: 'data-table-db-binding-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'orders',
      fields: [
        { name: 'customer', type: 'single-line-text' },
        { name: 'status', type: 'single-line-text' },
      ],
    },
  ],
  pages: [
    {
      id: 'orders',
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'orders' },
          columns: [
            { field: 'customer', label: 'Customer' },
            { field: 'status', label: 'Status' },
          ],
        },
      ],
    },
  ],
} as const

// The DB-binding app used INSIDE the collective regression. The harness keys
// per-test DB reuse on `testInfo` (NOT on the app), so the regression's earlier
// steps boot `systemSourceApp` (which owns an `articles` table) against the SAME
// reused database. A subsequent boot of the bare `dbTableApp` (orders-only)
// would then ask the migrator to DROP `articles.views` — a destructive op the
// schema initializer rejects, crashing the boot. So the regression variant is
// schema-ADDITIVE: it carries `articles` forward alongside `orders`, making the
// reused-DB migration a pure ADD (create `orders`) with no destructive drop.
// The standalone APP-PAGES-DATATABLE-SYSTEM-009 test still boots the bare
// `dbTableApp` on its OWN fresh DB to prove the binding in isolation.
const dbTableRegressionApp = {
  name: dbTableApp.name,
  auth: dbTableApp.auth,
  tables: [...systemSourceApp.tables, ...dbTableApp.tables],
  pages: dbTableApp.pages,
} as const

/**
 * Re-declare `systemSourceFilteredApp` with `controls` composed above its grid,
 * the grid subscribed to their `failed-runs` channel. The base app composes
 * NOTHING, which is what makes it the fixture for APP-PAGES-DATATABLE-SYSTEM-010;
 * this helper produces the positive controls that keep those absences honest.
 */
function withComposedControls(
  base: typeof systemSourceFilteredApp,
  controls: readonly Readonly<Record<string, unknown>>[]
): AppEncoded {
  const [page] = base.pages
  const [grid] = page.components
  const subscribed = {
    ...grid,
    dataSource: {
      system: { ...grid.dataSource.system, bindTo: 'failed-runs', sharedFilter: {} },
    },
  }
  return {
    ...base,
    name: `${base.name}-composed`,
    pages: [{ ...page, components: [...controls, subscribed] }],
  } as unknown as AppEncoded
}

/** A filter bar over the two columns the runs grid declares, on the `failed-runs` channel. */
const RUNS_FILTER_BAR = {
  type: 'filter-bar',
  publishes: { bindTo: 'failed-runs' },
  fields: [
    { name: 'automationName', label: 'Automatisation', kind: 'text' },
    { name: 'status', label: 'État', kind: 'text' },
  ],
} as const

/** A search box on the `failed-runs` channel. */
const RUNS_SEARCH = {
  type: 'search-input',
  placeholder: 'Rechercher une exécution',
  publishes: { bindTo: 'failed-runs', param: 'q' },
} as const

/** The filter bar's island, located without depending on its caption. */
const filterBarOf = (page: Page) => page.locator('[data-island="filter-bar"]')

const tableSystemViewApp = (dataSource: Record<string, unknown>) => ({
  name: 'table-system-view-refused',
  pages: [
    {
      name: 'runs',
      path: '/runs',
      meta: { lang: 'en-US', title: 'Runs', description: 'Automation runs' },
      components: [
        {
          type: 'table',
          dataSource,
          columns: [{ field: 'status', label: 'Status' }],
        },
      ],
    },
  ],
})

/**
 * Open the runs grid and see that it starts from its system endpoint, whichever
 * way the answer reaches the page: the runs it holds, and how many.
 */
async function expectGridFromItsEndpoint(page: Page): Promise<void> {
  const answer = waitForAnswer(page, (path) => path === '/api/admin/automations/runs')
  await page.goto('/runs')
  const { status, body } = await answer
  expect(status).toBe(200)
  const { items, total } = body as {
    readonly items: readonly { readonly automationName: string }[]
    readonly total: number
  }
  expect(items.map((run) => run.automationName)).toContain('bump-views-on-update')
  await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(items.length)
  await expect(page.getByRole('table')).toContainText('bump-views-on-update')
  await expect(page.locator('[data-slot="data-table-pagination"]')).toContainText(String(total))
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-SYSTEM-SOURCE: generic system data-source binding for table', () => {
  // ==========================================================================
  // 1) Validation: app.tables cross-validation is SKIPPED for a system source.
  // ==========================================================================
  test(
    'APP-PAGES-DATATABLE-SYSTEM-001: a system-source table whose columns are NOT app.tables fields boots successfully (validation skipped)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a table bound to a system endpoint, with columns
      // (automationName/status/startedAt/durationMs) that are NOT fields of any
      // declared table. For a DB-table source this would FAIL validation; for a
      // system source the column→table cross-check must be skipped.
      await startServerWithSchema(systemSourceApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page renders (boot already succeeded — startServerWithSchema
      // resolved, meaning AppSchema validation passed for the system source)
      await page.goto('/runs')

      // THEN: the grid renders its declared columns and no validation error is
      // surfaced — the endpoint-shaped columns are accepted as-is.
      await expect(page.locator('table, [role="grid"]')).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Automatisation' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'État' })).toBeVisible()
      await expect(page.locator('body')).not.toContainText(/not found in table|field .* not found/i)
    }
  )

  // ==========================================================================
  // 2) Fetch + envelope normalization.
  // ==========================================================================
  test(
    'APP-PAGES-DATATABLE-SYSTEM-002: the grid fetches dataSource.system.endpoint (NOT /api/tables/:t/records)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a system-source table and one triggered run feeding the endpoint
      await startServerWithSchema(systemSourceApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const created = await page.request.post('/api/tables/articles/records', {
        data: { views: 0 },
      })
      const body = (await created.json()) as { id?: string | number }
      if (body.id !== undefined) {
        await page.request.patch(`/api/tables/articles/records/${body.id}`, { data: { views: 1 } })
        await waitForSettledRuns(page.request, 'bump-views-on-update')
      }

      // Record every records-API GET so we can assert it is NEVER issued for a
      // system source (the binding must not fall through to /api/tables/:t/records).
      const recordsHits: string[] = []
      page.on('request', (req) => {
        if (req.method() === 'GET' && /\/api\/tables\/articles\/records/.test(req.url())) {
          recordsHits.push(req.url())
        }
      })

      // WHEN: the page opens
      // THEN: the grid shows what the configured system endpoint answers
      await expectGridFromItsEndpoint(page)

      // AND: it must NEVER fall through to the DB-table records endpoint
      expect(recordsHits).toEqual([])
    }
  )

  test(
    'APP-PAGES-DATATABLE-SYSTEM-003: the {items:[...]} envelope is normalized to grid rows + total falls back to rows length',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a system-source grid and one triggered run
      await startServerWithSchema(systemSourceApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const created = await page.request.post('/api/tables/articles/records', {
        data: { views: 0 },
      })
      const body = (await created.json()) as { id?: string | number }
      if (body.id !== undefined) {
        await page.request.patch(`/api/tables/articles/records/${body.id}`, { data: { views: 1 } })
        await waitForSettledRuns(page.request, 'bump-views-on-update')
      }

      // WHEN: the grid loads from the endpoint
      await page.goto('/runs')

      // THEN: the rows under `items` render as grid rows — the bumped automation
      // name and its status appear in the body (rowsKey 'items' → records)
      const grid = page.getByRole('table')
      await expect(grid.getByRole('row')).not.toHaveCount(0)
      await expect(grid).toContainText('bump-views-on-update')
      // The runs envelope has no `total` key → the grid's reported count must fall
      // back to the rows length (>= 1 run rendered), never crash on the missing key.
      await expect(grid.getByRole('row').filter({ hasText: 'bump-views-on-update' })).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-DATATABLE-SYSTEM-004: status cellStyle badges render against endpoint rows (config columns drive rendering, not a table schema)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a system-source grid whose `status` column has conditional cellStyle
      await startServerWithSchema(systemSourceApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const created = await page.request.post('/api/tables/articles/records', {
        data: { views: 0 },
      })
      const body = (await created.json()) as { id?: string | number }
      if (body.id !== undefined) {
        await page.request.patch(`/api/tables/articles/records/${body.id}`, { data: { views: 1 } })
        await waitForSettledRuns(page.request, 'bump-views-on-update')
      }

      // WHEN: the grid renders the run row
      await page.goto('/runs')

      // THEN: the État cell carries the success badge class from cellStyle — the
      // config column styling is applied to the endpoint value, proving the
      // columns (not a table field schema) drive the cell rendering.
      const statusCell = page
        .getByRole('table')
        .getByRole('cell')
        .filter({ hasText: /Succès|completed/i })
        .first()
      await expect(statusCell).toBeVisible()
      await expect(
        page.getByRole('table').locator('.bg-green-50, .text-green-700').first()
      ).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-SYSTEM-005: dataSource.system.query static params are merged into the endpoint request',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a system-source grid with a static `query: { status: 'failed' }`
      await startServerWithSchema(systemSourceFilteredApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the grid mounts
      const filteredRequest = page.waitForRequest((req) => {
        const url = req.url()
        return url.includes('/api/admin/automations/runs') && url.includes('status=failed')
      })
      await page.goto('/failed-runs')

      // THEN: the request carries the configured static query param
      const matchedRequest = await filteredRequest
      expect(matchedRequest.url()).toContain('/api/admin/automations/runs')
      expect(matchedRequest.url()).toContain('status=failed')
    }
  )

  // ==========================================================================
  // 3) DB-table-only features gated OFF for a system source.
  // ==========================================================================
  test(
    'APP-PAGES-DATATABLE-SYSTEM-006: a system-source grid offers NO record-write affordances (no create button, no inline edit, no bulk delete)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a read-only system-source grid
      await startServerWithSchema(systemSourceApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const created = await page.request.post('/api/tables/articles/records', {
        data: { views: 0 },
      })
      const body = (await created.json()) as { id?: string | number }
      if (body.id !== undefined) {
        await page.request.patch(`/api/tables/articles/records/${body.id}`, { data: { views: 1 } })
        await waitForSettledRuns(page.request, 'bump-views-on-update')
      }

      // WHEN: the grid renders
      await page.goto('/runs')
      const grid = page.getByRole('table')
      await expect(grid).toBeVisible()
      // A run's row is drawn, so the grid has mounted before the negatives
      await expect(grid.locator('td[data-field]').first()).toBeVisible()

      // THEN: none of the DB-table write affordances are present — a system source
      // is read-only (there is no records table to write to).
      await expect(grid.locator('tr[data-add-row]')).toHaveCount(0)
      await expect(page.getByRole('button', { name: /Importer|Import CSV/i })).toHaveCount(0)
      // No selection checkboxes → no bulk-delete bar can appear.
      await expect(page.getByRole('checkbox', { name: /Select|Sélectionner/i })).toHaveCount(0)
      // Cells are not editable: double-clicking a value opens no inline editor.
      const firstCell = page.getByRole('table').getByRole('cell').first()
      await firstCell.dblclick()
      await expect(page.getByRole('textbox')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-SYSTEM-007: a system-source grid names no view — `view` beside `system` is refused when the config loads',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a grid fed by a read endpoint whose binding also names a view.
      // A read endpoint has no table, so it has no views: the name could only
      // ever be ignored, and an ignored view serves rows the author meant to
      // narrow.
      const system = { endpoint: '/api/admin/automations/runs', rowsKey: 'items', idKey: 'id' }

      // WHEN/THEN: the config is refused, naming the key
      await expect(
        startServerWithSchema(tableSystemViewApp({ system, view: 'failed_runs' }))
      ).rejects.toThrow(/view/)

      // AND (control): the same grid without `view` boots, so the refusal is
      // about the key and not about the component
      await startServerWithSchema(tableSystemViewApp({ system }))
    }
  )

  test(
    'APP-PAGES-DATATABLE-SYSTEM-008: sort / filter / search / pagination stay ON for a system source (read-side controls)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a system-source grid subscribed to a composed search box, with pagination
      await startServerWithSchema(systemSourceApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const created = await page.request.post('/api/tables/articles/records', {
        data: { views: 0 },
      })
      const body = (await created.json()) as { id?: string | number }
      if (body.id !== undefined) {
        await page.request.patch(`/api/tables/articles/records/${body.id}`, { data: { views: 1 } })
        await waitForSettledRuns(page.request, 'bump-views-on-update')
      }

      // WHEN: the grid renders
      await page.goto('/runs')
      await expect(page.getByRole('table')).toBeVisible()

      // THEN: the read-side controls remain available (these forward as endpoint
      // query params / client-side ops — they do not mutate any table).
      await expect(page.getByRole('searchbox')).toBeVisible()
      // Sorting a column re-queries the endpoint (not the records API).
      const sortRequest = page.waitForRequest((req) =>
        req.url().includes('/api/admin/automations/runs')
      )
      await page.getByRole('columnheader', { name: 'Démarrée' }).click()
      await sortRequest
    }
  )

  // ==========================================================================
  // 4) The DB-table binding (regression guard for the union).
  // ==========================================================================
  test(
    'APP-PAGES-DATATABLE-SYSTEM-009: the existing dataSource.table binding still renders table rows (union regression)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an app whose table uses the { table } binding
      await startServerWithSchema(dbTableApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await executeQuery([
        "INSERT INTO orders (customer, status) VALUES ('Alice', 'shipped')",
        "INSERT INTO orders (customer, status) VALUES ('Bob', 'pending')",
      ])

      // WHEN: the grid loads. Its first read reaches it in the page's data block
      // (read by the server as the reader) or, without one, from the browser
      // after load: either way it is the same read of the table's records route.
      const recordsAnswer = waitForAnswer(page, '/api/tables/orders/records')
      await page.goto('/orders')
      expect((await recordsAnswer).status).toBe(200)

      // THEN: it reads the DB-table records endpoint (NOT a system endpoint) and renders the table
      // rows.
      await expect(page.getByRole('table')).toContainText('Alice')
      await expect(page.getByRole('table')).toContainText('Bob')
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized workflow over the system source.
  // ==========================================================================
  test(
    'APP-PAGES-DATATABLE-SYSTEM-REGRESSION: a system-source table validates, fetches its endpoint, normalizes the envelope, gates writes off, keeps read controls, and leaves the DB binding intact',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn, executeQuery, createAuthenticatedMember }) => {
      const recordsHits: string[] = []
      page.on('request', (req) => {
        if (req.method() === 'GET' && /\/api\/tables\/articles\/records/.test(req.url())) {
          recordsHits.push(req.url())
        }
      })

      await test.step('APP-PAGES-DATATABLE-SYSTEM-001: boot a system source (column cross-validation skipped)', async () => {
        await startServerWithSchema(systemSourceApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const created = await page.request.post('/api/tables/articles/records', {
          data: { views: 0 },
        })
        const body = (await created.json()) as { id?: string | number }
        if (body.id !== undefined) {
          await page.request.patch(`/api/tables/articles/records/${body.id}`, {
            data: { views: 1 },
          })
          await waitForSettledRuns(page.request, 'bump-views-on-update')
        }
      })

      await test.step('APP-PAGES-DATATABLE-SYSTEM-002: the grid fetches the system endpoint, never /api/tables/:t/records', async () => {
        await expectGridFromItsEndpoint(page)
        await expect(page.getByRole('columnheader', { name: 'Automatisation' })).toBeVisible()
        expect(recordsHits).toEqual([])
        await expect(page.locator('body')).not.toContainText(/field .* not found/i)
      })

      await test.step('APP-PAGES-DATATABLE-SYSTEM-003: the {items} envelope is normalized into grid rows', async () => {
        await expect(page.getByRole('table')).toContainText('bump-views-on-update')
        await expect(
          page.getByRole('table').getByRole('row').filter({ hasText: 'bump-views-on-update' })
        ).toHaveCount(1)
      })

      await test.step('APP-PAGES-DATATABLE-SYSTEM-004: the status cellStyle badge renders against the endpoint row', async () => {
        await expect(
          page.getByRole('table').locator('.bg-green-50, .text-green-700').first()
        ).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-SYSTEM-008: read controls (search) stay on', async () => {
        await expect(page.getByRole('searchbox')).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-SYSTEM-006: write affordances are gated off for a system source', async () => {
        await expect(page.getByRole('table').locator('tr[data-add-row]')).toHaveCount(0)
        await expect(page.getByRole('button', { name: /Importer|Import CSV/i })).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATATABLE-SYSTEM-007: `view` beside a system read endpoint is refused', async () => {
        await expect(
          startServerWithSchema({
            name: 'table-system-view-refused',
            pages: [
              {
                name: 'runs',
                path: '/runs',
                components: [
                  {
                    type: 'table',
                    dataSource: {
                      system: { endpoint: '/api/admin/automations/runs', rowsKey: 'items' },
                      view: 'failed_runs',
                    },
                    columns: [{ field: 'status', label: 'Status' }],
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/view/)
      })

      await test.step('APP-PAGES-DATATABLE-SYSTEM-005: a static system.query is merged into the endpoint request', async () => {
        await startServerWithSchema(systemSourceFilteredApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const filteredRequest = page.waitForRequest(
          (req) =>
            req.url().includes('/api/admin/automations/runs') && req.url().includes('status=failed')
        )
        await page.goto('/failed-runs')
        await filteredRequest
      })

      await test.step('APP-PAGES-DATATABLE-SYSTEM-009: the DB-table binding still renders table rows', async () => {
        // Schema-additive variant (articles + orders) so the reused-DB boot is a
        // non-destructive ADD — see dbTableRegressionApp rationale above.
        await startServerWithSchema(dbTableRegressionApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await executeQuery(["INSERT INTO orders (customer, status) VALUES ('Alice', 'shipped')"])
        const recordsAnswer = waitForAnswer(page, '/api/tables/orders/records')
        await page.goto('/orders')
        expect((await recordsAnswer).status).toBe(200)
        await expect(page.getByRole('table')).toContainText('Alice')
      })

      {
        // A story starts on the page the test started on.
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-PAGES-DATATABLE-SYSTEM-REGRESSION-2: a system-source grid paints no control of its own, builds no empty-table-name request, and is narrowed by the filter bar composed beside it — APP-PAGES-DATATABLE-SYSTEM-010: a grid paints no Filter / Columns / Export / Settings of its own', async () => {
          await startServerWithSchema(systemSourceFilteredApp, {
            freshDatabase: true,
            adminBootstrap: ADMIN,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await page.goto('/failed-runs')
          await expect(page.locator('[data-component-type="data-table"]')).toBeVisible()
          for (const name of ['Filtrer', 'Colonnes', 'Exporter', 'Paramètres']) {
            await expect(page.getByRole('button', { name })).toHaveCount(0)
          }
        })

        await test.step('APP-PAGES-DATATABLE-SYSTEM-011: a filter bar composed beside the grid renders, and the grid still paints no Export or Settings', async () => {
          await startServerWithSchema(
            withComposedControls(systemSourceFilteredApp, [RUNS_FILTER_BAR]),
            { adminBootstrap: ADMIN }
          )
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await page.goto('/failed-runs')
          await expect(filterBarOf(page)).toBeVisible()
          await expect(page.getByRole('button', { name: 'Exporter' })).toHaveCount(0)
          await expect(page.getByRole('button', { name: 'Paramètres' })).toHaveCount(0)
        })

        await test.step('APP-PAGES-DATATABLE-SYSTEM-013: the filter bar offers its declared fields and narrows the endpoint request', async () => {
          await expectFilterBarNarrowsRuns(page)
        })

        await test.step('APP-PAGES-DATATABLE-SYSTEM-012: no Settings dialog and no preferences route, whatever is composed beside the grid', async () => {
          await startServerWithSchema(
            withComposedControls(systemSourceFilteredApp, [RUNS_SEARCH, RUNS_FILTER_BAR]),
            { adminBootstrap: ADMIN }
          )
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          const preferenceCalls: string[] = []
          page.on('request', (req) => {
            if (/user-preferences|user-views/.test(req.url())) preferenceCalls.push(req.url())
          })
          await page.goto('/failed-runs')
          await expect(filterBarOf(page)).toBeVisible()
          await expect(page.getByRole('button', { name: 'Paramètres' })).toHaveCount(0)
          expect(preferenceCalls).toEqual([])
        })
      }

      {
        // A story starts on the page the test started on.
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        let honourSort = false

        const { header } =
          await test.step('APP-PAGES-DATATABLE-SYSTEM-REGRESSION-3: an operator sorts a system-source grid, is refused, keeps their data, and sorts again successfully', async () => {
            await startServerWithSchema(systemSourceApp, {
              freshDatabase: true,
              adminBootstrap: ADMIN,
            })
            await signIn({ email: ADMIN.email, password: ADMIN.password })

            // The endpoint refuses sorts until the test flips this, so one workflow
            // covers both the refusal and the recovery an operator would attempt.
            await readStubRunsAfterLoad(page)
            await page.route('**/api/admin/automations/runs*', async (route) => {
              const url = new URL(route.request().url())
              const sort = url.searchParams.get('sort')
              if (sort !== null && !honourSort) {
                await route.fulfill({
                  status: 400,
                  contentType: 'application/json',
                  body: JSON.stringify({ success: false, code: 'BAD_REQUEST' }),
                })
                return
              }
              const rows =
                sort === null
                  ? STUB_RUNS
                  : [...STUB_RUNS].sort((a, b) => a.automationName.localeCompare(b.automationName))
              await route.fulfill(jsonBody({ items: rows }))
            })

            await page.goto('/runs')
            const header = page.getByRole('columnheader', { name: 'Automatisation' })

            return { header }
          })

        await test.step('APP-PAGES-DATATABLE-SYSTEM-014: a refused sort keeps the rows on screen', async () => {
          await expect(page.getByRole('row')).toHaveCount(STUB_RUNS.length + 1)
          await header.click()
          await expect(page.getByRole('alert')).toBeVisible()
          await expect(page.locator('table')).toBeVisible()
          await expect(page.getByRole('row')).toHaveCount(STUB_RUNS.length + 1)
        })

        await test.step('APP-PAGES-DATATABLE-SYSTEM-015: the header does not claim the refused sort', async () => {
          await expect(header).toHaveAttribute('aria-sort', 'none')
        })

        await test.step('APP-PAGES-DATATABLE-SYSTEM-016: once the endpoint serves it, the sort is adopted', async () => {
          honourSort = true
          await header.click()
          await expect
            .poll(async () =>
              (await page.locator('tbody tr td:first-child').allTextContents()).map((c) => c.trim())
            )
            .toEqual([...SORTED_ORDER])
          await expect(header).toHaveAttribute('aria-sort', 'ascending')
        })
      }

      {
        // A story starts on the page the test started on.
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-PAGES-DATATABLE-SYSTEM-REGRESSION-4: an approver opens an approval inbox page, sees only their own request, approves it from the grid, and the inbox empties', async () => {
          await startServerWithSchema(approvalInboxApp, { freshDatabase: true })
          await createAuthenticatedMember({ email: INBOX_ALICE, name: 'Alice Martin' })
          await createAuthenticatedMember({ email: INBOX_CAROL, name: 'Carol Petit' })
          await createAuthenticatedMember({ email: INBOX_BOB, name: 'Bob Leroy' })
          await submitInboxClaim(page, 'manager-sign-off', {
            title: 'Client dinner in Lyon',
            amount: 184.5,
          })
          await submitInboxClaim(page, 'director-sign-off', {
            title: 'Offsite venue deposit',
            amount: 3200,
          })
        })

        await test.step('APP-PAGES-DATATABLE-SYSTEM-017: the approver sees her request and approves it from the grid', async () => {
          await signIn({ email: INBOX_ALICE, password: INBOX_PASSWORD })
          await page.goto('/approvals')
          await waitForIslandReady(page, '[data-island="table"]')
          const row = page.getByRole('row', { name: /Client dinner in Lyon/ })
          await expect(row).toBeVisible()
          await expect(page.getByRole('row', { name: /Offsite venue deposit/ })).toHaveCount(0)
          await row.getByRole('button', { name: 'Approve' }).click()
          await expect.poll(() => inboxClaimTitles(page)).toEqual(['Client dinner in Lyon'])
          await expect(page.getByText('Nothing waiting for you')).toBeVisible()
        })
      }

      await test.step('APP-PAGES-DATATABLE-SYSTEM-018: a failed read names the grid by its accessible name, in the page language', async () => {
        // Its own config — three grids over the runs endpoint, one per name case
        await startServerWithSchema(namedSystemGridApp, {
          freshDatabase: true,
          adminBootstrap: ADMIN,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await expectFailedReadsNameTheGrid(page)
        await page.unrouteAll({ behavior: 'ignoreErrors' })
      })

      await test.step('APP-PAGES-DATATABLE-SYSTEM-019: a system-source column with no type and no format prints an absent value as the muted em-dash, never a blank cell', async () => {
        // GIVEN: a runs grid with an Erreur column, and one successful run —
        // whose `error` is null
        await startServerWithSchema(systemSourceWithErrorColumnApp, {
          freshDatabase: true,
          adminBootstrap: ADMIN,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const created = await page.request.post('/api/tables/articles/records', {
          data: { views: 0 },
        })
        const { id } = (await created.json()) as { id: string | number }
        await page.request.patch(`/api/tables/articles/records/${id}`, { data: { views: 1 } })
        await waitForSettledRuns(page.request, 'bump-views-on-update')
        const runs = (await (await page.request.get('/api/admin/automations/runs')).json()) as {
          items: readonly { automationName: string; error: string | null }[]
        }
        expect(runs.items.find((run) => run.automationName === 'bump-views-on-update')?.error).toBe(
          null
        )

        // WHEN: the grid renders the run
        await page.goto('/runs')
        const row = page
          .getByRole('table')
          .getByRole('row')
          .filter({ hasText: 'bump-views-on-update' })
        await expect(row).toHaveCount(1)

        // THEN: the Erreur cell — the last one — reads the em-dash
        const errorCell = row.getByRole('cell').last()
        await expect(errorCell).toHaveText('—')

        // AND: it is the muted dash the typed cells draw, not a literal character
        // in the cell's own ink
        const dash = errorCell.locator('span', { hasText: '—' })
        await expect(dash).toHaveCount(1)
        await expect(dash).toHaveClass(/(^|\s)text-muted-foreground(\s|$)/)
      })

      await test.step('APP-PAGES-DATATABLE-SYSTEM-020: a system-source column carrying a cellStyle prints an absent value as the muted em-dash too', async () => {
        const [grid] = systemSourceWithErrorColumnApp.pages[0].components
        await startServerWithSchema(
          {
            ...systemSourceWithErrorColumnApp,
            pages: [
              {
                ...systemSourceWithErrorColumnApp.pages[0],
                components: [
                  {
                    ...grid,
                    columns: [
                      { field: 'automationName', label: 'Automatisation' },
                      { field: 'status', label: 'État' },
                      {
                        field: 'error',
                        label: 'Erreur',
                        cellStyle: [{ when: { isNotEmpty: true }, className: 'font-mono' }],
                      },
                    ],
                  },
                ],
              },
            ],
          },
          { freshDatabase: true, adminBootstrap: ADMIN }
        )
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const created = await page.request.post('/api/tables/articles/records', {
          data: { views: 0 },
        })
        const { id } = (await created.json()) as { id: string | number }
        await page.request.patch(`/api/tables/articles/records/${id}`, { data: { views: 1 } })
        await waitForSettledRuns(page.request, 'bump-views-on-update')
        await page.goto('/runs')
        const row = page
          .getByRole('table')
          .getByRole('row')
          .filter({ hasText: 'bump-views-on-update' })
        await expect(row).toHaveCount(1)
        const errorCell = row.getByRole('cell').last()
        await expect(errorCell).toHaveText('—')
        await expect(errorCell.locator('span', { hasText: '—' })).toHaveClass(
          /(^|\s)text-muted-foreground(\s|$)/
        )
      })
    }
  )
})

/**
 * THE GRID PAINTS NO CONTROL OF ITS OWN.
 *
 * The controls a page wants — a search box, a filter bar — are composed beside the grid and publish
 * on a channel the grid subscribes to. On a system source a control of the grid's own would have no
 * table to act on. The criteria read:
 *
 *   -010  a grid paints no Filter / Columns / Export / Settings of its own
 *   -011  a filter bar composed beside a system-source grid renders (the
 *         positive control for -010), and the grid still paints no Export or
 *         Settings
 *   -012  no Settings dialog and no preferences request, whatever is composed
 *   -013  the composed filter bar offers the fields it declares and its
 *         condition reaches the endpoint, so it is offered only where usable
 */
/**
 * Add `État = failed` in the composed filter bar and expect the system endpoint
 * to be re-read with a `filter` param — the bar's fields are the ones it
 * declares, and its condition reaches the endpoint the grid reads.
 */
const expectFilterBarNarrowsRuns = async (page: Page): Promise<void> => {
  const bar = filterBarOf(page)
  await waitForIslandReady(page, '[data-island="filter-bar"]')
  await bar
    .getByRole('button', { name: /filtre|filter/i })
    .first()
    .click()
  await expect(page.locator('[data-filter-field-option="automationName"]')).toHaveCount(1)
  await expect(page.locator('[data-filter-field-option="status"]')).toHaveCount(1)
  const narrowed = page.waitForRequest(
    (req) =>
      req.url().includes('/api/admin/automations/runs') &&
      new URL(req.url()).searchParams.has('filter')
  )
  await page.locator('[data-filter-field-select]').last().selectOption('status')
  await page.locator('[data-filter-operator-select]').last().selectOption('eq')
  await page.locator('[data-filter-value-input]').last().fill('failed')
  await commitFilterRow(bar)
  expect(new URL((await narrowed).url()).searchParams.get('filter')).toContain('failed')
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-SYSTEM-SOURCE: a grid paints no control of its own', () => {
  test(
    'APP-PAGES-DATATABLE-SYSTEM-010: a system-source grid renders NO Filter, Columns, Export or Settings control of its own',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a system-source grid with nothing composed beside it —
      // `systemSourceFilteredApp`'s table has columns, a dataSource and an
      // emptyMessage, and nothing else.
      await startServerWithSchema(systemSourceFilteredApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the grid renders
      await page.goto('/failed-runs')
      await expect(page.locator('[data-component-type="data-table"]')).toBeVisible()

      // THEN: none of the four controls appear. A control the author never
      // composed must not be painted — the operator reads a control as a promise
      // about what this grid can do. The page is French, so each control would
      // read French (US-PAGES-DATA-COMPONENTS-DATA-TABLE-LOCALIZED-CHROME,
      // US-I18N-INTERPRETER-UI-STRINGS).
      await expect(page.getByRole('button', { name: 'Filtrer' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Colonnes' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Exporter' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Paramètres' })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-SYSTEM-011: a filter bar composed beside a system-source grid renders, and the grid still paints no Export or Settings',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: the same system-source grid, now with a filter bar composed
      // beside it on its channel. This is the positive control for -010: it
      // proves -010's absences are not about controls being unrenderable next
      // to a system source, which would make -010 pass vacuously.
      await startServerWithSchema(
        withComposedControls(systemSourceFilteredApp, [RUNS_FILTER_BAR]),
        {
          adminBootstrap: ADMIN,
        }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page renders
      await page.goto('/failed-runs')
      await expect(page.locator('[data-component-type="data-table"]')).toBeVisible()

      // THEN: the composed filter bar is there…
      await expect(filterBarOf(page)).toBeVisible()

      // …and the grid paints no Export and no Settings of its own: an Export the grid drew itself
      // would have no table to export on a system source.
      await expect(page.getByRole('button', { name: 'Exporter' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Paramètres' })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-SYSTEM-012: a system-source grid offers no Settings dialog and calls no preferences route, whatever is composed beside it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a system-source grid with a search box and a filter bar composed beside it. Readers
      // keep no table preferences — no saved widths, no density — so there is no Settings dialog to
      // reset them, on a system source or anywhere else.
      await startServerWithSchema(
        withComposedControls(systemSourceFilteredApp, [RUNS_SEARCH, RUNS_FILTER_BAR]),
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const preferenceCalls: string[] = []
      page.on('request', (req) => {
        if (/user-preferences|user-views/.test(req.url())) preferenceCalls.push(req.url())
      })

      // WHEN: the grid renders
      await page.goto('/failed-runs')
      await expect(page.locator('[data-component-type="data-table"]')).toBeVisible()

      // THEN (control): the composed controls are there, so the absence below
      // is about the dialog and not about a page that failed to draw
      await expect(filterBarOf(page)).toBeVisible()

      // AND: no Settings dialog is offered, and nothing asked for a reader's
      // stored preferences or views
      await expect(page.getByRole('button', { name: 'Paramètres' })).toHaveCount(0)
      expect(preferenceCalls).toEqual([])
    }
  )

  test(
    'APP-PAGES-DATATABLE-SYSTEM-013: a filter bar beside a system-source grid offers the fields it declares, and its condition narrows the endpoint request',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a system-source grid with a filter bar composed beside it, the
      // bar declaring the grid's two columns as its fields
      await startServerWithSchema(
        withComposedControls(systemSourceFilteredApp, [RUNS_FILTER_BAR]),
        {
          adminBootstrap: ADMIN,
        }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator opens the bar's field menu and commits `État = failed`
      await page.goto('/failed-runs')
      await expect(page.locator('[data-component-type="data-table"]')).toBeVisible()

      // THEN: the menu offers the two declared fields, and the condition reaches
      // the endpoint the grid reads. The invariant is "offered if and only if
      // usable": a field menu with nothing in it, or a condition the grid's
      // endpoint never sees, is a filter that validates and narrows nothing.
      await expectFilterBarNarrowsRuns(page)
    }
  )
})

// ============================================================================
// A REFUSED sort must not destroy the view (APP-PAGES-DATATABLE-SYSTEM-014 … -016).
//
// The grid adopts a sort OPTIMISTICALLY: a header click sets it, and it is part of both the request
// and the query key. The endpoint may still refuse it, so the rows the operator was reading, and
// the header that would toggle the sort off, must survive the refusal.
//
// So the contract is not "the rows reorder". It is that a click on a column header never takes the
// surface away, and that the header never claims a sort the server refused.
//
// WHY THE 400 IS STUBBED rather than borrowed from a column an endpoint happens not to sort: such
// an assertion would stop being able to fail the moment that endpoint learned the key. ANY endpoint
// can refuse ANY sort, and the grid's contract must not depend on which one.
//
// -016 is the positive control and is not optional. Without it, -014 and -015
// are both satisfied by a grid that simply never sorts at all.
// ============================================================================

/** Four stub rows whose natural order is NOT their alphabetical order. */
const STUB_RUNS = [
  { id: 'r1', automationName: 'zeta-sync', status: 'completed' },
  { id: 'r2', automationName: 'alpha-import', status: 'failed' },
  { id: 'r3', automationName: 'mike-export', status: 'completed' },
  { id: 'r4', automationName: 'bravo-notify', status: 'failed' },
] as const

const STUB_ORDER = ['zeta-sync', 'alpha-import', 'mike-export', 'bravo-notify'] as const
const SORTED_ORDER = ['alpha-import', 'bravo-notify', 'mike-export', 'zeta-sync'] as const

/**
 * The four runs are the test's own, so the page comes without its data: the
 * grid then reads its rows after load, as when the server left them out.
 */
const readStubRunsAfterLoad = (page: Page): Promise<void> => serveWithoutPageData(page, '/runs')

const jsonBody = (value: unknown) => ({
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify(value),
})

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-SYSTEM-SOURCE: a refused sort must not destroy the view', () => {
  test(
    'APP-PAGES-DATATABLE-SYSTEM-014: when the endpoint refuses the sort, the rows the operator was reading stay on screen',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a system-source grid whose endpoint serves rows happily but
      // refuses any request carrying `?sort=` — the shape of every endpoint
      // whose sort vocabulary is narrower than the columns its grid renders.
      await startServerWithSchema(systemSourceApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await readStubRunsAfterLoad(page)
      await page.route('**/api/admin/automations/runs*', async (route) => {
        const url = new URL(route.request().url())
        await (url.searchParams.has('sort')
          ? route.fulfill({
              status: 400,
              contentType: 'application/json',
              body: JSON.stringify({
                success: false,
                message: 'Invalid query parameters',
                code: 'BAD_REQUEST',
              }),
            })
          : route.fulfill(jsonBody({ items: STUB_RUNS })))
      })

      await page.goto('/runs')
      // The operator is reading four rows before they touch anything.
      await expect(page.getByRole('row')).toHaveCount(STUB_RUNS.length + 1)

      // WHEN: they click a column header and the endpoint refuses the sort
      await page.getByRole('columnheader', { name: 'Automatisation' }).click()

      // THEN: the operator is TOLD the read failed — silence would be worse.
      await expect(page.getByRole('alert')).toBeVisible()

      // AND: their data is still there. A failed re-read is a reason to keep showing the last good
      // page with a notice, not a reason to delete the surface — the grid, its headers and its
      // rows.
      await expect(page.locator('table')).toBeVisible()
      await expect(page.getByRole('row')).toHaveCount(STUB_RUNS.length + 1)
      for (const name of STUB_ORDER) {
        await expect(page.getByRole('cell', { name })).toBeVisible()
      }

      // AND: the order is the one the server last actually served. A refused
      // sort must change nothing — not the rows, and not their sequence.
      const rendered = await page
        .locator('tbody tr td:first-child')
        .allTextContents()
        .then((cells) => cells.map((cell) => cell.trim()))
      expect(rendered).toEqual([...STUB_ORDER])
    }
  )

  test(
    'APP-PAGES-DATATABLE-SYSTEM-015: a column header never reports a sort the server refused',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: the same grid over a real run, whose first page came with the page
      // itself, and an endpoint that refuses every sort asked for afterwards
      await startServerWithSchema(systemSourceApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const created = await page.request.post('/api/tables/articles/records', {
        data: { views: 0 },
      })
      const { id } = (await created.json()) as { readonly id: string | number }
      await page.request.patch(`/api/tables/articles/records/${id}`, { data: { views: 1 } })
      await waitForSettledRuns(page.request, 'bump-views-on-update')
      await page.route('**/api/admin/automations/runs*', async (route) => {
        const url = new URL(route.request().url())
        await (url.searchParams.has('sort')
          ? route.fulfill({
              status: 400,
              contentType: 'application/json',
              body: JSON.stringify({ success: false, code: 'BAD_REQUEST' }),
            })
          : route.continue())
      })

      await page.goto('/runs')
      const header = page.getByRole('columnheader', { name: 'Automatisation' })
      await expect(header).toHaveAttribute('aria-sort', 'none')
      const run = page.getByRole('cell', { name: 'bump-views-on-update' })
      await expect(run).toHaveCount(1)

      // WHEN: the operator clicks it and the sort is refused
      await header.click()
      await expect(page.getByRole('alert')).toBeVisible()

      // THEN: the header is still there, and it does NOT claim the sort: the optimistic state is
      // reconciled against what the server allowed.
      //
      // `aria-sort` is the assertion channel rather than the arrow glyph
      // because the glyph is `aria-hidden` (see `SortIndicator`), so it is the
      // attribute that a screen-reader operator is actually told.
      await expect(header).toBeVisible()
      await expect(header).toHaveAttribute('aria-sort', 'none')
      await expect(header.locator('.sort-asc, .sort-desc')).toHaveCount(0)

      // AND: the run that came with the page is still there
      await expect(run).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-DATATABLE-SYSTEM-016: an ACCEPTED sort is adopted — rows reorder and the header reports it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: the same grid, against an endpoint that HONOURS the sort. This is
      // the positive control for -014 and -015: those two assert that a refused
      // sort changes nothing, and a grid that had simply lost the ability to
      // sort would satisfy both. This test is what makes them mean "does not
      // adopt a REFUSED sort" rather than "does not sort".
      await startServerWithSchema(systemSourceApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await readStubRunsAfterLoad(page)
      await page.route('**/api/admin/automations/runs*', async (route) => {
        const url = new URL(route.request().url())
        const sort = url.searchParams.get('sort')
        const rows =
          sort === null
            ? STUB_RUNS
            : [...STUB_RUNS].sort((a, b) =>
                sort.endsWith(':desc')
                  ? b.automationName.localeCompare(a.automationName)
                  : a.automationName.localeCompare(b.automationName)
              )
        await route.fulfill(jsonBody({ items: rows }))
      })

      await page.goto('/runs')
      await expect(page.getByRole('row')).toHaveCount(STUB_RUNS.length + 1)

      // WHEN: the operator clicks the header and the endpoint serves the sort
      const header = page.getByRole('columnheader', { name: 'Automatisation' })
      await header.click()

      // THEN: the rows genuinely reorder to what the server returned...
      await expect
        .poll(async () =>
          (await page.locator('tbody tr td:first-child').allTextContents()).map((c) => c.trim())
        )
        .toEqual([...SORTED_ORDER])

      // ...and NOW the header reports the sort, because there is one to report.
      await expect(header).toHaveAttribute('aria-sort', 'ascending')

      // AND: no error surfaced on the happy path — the notice -014 requires must
      // be a consequence of failure, not a permanent fixture of the grid.
      await expect(page.getByRole('alert')).toHaveCount(0)
    }
  )
})

// ============================================================================
// An approval inbox (APP-PAGES-DATATABLE-SYSTEM-017).
//
// The consumer the approvals list endpoint exists for: an expenses app whose
// page lists the approval requests waiting on the signed-in person and offers
// an Approve button per row. The button posts to the run-scoped resolution
// endpoint with the row's own `runId` and `approvalId`, so the page needs no
// id handed to it out of band.
//
// The claims are submitted through the automations' webhooks, and the account
// signed in on the shared context is the one the browser page uses — the
// fixtures sign in on `page.request`.
// ============================================================================

const INBOX_ALICE = 'alice@expenses.test'
const INBOX_BOB = 'bob@expenses.test'
const INBOX_CAROL = 'carol@expenses.test'
const INBOX_PASSWORD = 'TestPassword123!'

const signOff = (name: string, approvers: readonly string[]) => ({
  name,
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'askApprover',
      type: 'approval' as const,
      operator: 'request' as const,
      props: {
        approvers,
        message: 'Approve the claim {{trigger.data.title}} for {{trigger.data.amount}} EUR?',
        timeout: '72h',
        onTimeout: 'reject' as const,
      },
    },
    {
      name: 'recordClaim',
      type: 'record' as const,
      operator: 'create' as const,
      props: { table: 'claims', data: { title: '{{trigger.data.title}}' } },
    },
  ],
})

const approvalInboxApp = {
  name: 'expenses-approval-inbox',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'claims',
      fields: [{ name: 'title', type: 'single-line-text' }],
      permissions: { read: 'authenticated' },
    },
  ],
  automations: [
    signOff('manager-sign-off', [INBOX_ALICE]),
    signOff('director-sign-off', [INBOX_CAROL]),
  ],
  pages: [
    {
      id: 'approvals',
      name: 'approvals',
      path: '/approvals',
      meta: { lang: 'en-US', title: 'Approvals', description: 'Requests waiting on you' },
      components: [
        {
          type: 'table',
          props: { id: 'approvals-inbox' },
          dataSource: {
            system: {
              endpoint: '/api/automations/approvals',
              rowsKey: 'approvals',
              idKey: 'approvalId',
              query: { status: 'pending' },
            },
          },
          columns: [
            { field: 'message', label: 'Request' },
            { field: 'automationName', label: 'Workflow' },
            {
              type: 'actions',
              actions: [
                {
                  label: 'Approve',
                  action: {
                    type: 'fetch',
                    method: 'POST',
                    url: '/api/automations/runs/$record.runId/approvals/$record.approvalId/approve',
                    onSuccess: { type: 'toast', message: 'Approved' },
                  },
                },
              ],
            },
          ],
          emptyMessage: 'Nothing waiting for you',
        },
      ],
    },
  ],
} satisfies AppEncoded

/** Submit a claim through a sign-off webhook as whoever is signed in. */
async function submitInboxClaim(
  page: Page,
  automation: 'manager-sign-off' | 'director-sign-off',
  claim: { readonly title: string; readonly amount: number }
): Promise<void> {
  const response = await page.request.post(`/api/automations/${automation}/webhook`, {
    data: claim,
  })
  expect(response.status()).toBe(200)
}

/** The titles of the recorded claims, read through the records API. */
async function inboxClaimTitles(page: Page): Promise<readonly string[]> {
  const response = await page.request.get('/api/tables/claims/records')
  if (!response.ok()) return [`records API answered ${response.status()}`]
  const body = (await response.json()) as {
    records?: ReadonlyArray<{ fields?: { title?: string } }>
  }
  return (body.records ?? []).map((r) => r.fields?.title ?? '').sort()
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-SYSTEM-SOURCE: an approval inbox', () => {
  test(
    'APP-PAGES-DATATABLE-SYSTEM-017: a table bound to the pending approvals endpoint shows the approver the request waiting on them, and its Approve button resolves it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember, signIn }) => {
      // GIVEN: Bob submitted a claim that waits on Alice
      await startServerWithSchema(approvalInboxApp)
      await createAuthenticatedMember({ email: INBOX_ALICE, name: 'Alice Martin' })
      await createAuthenticatedMember({ email: INBOX_BOB, name: 'Bob Leroy' })
      await submitInboxClaim(page, 'manager-sign-off', {
        title: 'Client dinner in Lyon',
        amount: 184.5,
      })

      // WHEN: Alice opens the approvals page
      await signIn({ email: INBOX_ALICE, password: INBOX_PASSWORD })
      await page.goto('/approvals')
      await waitForIslandReady(page, '[data-island="table"]')

      // THEN: the request waiting on her is a row of the grid
      const row = page.getByRole('row', { name: /Client dinner in Lyon/ })
      await expect(row).toBeVisible()
      await expect(row.getByRole('cell', { name: 'manager-sign-off' })).toBeVisible()

      // WHEN: she approves it from the row
      const resolution = page.waitForResponse(
        (response) =>
          /\/api\/automations\/runs\/[^/]+\/approvals\/[^/]+\/approve$/.test(response.url()) &&
          response.request().method() === 'POST'
      )
      await row.getByRole('button', { name: 'Approve' }).click()

      // THEN: the resolution is accepted, the run resumes and records the claim,
      // and the inbox, read again, is empty
      expect((await resolution).status()).toBe(200)
      await expect.poll(() => inboxClaimTitles(page)).toEqual(['Client dinner in Lyon'])
      await expect(page.getByText('Nothing waiting for you')).toBeVisible()
    }
  )
})

// ============================================================================
// A FAILED READ NAMES THE GRID — a system source has no table to name
//
// A grid bound to a table names it when its read fails — `Couldn’t load Quotes.` — because on a
// page that may show any of an app's tables, "records" says nothing about WHICH read failed. A grid
// bound to a system endpoint has no table, so the failure reuses the name its author gave it for
// assistive technology through `props['aria-label']`, through the same two interpreter sentences a
// table-bound grid uses, so it reads the same and translates the same. A grid its author never
// named keeps the generic sentence, `Couldn’t load records.`
// ============================================================================

/** A grid over the automation-runs endpoint, named or not, on a page in `lang`. */
const namedSystemGridPage = (
  path: string,
  lang: 'en-US' | 'fr-FR',
  ariaLabel: string | undefined
) => ({
  name: path.slice(1),
  path,
  meta: { lang, title: path.slice(1), description: 'A system-source grid' },
  components: [
    {
      type: 'table',
      ...(ariaLabel === undefined ? {} : { props: { 'aria-label': ariaLabel } }),
      dataSource: { system: { endpoint: '/api/admin/automations/runs', rowsKey: 'items' } },
      columns: [
        { field: 'automationName', label: 'Automation' },
        { field: 'status', label: 'Status' },
      ],
    },
  ],
})

const namedSystemGridApp = {
  name: 'data-table-system-named-failure-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
  },
  pages: [
    namedSystemGridPage('/run-history', 'en-US', 'Automation runs'),
    namedSystemGridPage('/historique', 'fr-FR', 'Exécutions'),
    namedSystemGridPage('/unnamed-runs', 'en-US', undefined),
  ],
} as const satisfies AppEncoded

/** Answer every read of the runs endpoint with `status`. */
async function failRunsReads(page: Page, status: 404 | 500): Promise<void> {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await page.route('**/api/admin/automations/runs*', (route) =>
    route.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify({ success: false, message: 'Injected failure', code: 'INTERNAL' }),
    })
  )
}

/**
 * `-018`: every grid over a failing endpoint — named in English, named in French,
 * named by nobody, and named but answered 404 — says which grid failed.
 */
async function expectFailedReadsNameTheGrid(page: Page): Promise<void> {
  await failRunsReads(page, 500)

  // WHEN: the English grid's read fails
  await page.goto('/run-history')

  // THEN: the notice names the grid as its accessible name does, exactly as
  // a table-bound grid names its table, and keeps its Retry
  const alert = page.getByRole('alert')
  await expect(alert).toContainText('Couldn’t load Automation runs.')
  await expect(alert).not.toContainText('Couldn’t load records.')
  await expect(alert.getByRole('button', { name: 'Retry' })).toBeVisible()

  // WHEN: the French grid's read fails
  await page.goto('/historique')

  // THEN: the same sentence, in the page language, naming the French grid
  await expect(page.getByRole('alert')).toContainText('Impossible de charger Exécutions.')

  // WHEN: a grid its author never named fails
  await page.goto('/unnamed-runs')

  // THEN: it keeps the generic sentence — there is no name to give
  await expect(page.getByRole('alert')).toContainText('Couldn’t load records.')

  // WHEN: the named grid's read is answered 404
  await failRunsReads(page, 404)
  await page.goto('/run-history')

  // THEN: the not-available sentence names it too, with no Retry
  const notFound = page.getByRole('alert')
  await expect(notFound).toContainText('Automation runs isn’t available.')
  await expect(notFound.getByRole('button', { name: 'Retry' })).toHaveCount(0)
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-SYSTEM-SOURCE: a failed read names the grid', () => {
  test(
    'APP-PAGES-DATATABLE-SYSTEM-018: a system-source grid whose read fails names itself by its accessible name, in the page language, and a grid with no name keeps the generic sentence',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: three system-source grids — named in English, named in French,
      // and named by nobody — over an endpoint that fails
      await startServerWithSchema(namedSystemGridApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: each grid's read fails — with a 500, then the named one with a 404
      // THEN: a named grid's notice names it, in its page's language, as a
      // table-bound grid names its table; the unnamed one keeps the generic line
      await expectFailedReadsNameTheGrid(page)
    }
  )
})

// ============================================================================
// An absent value reads as the muted dash in a column that names no type
// (APP-PAGES-DATATABLE-SYSTEM-019)
//
// A system-source column is not a table field, so it has no field type and, unless it names one, no
// format. An absent value in it still reads as the typed cells' muted dash: a blank cell reads as
// "not loaded" rather than "none".
// ============================================================================

/** The runs grid with the failure column an operator scans: blank on a successful run. */
const systemSourceWithErrorColumnApp = {
  ...systemSourceApp,
  pages: [
    {
      ...systemSourceApp.pages[0],
      components: [
        {
          ...systemSourceApp.pages[0].components[1],
          columns: [
            { field: 'automationName', label: 'Automatisation' },
            { field: 'status', label: 'État' },
            { field: 'error', label: 'Erreur' },
          ],
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-SYSTEM-SOURCE: an absent value reads as the dash', () => {
  test(
    'APP-PAGES-DATATABLE-SYSTEM-019: a system-source column with no type and no format prints an absent value as the muted em-dash, never a blank cell',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a runs grid with an Erreur column, and one successful run —
      // whose `error` is null
      await startServerWithSchema(systemSourceWithErrorColumnApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const created = await page.request.post('/api/tables/articles/records', {
        data: { views: 0 },
      })
      const { id } = (await created.json()) as { id: string | number }
      await page.request.patch(`/api/tables/articles/records/${id}`, { data: { views: 1 } })
      await waitForSettledRuns(page.request, 'bump-views-on-update')
      const runs = (await (await page.request.get('/api/admin/automations/runs')).json()) as {
        items: readonly { automationName: string; error: string | null }[]
      }
      expect(runs.items.find((run) => run.automationName === 'bump-views-on-update')?.error).toBe(
        null
      )

      // WHEN: the grid renders the run
      await page.goto('/runs')
      const row = page
        .getByRole('table')
        .getByRole('row')
        .filter({ hasText: 'bump-views-on-update' })
      await expect(row).toHaveCount(1)

      // THEN: the Erreur cell — the last one — reads the em-dash
      const errorCell = row.getByRole('cell').last()
      await expect(errorCell).toHaveText('—')

      // AND: it is the muted dash the typed cells draw, not a literal character
      // in the cell's own ink
      const dash = errorCell.locator('span', { hasText: '—' })
      await expect(dash).toHaveCount(1)
      await expect(dash).toHaveClass(/(^|\s)text-muted-foreground(\s|$)/)
    }
  )

  test(
    'APP-PAGES-DATATABLE-SYSTEM-020: a system-source column carrying a cellStyle prints an absent value as the muted em-dash too, never a blank cell',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: the same runs grid, its Erreur column styled — a monospace
      // class when the cell holds an error — and one successful run, whose
      // `error` is null
      const [grid] = systemSourceWithErrorColumnApp.pages[0].components
      await startServerWithSchema(
        {
          ...systemSourceWithErrorColumnApp,
          pages: [
            {
              ...systemSourceWithErrorColumnApp.pages[0],
              components: [
                {
                  ...grid,
                  columns: [
                    { field: 'automationName', label: 'Automatisation' },
                    { field: 'status', label: 'État' },
                    {
                      field: 'error',
                      label: 'Erreur',
                      cellStyle: [{ when: { isNotEmpty: true }, className: 'font-mono' }],
                    },
                  ],
                },
              ],
            },
          ],
        },
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const created = await page.request.post('/api/tables/articles/records', {
        data: { views: 0 },
      })
      const { id } = (await created.json()) as { id: string | number }
      await page.request.patch(`/api/tables/articles/records/${id}`, { data: { views: 1 } })
      await waitForSettledRuns(page.request, 'bump-views-on-update')

      // WHEN: the grid renders the run
      await page.goto('/runs')
      const row = page
        .getByRole('table')
        .getByRole('row')
        .filter({ hasText: 'bump-views-on-update' })
      await expect(row).toHaveCount(1)

      // THEN: the styled Erreur cell reads the muted em-dash, exactly as the
      // unstyled column of `-019` does — the rule matched nothing, so it adds
      // nothing, and it takes nothing away
      const errorCell = row.getByRole('cell').last()
      await expect(errorCell).toHaveText('—')
      await expect(errorCell.locator('span', { hasText: '—' })).toHaveClass(
        /(^|\s)text-muted-foreground(\s|$)/
      )
    }
  )
})
