/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { eachDialect, expect, test, waitForSettledRuns } from '@/specs/fixtures'

/**
 * E2E specs for the `calendar` **system data-source** binding.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-calendar/system-read-endpoint-data-source.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-CALENDAR-SYSTEM-READ-ENDPOINT-DATA-SOURCE
 *
 * The `calendar` positions records from a DB table (`dataSource: { table, ... }`, cross-validated
 * against app.tables) or from a system endpoint.
 *
 * Because `calendar` composes the shared `dataBoundFields`, it takes the discriminated
 * `dataSource.system` variant of the list family, so a calendar can plot events from a named read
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
 * retargeted to calendar events):
 *  1. With `dataSource.system`, the calendar fetches `system.endpoint` (+ `system.query`)
 *     instead of `/api/tables/:t/records`.
 *  2. The `{ [rowsKey]: [...] }` envelope is normalized to events; `total` falls back
 *     to rows length when `totalKey` is absent. `dateField` + `labelField` position
 *     and label each event against those rows.
 *  3. `app.tables` cross-validation is SKIPPED for a system source: a calendar whose
 *     dateField/labelField are NOT app.tables fields must VALIDATE successfully.
 *  4. DB-table-only writes are gated OFF: drag-to-reschedule + onDateClick create.
 *     View switching (month/week/day) stays ON.
 *  5. The `{ table, ... }` DB-table binding is unaffected.
 *
 * The `@spec` tests run against the default (postgres) engine; the `@regression` workflow runs
 * against BOTH dialects via `eachDialect`.
 *
 * Locator note: the calendar carries `data-component="event-calendar"` on BOTH the SSR
 * island marker AND the hydrated FullCalendar view; only the hydrated inner view
 * also carries `data-view`. So component-scoped assertions target
 * `[data-component="event-calendar"][data-view]` (the single inner view) to avoid a
 * strict-mode 2-element match — the established data-views convention.
 */

const ADMIN = {
  email: 'admin@example.com',
  password: 'AdminPass123!',
  name: 'Calendar System Admin',
}

/**
 * One node per rendered event.
 *
 * `fc-event` is FullCalendar's root-event class TOKEN; its descendants carry `fc-event-main`,
 * `fc-event-time`, `fc-event-title` … which a substring class match on `fc-event` also sweeps up,
 * returning three-plus nodes per event.
 *
 * No exact count is asserted against this endpoint on purpose: the fixture's
 * `bump-views-on-update` automation triggers on `articles` UPDATE and its action
 * is itself an `articles` UPDATE, so the number of runs the endpoint reports is
 * not a fixture-determined constant.
 */
const CALENDAR_EVENTS = '[data-component="event-calendar"] .fc-event'

// A system-source `calendar` bound to the admin automation-runs read endpoint.
// Its dateField/labelField describe the ENDPOINT envelope shape, NOT a declared
// table — so `app.tables` cross-validation must be skipped for it.
const systemSourceApp = {
  name: 'calendar-system-source-app',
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
      id: 'runs-calendar',
      name: 'runs-calendar',
      path: '/runs-calendar',
      meta: { lang: 'fr-FR', title: 'Exécutions', description: 'Run history calendar' },
      components: [
        {
          type: 'event-calendar',
          // The discriminated SYSTEM data-source: feed the calendar from a read
          // endpoint, not a DB table.
          dataSource: {
            system: {
              endpoint: '/api/admin/automations/runs',
              rowsKey: 'items',
              idKey: 'id',
            },
          },
          // Position + label events from fields on the ENDPOINT envelope — NOT
          // `articles` fields, which is why app.tables validation must be skipped.
          dateField: 'startedAt',
          labelField: 'automationName',
          defaultView: 'month',
        },
      ],
    },
  ],
} as const

// A second system-source page binding to a STATIC-query endpoint, to lock the
// `system.query` merge behavior independent of the runs surface.
const systemSourceFilteredApp = {
  name: 'calendar-system-source-filtered-app',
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
      id: 'failed-runs-calendar',
      name: 'failed-runs-calendar',
      path: '/failed-runs-calendar',
      meta: { lang: 'fr-FR', title: 'Échecs', description: 'Failed runs calendar' },
      components: [
        {
          type: 'event-calendar',
          dataSource: {
            system: {
              endpoint: '/api/admin/automations/runs',
              rowsKey: 'items',
              // Static query params merged into every request to the endpoint.
              query: { status: 'failed' },
            },
          },
          dateField: 'startedAt',
          labelField: 'automationName',
          defaultView: 'month',
        },
      ],
    },
  ],
} as const

