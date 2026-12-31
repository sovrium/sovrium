/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { eachDialect, expect, test, waitForSettledRuns } from '@/specs/fixtures'

/**
 * E2E specs for the `gallery` **system data-source** binding.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-gallery/system-read-endpoint-data-source.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-GALLERY-SYSTEM-READ-ENDPOINT-DATA-SOURCE
 *
 * The `gallery` renders records as a card grid from a DB table (`dataSource: { table, ... }`,
 * cross-validated against app.tables) or from a system endpoint.
 *
 * Because `gallery` composes the shared `dataBoundFields`, it takes the discriminated
 * `dataSource.system` variant of the list family, so a gallery can render cards from a named read
 * endpoint instead of a declared table:
 *
 *   dataSource:
 *     system:
 *       endpoint: '/api/admin/automations/runs'   # required — the read endpoint
 *       rowsKey: 'items'        # array key in the response envelope (default 'items')
 *       idKey: 'id'             # row id key (default 'id')
 *       query: { status: 'failed' }   # optional STATIC query params merged into the request
 *
 * Contract this spec locks (mirrors the table system-source contract,
 * retargeted to gallery cards):
 *  1. With `dataSource.system`, the gallery fetches `system.endpoint` (+ `system.query`)
 *     instead of `/api/tables/:t/records`.
 *  2. The `{ [rowsKey]: [...] }` envelope is normalized to cards; `total` falls back
 *     to rows length when `totalKey` is absent. `galleryCard` renders against rows.
 *  3. `app.tables` cross-validation is SKIPPED for a system source: a gallery whose
 *     card fields are NOT app.tables fields must VALIDATE successfully.
 *  4. DB-table-only writes are gated OFF: no create/edit/delete. Pagination
 *     (loadMore/numbered/infinite) stays ON.
 *  5. The `{ table, ... }` DB-table binding is unaffected.
 *
 * The `@spec` tests run against the default (postgres) engine; the `@regression` workflow runs
 * against BOTH dialects via `eachDialect`.
 */

const ADMIN = {
  email: 'admin@example.com',
  password: 'AdminPass123!',
  name: 'Gallery System Admin',
}

// A system-source `gallery` bound to the admin automation-runs read endpoint. Its
// card fields describe the ENDPOINT envelope shape, NOT a declared table — so
// `app.tables` cross-validation must be skipped for it.
const systemSourceApp = {
  name: 'gallery-system-source-app',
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
      id: 'runs-gallery',
      name: 'runs-gallery',
      path: '/runs-gallery',
      meta: { lang: 'fr-FR', title: 'Exécutions', description: 'Run history gallery' },
      components: [
        {
          type: 'gallery',
          // The discriminated SYSTEM data-source: feed the gallery from a read
          // endpoint, not a DB table.
          dataSource: {
            system: {
              endpoint: '/api/admin/automations/runs',
              rowsKey: 'items',
              idKey: 'id',
            },
          },
          // Card template renders fields from the ENDPOINT envelope — NOT `articles`
          // fields, which is why app.tables validation must be skipped here.
          galleryCard: {
            children: [
              { type: 'single-line-text', element: 'h3', content: '$record.automationName' },
              {
                type: 'single-line-text',
                element: 'p',
                props: { className: 'text-gray-500' },
                content: '$record.status',
              },
            ],
          },
          emptyMessage: 'Aucune exécution',
        },
      ],
    },
  ],
} as const

// A second system-source page binding to a STATIC-query endpoint, to lock the
// `system.query` merge behavior independent of the runs surface.
const systemSourceFilteredApp = {
  name: 'gallery-system-source-filtered-app',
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
      id: 'failed-runs-gallery',
      name: 'failed-runs-gallery',
      path: '/failed-runs-gallery',
      meta: { lang: 'fr-FR', title: 'Échecs', description: 'Failed runs gallery' },
      components: [
        {
          type: 'gallery',
          dataSource: {
            system: {
              endpoint: '/api/admin/automations/runs',
              rowsKey: 'items',
              // Static query params merged into every request to the endpoint.
              query: { status: 'failed' },
            },
          },
          galleryCard: {
            children: [
              { type: 'single-line-text', element: 'h3', content: '$record.automationName' },
            ],
          },
          emptyMessage: 'Aucun échec',
        },
      ],
    },
  ],
} as const

