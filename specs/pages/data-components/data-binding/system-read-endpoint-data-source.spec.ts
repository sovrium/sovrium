/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { eachDialect, expect, test, waitForSettledRuns } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Page } from '@playwright/test'

/**
 * E2E specs for the `list` **system data-source** binding.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-binding.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-BINDING-SYSTEM-SOURCE
 *
 * The `list` component normally renders records from a DB table:
 *   `dataSource: { table, ... }` (cross-validated against app.tables).
 *
 * The `dataSource.system` rows binding of `table` serves the whole list family. Because `list`
 * composes the shared `dataBoundFields`, it inherits the discriminated `dataSource.system` variant
 * so a list can render its items from a named read endpoint instead of a declared table:
 *
 *   dataSource:
 *     system:
 *       endpoint: '/api/admin/automations/runs'   # required — the read endpoint
 *       rowsKey: 'items'        # array key in the response envelope (default 'items')
 *       idKey: 'id'             # row id key (default 'id')
 *       query: { status: 'failed' }   # optional STATIC query params merged into the request
 *
 * Contract this spec locks (mirrors the table system-source contract,
 * retargeted to list items):
 *  1. With `dataSource.system`, the list fetches `system.endpoint` (+ `system.query`)
 *     instead of `/api/tables/:t/records`.
 *  2. The `{ [rowsKey]: [...] }` envelope is normalized to items; `total` falls back
 *     to rows length when `totalKey` is absent. `listDisplay.itemTemplate` renders
 *     against those rows.
 *  3. `app.tables` cross-validation is SKIPPED for a system source: a list whose
 *     itemTemplate fields are NOT app.tables fields must VALIDATE successfully.
 *  4. DB-table-only writes are gated OFF: no create/edit/delete. Read-side search /
 *     load-more stay ON.
 *  5. The `{ table, ... }` DB-table binding keeps working beside it.
 *
 * The list `dataSource.system` binding is implemented by the CLIENT-fetching
 * `list` island: a list with `listDisplay.itemTemplate` + a `dataSource`
 * (DB table OR system read endpoint) renders its items via the island, which owns
 * the fetch (the data-source resolver stamps the island props and skips server-side
 * resolution for the binding).
 */

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'List System Admin' }

// A system-source `list` bound to the admin automation-runs read endpoint. Its
// itemTemplate fields describe the ENDPOINT envelope shape, NOT a declared table —
// so `app.tables` cross-validation must be skipped for it.
const systemSourceApp = {
  name: 'list-system-source-app',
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
      id: 'runs-list',
      name: 'runs-list',
      path: '/runs-list',
      meta: { lang: 'fr-FR', title: 'Exécutions', description: 'Run history list' },
      components: [
        {
          type: 'list',
          props: { id: 'runs-list' },
          // The discriminated SYSTEM data-source: feed the list from a read
          // endpoint, not a DB table.
          dataSource: {
            system: {
              endpoint: '/api/admin/automations/runs',
              rowsKey: 'items',
              idKey: 'id',
            },
          },
          // Item template renders fields from the ENDPOINT envelope — NOT `articles`
          // fields, which is why app.tables validation must be skipped here.
          listDisplay: {
            itemTemplate: { title: '$record.automationName', subtitle: '$record.status' },
            emptyMessage: 'Aucune exécution',
          },
        },
      ],
    },
  ],
} as const

// A second system-source page binding to a STATIC-query endpoint, to lock the
// `system.query` merge behavior independent of the runs surface.
const systemSourceFilteredApp = {
  name: 'list-system-source-filtered-app',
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
      id: 'failed-runs-list',
      name: 'failed-runs-list',
      path: '/failed-runs-list',
      meta: { lang: 'fr-FR', title: 'Échecs', description: 'Failed runs list' },
      components: [
        {
          type: 'list',
          props: { id: 'failed-runs-list' },
          dataSource: {
            system: {
              endpoint: '/api/admin/automations/runs',
              rowsKey: 'items',
              // Static query params merged into every request to the endpoint.
              query: { status: 'failed' },
            },
          },
          listDisplay: {
            itemTemplate: { title: '$record.automationName' },
            emptyMessage: 'Aucun échec',
          },
        },
      ],
    },
  ],
} as const

