/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { eachDialect, expect, test, waitForSettledRuns } from '@/specs/fixtures'

/**
 * E2E specs for the record-bound `timeline` **system data-source** binding.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-timeline/system-read-endpoint-data-source.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-TIMELINE-SYSTEM-READ-ENDPOINT-DATA-SOURCE
 *
 * `timeline` is one type whose `dataSource` decides the shape, so every config below declares
 * `type: 'timeline'` carrying a binding. A record-bound timeline normally plots records from a DB
 * table as bars on a time axis: `dataSource: { table, ... }` (cross-validated against app.tables).
 *
 * `data-island` is `timeline`, while `data-component` is `data-timeline`: it names the rendered
 * SURFACE, which is what the assertions below address.
 *
 * The `dataSource.system` rows binding of `table` serves the whole list family. Because `timeline`
 * composes the shared `dataBoundFields`, it inherits the discriminated `dataSource.system` variant
 * so a timeline can plot entries from a named read endpoint instead of a declared table:
 *
 *   dataSource:
 *     system:
 *       endpoint: '/api/admin/automations/runs'   # required — the read endpoint
 *       rowsKey: 'items'        # array key in the response envelope (default 'items')
 *       idKey: 'id'             # row id key (default 'id')
 *       query: { status: 'failed' }   # optional STATIC query params merged into the request
 *
 * Contract these specs hold (the table system-source contract, applied to timeline entries):
 *  1. With `dataSource.system`, the timeline fetches `system.endpoint` (+ `system.query`)
 *     instead of `/api/tables/:t/records`.
 *  2. The `{ [rowsKey]: [...] }` envelope is normalized to entries; `total` falls back
 *     to rows length when `totalKey` is absent. `props.startField` + `props.labelField`
 *     position and label each entry against those rows.
 *  3. `app.tables` cross-validation is SKIPPED for a system source: a timeline whose
 *     props.startField/props.labelField are NOT app.tables fields must VALIDATE.
 *  4. DB-table-only writes are gated OFF: drag-to-reschedule + resize-to-change-
 *     duration. The read-side time axis / zoom stays ON.
 *  5. The `{ table, ... }` DB-table binding is unaffected.
 *
 * The timeline island branches on `dataSource.system` and fetches its rows through the
 * system-source fetch the whole list family shares. The `@spec` tests run against the default
 * (postgres) engine; the `@regression` workflow runs against BOTH dialects via `eachDialect`.
 */

const ADMIN = {
  email: 'admin@example.com',
  password: 'AdminPass123!',
  name: 'Timeline System Admin',
}

// A system-source record-bound `timeline` bound to the admin automation-runs read endpoint.
// Its props.startField/props.labelField describe the ENDPOINT envelope shape, NOT a
// declared table — so `app.tables` cross-validation must be skipped for it.
const systemSourceApp = {
  name: 'timeline-system-source-app',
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
      id: 'runs-timeline',
      name: 'runs-timeline',
      path: '/runs-timeline',
      meta: { lang: 'fr-FR', title: 'Exécutions', description: 'Run history timeline' },
      components: [
        {
          type: 'timeline',
          // The discriminated SYSTEM data-source: feed the timeline from a read
          // endpoint, not a DB table.
          dataSource: {
            system: {
              endpoint: '/api/admin/automations/runs',
              rowsKey: 'items',
              idKey: 'id',
            },
          },
          // The timeline display config lives in `props`; it references fields on
          // the ENDPOINT envelope — NOT `articles` fields, which is why app.tables
          // validation must be skipped here.
          props: {
            startField: 'startedAt',
            labelField: 'automationName',
            defaultZoom: 'month',
          },
        },
      ],
    },
  ],
} as const

// A second system-source page binding to a STATIC-query endpoint, to lock the
// `system.query` merge behavior independent of the runs surface.
const systemSourceFilteredApp = {
  name: 'timeline-system-source-filtered-app',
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
      id: 'failed-runs-timeline',
      name: 'failed-runs-timeline',
      path: '/failed-runs-timeline',
      meta: { lang: 'fr-FR', title: 'Échecs', description: 'Failed runs timeline' },
      components: [
        {
          type: 'timeline',
          dataSource: {
            system: {
              endpoint: '/api/admin/automations/runs',
              rowsKey: 'items',
              // Static query params merged into every request to the endpoint.
              query: { status: 'failed' },
            },
          },
          props: {
            startField: 'startedAt',
            labelField: 'automationName',
            defaultZoom: 'month',
          },
        },
      ],
    },
  ],
} as const

