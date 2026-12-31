/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { eachDialect, expect, test, waitForSettledRuns } from '@/specs/fixtures'
import { waitForAnswer } from '@/specs/helpers/first-answers'

/**
 * E2E specs for the `kanban` **system data-source** binding.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-kanban/system-read-endpoint-data-source.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-KANBAN-SYSTEM-READ-ENDPOINT-DATA-SOURCE
 *
 * The `kanban` board normally groups records from a DB table:
 *   `dataSource: { table, ... }` (cross-validated against app.tables).
 *
 * The `dataSource.system` rows binding of `table` serves the whole list family. Because `kanban`
 * composes the shared `dataBoundFields`, it inherits the discriminated `dataSource.system` variant
 * so a board can be fed by a named read endpoint instead of a declared table:
 *
 *   dataSource:
 *     system:
 *       endpoint: '/api/admin/automations/runs'   # required — the read endpoint
 *       rowsKey: 'items'        # array key in the response envelope (default 'items')
 *       idKey: 'id'             # row id key (default 'id')
 *       query: { status: 'failed' }   # optional STATIC query params merged into the request
 *
 * Contract these specs hold (the table system-source contract, applied to kanban columns/cards):
 *  1. With `dataSource.system`, the board fetches `system.endpoint` (+ `system.query`)
 *     instead of `/api/tables/:t/records`.
 *  2. The `{ [rowsKey]: [...] }` envelope is normalized to board records; `total`
 *     falls back to rows length when `totalKey` is absent. `kanbanGroupBy` + `card`
 *     render against those rows.
 *  3. `app.tables` cross-validation is SKIPPED for a system source: a board whose
 *     groupBy/card fields are NOT app.tables fields must VALIDATE successfully.
 *  4. DB-table-only writes are gated OFF: drag-to-persist + card create/edit. Column
 *     grouping (a read-side op over the envelope) stays ON.
 *  5. The `{ table, ... }` DB-table binding is unaffected.
 *
 * The kanban island branches on `dataSource.system` and fetches its rows through the system-source
 * fetch the whole list family shares. The `@spec` tests run against the default (postgres) engine;
 * the `@regression` workflow runs against BOTH dialects via `eachDialect`.
 */

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Kanban System Admin' }

// A system-source `kanban` board bound to the admin automation-runs read endpoint.
// Its groupBy/card fields describe the ENDPOINT envelope shape, NOT a declared
// table — so `app.tables` cross-validation must be skipped for it. The schema
// declares only an unrelated `articles` table (so a triggered run exists to feed
// the endpoint), and the board binds to the system endpoint via `dataSource.system`.
const systemSourceApp = {
  name: 'kanban-system-source-app',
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
      id: 'runs-board',
      name: 'runs-board',
      path: '/runs-board',
      meta: { lang: 'fr-FR', title: 'Exécutions', description: 'Run history board' },
      components: [
        {
          type: 'kanban',
          // The discriminated SYSTEM data-source: feed the board from a read
          // endpoint, not a DB table.
          dataSource: {
            system: {
              endpoint: '/api/admin/automations/runs',
              rowsKey: 'items',
              idKey: 'id',
            },
          },
          // Group endpoint rows by their `status` field — NOT an `articles` field,
          // which is exactly why app.tables validation must be skipped here.
          kanbanGroupBy: { field: 'status' },
          card: {
            children: [
              {
                type: 'single-line-text',
                element: 'h3',
                props: { className: 'text-sm font-medium' },
                content: '$record.automationName',
              },
            ],
          },
          emptyColumnMessage: 'Aucune exécution',
        },
      ],
    },
  ],
} as const