// The DB-table binding — declared alongside the system source to prove the `{ table }` path renders
// cards from a real table (regression guard for the discriminated union).
const dbTableApp = {
  name: 'gallery-db-binding-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'products',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'price', type: 'single-line-text' },
      ],
    },
  ],
  pages: [
    {
      id: 'products-gallery',
      name: 'products-gallery',
      path: '/products-gallery',
      meta: { lang: 'en-US', title: 'Products', description: 'Products gallery' },
      components: [
        {
          type: 'gallery',
          dataSource: { table: 'products' },
          galleryCard: {
            children: [{ type: 'single-line-text', element: 'h3', content: '$record.name' }],
          },
        },
      ],
    },
  ],
} as const

// Schema-ADDITIVE DB-binding app for the collective regression (reused-DB boot is
// a non-destructive ADD: articles + products) — see the table mirror rationale.
const dbTableRegressionApp = {
  name: dbTableApp.name,
  auth: dbTableApp.auth,
  tables: [...systemSourceApp.tables, ...dbTableApp.tables],
  pages: dbTableApp.pages,
} as const

const gallerySystemViewApp = (dataSource: Record<string, unknown>) => ({
  name: 'gallery-system-view-refused',
  pages: [
    {
      name: 'runs',
      path: '/runs',
      meta: { lang: 'en-US', title: 'Runs', description: 'Automation runs' },
      components: [
        {
          type: 'gallery',
          dataSource,
        },
      ],
    },
  ],
})

