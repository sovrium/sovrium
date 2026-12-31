/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { eachDialect, expect, test, waitForSettledRuns } from '@/specs/fixtures'
import { expectTokenBound } from '@/specs/fixtures/token-contract'
import type { Page } from '@playwright/test'

/**
 * E2E specs for the record-field SYSTEM DETAIL/single binding.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/record-detail-view.md
 *   → US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-007
 *
 * A `record-field` reads `$record` from its host container's `dataSource: { mode: single }` /
 * `collection` context, or from an OPTIONAL `dataSource` of its OWN, discriminated as
 * `DataSourceSchema ∪ { system: SystemDetailSourceSchema }`. With `dataSource.system`, a STANDALONE
 * `record-field` self-binds to a SINGLE record fetched from a system DETAIL endpoint (e.g. an
 * automation run detail) instead of `/api/tables/:t/records/:id`, then renders `props.field` from
 * it.
 *
 * Contract this spec locks:
 *  1. With its own `dataSource.system`, a record-field fetches `system.endpoint`
 *     (the route id injected into the `:param` placeholder), never the records API.
 *  2. The resolved record (top-level body when `recordKey` is omitted) feeds
 *     `props.field`; two record-fields over the same source render two fields.
 *  3. `app.tables` cross-validation is skipped — `props.field` names an endpoint key.
 *  4. A record-field with NO `dataSource` inherits from its host container.
 *
 * A record-field with its OWN `dataSource.system` SELF-binds via the `record-field-system` island,
 * which fetches its single record from the detail endpoint (the route id injected into the `:param`
 * slot) through the shared single-record detail fetch. The `@spec` tests run against the default
 * (postgres) engine; the `@regression` workflow runs against BOTH dialects via `eachDialect`.
 */

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Record Field Admin' }

// A page `/runs/:id` whose record-fields SELF-bind to the run DETAIL endpoint. The
// route id (`:id`) is injected into the endpoint slot via `param: 'id'`. The
// `articles` table + automation exist only so a real run exists to resolve.
const recordFieldSystemApp = {
  name: 'record-field-system-detail-app',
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
      id: 'run-status',
      name: 'run-status',
      path: '/runs/:id',
      meta: { lang: 'en-US', title: 'Run', description: 'Run status' },
      components: [
        {
          type: 'record-field',
          props: { id: 'run-name', field: 'automationName' },
          // Self-binding to the run DETAIL endpoint. recordKey omitted: the runs
          // detail endpoint returns the record at the top level.
          dataSource: {
            system: { endpoint: '/api/admin/automations/runs/:id', param: 'id' },
          },
        },
        {
          type: 'record-field',
          props: { id: 'run-status', field: 'status' },
          dataSource: {
            system: { endpoint: '/api/admin/automations/runs/:id', param: 'id' },
          },
        },
        // A field a completed run leaves empty (APP-PAGES-RECORD-DETAIL-SYSTEM-005).
        {
          type: 'record-field',
          props: { id: 'run-error', field: 'error' },
          dataSource: {
            system: { endpoint: '/api/admin/automations/runs/:id', param: 'id' },
          },
        },
      ],
    },
  ],
} as const

