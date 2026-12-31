/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { eachDialect, expect, test, waitForSettledRuns } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

/**
 * E2E specs for the PAGE-LEVEL system DETAIL/single binding.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-binding.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-BINDING-SYSTEM-DETAIL
 *
 * The page-level `dataSource` binds a page to a single DB record via `{ table, mode: single, param
 * }` (`US-PAGES-DATA-COMPONENTS-DATA-BINDING-004`), or to a system DETAIL endpoint:
 * `DataSourceSchema ∪ { system: SystemDetailSourceSchema }`. With `dataSource.system`, a page
 * resolves its single record from that endpoint (the route id injected into the `:param`
 * placeholder) instead of `/api/tables/:t/records/:id`, then exposes it as the page's `$record`
 * context for descendant components.
 *
 * Contract this spec locks:
 *  1. A page-level `dataSource.system` fetches `system.endpoint` (route id injected),
 *     never the records API, and exposes the resolved record as `$record.*`.
 *  2. With `recordKey` omitted the record is the top-level body; `$record.*`
 *     resolves multiple fields.
 *  3. The `{ table, mode: single, param }` page-level binding resolves a DB record beside it
 *    (discriminated-union regression for PageSchema).
 *
 * The DB-binding `mode: single` specs live in the sibling `single-record-detail-view.spec.ts`.
 */

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Page System Admin' }

// A page whose PAGE-LEVEL dataSource binds to the run DETAIL endpoint. The route id
// (`:id`) is injected into the endpoint slot via `param: 'id'`, and the resolved
// run is exposed as `$record.*` to descendant text components. The `articles`
// table + automation exist only so a real run exists to resolve.
const pageSystemApp = {
  name: 'page-system-detail-app',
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
      id: 'run-detail',
      name: 'run-detail',
      path: '/runs/:id',
      meta: { lang: 'en-US', title: 'Run', description: 'Automation run detail' },
      // Page-level single-record binding to a SYSTEM detail endpoint.
      dataSource: {
        system: { endpoint: '/api/admin/automations/runs/:id', param: 'id' },
      },
      components: [
        { type: 'text', props: { id: 'run-name' }, content: '$record.automationName' },
        { type: 'text', props: { id: 'run-status' }, content: '$record.status' },
      ],
    },
  ],
} as const

// The page-level DB-table single binding — declared to prove the `{ table, mode: single, param }`
// page-level path resolves beside the system one (regression guard for the discriminated union on
// PageSchema.dataSource).
const pageDbSingleApp = {
  name: 'page-db-single-app',
  tables: [
    {
      name: 'posts',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'slug', type: 'single-line-text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'post-detail',
      name: 'post-detail',
      path: '/posts/:slug',
      meta: { lang: 'en-US', title: 'Post', description: 'Post detail' },
      dataSource: { table: 'posts', mode: 'single', param: 'slug' },
      components: [{ type: 'text', props: { id: 'post-title' }, content: '$record.title' }],
    },
  ],
} as const

// Schema-ADDITIVE DB-binding app for the collective regression (reused-DB boot is a
// non-destructive ADD: articles + posts) — see the gallery system-source mirror
// rationale. Keeps the page-system auth so the reused DB (booted with auth) stays
// consistent.
const pageDbSingleRegressionApp = {
  name: pageDbSingleApp.name,
  auth: pageSystemApp.auth,
  tables: [...pageSystemApp.tables, ...pageDbSingleApp.tables],
  pages: pageDbSingleApp.pages,
} as const