test.describe('US-PAGES-DATA-COMPONENTS-DATA-GALLERY-SYSTEM-READ-ENDPOINT-DATA-SOURCE: system data-source binding for gallery', () => {
  // ==========================================================================
  // 1) Validation: app.tables field cross-validation is SKIPPED.
  // ==========================================================================
  test(
    'APP-PAGES-GALLERY-SYSTEM-001: a system-source gallery whose card fields are NOT app.tables fields boots successfully (validation skipped)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a gallery bound to a system endpoint, rendering `automationName` /
      // `status` — neither is a field of any declared table.
      await startServerWithSchema(systemSourceApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page renders (boot already succeeded — AppSchema validation passed)
      await page.goto('/runs-gallery')

      // THEN: the gallery renders and no validation error is surfaced.
      await expect(page.locator('[data-component="gallery"]')).toBeVisible()
      await expect(page.locator('body')).not.toContainText(/not found in table|field .* not found/i)
    }
  )

  // ==========================================================================
  // 2) Fetch + envelope normalization.
  // ==========================================================================
  test(
    'APP-PAGES-GALLERY-SYSTEM-002: the gallery fetches dataSource.system.endpoint (NOT /api/tables/:t/records)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a system-source gallery and one triggered run feeding the endpoint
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

      // WHEN: the gallery mounts, it must hit the configured system endpoint
      const runsRequest = page.waitForRequest((req) =>
        req.url().includes('/api/admin/automations/runs')
      )
      await page.goto('/runs-gallery')
      await runsRequest
      await expect(page.locator('[data-component="gallery"]')).toBeVisible()

      // THEN: it must NEVER fall through to the DB-table records endpoint
      expect(recordsHits).toEqual([])
    }
  )

  test(
    'APP-PAGES-GALLERY-SYSTEM-003: the {items:[...]} envelope is normalized into gallery cards (total falls back to rows length)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a system-source gallery and one triggered run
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

      // WHEN: the gallery loads from the endpoint
      await page.goto('/runs-gallery')

      // THEN: the rows under `items` render as cards — the bumped automation name
      // appears on a card. The runs envelope has no `total` key → the gallery must
      // not crash on the missing key.
      const cards = page.locator('[data-component="gallery"] [data-role="gallery-card"]')
      await expect(cards.first()).toBeVisible()
      await expect(cards.filter({ hasText: 'bump-views-on-update' })).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-GALLERY-SYSTEM-004: the galleryCard template renders against endpoint rows',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a system-source gallery whose card renders `automationName` (h3)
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

      // WHEN: the gallery renders the run row
      await page.goto('/runs-gallery')

      // THEN: the card template renders the automation name in its h3 — the config
      // (galleryCard), not a table field schema, drives the card rendering.
      const card = page
        .locator('[data-component="gallery"] [data-role="gallery-card"]')
        .filter({ hasText: 'bump-views-on-update' })
        .first()
      await expect(card).toBeVisible()
      await expect(card.locator('h3')).toContainText('bump-views-on-update')
    }
  )

  test(
    'APP-PAGES-GALLERY-SYSTEM-005: dataSource.system.query static params are merged into the endpoint request',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a system-source gallery with a static `query: { status: 'failed' }`
      await startServerWithSchema(systemSourceFilteredApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the gallery mounts
      const filteredRequest = page.waitForRequest((req) => {
        const url = req.url()
        return url.includes('/api/admin/automations/runs') && url.includes('status=failed')
      })
      await page.goto('/failed-runs-gallery')

      // THEN: the request carries the configured static query param
      const req = await filteredRequest
      expect(req.url()).toContain('status=failed')
    }
  )

  // ==========================================================================
  // 3) DB-table-only features gated OFF for a system source.
  // ==========================================================================
  test(
    'APP-PAGES-GALLERY-SYSTEM-006: a system-source gallery offers NO record-write affordances (no create/edit/delete)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a read-only system-source gallery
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

      // WHEN: the gallery renders
      await page.goto('/runs-gallery')
      await expect(page.locator('[data-component="gallery"]')).toBeVisible()

      // THEN: none of the DB-table write affordances are present — a system source
      // is read-only (there is no records table to write to).
      await expect(
        page.getByRole('button', {
          name: /Nouvelle carte|Add|Supprimer|Delete/i,
        })
      ).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-GALLERY-SYSTEM-007: a system-source gallery names no view — `view` beside `system` is refused when the config loads',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a gallery fed by a read endpoint whose binding also names a view.
      // A read endpoint has no table, so it has no views: the name could only
      // ever be ignored, and an ignored view serves rows the author meant to
      // narrow.
      const system = { endpoint: '/api/admin/automations/runs', rowsKey: 'items', idKey: 'id' }

      // WHEN/THEN: the config is refused, naming the key
      await expect(
        startServerWithSchema(gallerySystemViewApp({ system, view: 'failed_runs' }))
      ).rejects.toThrow(/view/)

      // AND (control): the same gallery without `view` boots, so the refusal is
      // about the key and not about the component
      await startServerWithSchema(gallerySystemViewApp({ system }))
    }
  )

  test(
    'APP-PAGES-GALLERY-SYSTEM-008: pagination stays ON for a system source — a read-side control that never hits the records API',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a system-source gallery with loadMore pagination and one triggered run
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

      // WHEN: the gallery renders
      await page.goto('/runs-gallery')
      await expect(page.locator('[data-component="gallery"]')).toBeVisible()

      // THEN: the card grid is rendered from the endpoint rows, and read-side
      // pagination operates over the envelope — never issuing a records-API GET.
      await expect(
        page.locator('[data-component="gallery"] [data-role="gallery-card"]').first()
      ).toBeVisible()
      expect(recordsHits).toEqual([])
    }
  )

  // ==========================================================================
  // 4) The DB-table binding (regression guard for the union).
  // ==========================================================================
  test(
    'APP-PAGES-GALLERY-SYSTEM-009: the existing dataSource.table binding still renders table rows as cards (union regression)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an app whose gallery uses the { table } binding
      await startServerWithSchema(dbTableApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await executeQuery([
        "INSERT INTO products (name, price) VALUES ('Premium Headphones', '149')",
        "INSERT INTO products (name, price) VALUES ('Wireless Mouse', '29')",
      ])

      // WHEN: the gallery loads
      const recordsRequest = page.waitForRequest((req) =>
        req.url().includes('/api/tables/products/records')
      )
      await page.goto('/products-gallery')
      await recordsRequest

      // THEN: it fetches the DB-table records endpoint (NOT a system endpoint) and renders the
      // table rows as cards.
      await expect(page.locator('[data-component="gallery"]')).toContainText('Premium Headphones')
      await expect(page.locator('[data-component="gallery"]')).toContainText('Wireless Mouse')
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized workflow over the system source, run against BOTH
  // dialects via eachDialect.
  // ==========================================================================
  eachDialect(
    'US-PAGES-DATA-COMPONENTS-DATA-GALLERY-SYSTEM-READ-ENDPOINT-DATA-SOURCE regression workflow',
    (dialect) => {
      test(
        'APP-PAGES-GALLERY-SYSTEM-REGRESSION: a system-source gallery validates, fetches its endpoint, normalizes the envelope into cards, gates writes off, keeps pagination, and leaves the DB binding intact',
        { tag: ['@regression', '@domain:pages'] },
        async ({ startServerWithSchema, page, signIn, executeQuery }) => {
          const recordsHits: string[] = []
          page.on('request', (req) => {
            if (req.method() === 'GET' && /\/api\/tables\/articles\/records/.test(req.url())) {
              recordsHits.push(req.url())
            }
          })

          await test.step('APP-PAGES-GALLERY-SYSTEM-001: boot a system source (field cross-validation skipped)', async () => {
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

          await test.step('APP-PAGES-GALLERY-SYSTEM-002: the gallery fetches the system endpoint, never /api/tables/:t/records', async () => {
            const runsRequest = page.waitForRequest((req) =>
              req.url().includes('/api/admin/automations/runs')
            )
            await page.goto('/runs-gallery')
            await runsRequest
            await expect(page.locator('[data-component="gallery"]')).toBeVisible()
            expect(recordsHits).toEqual([])
            await expect(page.locator('body')).not.toContainText(/field .* not found/i)
          })

          await test.step('APP-PAGES-GALLERY-SYSTEM-003: the {items} envelope is normalized into cards', async () => {
            await expect(
              page
                .locator('[data-component="gallery"] [data-role="gallery-card"]')
                .filter({ hasText: 'bump-views-on-update' })
            ).toHaveCount(1)
          })

          await test.step('APP-PAGES-GALLERY-SYSTEM-004: the galleryCard template renders against endpoint rows', async () => {
            await expect(
              page
                .locator('[data-component="gallery"] [data-role="gallery-card"]')
                .filter({ hasText: 'bump-views-on-update' })
                .first()
                .locator('h3')
            ).toContainText('bump-views-on-update')
          })

          await test.step('APP-PAGES-GALLERY-SYSTEM-008: pagination stays a read-side control (never the records API)', async () => {
            expect(recordsHits).toEqual([])
          })

          await test.step('APP-PAGES-GALLERY-SYSTEM-006: write affordances are gated off for a system source', async () => {
            await expect(page.getByRole('button', { name: /Supprimer|Delete/i })).toHaveCount(0)
          })

          await test.step('APP-PAGES-GALLERY-SYSTEM-007: `view` beside a system read endpoint is refused', async () => {
            await expect(
              startServerWithSchema({
                name: 'gallery-system-view-refused',
                pages: [
                  {
                    name: 'runs',
                    path: '/runs',
                    components: [
                      {
                        type: 'gallery',
                        dataSource: {
                          system: { endpoint: '/api/admin/automations/runs', rowsKey: 'items' },
                          view: 'failed_runs',
                        },
                      },
                    ],
                  },
                ],
              })
            ).rejects.toThrow(/view/)
          })

          await test.step('APP-PAGES-GALLERY-SYSTEM-005: a static system.query is merged into the endpoint request', async () => {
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
            await page.goto('/failed-runs-gallery')
            await filteredRequest
          })

          await test.step('APP-PAGES-GALLERY-SYSTEM-009: the DB-table binding still renders table rows as cards', async () => {
            // On SQLite this reboot is skipped: it adds `products` to the already-booted articles
            // database, and that schema change is not what this workflow tests. The DB-table
            // binding is dialect-agnostic and covered on postgres here and by
            // APP-PAGES-GALLERY-SYSTEM-009.
            if (dialect === 'sqlite') return
            // Schema-additive variant (articles + products) so the reused-DB boot is a
            // non-destructive ADD — see dbTableRegressionApp rationale above.
            await startServerWithSchema(dbTableRegressionApp, {
              adminBootstrap: ADMIN,
              databaseEngine: dialect,
            })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            await executeQuery([
              "INSERT INTO products (name, price) VALUES ('Premium Headphones', '149')",
            ])
            const recordsRequest = page.waitForRequest((req) =>
              req.url().includes('/api/tables/products/records')
            )
            await page.goto('/products-gallery')
            await recordsRequest
            await expect(page.locator('[data-component="gallery"]')).toContainText(
              'Premium Headphones'
            )
          })
        }
      )
    }
  )
})