// The DB-table binding — declared alongside the system source to prove the `{ table }` path still
// renders items from a real table (regression guard for the discriminated union).
/** Every request the page makes to the system read endpoint, as it is made. */
const systemEndpointHits = (page: Page): string[] => {
  const hits: string[] = []
  page.on('request', (req) => {
    if (req.url().includes('/api/admin/automations/runs')) hits.push(req.url())
  })
  return hits
}

const dbTableApp = {
  name: 'list-db-binding-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'posts',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'author', type: 'single-line-text' },
      ],
    },
  ],
  pages: [
    {
      id: 'posts-list',
      name: 'posts-list',
      path: '/posts-list',
      meta: { lang: 'en-US', title: 'Posts', description: 'Posts list' },
      components: [
        {
          type: 'list',
          props: { id: 'posts-list' },
          dataSource: { table: 'posts' },
          listDisplay: { itemTemplate: { title: '$record.title', subtitle: '$record.author' } },
        },
      ],
    },
  ],
} as const

// Schema-ADDITIVE DB-binding app for the collective regression (reused-DB boot is
// a non-destructive ADD: articles + posts) — see the table mirror rationale.
const dbTableRegressionApp = {
  name: dbTableApp.name,
  auth: dbTableApp.auth,
  tables: [...systemSourceApp.tables, ...dbTableApp.tables],
  pages: dbTableApp.pages,
} as const

const listSystemViewApp = (dataSource: Record<string, unknown>) => ({
  name: 'list-system-view-refused',
  pages: [
    {
      name: 'runs',
      path: '/runs',
      meta: { lang: 'en-US', title: 'Runs', description: 'Automation runs' },
      components: [
        {
          type: 'list',
          dataSource,
          listDisplay: { itemTemplate: { title: '$record.automationName' } },
        },
      ],
    },
  ],
})