// Trigger one run and return its id (read from the runs read endpoint). Requires an
// authenticated admin (the /api/admin/* endpoints are admin-guarded).
async function triggerRunAndGetId(page: Page): Promise<string> {
  const created = await page.request.post('/api/tables/articles/records', { data: { views: 0 } })
  const body = (await created.json()) as { id?: string | number }
  if (body.id !== undefined) {
    await page.request.patch(`/api/tables/articles/records/${body.id}`, { data: { views: 1 } })
    await waitForSettledRuns(page.request, 'bump-views-on-update')
  }
  const runs = await page.request.get('/api/admin/automations/runs')
  const runsBody = (await runs.json()) as { items?: ReadonlyArray<{ id: string | number }> }
  return String(runsBody.items?.[0]?.id ?? '')
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-BINDING-SYSTEM-DETAIL: page-level system single-record binding', () => {
  test(
    'APP-PAGES-DATA-SINGLE-SYSTEM-001: a page-level dataSource.system resolves a single record and exposes $record.* to descendants',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin, one triggered run, and the run id
      await startServerWithSchema(pageSystemApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const runId = await triggerRunAndGetId(page)

      // WHEN: navigating to the page-level system-detail page for that run
      await page.goto(`/runs/${runId}`)

      // THEN: $record.* resolved against the endpoint record (automationName shows)
      await expect(page.locator('#run-name')).toContainText('bump-views-on-update')
    }
  )

  test(
    'APP-PAGES-DATA-SINGLE-SYSTEM-002: the page fetches system.endpoint, never /api/tables/:t/records/:id',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin, one triggered run, and the run id
      await startServerWithSchema(pageSystemApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const runId = await triggerRunAndGetId(page)

      // Record every records-API GET so we can prove it is never hit.
      const recordsHits: string[] = []
      page.on('request', (req) => {
        if (req.method() === 'GET' && /\/api\/tables\/articles\/records/.test(req.url())) {
          recordsHits.push(req.url())
        }
      })

      // WHEN: the page is opened. The detail read happens on the RENDER path (DEC-114), so there is
      // no browser request to wait for — the absence of one is itself pinned by
      // APP-PAGES-SYSTEM-RECORD-SSR-004.
      await page.goto(`/runs/${runId}`)

      // THEN: the detail endpoint fed the page — the run's name is a fact only
      // that endpoint knows, so rendering it proves the read happened — and the
      // binding never fell through to the DB-table records endpoint.
      await expect(page.locator('#run-name')).toContainText('bump-views-on-update')
      expect(recordsHits).toEqual([])
    }
  )

  test(
    'APP-PAGES-DATA-SINGLE-SYSTEM-003: the route param is injected into the endpoint slot and $record.* resolves multiple fields',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin, one triggered run, and the run id
      await startServerWithSchema(pageSystemApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const runId = await triggerRunAndGetId(page)

      // WHEN: the page renders both $record-bound text components
      await page.goto(`/runs/${runId}`)

      // THEN: the route id resolved one specific run, and multiple fields render
      await expect(page.locator('#run-name')).toContainText('bump-views-on-update')
      await expect(page.locator('#run-status')).not.toBeEmpty()
    }
  )

  test(
    'APP-PAGES-DATA-SINGLE-SYSTEM-004: the existing page-level { table, mode: single, param } binding still resolves a DB record (union regression)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a page using the page-level DB-table single binding
      await startServerWithSchema(pageDbSingleApp)
      await executeQuery([
        "INSERT INTO posts (title, slug) VALUES ('Hello World Post', 'hello-world')",
      ])

      // WHEN: navigating to the DB-bound single-record page
      await page.goto('/posts/hello-world')

      // THEN: the page-level DB binding resolves and $record.title renders unchanged
      await expect(page.locator('#post-title')).toContainText('Hello World Post')
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized workflow over the page-level system
  // single binding, run against BOTH dialects via eachDialect. It exercises the
  // system-bound detail page after `$record.*` is distributed server-side. The
  // run-name + run-status are deterministic (same automation, terminal status).
  // ==========================================================================
  eachDialect(
    'US-PAGES-DATA-COMPONENTS-DATA-BINDING-SYSTEM-DETAIL page-level system single regression workflow',
    (dialect) => {
      test(
        'APP-PAGES-DATA-SINGLE-SYSTEM-REGRESSION: a page-level system-detail binding fetches its endpoint, exposes $record.*, and leaves the DB single binding intact',
        { tag: ['@regression', '@domain:pages'] },
        async ({ startServerWithSchema, page, signIn, executeQuery }) => {
          const recordsHits: string[] = []
          page.on('request', (req) => {
            if (req.method() === 'GET' && /\/api\/tables\/articles\/records/.test(req.url())) {
              recordsHits.push(req.url())
            }
          })

          let runId = ''

          await test.step('APP-PAGES-DATA-SINGLE-SYSTEM-001: the page resolves a single record and exposes $record.*', async () => {
            await startServerWithSchema(pageSystemApp, {
              adminBootstrap: ADMIN,
              databaseEngine: dialect,
            })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            runId = await triggerRunAndGetId(page)
            // No browser request to await: the record is resolved on the render
            // path (DEC-114) and is already in the first response.
            await page.goto(`/runs/${runId}`)
            await expect(page.locator('#run-name')).toContainText('bump-views-on-update')
          })

          await test.step('APP-PAGES-DATA-SINGLE-SYSTEM-002: the page fetched the run detail endpoint, never the records API', async () => {
            expect(recordsHits).toEqual([])
          })

          await test.step('APP-PAGES-DATA-SINGLE-SYSTEM-003: $record.* resolves multiple fields', async () => {
            await expect(page.locator('#run-status')).not.toBeEmpty()
          })

          await test.step('APP-PAGES-DATA-SINGLE-SYSTEM-004: the page-level DB single binding still resolves a DB record', async () => {
            // Reused-DB schema-swap: adding `posts` to the already-booted articles DB takes the
            // ALTER path, where the migration diff reads `information_schema.columns`, a Postgres
            // catalog that SQLite does not have. The page-level DB single binding is
            // dialect-agnostic and proven on postgres here and by the
            // APP-PAGES-DATA-SINGLE-SYSTEM-004 @spec test, so on SQLite this reboot is skipped.
            if (dialect === 'sqlite') return
            // Schema-additive variant (articles + posts) so the reused-DB boot is a
            // non-destructive ADD — see pageDbSingleRegressionApp rationale above.
            await startServerWithSchema(pageDbSingleRegressionApp, {
              adminBootstrap: ADMIN,
              databaseEngine: dialect,
            })
            await executeQuery([
              "INSERT INTO posts (title, slug) VALUES ('Hello World Post', 'hello-world')",
            ])
            await page.goto('/posts/hello-world')
            await expect(page.locator('#post-title')).toContainText('Hello World Post')
          })
        }
      )
    }
  )
})