// The DB-table binding — declared alongside the system source to prove the `{ table }` path
// positions rows from a real table (regression guard for the discriminated union).
const dbTableApp = {
  name: 'calendar-db-binding-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'events',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'start_date', type: 'date' },
      ],
    },
  ],
  pages: [
    {
      id: 'events-calendar',
      name: 'events-calendar',
      path: '/events-calendar',
      meta: { lang: 'en-US', title: 'Events', description: 'Events calendar' },
      components: [
        {
          type: 'event-calendar',
          dataSource: { table: 'events' },
          dateField: 'start_date',
          labelField: 'title',
          defaultView: 'month',
        },
      ],
    },
  ],
} as const

// Schema-ADDITIVE DB-binding app for the collective regression (reused-DB boot is
// a non-destructive ADD: articles + events) — see the table mirror rationale.
const dbTableRegressionApp = {
  name: dbTableApp.name,
  auth: dbTableApp.auth,
  tables: [...systemSourceApp.tables, ...dbTableApp.tables],
  pages: dbTableApp.pages,
} as const

const calendarSystemViewApp = (dataSource: Record<string, unknown>) => ({
  name: 'calendar-system-view-refused',
  pages: [
    {
      name: 'runs',
      path: '/runs',
      meta: { lang: 'en-US', title: 'Runs', description: 'Automation runs' },
      components: [
        {
          type: 'event-calendar',
          dataSource,
          dateField: 'startedAt',
        },
      ],
    },
  ],
})

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CALENDAR-SYSTEM-READ-ENDPOINT-DATA-SOURCE: system data-source binding for calendar', () => {
  // ==========================================================================
  // 1) Validation: app.tables field cross-validation is SKIPPED.
  // ==========================================================================
  test(
    'APP-PAGES-CALENDAR-SYSTEM-001: a system-source calendar whose dateField/labelField are NOT app.tables fields boots successfully (validation skipped)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a calendar bound to a system endpoint, positioning by `startedAt`
      // and labelling by `automationName` — neither is a field of any declared table.
      await startServerWithSchema(systemSourceApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page renders (boot already succeeded — AppSchema validation passed)
      await page.goto('/runs-calendar')

      // THEN: the calendar renders and no validation error is surfaced.
      await expect(page.locator('[data-component="event-calendar"][data-view]')).toBeVisible()
      await expect(page.locator('body')).not.toContainText(/not found in table|field .* not found/i)
    }
  )

  // ==========================================================================
  // 2) Fetch + envelope normalization.
  // ==========================================================================
  test(
    'APP-PAGES-CALENDAR-SYSTEM-002: the calendar fetches dataSource.system.endpoint (NOT /api/tables/:t/records)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a system-source calendar and one triggered run feeding the endpoint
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

      // WHEN: the calendar mounts, it must hit the configured system endpoint
      const runsRequest = page.waitForRequest((req) =>
        req.url().includes('/api/admin/automations/runs')
      )
      await page.goto('/runs-calendar')
      await runsRequest
      await expect(page.locator('[data-component="event-calendar"][data-view]')).toBeVisible()

      // THEN: it must NEVER fall through to the DB-table records endpoint
      expect(recordsHits).toEqual([])
    }
  )

  test(
    'APP-PAGES-CALENDAR-SYSTEM-003: the {items:[...]} envelope is normalized into calendar events (total falls back to rows length)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a system-source calendar and one triggered run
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

      // WHEN: the calendar loads from the endpoint
      await page.goto('/runs-calendar')

      // THEN: the rows under `items` render as events — the bumped automation name
      // appears as an event label. The runs envelope has no `total` key → the
      // calendar must not crash on the missing key.
      await expect(page.locator('[data-component="event-calendar"][data-view]')).toBeVisible()
      await expect(page.getByText('bump-views-on-update').first()).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CALENDAR-SYSTEM-004: dateField positions + labelField labels each event against endpoint rows',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a system-source calendar mapping `startedAt` → position, `automationName` → label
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

      // WHEN: the calendar renders the run row
      await page.goto('/runs-calendar')

      // THEN: an event labelled by `automationName` is positioned on the date grid —
      // the config (dateField + labelField), not a table field schema, drives the
      // event rendering.
      const eventElements = page.locator(CALENDAR_EVENTS)
      await expect(eventElements.first()).toBeVisible()
      await expect(page.getByText('bump-views-on-update').first()).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CALENDAR-SYSTEM-005: dataSource.system.query static params are merged into the endpoint request',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a system-source calendar with a static `query: { status: 'failed' }`
      await startServerWithSchema(systemSourceFilteredApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the calendar mounts
      const filteredRequest = page.waitForRequest((req) => {
        const url = req.url()
        return url.includes('/api/admin/automations/runs') && url.includes('status=failed')
      })
      await page.goto('/failed-runs-calendar')

      // THEN: the request carries the configured static query param
      const req = await filteredRequest
      expect(req.url()).toContain('status=failed')
    }
  )

  // ==========================================================================
  // 3) DB-table-only features gated OFF for a system source.
  // ==========================================================================
  test(
    'APP-PAGES-CALENDAR-SYSTEM-006: a system-source calendar offers NO record-write affordances (no reschedule, no onDateClick create, no edit)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a read-only system-source calendar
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

      // WHEN: the calendar renders and a day cell is clicked (would create in DB mode)
      await page.goto('/runs-calendar')
      await expect(page.locator('[data-component="event-calendar"][data-view]')).toBeVisible()

      // THEN: no create dialog/affordance appears, and no records write is issued —
      // a system source is read-only (there is no records table to write to).
      // POSITIVE CONTROL: the calendar rendered real endpoint data. Without
      // it every absence below is satisfied by an empty calendar.
      await expect(page.locator('.fc-event')).toHaveCount(1)

      // Clicking a day cell is what triggers `onDateClick` -> create in DB mode; with a system
      // source `calendarInteraction` is dropped (calendar-island.tsx), so nothing must happen.
      await page.locator('.fc-daygrid-day').first().click()

      // THEN: no create dialog, and the rendered event is NOT draggable —
      // `editable` is derived from `handleEventDrop` (calendar-view.tsx),
      // which a system source never supplies, so FullCalendar omits
      // `fc-event-draggable`. That class IS present in DB mode, which is what
      // makes its absence a verdict rather than a coincidence.
      await expect(page.getByRole('dialog', { name: /Nouvel événement|New event/i })).toHaveCount(0)
      await expect(page.locator('.fc-event-draggable')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-CALENDAR-SYSTEM-007: a system-source calendar names no view — `view` beside `system` is refused when the config loads',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a calendar fed by a read endpoint whose binding also names a view.
      // A read endpoint has no table, so it has no views: the name could only
      // ever be ignored, and an ignored view serves rows the author meant to
      // narrow.
      const system = { endpoint: '/api/admin/automations/runs', rowsKey: 'items', idKey: 'id' }

      // WHEN/THEN: the config is refused, naming the key
      await expect(
        startServerWithSchema(calendarSystemViewApp({ system, view: 'failed_runs' }))
      ).rejects.toThrow(/view/)

      // AND (control): the same calendar without `view` boots, so the refusal is
      // about the key and not about the component
      await startServerWithSchema(calendarSystemViewApp({ system }))
    }
  )

  test(
    'APP-PAGES-CALENDAR-SYSTEM-008: view switching (month/week/day) stays ON — a read-side control that never hits the records API',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a system-source calendar in month view and one triggered run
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

      // WHEN: the calendar renders
      await page.goto('/runs-calendar')
      await expect(page.locator('[data-component="event-calendar"][data-view]')).toBeVisible()

      // THEN: the month/week/day view-switch controls remain available (read-side
      // controls), and switching never issues a records-API GET.
      const viewButton = page.getByRole('button', { name: /^(week|Semaine|day|Jour)$/i }).first()
      await expect(viewButton).toBeVisible()
      await viewButton.click()
      await expect(page.locator('[data-component="event-calendar"][data-view]')).toBeVisible()
      expect(recordsHits).toEqual([])
    }
  )

  // ==========================================================================
  // 4) The DB-table binding (regression guard for the union).
  // ==========================================================================
  test(
    'APP-PAGES-CALENDAR-SYSTEM-009: the existing dataSource.table binding still positions table rows on the date grid (union regression)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an app whose calendar uses the { table } binding
      await startServerWithSchema(dbTableApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const today = new Date().toISOString().slice(0, 10)
      await executeQuery([
        `INSERT INTO events (title, start_date) VALUES ('Team Standup', '${today}')`,
      ])

      // WHEN: the calendar loads
      const recordsRequest = page.waitForRequest((req) =>
        req.url().includes('/api/tables/events/records')
      )
      await page.goto('/events-calendar')
      await recordsRequest

      // THEN: it fetches the DB-table records endpoint (NOT a system endpoint) and positions the
      // table rows on the grid.
      await expect(page.getByText('Team Standup').first()).toBeVisible()
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized workflow over the system source, run against BOTH
  // dialects via eachDialect.
  // ==========================================================================
  eachDialect(
    'US-PAGES-DATA-COMPONENTS-DATA-CALENDAR-SYSTEM-READ-ENDPOINT-DATA-SOURCE regression workflow',
    (dialect) => {
      test(
        'APP-PAGES-CALENDAR-SYSTEM-REGRESSION: a system-source calendar validates, fetches its endpoint, normalizes the envelope into events, gates writes off, keeps view switching, and leaves the DB binding intact',
        { tag: ['@regression', '@domain:pages'] },
        async ({ startServerWithSchema, page, signIn, executeQuery }) => {
          const recordsHits: string[] = []
          page.on('request', (req) => {
            if (req.method() === 'GET' && /\/api\/tables\/articles\/records/.test(req.url())) {
              recordsHits.push(req.url())
            }
          })

          await test.step('APP-PAGES-CALENDAR-SYSTEM-001: boot a system source (field cross-validation skipped)', async () => {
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

          await test.step('APP-PAGES-CALENDAR-SYSTEM-002: the calendar fetches the system endpoint, never /api/tables/:t/records', async () => {
            const runsRequest = page.waitForRequest((req) =>
              req.url().includes('/api/admin/automations/runs')
            )
            await page.goto('/runs-calendar')
            await runsRequest
            await expect(page.locator('[data-component="event-calendar"][data-view]')).toBeVisible()
            expect(recordsHits).toEqual([])
            await expect(page.locator('body')).not.toContainText(/field .* not found/i)
          })

          await test.step('APP-PAGES-CALENDAR-SYSTEM-003: the {items} envelope is normalized into events', async () => {
            await expect(page.getByText('bump-views-on-update').first()).toBeVisible()
          })

          await test.step('APP-PAGES-CALENDAR-SYSTEM-004: dateField positions + labelField labels each event', async () => {
            const eventElements = page.locator(CALENDAR_EVENTS)
            await expect(eventElements.first()).toBeVisible()
          })

          await test.step('APP-PAGES-CALENDAR-SYSTEM-VISUAL: the system-source calendar mounts a styled FullCalendar shell', async () => {
            // A system-source calendar mounts the FullCalendar shell, not just the
            // bare component wrapper. (The "events render" proof lives in step
            // 003/004 above.)
            await page.goto('/runs-calendar')
            const calendar = page.locator('[data-component="event-calendar"][data-view]')
            await expect(calendar).toBeVisible()
            await calendar.locator('.fc').first().waitFor({ state: 'visible', timeout: 15_000 })
          })

          await test.step('APP-PAGES-CALENDAR-SYSTEM-008: view switching stays available (read-side control)', async () => {
            await expect(
              page.getByRole('button', { name: /^(week|Semaine|day|Jour)$/i }).first()
            ).toBeVisible()
            expect(recordsHits).toEqual([])
          })

          await test.step('APP-PAGES-CALENDAR-SYSTEM-006: write affordances are gated off (no create dialog)', async () => {
            await expect(
              page.getByRole('dialog', { name: /Nouvel événement|New event/i })
            ).toHaveCount(0)
          })

          await test.step('APP-PAGES-CALENDAR-SYSTEM-007: `view` beside a system read endpoint is refused', async () => {
            await expect(
              startServerWithSchema({
                name: 'calendar-system-view-refused',
                pages: [
                  {
                    name: 'runs',
                    path: '/runs',
                    components: [
                      {
                        type: 'event-calendar',
                        dataSource: {
                          system: { endpoint: '/api/admin/automations/runs', rowsKey: 'items' },
                          view: 'failed_runs',
                        },
                        dateField: 'startedAt',
                      },
                    ],
                  },
                ],
              })
            ).rejects.toThrow(/view/)
          })

          await test.step('APP-PAGES-CALENDAR-SYSTEM-005: a static system.query is merged into the endpoint request', async () => {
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
            await page.goto('/failed-runs-calendar')
            await filteredRequest
          })

          await test.step('APP-PAGES-CALENDAR-SYSTEM-009: the DB-table binding still positions table rows', async () => {
            // On SQLite this reboot is skipped: it adds `events` to the already-booted articles
            // database, and that schema change is not what this workflow tests. The DB-table
            // binding is dialect-agnostic and covered on postgres here and by
            // APP-PAGES-CALENDAR-SYSTEM-009.
            if (dialect === 'sqlite') return
            // Schema-additive variant (articles + events) so the reused-DB boot is
            // a non-destructive ADD — see dbTableRegressionApp rationale above.
            await startServerWithSchema(dbTableRegressionApp, {
              adminBootstrap: ADMIN,
              databaseEngine: dialect,
            })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            const today = new Date().toISOString().slice(0, 10)
            await executeQuery([
              `INSERT INTO events (title, start_date) VALUES ('Team Standup', '${today}')`,
            ])
            const recordsRequest = page.waitForRequest((req) =>
              req.url().includes('/api/tables/events/records')
            )
            await page.goto('/events-calendar')
            await recordsRequest
            await expect(page.getByText('Team Standup').first()).toBeVisible()
          })
        }
      )
    }
  )
})