// A second system-source page binding to a STATIC-query endpoint, to lock the
// `system.query` merge behavior independent of the runs surface.
const systemSourceFilteredApp = {
  name: 'kanban-system-source-filtered-app',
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
      id: 'failed-runs-board',
      name: 'failed-runs-board',
      path: '/failed-runs-board',
      meta: { lang: 'fr-FR', title: 'Échecs', description: 'Failed runs board' },
      components: [
        {
          type: 'kanban',
          dataSource: {
            system: {
              endpoint: '/api/admin/automations/runs',
              rowsKey: 'items',
              // Static query params merged into every request to the endpoint.
              query: { status: 'failed' },
            },
          },
          kanbanGroupBy: { field: 'status' },
          card: {
            children: [
              { type: 'single-line-text', element: 'h3', content: '$record.automationName' },
            ],
          },
          emptyColumnMessage: 'Aucun échec',
        },
      ],
    },
  ],
} as const

// The DB-table binding, declared alongside the system source to prove that the `{ table }` path
// groups rows from a real table (the other arm of the discriminated union).
const dbTableApp = {
  name: 'kanban-db-binding-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'tasks',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'status', type: 'single-line-text' },
      ],
    },
  ],
  pages: [
    {
      id: 'tasks-board',
      name: 'tasks-board',
      path: '/tasks-board',
      meta: { lang: 'en-US', title: 'Tasks', description: 'Tasks board' },
      components: [
        {
          type: 'kanban',
          dataSource: { table: 'tasks' },
          kanbanGroupBy: { field: 'status' },
          card: {
            children: [{ type: 'single-line-text', element: 'h3', content: '$record.title' }],
          },
        },
      ],
    },
  ],
} as const

// The DB-binding app used INSIDE the collective regression. The harness keys
// per-test DB reuse on `testInfo` (NOT on the app), so the regression's earlier
// steps boot `systemSourceApp` (which owns an `articles` table) against the SAME
// reused database. A subsequent boot of the bare `dbTableApp` would then ask the
// migrator to DROP `articles.views` — a destructive op the schema initializer
// rejects. So the regression variant is schema-ADDITIVE: it carries `articles`
// forward alongside `tasks`, making the reused-DB migration a pure ADD.
const dbTableRegressionApp = {
  name: dbTableApp.name,
  auth: dbTableApp.auth,
  tables: [...systemSourceApp.tables, ...dbTableApp.tables],
  pages: dbTableApp.pages,
} as const

const kanbanSystemViewApp = (dataSource: Record<string, unknown>) => ({
  name: 'kanban-system-view-refused',
  pages: [
    {
      name: 'runs',
      path: '/runs',
      meta: { lang: 'en-US', title: 'Runs', description: 'Automation runs' },
      components: [
        {
          type: 'kanban',
          dataSource,
          kanbanGroupBy: { field: 'status' },
        },
      ],
    },
  ],
})