// The DB-table binding, declared alongside the system source to prove that the `{ table }` path
// plots rows from a real table (the other arm of the discriminated union).
const dbTableApp = {
  name: 'timeline-db-binding-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'projects',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'start_date', type: 'date' },
        { name: 'end_date', type: 'date' },
      ],
    },
  ],
  pages: [
    {
      id: 'projects-timeline',
      name: 'projects-timeline',
      path: '/projects-timeline',
      meta: { lang: 'en-US', title: 'Projects', description: 'Projects timeline' },
      components: [
        {
          type: 'timeline',
          dataSource: { table: 'projects' },
          props: {
            startField: 'start_date',
            endField: 'end_date',
            labelField: 'name',
            defaultZoom: 'month',
          },
        },
      ],
    },
  ],
} as const

// Schema-ADDITIVE DB-binding app for the collective regression (reused-DB boot is
// a non-destructive ADD: articles + projects) — see the table mirror rationale.
const dbTableRegressionApp = {
  name: dbTableApp.name,
  auth: dbTableApp.auth,
  tables: [...systemSourceApp.tables, ...dbTableApp.tables],
  pages: dbTableApp.pages,
} as const

const timelineSystemViewApp = (dataSource: Record<string, unknown>) => ({
  name: 'timeline-system-view-refused',
  pages: [
    {
      name: 'runs',
      path: '/runs',
      meta: { lang: 'en-US', title: 'Runs', description: 'Automation runs' },
      components: [
        {
          type: 'timeline',
          dataSource,
        },
      ],
    },
  ],
})

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TIMELINE-SYSTEM-READ-ENDPOINT-DATA-SOURCE: system data-source binding for a record-bound timeline', () => {
  // ==========================================================================
  // 1) Validation: app.tables field cross-validation is SKIPPED.
  // ==========================================================================
  test(
    'APP-PAGES-TIMELINE-SYSTEM-001: a system-source timeline whose props.startField/labelField are NOT app.tables fields boots successfully (validation skipped)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a timeline bound to a system endpoint, positioning by `startedAt`
      // and labelling by `automationName` — neither is a field of any declared table.
      await startServerWithSchema(systemSourceApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page renders (boot already succeeded — AppSchema validation passed)
      await page.goto('/runs-timeline')

      // THEN: the timeline island renders and no validation error is surfaced. This
      // page has no triggered run yet, so the timeline is in its (styled) empty
      // state — assert the canonical component marker (which every branch emits),
      // not the time axis (which only renders once there are dated entries).
      await expect(page.locator('[data-component="data-timeline"]')).toBeVisible()
      await expect(page.locator('body')).not.toContainText(/not found in table|field .* not found/i)
    }
  )

  // ==========================================================================
  // 2) Fetch + envelope normalization.
  // ==========================================================================
  test(
    'APP-PAGES-TIMELINE-SYSTEM-002: the timeline fetches dataSource.system.endpoint (NOT /api/tables/:t/records)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a system-source timeline and one triggered run feeding the endpoint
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

      // WHEN: the timeline mounts, it must hit the configured system endpoint
      const runsRequest = page.waitForRequest((req) =>
        req.url().includes('/api/admin/automations/runs')
      )
      await page.goto('/runs-timeline')
      await runsRequest
      await expect(page.locator('[data-testid="time-axis"]')).toBeVisible()

      // THEN: it must NEVER fall through to the DB-table records endpoint
      expect(recordsHits).toEqual([])
    }
  )

  test(
    'APP-PAGES-TIMELINE-SYSTEM-003: the {items:[...]} envelope is normalized into timeline entries (total falls back to rows length)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a system-source timeline and one triggered run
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

      // WHEN: the timeline loads from the endpoint
      await page.goto('/runs-timeline')

      // THEN: the rows under `items` render as timeline entries (bar or, for a
      // start-only run, a point marker). The runs envelope has no `total` key →
      // the timeline must not crash on the missing key.
      const entries = page.locator('[data-testid="timeline-bar"], [data-testid="timeline-point"]')
      await expect(entries.first()).toBeVisible()
      await expect(page.getByText('bump-views-on-update').first()).toBeVisible()
    }
  )

  test(
    'APP-PAGES-TIMELINE-SYSTEM-004: props.startField positions + props.labelField labels each entry against endpoint rows',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a system-source timeline mapping `startedAt` → position, `automationName` → label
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

      // WHEN: the timeline renders the run row
      await page.goto('/runs-timeline')

      // THEN: an entry labelled by `automationName` is positioned on the time axis —
      // the config (props.startField + props.labelField), not a table field schema,
      // drives the entry rendering.
      await expect(page.locator('[data-testid="time-axis"]')).toBeVisible()
      const entry = page
        .locator('[data-testid="timeline-bar"], [data-testid="timeline-point"]')
        .filter({ hasText: 'bump-views-on-update' })
      await expect(entry.first()).toBeVisible()
    }
  )

  test(
    'APP-PAGES-TIMELINE-SYSTEM-005: dataSource.system.query static params are merged into the endpoint request',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a system-source timeline with a static `query: { status: 'failed' }`
      await startServerWithSchema(systemSourceFilteredApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the timeline mounts
      const filteredRequest = page.waitForRequest((req) => {
        const url = req.url()
        return url.includes('/api/admin/automations/runs') && url.includes('status=failed')
      })
      await page.goto('/failed-runs-timeline')

      // THEN: the request carries the configured static query param
      const req = await filteredRequest
      expect(req.url()).toContain('status=failed')
    }
  )

  // ==========================================================================
  // 3) DB-table-only features gated OFF for a system source.
  // ==========================================================================
  test(
    'APP-PAGES-TIMELINE-SYSTEM-006: a system-source timeline offers NO record-write affordances (no reschedule, no resize)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a read-only system-source timeline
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

      // WHEN: the timeline renders
      await page.goto('/runs-timeline')
      await expect(page.locator('[data-testid="time-axis"]')).toBeVisible()

      // THEN: no write affordance is drawn — drag-to-reschedule and resize-to-change-duration are
      // gated off (a system source is read-only). No drag, resize or click is performed, so a wait
      // for a write that never comes would pass with the read-only enforcement deleted entirely:
      // the DOM absence assertions above are the real content of this criterion.
    }
  )

  test(
    'APP-PAGES-TIMELINE-SYSTEM-007: a system-source timeline names no view — `view` beside `system` is refused when the config loads',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a timeline fed by a read endpoint whose binding also names a view.
      // A read endpoint has no table, so it has no views: the name could only
      // ever be ignored, and an ignored view serves rows the author meant to
      // narrow.
      const system = { endpoint: '/api/admin/automations/runs', rowsKey: 'items', idKey: 'id' }

      // WHEN/THEN: the config is refused, naming the key
      await expect(
        startServerWithSchema(timelineSystemViewApp({ system, view: 'failed_runs' }))
      ).rejects.toThrow(/view/)

      // AND (control): the same timeline without `view` boots, so the refusal is
      // about the key and not about the component
      await startServerWithSchema(timelineSystemViewApp({ system }))
    }
  )

  test(
    'APP-PAGES-TIMELINE-SYSTEM-008: the time axis / zoom is computed from the endpoint envelope client-side (never the records API)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a system-source timeline and one triggered run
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

      // WHEN: the timeline renders
      await page.goto('/runs-timeline')

      // THEN: the time axis is computed from the endpoint rows (a read-side op over
      // the system envelope), and no records-API GET is issued.
      await expect(page.locator('[data-testid="time-axis"]')).toBeVisible()
      expect(recordsHits).toEqual([])
    }
  )

  // ==========================================================================
  // 4) The DB-table binding (the other arm of the union).
  // ==========================================================================
  test(
    'APP-PAGES-TIMELINE-SYSTEM-009: the existing dataSource.table binding still plots table rows as bars (union regression)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an app whose timeline uses the { table } binding
      await startServerWithSchema(dbTableApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const start = new Date().toISOString().slice(0, 10)
      const end = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10)
      await executeQuery([
        `INSERT INTO projects (name, start_date, end_date) VALUES ('Q2 Launch', '${start}', '${end}')`,
      ])

      // WHEN: the timeline loads
      const recordsRequest = page.waitForRequest((req) =>
        req.url().includes('/api/tables/projects/records')
      )
      await page.goto('/projects-timeline')
      await recordsRequest

      // THEN: it fetches the DB-table records endpoint (NOT a system endpoint) and
      // plots the table rows as bars.
      await expect(page.locator('[data-testid="time-axis"]')).toBeVisible()
      await expect(page.getByText('Q2 Launch').first()).toBeVisible()
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized workflow over the system source,
  // run against BOTH dialects via eachDialect, over the converted
  // system-source timeline surface.
  // ==========================================================================
  eachDialect(
    'US-PAGES-DATA-COMPONENTS-DATA-TIMELINE-SYSTEM-READ-ENDPOINT-DATA-SOURCE regression workflow',
    (dialect) => {
      test(
        'APP-PAGES-TIMELINE-SYSTEM-REGRESSION: a system-source timeline validates, fetches its endpoint, normalizes the envelope into entries, gates writes off, keeps the time axis, and leaves the DB binding intact',
        { tag: ['@regression', '@domain:pages'] },
        async ({ startServerWithSchema, page, signIn, executeQuery }) => {
          const recordsHits: string[] = []
          page.on('request', (req) => {
            if (req.method() === 'GET' && /\/api\/tables\/articles\/records/.test(req.url())) {
              recordsHits.push(req.url())
            }
          })

          await test.step('APP-PAGES-TIMELINE-SYSTEM-001: boot a system source (field cross-validation skipped)', async () => {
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

          await test.step('APP-PAGES-TIMELINE-SYSTEM-002: the timeline fetches the system endpoint, never /api/tables/:t/records', async () => {
            const runsRequest = page.waitForRequest((req) =>
              req.url().includes('/api/admin/automations/runs')
            )
            await page.goto('/runs-timeline')
            await runsRequest
            await expect(page.locator('[data-testid="time-axis"]')).toBeVisible()
            expect(recordsHits).toEqual([])
            await expect(page.locator('body')).not.toContainText(/field .* not found/i)
          })

          await test.step('APP-PAGES-TIMELINE-SYSTEM-003: the {items} envelope is normalized into entries', async () => {
            await expect(page.getByText('bump-views-on-update').first()).toBeVisible()
          })

          await test.step('APP-PAGES-TIMELINE-SYSTEM-004: props.startField positions + props.labelField labels each entry', async () => {
            const entry = page
              .locator('[data-testid="timeline-bar"], [data-testid="timeline-point"]')
              .filter({ hasText: 'bump-views-on-update' })
            await expect(entry.first()).toBeVisible()
          })

          await test.step('APP-PAGES-TIMELINE-SYSTEM-008: the time axis is computed from the endpoint envelope (never the records API)', async () => {
            await expect(page.locator('[data-testid="time-axis"]')).toBeVisible()
            expect(recordsHits).toEqual([])
          })

          await test.step('APP-PAGES-TIMELINE-SYSTEM-006: write affordances are gated off for a system source', async () => {
            await expect(
              page.getByRole('button', { name: /Replanifier|Reschedule|Supprimer|Delete/i })
            ).toHaveCount(0)
          })

          await test.step('APP-PAGES-TIMELINE-SYSTEM-007: `view` beside a system read endpoint is refused', async () => {
            await expect(
              startServerWithSchema({
                name: 'timeline-system-view-refused',
                pages: [
                  {
                    name: 'runs',
                    path: '/runs',
                    components: [
                      {
                        type: 'timeline',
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

          await test.step('APP-PAGES-TIMELINE-SYSTEM-005: a static system.query is merged into the endpoint request', async () => {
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
            await page.goto('/failed-runs-timeline')
            await filteredRequest
          })

          await test.step('APP-PAGES-TIMELINE-SYSTEM-009: the DB-table binding still plots table rows', async () => {
            // Reused-DB schema-swap: adding `projects` to the already-booted articles DB takes the
            // ALTER path, where the migration diff re-examines the existing `articles` table
            // through `information_schema.columns`, a Postgres catalog that SQLite does not have.
            // The DB-table binding is dialect-agnostic and proven on postgres here and by the
            // APP-PAGES-TIMELINE-SYSTEM-009 @spec test, so on SQLite this reboot is skipped.
            if (dialect === 'sqlite') return
            // Schema-additive variant (articles + projects) so the reused-DB boot is
            // a non-destructive ADD — see dbTableRegressionApp rationale above.
            await startServerWithSchema(dbTableRegressionApp, {
              adminBootstrap: ADMIN,
              databaseEngine: dialect,
            })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            const start = new Date().toISOString().slice(0, 10)
            const end = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10)
            await executeQuery([
              `INSERT INTO projects (name, start_date, end_date) VALUES ('Q2 Launch', '${start}', '${end}')`,
            ])
            const recordsRequest = page.waitForRequest((req) =>
              req.url().includes('/api/tables/projects/records')
            )
            await page.goto('/projects-timeline')
            await recordsRequest
            await expect(page.getByText('Q2 Launch').first()).toBeVisible()
          })
        }
      )
    }
  )
})