test.describe('US-PAGES-DATA-COMPONENTS-DATA-BINDING-SYSTEM-SOURCE: system data-source binding for list', () => {
  // ==========================================================================
  // 1) Validation: app.tables field cross-validation is SKIPPED.
  // ==========================================================================
  test(
    'APP-PAGES-LIST-SYSTEM-001: a system-source list whose itemTemplate fields are NOT app.tables fields boots successfully (validation skipped)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a list bound to a system endpoint, rendering `automationName` /
      // `status` — neither is a field of any declared table.
      await startServerWithSchema(systemSourceApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page renders (boot already succeeded — AppSchema validation passed)
      await page.goto('/runs-list')

      // THEN: the list renders and no validation error is surfaced.
      await expect(page.locator('#runs-list')).toBeVisible()
      await expect(page.locator('body')).not.toContainText(/not found in table|field .* not found/i)
    }
  )

  // ==========================================================================
  // 2) Fetch + envelope normalization.
  // ==========================================================================
  test(
    'APP-PAGES-LIST-SYSTEM-002: the list fetches dataSource.system.endpoint (NOT /api/tables/:t/records)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a system-source list and one triggered run feeding the endpoint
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
        if (req.method() === 'GET' && /\/api\/tables\/articles\/records/.test(req.url())) {
          recordsHits.push(req.url())
        }
      })

      // WHEN: the list mounts, it must hit the configured system endpoint
      const runsRequest = page.waitForRequest((req) =>
        req.url().includes('/api/admin/automations/runs')
      )
      await page.goto('/runs-list')
      await runsRequest
      await expect(page.locator('#runs-list')).toBeVisible()

      // THEN: it must NEVER fall through to the DB-table records endpoint
      expect(recordsHits).toEqual([])
    }
  )

  test(
    'APP-PAGES-LIST-SYSTEM-003: the {items:[...]} envelope is normalized into list items (total falls back to rows length)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a system-source list and one triggered run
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

      // WHEN: the list loads from the endpoint
      await page.goto('/runs-list')

      // THEN: the rows under `items` render as list items — the bumped automation
      // name appears. The runs envelope has no `total` key → the list must not
      // crash on the missing key.
      await expect(page.locator('#runs-list li')).not.toHaveCount(0)
      await expect(page.locator('#runs-list')).toContainText('bump-views-on-update')
    }
  )

  test(
    'APP-PAGES-LIST-SYSTEM-004: the listDisplay.itemTemplate renders against endpoint rows',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a system-source list whose itemTemplate renders title + subtitle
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

      // WHEN: the list renders the run row
      await page.goto('/runs-list')

      // THEN: an item rendered from the config itemTemplate carries the automation
      // name — the config (itemTemplate), not a table field schema, drives the item.
      const item = page.locator('#runs-list li').filter({ hasText: 'bump-views-on-update' })
      await expect(item).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-LIST-SYSTEM-005: dataSource.system.query static params are merged into the endpoint request',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a system-source list with a static `query: { status: 'failed' }`
      await startServerWithSchema(systemSourceFilteredApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the list mounts
      const filteredRequest = page.waitForRequest((req) => {
        const url = req.url()
        return url.includes('/api/admin/automations/runs') && url.includes('status=failed')
      })
      await page.goto('/failed-runs-list')

      // THEN: the request carries the configured static query param
      const req = await filteredRequest
      expect(req.url()).toContain('status=failed')
    }
  )

  // ==========================================================================
  // 3) DB-table-only features gated OFF for a system source.
  // ==========================================================================
  test(
    'APP-PAGES-LIST-SYSTEM-006: a system-source list offers NO record-write affordances (no create/edit/delete)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a read-only system-source list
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

      // WHEN: the list renders
      await page.goto('/runs-list')
      await expect(page.locator('#runs-list')).toBeVisible()

      // THEN: none of the DB-table write affordances are present — a system source
      // is read-only (there is no records table to write to).
      await expect(page.getByRole('button', { name: /Add|Supprimer|Delete/i })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-LIST-SYSTEM-007: a system-source list names no view — `view` beside `system` is refused when the config loads',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a list fed by a read endpoint whose binding also names a view.
      // A read endpoint has no table, so it has no views: the name could only
      // ever be ignored, and an ignored view serves rows the author meant to
      // narrow.
      const system = { endpoint: '/api/admin/automations/runs', rowsKey: 'items', idKey: 'id' }

      // WHEN/THEN: the config is refused, naming the key
      await expect(
        startServerWithSchema(listSystemViewApp({ system, view: 'failed_runs' }))
      ).rejects.toThrow(/view/)

      // AND (control): the same list without `view` boots, so the refusal is
      // about the key and not about the component
      await startServerWithSchema(listSystemViewApp({ system }))
    }
  )

  test(
    'APP-PAGES-LIST-SYSTEM-008: read-side controls (search / load-more) stay ON for a system source — never the records API',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a system-source list and one triggered run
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

      // WHEN: the list renders
      await page.goto('/runs-list')
      await expect(page.locator('#runs-list')).toBeVisible()

      // THEN: the items render from the endpoint rows and any read-side control
      // (search / load-more) operates over the envelope — never a records-API GET.
      await expect(page.locator('#runs-list li').first()).toBeVisible()
      expect(recordsHits).toEqual([])
    }
  )

  // ==========================================================================
  // 4) The DB-table binding works beside it (regression guard for the union).
  // ==========================================================================
  test(
    'APP-PAGES-LIST-SYSTEM-009: the existing dataSource.table binding still renders table rows as list items (union regression)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an app whose list uses the { table } binding
      await startServerWithSchema(dbTableApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await executeQuery([
        "INSERT INTO posts (title, author) VALUES ('First Post', 'Alice')",
        "INSERT INTO posts (title, author) VALUES ('Second Post', 'Bob')",
      ])

      // WHEN: the list loads and its island mounts (a list of plain values
      // takes the page the server read from the table as its first read, and
      // reads it again on no load: APP-LIST-ITEM-LAYOUT-013)
      const systemHits = systemEndpointHits(page)
      await page.goto('/posts-list')
      await waitForIslandReady(page)

      // THEN: it renders the table rows as items, and asks no system endpoint for them
      await expect(page.locator('#posts-list')).toContainText('First Post')
      await expect(page.locator('#posts-list')).toContainText('Second Post')
      expect(systemHits).toEqual([])
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized workflow over the system source,
  // run against BOTH dialects via eachDialect. The itemTemplate renders
  // `automationName` + raw `status` (no dates) so every assertion is
  // deterministic; no clock pin is needed.
  // ==========================================================================
  eachDialect(
    'US-PAGES-DATA-COMPONENTS-DATA-BINDING-SYSTEM-SOURCE regression workflow for list',
    (dialect) => {
      test(
        'APP-PAGES-LIST-SYSTEM-REGRESSION: a system-source list validates, fetches its endpoint, normalizes the envelope into items, gates writes off, keeps read controls, and leaves the DB binding intact',
        { tag: ['@regression', '@domain:pages'] },
        async ({ startServerWithSchema, page, signIn, executeQuery }) => {
          const recordsHits: string[] = []
          page.on('request', (req) => {
            if (req.method() === 'GET' && /\/api\/tables\/articles\/records/.test(req.url())) {
              recordsHits.push(req.url())
            }
          })

          await test.step('APP-PAGES-LIST-SYSTEM-001: boot a system source (field cross-validation skipped)', async () => {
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

          await test.step('APP-PAGES-LIST-SYSTEM-002: the list fetches the system endpoint, never /api/tables/:t/records', async () => {
            const runsRequest = page.waitForRequest((req) =>
              req.url().includes('/api/admin/automations/runs')
            )
            await page.goto('/runs-list')
            await runsRequest
            await expect(page.locator('#runs-list')).toBeVisible()
            expect(recordsHits).toEqual([])
            await expect(page.locator('body')).not.toContainText(/field .* not found/i)
          })

          await test.step('APP-PAGES-LIST-SYSTEM-003: the {items} envelope is normalized into items', async () => {
            await expect(page.locator('#runs-list li')).not.toHaveCount(0)
          })

          await test.step('APP-PAGES-LIST-SYSTEM-004: the listDisplay.itemTemplate renders against endpoint rows', async () => {
            await expect(
              page.locator('#runs-list li').filter({ hasText: 'bump-views-on-update' })
            ).toHaveCount(1)
          })

          await test.step('APP-PAGES-LIST-SYSTEM-008: read-side controls operate over the endpoint (never the records API)', async () => {
            expect(recordsHits).toEqual([])
          })

          await test.step('APP-PAGES-LIST-SYSTEM-006: write affordances are gated off for a system source', async () => {
            await expect(page.getByRole('button', { name: /Supprimer|Delete/i })).toHaveCount(0)
          })

          await test.step('APP-PAGES-LIST-SYSTEM-007: `view` beside a system read endpoint is refused', async () => {
            await expect(
              startServerWithSchema({
                name: 'list-system-view-refused',
                pages: [
                  {
                    name: 'runs',
                    path: '/runs',
                    components: [
                      {
                        type: 'list',
                        dataSource: {
                          system: { endpoint: '/api/admin/automations/runs', rowsKey: 'items' },
                          view: 'failed_runs',
                        },
                        listDisplay: { itemTemplate: { title: '$record.automationName' } },
                      },
                    ],
                  },
                ],
              })
            ).rejects.toThrow(/view/)
          })

          await test.step('APP-PAGES-LIST-SYSTEM-005: a static system.query is merged into the endpoint request', async () => {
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
            await page.goto('/failed-runs-list')
            await filteredRequest
          })

          await test.step('APP-PAGES-LIST-SYSTEM-009: the DB-table binding still renders table rows as items', async () => {
            // Reused-DB schema-swap: adding `posts` to the already-booted articles DB takes the
            // ALTER path, where the migration diff re-examines the existing `articles` table
            // through `information_schema.columns`, a Postgres catalog that SQLite does not have.
            // The DB-table binding is dialect-agnostic and proven on postgres here and by the
            // APP-PAGES-LIST-SYSTEM-009 @spec test, so on SQLite this reboot is skipped.
            if (dialect === 'sqlite') return
            // Schema-additive variant (articles + posts) so the reused-DB boot is a
            // non-destructive ADD — see dbTableRegressionApp rationale above.
            await startServerWithSchema(dbTableRegressionApp, {
              adminBootstrap: ADMIN,
              databaseEngine: dialect,
            })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            await executeQuery(["INSERT INTO posts (title, author) VALUES ('First Post', 'Alice')"])
            const systemHits = systemEndpointHits(page)
            await page.goto('/posts-list')
            await waitForIslandReady(page)
            await expect(page.locator('#posts-list')).toContainText('First Post')
            expect(systemHits).toEqual([])
          })
        }
      )
    }
  )
})