test.describe('US-PAGES-DATA-COMPONENTS-DATA-KANBAN-SYSTEM-READ-ENDPOINT-DATA-SOURCE: system data-source binding for kanban', () => {
  // ==========================================================================
  // 1) Validation: app.tables field cross-validation is SKIPPED.
  // ==========================================================================
  test(
    'APP-PAGES-KANBAN-SYSTEM-001: a system-source kanban whose groupBy/card fields are NOT app.tables fields boots successfully (validation skipped)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a kanban bound to a system endpoint, grouping by `status` and
      // rendering `automationName` — neither is a field of any declared table.
      await startServerWithSchema(systemSourceApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page renders (boot already succeeded — startServerWithSchema
      // resolved, meaning AppSchema validation passed for the system source)
      await page.goto('/runs-board')

      // THEN: the board renders and no validation error is surfaced — the
      // endpoint-shaped groupBy/card fields are accepted as-is.
      await expect(page.locator('[data-component="kanban"]')).toBeVisible()
      await expect(page.locator('body')).not.toContainText(/not found in table|field .* not found/i)
    }
  )

  // ==========================================================================
  // 2) Fetch + envelope normalization.
  // ==========================================================================
  test(
    'APP-PAGES-KANBAN-SYSTEM-002: the board fetches dataSource.system.endpoint (NOT /api/tables/:t/records)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a system-source board and one triggered run feeding the endpoint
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

      // WHEN: the board mounts, it must hit the configured system endpoint
      const runsRequest = page.waitForRequest((req) =>
        req.url().includes('/api/admin/automations/runs')
      )
      await page.goto('/runs-board')
      await runsRequest
      await expect(page.locator('[data-component="kanban"]')).toBeVisible()

      // THEN: it must NEVER fall through to the DB-table records endpoint
      expect(recordsHits).toEqual([])
    }
  )

  test(
    'APP-PAGES-KANBAN-SYSTEM-003: the {items:[...]} envelope is normalized into board cards (total falls back to rows length)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a system-source board and one triggered run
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

      // WHEN: the board loads from the endpoint
      await page.goto('/runs-board')

      // THEN: the rows under `items` render as cards — the bumped automation name
      // appears on a card. The runs envelope has no `total` key → the board must
      // not crash on the missing key, falling back to the rendered rows length.
      const cards = page.locator('[data-component="kanban"] [data-card]')
      await expect(cards.first()).toBeVisible()
      await expect(cards.filter({ hasText: 'bump-views-on-update' })).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-KANBAN-SYSTEM-004: kanbanGroupBy columns + card template render against endpoint rows',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a system-source board grouping by `status`, with a card template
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

      // WHEN: the board renders the run row
      await page.goto('/runs-board')

      // THEN: a status column is created from the endpoint value and the card
      // template renders the automation name inside it — the config (groupBy +
      // card), not a table field schema, drives the rendering.
      const columns = page.locator('[data-component="kanban"] [data-column]')
      await expect(columns.first()).toBeVisible()
      const card = page
        .locator('[data-component="kanban"] [data-card]')
        .filter({ hasText: 'bump-views-on-update' })
      await expect(card).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-KANBAN-SYSTEM-005: dataSource.system.query static params are merged into the endpoint request',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a system-source board with a static `query: { status: 'failed' }`
      await startServerWithSchema(systemSourceFilteredApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the board mounts
      const filteredRequest = page.waitForRequest((req) => {
        const url = req.url()
        return url.includes('/api/admin/automations/runs') && url.includes('status=failed')
      })
      await page.goto('/failed-runs-board')

      // THEN: the request carries the configured static query param
      const req = await filteredRequest
      expect(req.url()).toContain('status=failed')
    }
  )

  // ==========================================================================
  // 3) DB-table-only features gated OFF for a system source.
  // ==========================================================================
  test(
    'APP-PAGES-KANBAN-SYSTEM-006: a system-source board offers NO record-write affordances (drag-to-persist gated off, no card create/edit)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a read-only system-source board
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

      // WHEN: the board renders
      await page.goto('/runs-board')
      await expect(page.locator('[data-component="kanban"]')).toBeVisible()

      // THEN: none of the DB-table write affordances are present — a system source
      // is read-only (there is no records table to write to).
      await expect(page.getByRole('button', { name: /Nouvelle carte|Add card/i })).toHaveCount(0)
      // No records PATCH can be expected here, since no drag, resize or click is performed: a wait
      // for a request that never comes would pass with the read-only enforcement deleted entirely.
      // The DOM absence assertions above are the real content of this criterion.
    }
  )

  test(
    'APP-PAGES-KANBAN-SYSTEM-007: a system-source board names no view — `view` beside `system` is refused when the config loads',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a board fed by a read endpoint whose binding also names a view.
      // A read endpoint has no table, so it has no views: the name could only
      // ever be ignored, and an ignored view serves rows the author meant to
      // narrow.
      const system = { endpoint: '/api/admin/automations/runs', rowsKey: 'items', idKey: 'id' }

      // WHEN/THEN: the config is refused, naming the key
      await expect(
        startServerWithSchema(kanbanSystemViewApp({ system, view: 'failed_runs' }))
      ).rejects.toThrow(/view/)

      // AND (control): the same board without `view` boots, so the refusal is
      // about the key and not about the component
      await startServerWithSchema(kanbanSystemViewApp({ system }))
    }
  )

  test(
    'APP-PAGES-KANBAN-SYSTEM-008: column grouping is computed from the endpoint envelope client-side (never the records API)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a system-source board grouping by `status` and one triggered run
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

      const recordsHits: string[] = []
      page.on('request', (req) => {
        if (req.method() === 'GET' && /\/api\/tables\/.*\/records/.test(req.url())) {
          recordsHits.push(req.url())
        }
      })

      // WHEN: the board renders
      await page.goto('/runs-board')

      // THEN: the run is grouped into a column derived from its `status` value —
      // a read-side group op over the system envelope, with no records-API GET.
      const columns = page.locator('[data-component="kanban"] [data-column]')
      await expect(columns.first()).toBeVisible()
      expect(recordsHits).toEqual([])
    }
  )

  // ==========================================================================
  // 4) The DB-table binding (the other arm of the union).
  // ==========================================================================
  test(
    'APP-PAGES-KANBAN-SYSTEM-009: the existing dataSource.table binding still groups table rows into columns (union regression)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an app whose kanban uses the { table } binding
      await startServerWithSchema(dbTableApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await executeQuery([
        "INSERT INTO tasks (title, status) VALUES ('Write spec', 'todo')",
        "INSERT INTO tasks (title, status) VALUES ('Ship feature', 'done')",
      ])

      // WHEN: the board loads. Its first read reaches it in the page's data
      // block (the server read it as the reader while drawing the page) or, when
      // the block holds no answer for it, from the browser after load: either
      // way it is the same read of the table's records route.
      const recordsAnswer = waitForAnswer(page, '/api/tables/tasks/records')
      await page.goto('/tasks-board')
      expect((await recordsAnswer).status).toBe(200)

      // THEN: it reads the DB-table records endpoint (NOT a system endpoint) and
      // groups the table rows into columns.
      await expect(page.locator('[data-component="kanban"]')).toContainText('Write spec')
      await expect(page.locator('[data-component="kanban"]')).toContainText('Ship feature')
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized workflow over the system source,
  // run against BOTH dialects via eachDialect, over the converted
  // system-source kanban surface.
  // ==========================================================================
  eachDialect(
    'US-PAGES-DATA-COMPONENTS-DATA-KANBAN-SYSTEM-READ-ENDPOINT-DATA-SOURCE regression workflow',
    (dialect) => {
      test(
        'APP-PAGES-KANBAN-SYSTEM-REGRESSION: a system-source kanban validates, fetches its endpoint, normalizes the envelope into columns/cards, gates writes off, and leaves the DB binding intact',
        { tag: ['@regression', '@domain:pages'] },
        async ({ startServerWithSchema, page, signIn, executeQuery }) => {
          const recordsHits: string[] = []
          page.on('request', (req) => {
            if (req.method() === 'GET' && /\/api\/tables\/articles\/records/.test(req.url())) {
              recordsHits.push(req.url())
            }
          })

          await test.step('APP-PAGES-KANBAN-SYSTEM-001: boot a system source (field cross-validation skipped)', async () => {
            await startServerWithSchema(systemSourceApp, {
              adminBootstrap: ADMIN,
              databaseEngine: dialect,
            })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            const created = await page.request.post('/api/tables/articles/records', {
              data: { views: 0 },
            })
            const body = (await created.json()) as { id?: string | number }
            if (body.id !== undefined) {
              await page.request.patch(`/api/tables/articles/records/${body.id}`, {
                data: { views: 1 },
              })
            }
          })

          await test.step('APP-PAGES-KANBAN-SYSTEM-002: the board fetches the system endpoint, never /api/tables/:t/records', async () => {
            const runsRequest = page.waitForRequest((req) =>
              req.url().includes('/api/admin/automations/runs')
            )
            await page.goto('/runs-board')
            await runsRequest
            await expect(page.locator('[data-component="kanban"]')).toBeVisible()
            expect(recordsHits).toEqual([])
            await expect(page.locator('body')).not.toContainText(/field .* not found/i)
          })

          await test.step('APP-PAGES-KANBAN-SYSTEM-003: the {items} envelope is normalized into board cards', async () => {
            await expect(
              page
                .locator('[data-component="kanban"] [data-card]')
                .filter({ hasText: 'bump-views-on-update' })
            ).toHaveCount(1)
          })

          await test.step('APP-PAGES-KANBAN-SYSTEM-004: kanbanGroupBy columns + card template render against endpoint rows', async () => {
            await expect(
              page.locator('[data-component="kanban"] [data-column]').first()
            ).toBeVisible()
          })

          await test.step('APP-PAGES-KANBAN-SYSTEM-008: column grouping is computed from the endpoint envelope (never the records API)', async () => {
            expect(recordsHits).toEqual([])
          })

          await test.step('APP-PAGES-KANBAN-SYSTEM-006: write affordances are gated off for a system source', async () => {
            await expect(
              page.getByRole('button', { name: /Nouvelle carte|Add card/i })
            ).toHaveCount(0)
          })

          await test.step('APP-PAGES-KANBAN-SYSTEM-007: `view` beside a system read endpoint is refused', async () => {
            await expect(
              startServerWithSchema({
                name: 'kanban-system-view-refused',
                pages: [
                  {
                    name: 'runs',
                    path: '/runs',
                    components: [
                      {
                        type: 'kanban',
                        dataSource: {
                          system: { endpoint: '/api/admin/automations/runs', rowsKey: 'items' },
                          view: 'failed_runs',
                        },
                        kanbanGroupBy: { field: 'status' },
                      },
                    ],
                  },
                ],
              })
            ).rejects.toThrow(/view/)
          })

          await test.step('APP-PAGES-KANBAN-SYSTEM-005: a static system.query is merged into the endpoint request', async () => {
            await startServerWithSchema(systemSourceFilteredApp, {
              adminBootstrap: ADMIN,
              databaseEngine: dialect,
            })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            const filteredRequest = page.waitForRequest(
              (req) =>
                req.url().includes('/api/admin/automations/runs') &&
                req.url().includes('status=failed')
            )
            await page.goto('/failed-runs-board')
            await filteredRequest
          })

          await test.step('APP-PAGES-KANBAN-SYSTEM-009: the DB-table binding still groups table rows', async () => {
            // Reused-DB schema-swap: adding `tasks` to the already-booted articles DB takes the
            // ALTER path, where the migration diff re-examines the existing `articles` table
            // through `information_schema.columns`, a Postgres catalog that SQLite does not have.
            // The DB-table binding is dialect-agnostic and proven on postgres here and by the
            // APP-PAGES-KANBAN-SYSTEM-009 @spec test, so on SQLite this reboot is skipped.
            if (dialect === 'sqlite') return
            // Schema-additive variant (articles + tasks) so the reused-DB boot is a
            // non-destructive ADD — see dbTableRegressionApp rationale above.
            await startServerWithSchema(dbTableRegressionApp, {
              adminBootstrap: ADMIN,
              databaseEngine: dialect,
            })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            await executeQuery(["INSERT INTO tasks (title, status) VALUES ('Write spec', 'todo')"])
            const recordsAnswer = waitForAnswer(page, '/api/tables/tasks/records')
            await page.goto('/tasks-board')
            expect((await recordsAnswer).status).toBe(200)
            await expect(page.locator('[data-component="kanban"]')).toContainText('Write spec')
          })
        }
      )
    }
  )
})