// A page whose record-field has NO own dataSource — it inherits the bound record from its host
// container's `dataSource: { mode: single }`.
const inheritApp = {
  name: 'record-field-inherit-app',
  tables: [
    {
      name: 'notes',
      fields: [
        { name: 'slug', type: 'single-line-text' },
        { name: 'title', type: 'single-line-text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'note-detail',
      name: 'note-detail',
      path: '/notes/:slug',
      meta: { lang: 'en-US', title: 'Note', description: 'Note detail' },
      components: [
        {
          type: 'container',
          props: { id: 'note-detail' },
          dataSource: { table: 'notes', mode: 'single', param: 'slug' },
          children: [
            // No own dataSource → inherits the container's single record.
            { type: 'record-field', props: { id: 'note-title', field: 'title' } },
          ],
        },
      ],
    },
  ],
} as const

// Schema-ADDITIVE inherit app for the collective regression: the reused-DB boot
// is a non-destructive ADD (articles + auth retained from recordFieldSystemApp,
// `notes` added) so the destructive schema-swap reboot crash is avoided — mirrors
// the gallery `dbTableRegressionApp` rationale. The page set swaps to the
// `/notes/:slug` inherit page (pages are not DB schema).
const inheritRegressionApp = {
  name: recordFieldSystemApp.name,
  auth: recordFieldSystemApp.auth,
  tables: [...recordFieldSystemApp.tables, ...inheritApp.tables],
  automations: recordFieldSystemApp.automations,
  pages: inheritApp.pages,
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

/** Colour roles: the `--color-*` theme variable first, the shadcn variable as fallback. */
const RECORD_FOREGROUND = ['--color-foreground', '--foreground'] as const
const RECORD_MUTED_FOREGROUND = ['--color-muted-foreground', '--muted-foreground'] as const

test.describe('US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-007: record-field system detail/single binding', () => {
  test(
    'APP-PAGES-RECORD-DETAIL-SYSTEM-001: a self-binding record-field resolves a single record from the detail endpoint and renders props.field',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin, one triggered run, and the run id
      await startServerWithSchema(recordFieldSystemApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const runId = await triggerRunAndGetId(page)

      // WHEN: navigating to the standalone record-field page for that run
      await page.goto(`/runs/${runId}`)

      // THEN: the record-field resolved the run and rendered props.field (automationName)
      await expect(page.locator('#run-name')).toContainText('bump-views-on-update')
    }
  )

  test(
    'APP-PAGES-RECORD-DETAIL-SYSTEM-002: the record-field fetches system.endpoint (route id injected), never /api/tables/:t/records/:id',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin, one triggered run, and the run id
      await startServerWithSchema(recordFieldSystemApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const runId = await triggerRunAndGetId(page)

      // Record every records-API GET so we can prove it is never hit.
      const recordsHits: string[] = []
      page.on('request', (req) => {
        if (req.method() === 'GET' && /\/api\/tables\/articles\/records/.test(req.url())) {
          recordsHits.push(req.url())
        }
      })

      // WHEN: the page mounts, the record-field must hit the run detail endpoint
      const detailRequest = page.waitForRequest((req) =>
        req.url().includes(`/api/admin/automations/runs/${runId}`)
      )
      await page.goto(`/runs/${runId}`)
      await detailRequest

      // THEN: it never fell through to the DB-table records endpoint
      expect(recordsHits).toEqual([])
    }
  )

  test(
    'APP-PAGES-RECORD-DETAIL-SYSTEM-003: two record-fields over the same system source render two distinct fields from the top-level record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin, one triggered run, and the run id
      await startServerWithSchema(recordFieldSystemApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const runId = await triggerRunAndGetId(page)

      // WHEN: the run-status page renders both record-fields
      await page.goto(`/runs/${runId}`)

      // THEN: with recordKey omitted the record is the top-level body; each
      // record-field renders its own field (automationName + status).
      await expect(page.locator('#run-name')).toContainText('bump-views-on-update')
      await expect(page.locator('#run-status')).not.toBeEmpty()
    }
  )

  test(
    'APP-PAGES-RECORD-DETAIL-SYSTEM-004: a record-field with NO dataSource still inherits the bound record from its host container (backward compatible)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a container bound to a single DB record with a child record-field
      // that has NO own dataSource
      await startServerWithSchema(inheritApp)
      await executeQuery([
        "INSERT INTO notes (slug, title) VALUES ('first-note', 'Inherited Title')",
      ])

      // WHEN: navigating to the single-record detail page
      await page.goto('/notes/first-note')

      // THEN: the child record-field rendered the inherited record's field value
      await expect(page.locator('#note-detail')).toBeVisible()
      await expect(page.locator('#note-title')).toContainText('Inherited Title')
    }
  )

  test(
    'APP-PAGES-RECORD-DETAIL-SYSTEM-005: should write a filled field in the foreground and an empty one as a muted em dash',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin, and one run that completed without an error
      await startServerWithSchema(recordFieldSystemApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const runId = await triggerRunAndGetId(page)

      // WHEN: the run page renders its record-fields
      await page.goto(`/runs/${runId}`)
      const name = page.locator('#run-name')
      await expect(name).toContainText('bump-views-on-update')

      // THEN: the filled automation name is written in the foreground
      await expectTokenBound(name, 'color', RECORD_FOREGROUND)

      // AND: the empty error field reads as an em dash in the muted foreground,
      // never as nothing at all
      const empty = page.locator('#run-error')
      await expect(empty).toHaveText('—')
      await expectTokenBound(empty, 'color', RECORD_MUTED_FOREGROUND)
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized workflow over the self-binding
  // system-detail record-field, run against BOTH dialects via eachDialect.
  // It exercises the two resolved record-field values (no dates render, so
  // every assertion is deterministic).
  // ==========================================================================
  eachDialect('US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-007 regression workflow', (dialect) => {
    test(
      'APP-PAGES-RECORD-DETAIL-SYSTEM-REGRESSION: a self-binding system-detail record-field fetches its endpoint, renders the field, and leaves container-inherit intact',
      { tag: ['@regression', '@domain:pages'] },
      async ({ startServerWithSchema, page, signIn, executeQuery }) => {
        const recordsHits: string[] = []
        page.on('request', (req) => {
          if (req.method() === 'GET' && /\/api\/tables\/articles\/records/.test(req.url())) {
            recordsHits.push(req.url())
          }
        })

        let runId = ''

        await test.step('APP-PAGES-RECORD-DETAIL-SYSTEM-001: a self-binding record-field resolves and renders props.field', async () => {
          await startServerWithSchema(recordFieldSystemApp, {
            adminBootstrap: ADMIN,
            databaseEngine: dialect,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          runId = await triggerRunAndGetId(page)
          const detailRequest = page.waitForRequest((req) =>
            req.url().includes(`/api/admin/automations/runs/${runId}`)
          )
          await page.goto(`/runs/${runId}`)
          await detailRequest
          await expect(page.locator('#run-name')).toContainText('bump-views-on-update')
        })

        await test.step('APP-PAGES-RECORD-DETAIL-SYSTEM-002: the record-field fetched the detail endpoint, never the records API', async () => {
          expect(recordsHits).toEqual([])
        })

        await test.step('APP-PAGES-RECORD-DETAIL-SYSTEM-003: two record-fields render two distinct fields', async () => {
          await expect(page.locator('#run-status')).not.toBeEmpty()
        })

        await test.step('APP-PAGES-RECORD-DETAIL-SYSTEM-005: an empty field reads as a muted em dash', async () => {
          await expect(page.locator('#run-error')).toHaveText('—')
          await expectTokenBound(page.locator('#run-error'), 'color', RECORD_MUTED_FOREGROUND)
        })

        await test.step('APP-PAGES-RECORD-DETAIL-SYSTEM-004: a record-field with no dataSource still inherits from its container', async () => {
          // Reused-DB schema-swap (booting the unrelated `notes` schema over the already-booted
          // `articles` DB) is not a migration SQLite takes here (the migration diff queries the
          // Postgres-only `information_schema.columns` catalog). The container-inherit path is
          // dialect-agnostic and proven on postgres here + by the
          // APP-PAGES-RECORD-DETAIL-SYSTEM-004 @spec test — so on SQLite this reboot is skipped
          // rather than asserting against unrelated infra.
          if (dialect === 'sqlite') return
          // Schema-additive reboot (articles + auth retained, `notes` added) so the
          // reused-DB boot is a non-destructive ADD — see inheritRegressionApp.
          await startServerWithSchema(inheritRegressionApp, {
            adminBootstrap: ADMIN,
            databaseEngine: dialect,
          })
          await executeQuery([
            "INSERT INTO notes (slug, title) VALUES ('first-note', 'Inherited Title')",
          ])
          await page.goto('/notes/first-note')
          await expect(page.locator('#note-title')).toContainText('Inherited Title')
        })
      }
    )
  })
})
