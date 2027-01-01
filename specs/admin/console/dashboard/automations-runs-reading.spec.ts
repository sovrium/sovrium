/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for READING the run history at `/_admin/runs`: how far it reaches,
 * when each run started, what started it, and which record it concerns.
 *
 * Source story: docs/user-stories/as-business-admin/admin/console/dashboard/automations-runs-reading.md
 * Source: src/admin/config/pages/data/automations.ts
 * Endpoint: GET /api/admin/automations/runs (wire: src/domain/models/api/admin/automations/runs-list.ts)
 *
 * A sibling of `automations-runs.spec.ts`, which holds what the same surface does.
 *
 * Seeding. Runs of a schedule or a form are written straight into the run
 * history (`system.automation_runs`), at chosen instants: a schedule cannot be
 * made to fire on cue, and every date criterion needs a known `startedAt`. The
 * three scheduled automations are PAUSED right after sign-in (the operator's
 * own pause, `POST /api/admin/automations/:name/pause`), so the live scheduler
 * never adds a run of its own mid-test — the every-15-minutes one would otherwise fire on the
 * quarter hour and move every count. A paused automation is still declared, so
 * its trigger is still described. (A `enabled: false` automation is not: it is
 * never registered, and has no definition a run could belong to.) The record
 * run is a real one, started by signing a quote through the records API, then
 * moved to a chosen instant.
 */

import { phoneItems } from '@/specs/admin/_items'
import {
  expectHeaderHeldThroughContentScroll,
  openRunFilters,
} from '@/specs/admin/console/_helpers'
import { test, expect } from '@/specs/fixtures'
import { serveWithoutPageData } from '@/specs/helpers/first-answers'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Dashboard Admin' }

/** The report link's whole accessible name: its label, then where it opens. */
const REPORT_LINK_NAME = 'Report on GitHub (opens GitHub in a new tab)'

/** The title of the failure alert of a run the engine stopped on an internal error. */
const DEFECT_TITLE = 'Sovrium stopped this run with an internal error'

/** The instant every browser clock in this file reads: Saturday 17 October 2026, noon UTC. */
const NOW = new Date('2026-10-17T12:00:00Z')

const readingRunsApp = {
  name: 'admin-dashboard-automations-runs-reading-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    ],
  },
  tables: [
    {
      name: 'quotes',
      labelPlural: 'Quotes',
      fields: [
        { name: 'reference', type: 'single-line-text' },
        { name: 'status', type: 'single-line-text' },
        { name: 'note', type: 'single-line-text' },
      ],
    },
    {
      name: 'quote_requests',
      fields: [{ name: 'contact', type: 'single-line-text' }],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'quote-request',
      title: 'Quote request',
      submitTo: { table: 'quote_requests' },
      fields: [{ kind: 'table-field', column: 'contact', required: true }],
    },
  ],
  automations: [
    {
      name: 'daily-digest',
      trigger: { type: 'cron', expression: '0 6 * * *' },
      actions: [
        {
          name: 'markSeen',
          type: 'record',
          operator: 'update',
          props: {
            table: 'quotes',
            data: { note: 'seen' },
            filter: { conditions: [{ field: 'reference', operator: 'isNotEmpty' }] },
          },
        },
      ],
    },
    {
      name: 'calendar-sync',
      trigger: { type: 'cron', expression: '*/15 * * * *' },
      actions: [
        {
          name: 'markSynced',
          type: 'record',
          operator: 'update',
          props: {
            table: 'quotes',
            data: { note: 'synced' },
            filter: { conditions: [{ field: 'reference', operator: 'isNotEmpty' }] },
          },
        },
      ],
    },
    {
      name: 'weekly-report',
      trigger: { type: 'cron', expression: '30 7 * * 1' },
      actions: [
        {
          name: 'markReported',
          type: 'record',
          operator: 'update',
          props: {
            table: 'quotes',
            data: { note: 'reported' },
            filter: { conditions: [{ field: 'reference', operator: 'isNotEmpty' }] },
          },
        },
      ],
    },
    {
      name: 'quote-signed',
      trigger: {
        type: 'record',
        table: 'quotes',
        events: ['update'],
        watchFields: ['status'],
        condition: { conditions: [{ field: 'status', operator: 'equals', value: 'Signed' }] },
      },
      actions: [
        {
          name: 'noteSigned',
          type: 'record',
          operator: 'update',
          props: {
            table: 'quotes',
            data: { note: 'signed' },
            filter: { conditions: [{ field: 'status', operator: 'equals', value: 'Signed' }] },
          },
        },
      ],
    },
    {
      name: 'quote-request-received',
      trigger: { type: 'form', form: 'quote-request' },
      actions: [
        {
          name: 'noteRequest',
          type: 'record',
          operator: 'update',
          props: {
            table: 'quote_requests',
            data: { contact: 'received' },
            filter: { conditions: [{ field: 'contact', operator: 'isNotEmpty' }] },
          },
        },
      ],
    },
  ],
} as const

/**
 * Record triggers over labelled fields, as the inventory template declares them:
 * one watching six supplier fields, one watching a single field, and one
 * waiting for a stock movement's kind to be Dispatched. Every field carries a
 * label a person reads; its name is what the configuration writes.
 */
const labelledTriggersApp = {
  name: 'admin-dashboard-automations-labelled-triggers-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'suppliers',
      labelPlural: 'Suppliers',
      fields: [
        { name: 'company', type: 'single-line-text', label: 'Company' },
        { name: 'lead_time_days', type: 'integer', label: 'Lead time (days)' },
        { name: 'rating', type: 'integer', label: 'Rating' },
        { name: 'contact_email', type: 'single-line-text', label: 'Contact email' },
        { name: 'phone', type: 'single-line-text', label: 'Phone' },
        { name: 'origin', type: 'single-line-text', label: 'Origin' },
        { name: 'website', type: 'single-line-text', label: 'Website' },
        { name: 'reviewed', type: 'single-line-text', label: 'Reviewed' },
      ],
    },
    {
      name: 'movements',
      labelPlural: 'Stock movements',
      fields: [
        {
          name: 'kind',
          type: 'single-select',
          label: 'Kind',
          options: ['Received', 'Dispatched'],
        },
        { name: 'note', type: 'single-line-text', label: 'Note' },
      ],
    },
  ],
  automations: [
    {
      name: 'stamp-supplier-review',
      label: 'Supplier edited — stamp the review date',
      trigger: {
        type: 'record',
        table: 'suppliers',
        events: ['update'],
        watchFields: ['lead_time_days', 'rating', 'contact_email', 'phone', 'origin', 'website'],
      },
      actions: [
        {
          name: 'stamp',
          type: 'record',
          operator: 'update',
          props: {
            table: 'suppliers',
            data: { reviewed: 'yes' },
            filter: { conditions: [{ field: 'company', operator: 'isNotEmpty' }] },
          },
        },
      ],
    },
    {
      name: 'keep-previous-lead-time',
      label: 'Lead time changed — keep the previous one',
      trigger: {
        type: 'record',
        table: 'suppliers',
        events: ['update'],
        watchFields: ['lead_time_days'],
      },
      actions: [
        {
          name: 'keep',
          type: 'record',
          operator: 'update',
          props: {
            table: 'suppliers',
            data: { reviewed: 'lead time' },
            filter: { conditions: [{ field: 'company', operator: 'isNotEmpty' }] },
          },
        },
      ],
    },
    {
      name: 'route-dispatch',
      label: 'New dispatch — route it to whoever checks it',
      trigger: {
        type: 'record',
        table: 'movements',
        events: ['update'],
        watchFields: ['kind'],
        condition: { conditions: [{ field: 'kind', operator: 'equals', value: 'Dispatched' }] },
      },
      actions: [
        {
          name: 'route',
          type: 'record',
          operator: 'update',
          props: {
            table: 'movements',
            data: { note: 'routed' },
            filter: { conditions: [{ field: 'kind', operator: 'equals', value: 'Dispatched' }] },
          },
        },
      ],
    },
  ],
} as const

/**
 * Two webhook automations for the defect criterion (`-010`): `stock-sync`,
 * whose first action the fault seam makes die, and `price-check`, whose code
 * throws — an ordinary step failure.
 */
const defectRunsApp = {
  name: 'admin-dashboard-automations-runs-defect-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'stock_levels',
      fields: [
        { name: 'sku', type: 'single-line-text' },
        { name: 'units', type: 'integer' },
      ],
    },
  ],
  automations: [
    {
      name: 'stock-sync',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'recordLevel',
          type: 'record',
          operator: 'create',
          props: { table: 'stock_levels', data: { sku: 'SKU-4471', units: 3 } },
        },
      ],
    },
    {
      name: 'price-check',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'comparePrices',
          type: 'code',
          operator: 'runTypescript',
          props: {
            code: 'async function execute() { throw new Error("supplier price feed returned 0 rows") }',
          },
        },
      ],
    },
  ],
} as const

/**
 * The step-failure callout's title for `price-check`: the failed step's number,
 * counted from 1, then its label (`comparePrices` made readable).
 */
const STEP_FAILURE_TITLE = 'Step 1 failed · Compare prices'

/** The id of the one finished run of `automation`, once it has finished. */
async function finishedRunOf(executeQuery: ExecuteQueryFn, automation: string): Promise<string> {
  const read = async (): Promise<string | undefined> => {
    const rows = await executeQuery(
      `SELECT r.id FROM system.automation_runs r
       JOIN system.automation_definitions d ON d.id = r.automation_id
       WHERE d.name = $1 AND r.status NOT IN ('queued', 'running', 'pending')`,
      [automation]
    )
    return (rows.rows[0] as { id?: string } | undefined)?.id
  }
  await expect.poll(read, { timeout: 15_000 }).toBeDefined()
  return (await read())!
}

/** The three scheduled automations, which every test pauses so the live scheduler adds nothing. */
const SCHEDULES = ['daily-digest', 'calendar-sync', 'weekly-report'] as const

/** The run-history columns drawn on arrival (`-016`). */
const RUN_COLUMNS = ['Automation', 'Trigger', 'Status', 'Started', 'Duration'] as const

/** The two columns read only when chasing one run: they start hidden but stay restorable (`-016`). */
const HIDDEN_RUN_COLUMNS = ['Steps', 'Attempt'] as const

/** Open View › Hide fields above the run history. */
async function openHideFields(page: Page): Promise<void> {
  await gridControls(page).getByRole('button', { name: 'View', exact: true }).click()
  await page
    .getByRole('menu', { name: 'View', exact: true })
    .getByRole('menuitem', { name: 'Hide fields', exact: true })
    .click()
}

/** Sign the admin in, and pause the three schedules. */
async function signInAndPauseSchedules(
  page: Page,
  signIn: (credentials: { email: string; password: string }) => Promise<unknown>
): Promise<void> {
  await signIn({ email: ADMIN.email, password: ADMIN.password })
  for (const name of SCHEDULES) {
    const paused = await page.request.post(`/api/admin/automations/${name}/pause`)
    expect(paused.status(), `pause ${name}`).toBe(200)
  }
}

/**
 * Register `automation` in the run history's definitions, as its first run would.
 *
 * The engine writes an automation's definition row the first time it starts a
 * run, so an automation that never ran has none for a seeded run to belong to.
 * Only the name matters to the history: what the trigger reads as comes from
 * the configuration.
 */
async function ensureDefinition(executeQuery: ExecuteQueryFn, automation: string): Promise<void> {
  await executeQuery(
    `INSERT INTO system.automation_definitions (name, trigger, actions)
     SELECT $1, '{}'::jsonb, '[]'::jsonb
     WHERE NOT EXISTS (SELECT 1 FROM system.automation_definitions WHERE name = $1)`,
    [automation]
  )
}

/**
 * Write one run of `automation` straight into the history.
 *
 * `trigger` is the stored trigger name (a trigger declared without a name is
 * recorded under its type). The run succeeded, 1.4 s after it started.
 */
async function insertRun(
  executeQuery: ExecuteQueryFn,
  automation: string,
  trigger: string,
  startedAt: string
): Promise<void> {
  await ensureDefinition(executeQuery, automation)
  const inserted = await executeQuery(
    `INSERT INTO system.automation_runs
       (automation_id, status, trigger_name, trigger_data, started_at, completed_at, duration_ms)
     SELECT d.id, 'completed', $2, '{}'::jsonb, $3::timestamptz, $3::timestamptz + interval '1400 milliseconds', 1400
     FROM system.automation_definitions d WHERE d.name = $1
     RETURNING id`,
    [automation, trigger, startedAt]
  )
  expect(inserted.rows, `a definition named ${automation}`).toHaveLength(1)
}

/**
 * Thirty-five runs of the daily digest, one an hour back from 11:00 UTC on
 * 17 October 2026: the three most recent failed, the fourth waits for an
 * approval, the other thirty-one succeeded.
 */
async function insertThirtyFiveRuns(executeQuery: ExecuteQueryFn): Promise<void> {
  await ensureDefinition(executeQuery, 'daily-digest')
  await executeQuery(
    `INSERT INTO system.automation_runs
       (automation_id, status, trigger_name, trigger_data, started_at, completed_at, duration_ms)
     SELECT d.id,
            CASE WHEN g <= 3 THEN 'failed' WHEN g = 4 THEN 'waiting-approval' ELSE 'completed' END,
            'cron', '{}'::jsonb,
            timestamptz '2026-10-17T11:00:00Z' - (g - 1) * interval '1 hour',
            timestamptz '2026-10-17T11:00:00Z' - (g - 1) * interval '1 hour' + interval '1 second',
            1000
     FROM system.automation_definitions d, generate_series(1, 35) AS g
     WHERE d.name = 'daily-digest'`
  )
}

/** Sign quote DV-2026-0131 through the records API, and wait for the run it starts to finish. */
async function signQuote(page: Page, executeQuery: ExecuteQueryFn): Promise<void> {
  const created = await page.request.post('/api/tables/quotes/records', {
    data: { reference: 'DV-2026-0131', status: 'Sent' },
  })
  expect([200, 201]).toContain(created.status())
  const { id } = (await created.json()) as { readonly id: string | number }
  const signed = await page.request.patch(`/api/tables/quotes/records/${id}`, {
    data: { status: 'Signed' },
  })
  expect(signed.status()).toBe(200)
  const finished = async () =>
    (
      await executeQuery(
        `SELECT r.id FROM system.automation_runs r
         JOIN system.automation_definitions d ON d.id = r.automation_id
         WHERE d.name = 'quote-signed' AND r.status NOT IN ('queued', 'running', 'pending')`
      )
    ).rows.length
  await expect.poll(finished).toBe(1)
}

/** Move every run of `automation` to start at `startedAt`. */
async function moveRunsOf(
  executeQuery: ExecuteQueryFn,
  automation: string,
  startedAt: string
): Promise<void> {
  await executeQuery(
    `UPDATE system.automation_runs SET started_at = $2::timestamptz,
       completed_at = $2::timestamptz + interval '300 milliseconds'
     WHERE automation_id = (SELECT id FROM system.automation_definitions WHERE name = $1)`,
    [automation, startedAt]
  )
}

/**
 * The same app, whose English is written in the British region (`en-GB`): the
 * region the console adopts for its English, so the history reads day first.
 */
const britishReadingRunsApp = {
  ...readingRunsApp,
  languages: {
    ...readingRunsApp.languages,
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    ],
  },
} as const

/** The Paused cell of the catalogue row whose automation reads `automation`. */
const pausedOf = (page: Page, automation: RegExp): Locator =>
  catalogue(page)
    .getByRole('row')
    .filter({ hasText: automation })
    .first()
    .locator('td[data-field="pausedLabel"]')

/** The search-and-filters row above the run history, where its View menu joins the filters. */
const gridControls = (page: Page): Locator =>
  page.getByRole('toolbar', { name: 'Search and filters', exact: true })

/** The period filter's handle, which reads the chosen period or « Any time ». */
const periodFilter = (page: Page): Locator =>
  page.locator('#runs-period-filter [data-date-range-trigger]')

/** Open the period filter, behind the history's Filters button, and choose one of its presets. */
async function choosePeriod(page: Page, preset: string): Promise<void> {
  await openRunFilters(page)
  await periodFilter(page).click()
  await page.locator(`[data-date-range-preset="${preset}"]`).click()
}

/** The run-history grid, under its English or its French name. */
const runHistory = (page: Page): Locator =>
  page.getByRole('table', { name: /^(Run history|Historique des exécutions)$/ })

/**
 * The bar under the run history: a `pagination` landmark while the history
 * spans pages, a plain count line once its rows fit on one.
 */
const pager = (page: Page): Locator => page.locator('[data-slot="data-table-pagination"]')

/** The cell of `field` on the history row whose automation reads `automation`. */
const cellOf = (page: Page, automation: RegExp, field: string): Locator =>
  runHistory(page)
    .getByRole('row')
    .filter({ hasText: automation })
    .first()
    .locator(`td[data-field="${field}"]`)

/** The Automations tab's catalogue, under its English or its French name. */
const catalogue = (page: Page): Locator =>
  page.getByRole('table', { name: /^(Automations|Automatisations)$/ })

/** The Triggers cell of the catalogue row whose automation reads `automation`. */
const triggersOf = (page: Page, automation: RegExp): Locator =>
  catalogue(page)
    .getByRole('row')
    .filter({ hasText: automation })
    .first()
    .locator('td[data-field="triggers"]')

/**
 * The history's « Filter by trigger » choice, in English or in French, from the
 * panel the history's Filters button opens.
 */
const triggerFilter = async (page: Page): Promise<Locator> =>
  (await openRunFilters(page)).getByRole('combobox', {
    name: /^(Filter by trigger|Filtrer par déclencheur)$/,
  })

/**
 * The history's « Filter by status » choice, kept in view beside the
 * automation filter (DEC-1300 criterion 3: one search and two filters in view).
 */
const statusFilter = async (page: Page): Promise<Locator> =>
  gridControls(page).getByRole('combobox', { name: 'Filter by status' })

/** The value of one fact of a run's page, by its term. */
const runFact = (page: Page, term: string): Locator =>
  page
    .getByTestId('run-facts')
    .locator('[data-slot="description-list-item"]')
    .filter({ has: page.locator('dt', { hasText: new RegExp(`^${term}$`) }) })
    .locator('dd')

/** A start with seconds on the reading day (READING-020). */
const STARTED_TO_THE_SECOND = '2026-10-17T06:00:07Z'

/**
 * That start on the run page, to the second. The server draws that page on its
 * own real clock, which `page.clock` does not move. 2026 is over, so the start
 * is always a day of another year there, and always carries its year. Keep this
 * date in a past year: a day of the running year would read without it.
 */
const STARTED_ON_THE_RUN_PAGE = /^Oct 17, 2026, 06:00:07$/

/**
 * `scope` shows the start as a `time` element whose `datetime` is the instant
 * and whose title writes the absolute date and time to the second.
 */
/** The id of the run that started at `STARTED_TO_THE_SECOND`. */
const runStartedToTheSecond = async (executeQuery: ExecuteQueryFn): Promise<string> => {
  const rows = await executeQuery(
    `SELECT id FROM system.automation_runs WHERE started_at = $1::timestamptz`,
    [STARTED_TO_THE_SECOND]
  )
  const id = (rows.rows[0] as { id?: string } | undefined)?.id
  expect(id, 'the run starting at 06:00:07 is recorded').toBeDefined()
  return id!
}

const expectStampOf = async (scope: Locator): Promise<void> => {
  const stamp = scope.locator('time[datetime^="2026-10-17T06:00:07"]').first()
  await expect(stamp).toBeVisible()
  await expect(stamp).toHaveAttribute('title', /Oct 17, 2026.*06:00:07/)
}

test.describe('US-ADMIN-CONSOLE-DASHBOARD-AUTOMATIONS-RUNS-READING: reading the run history', () => {
  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-001: the history pages by number over every run, with a pager that counts the matching runs and their failures, and no load-more control or read-window note',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: 35 runs, three failed and one waiting for an approval
      await startServerWithSchema(readingRunsApp, { adminBootstrap: ADMIN })
      await insertThirtyFiveRuns(executeQuery)
      await signInAndPauseSchedules(page, signIn)

      // WHEN: the admin opens the run history
      await page.goto('/_admin/runs')
      await expect(runHistory(page).locator('tbody tr')).toHaveCount(25)

      // THEN: the pager counts every matching run, says how many failed and
      // how many wait, and numbers the pages
      await expect(pager(page)).toContainText('35 runs · 3 failed · 1 waiting')
      await expect(pager(page)).toContainText('Page 1 of 2')

      // AND: there is nothing left of the cursor feed: no load-more control,
      // and no note claiming the grid shows only the 25 most recent runs
      await expect(page.getByRole('button', { name: 'Load more' })).toHaveCount(0)
      await expect(page.getByText(/25 most recent/)).toHaveCount(0)

      // WHEN: the admin turns to the next page
      await pager(page).getByRole('button', { name: 'Next page' }).click()

      // THEN: it holds the ten oldest runs, and the summary has not moved
      await expect(pager(page)).toContainText('Page 2 of 2')
      await expect(runHistory(page).locator('tbody tr')).toHaveCount(10)
      await expect(pager(page)).toContainText('35 runs · 3 failed · 1 waiting')
      await expect(pager(page).getByRole('button', { name: 'Next page' })).toBeDisabled()

      // AND (wire): the page the grid read is answered by offset, with every
      // matching run counted and no cursor to follow
      const byPage = await page.request.get('/api/admin/automations/runs?page=2&limit=25')
      expect(byPage.status()).toBe(200)
      const second = (await byPage.json()) as {
        readonly items: readonly unknown[]
        readonly nextCursor: string | null
        readonly total?: number
        readonly counts?: { readonly failed: number; readonly waiting: number }
        readonly resultSummary?: string
      }
      expect(second.items).toHaveLength(10)
      expect(second.nextCursor).toBeNull()
      expect(second.total).toBe(35)
      expect(second.counts).toEqual({ failed: 3, waiting: 1 })
      expect(second.resultSummary).toBe('35 runs · 3 failed · 1 waiting')

      // AND (wire): a caller that pages by cursor, as the MCP tool does, still
      // gets its cursor — and the same total
      const byCursor = await page.request.get('/api/admin/automations/runs?limit=25')
      const first = (await byCursor.json()) as {
        readonly items: readonly unknown[]
        readonly nextCursor: string | null
        readonly total?: number
      }
      expect(first.items).toHaveLength(25)
      expect(first.nextCursor).not.toBeNull()
      expect(first.total).toBe(35)

      // AND (wire): a filter narrows the total and the counts with it
      const failedOnly = (await (
        await page.request.get('/api/admin/automations/runs?page=1&limit=25&status=failed')
      ).json()) as { readonly total?: number; readonly resultSummary?: string }
      expect(failedOnly.total).toBe(3)
      expect(failedOnly.resultSummary).toBe('3 runs · 3 failed')
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-002: a French operator reads the pager and its summary in French, and nothing of it in English',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: 35 runs, and an admin whose account reads French
      await startServerWithSchema(readingRunsApp, { adminBootstrap: ADMIN })
      await insertThirtyFiveRuns(executeQuery)
      await signInAndPauseSchedules(page, signIn)
      const saved = await page.request.post('/api/auth/update-user', {
        data: { language: 'fr-FR' },
      })
      expect(saved.status()).toBe(200)

      // WHEN: the admin opens the run history
      await page.goto('/_admin/runs')
      await expect(runHistory(page).locator('tbody tr')).toHaveCount(25)

      // THEN: the summary and the page readout are French
      await expect(pager(page)).toContainText('35 exécutions · 3 en échec · 1 en attente')
      await expect(pager(page)).toContainText('Page 1 sur 2')

      // AND: no English is left in the pager, and no untranslated load-more
      await expect(pager(page)).not.toContainText(/\bruns\b|\bfailed\b|\bwaiting\b|Page 1 of/)
      await expect(page.getByRole('button', { name: /Load more|Charger plus/ })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-003: on a phone the pager reads the page as 1 / 2 beside the run count',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: 35 runs, read on a 390px phone
      await startServerWithSchema(readingRunsApp, { adminBootstrap: ADMIN })
      await insertThirtyFiveRuns(executeQuery)
      await signInAndPauseSchedules(page, signIn)
      await page.setViewportSize({ width: 390, height: 844 })

      // WHEN: the admin opens the run history
      await page.goto('/_admin/runs')

      // THEN: the page readout is the compact one, and the run count still shows
      await expect(pager(page).getByText('1 / 2', { exact: true })).toBeVisible()
      await expect(pager(page)).toContainText('35 runs')

      // AND: the long sentence is not painted on the phone, yet stays for
      // assistive technology as visually hidden text beside the readout
      const sentence = pager(page).getByText('Page 1 of 2', { exact: true })
      await expect(sentence).toHaveCount(1)
      const box = await sentence.boundingBox()
      expect(box?.width ?? 0).toBeLessThanOrEqual(1)

      // AND: the pager fits the phone — nothing in it runs past the screen edge
      const overflow = await pager(page).evaluate((nav) => nav.scrollWidth - nav.clientWidth)
      expect(overflow).toBeLessThanOrEqual(1)
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-004: Started reads today and yesterday by name with a 24-hour time, an earlier day of this year without its year, and a day of another year with it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: four runs, at 06:00 today, 18:00 yesterday, 07:30 on Tuesday
      // 13 October, and 09:15 on 30 December 2025 — in the operator zone, UTC
      await startServerWithSchema(readingRunsApp, { adminBootstrap: ADMIN })
      await insertRun(executeQuery, 'daily-digest', 'cron', '2026-10-17T06:00:00Z')
      await insertRun(executeQuery, 'calendar-sync', 'cron', '2026-10-16T18:00:00Z')
      await insertRun(executeQuery, 'weekly-report', 'cron', '2026-10-13T07:30:00Z')
      await insertRun(executeQuery, 'quote-request-received', 'form', '2025-12-30T09:15:00Z')
      await signInAndPauseSchedules(page, signIn)
      await page.clock.setFixedTime(NOW)

      // WHEN: the admin reads the run history at noon on 17 October 2026
      await page.goto('/_admin/runs')

      // THEN: each start reads relative to the reader's day, on a 24-hour clock
      await expect(cellOf(page, /Daily digest/, 'startedAt')).toHaveText('Today 06:00')
      await expect(cellOf(page, /Calendar sync/, 'startedAt')).toHaveText('Yesterday 18:00')
      await expect(cellOf(page, /Weekly report/, 'startedAt')).toHaveText('Oct 13, 07:30')
      await expect(cellOf(page, /Quote request received/, 'startedAt')).toHaveText(
        'Dec 30, 2025, 09:15'
      )

      // AND: no start carries an AM/PM, and none of this year names the year
      const starts = await runHistory(page).locator('td[data-field="startedAt"]').allInnerTexts()
      expect(starts).toHaveLength(4)
      for (const start of starts) {
        expect(start, `"${start}"`).not.toMatch(/AM|PM/)
        if (!start.includes('2025')) expect(start, `"${start}"`).not.toMatch(/2026/)
      }

      // WHEN: the same admin reads the console in French
      const saved = await page.request.post('/api/auth/update-user', {
        data: { language: 'fr-FR' },
      })
      expect(saved.status()).toBe(200)
      await page.goto('/_admin/runs')

      // THEN: the day words and the date are French, day first
      await expect(cellOf(page, /Calendar sync/, 'startedAt')).toHaveText('Hier 18:00')
      await expect(cellOf(page, /Weekly report/, 'startedAt')).toHaveText('13 oct., 07:30')
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-005: a Record column names the record a run concerns by its title, and stays empty for a run that concerns none',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: a quote signed through the records API, which starts a run of
      // `quote-signed`, and a scheduled run that concerns no record
      await startServerWithSchema(readingRunsApp, { adminBootstrap: ADMIN })
      await signInAndPauseSchedules(page, signIn)
      await signQuote(page, executeQuery)
      await insertRun(executeQuery, 'daily-digest', 'cron', '2026-10-17T06:00:00Z')

      // WHEN: the admin opens the run history
      await page.goto('/_admin/runs')

      // THEN: a Record column names the signed quote by its reference — its
      // first text field — and not by its id
      await expect(runHistory(page).getByRole('columnheader', { name: 'Record' })).toBeVisible()
      await expect(cellOf(page, /Quote signed/, 'recordLabel')).toHaveText('DV-2026-0131')

      // AND: the scheduled run's Record cell names nothing
      await expect(cellOf(page, /Daily digest/, 'recordLabel')).not.toContainText(/\w/)

      // AND (wire): the row carries the name beside the address it already had
      const body = (await (await page.request.get('/api/admin/automations/runs')).json()) as {
        readonly items: ReadonlyArray<{
          readonly automationName: string
          readonly recordId: string | null
          readonly recordLabel?: string | null
        }>
      }
      const signedRun = body.items.find((item) => item.automationName === 'quote-signed')
      expect(signedRun?.recordId).not.toBeNull()
      expect(signedRun?.recordLabel).toBe('DV-2026-0131')
      const digestRun = body.items.find((item) => item.automationName === 'daily-digest')
      expect(digestRun?.recordLabel).toBeNull()
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-006: the Trigger column describes what started each run — a schedule in words, a record trigger by its table and the change it waits for, a form by its title — never a bare trigger type',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: a run of each kind of trigger the app declares
      await startServerWithSchema(readingRunsApp, { adminBootstrap: ADMIN })
      await signInAndPauseSchedules(page, signIn)
      await signQuote(page, executeQuery)
      await insertRun(executeQuery, 'daily-digest', 'cron', '2026-10-17T06:00:00Z')
      await insertRun(executeQuery, 'calendar-sync', 'cron', '2026-10-17T05:45:00Z')
      await insertRun(executeQuery, 'weekly-report', 'cron', '2026-10-12T07:30:00Z')
      await insertRun(executeQuery, 'quote-request-received', 'form', '2026-10-17T08:40:00Z')

      // WHEN: the admin opens the run history
      await page.goto('/_admin/runs')

      // THEN: each trigger reads as what it is
      await expect(cellOf(page, /Daily digest/, 'triggerLabel')).toHaveText(
        'Schedule · daily 06:00'
      )
      await expect(cellOf(page, /Calendar sync/, 'triggerLabel')).toHaveText(
        'Schedule · every 15 min'
      )
      await expect(cellOf(page, /Weekly report/, 'triggerLabel')).toHaveText('Schedule · Mon 07:30')
      await expect(cellOf(page, /Quote signed/, 'triggerLabel')).toHaveText(
        'Quotes · status → Signed'
      )
      await expect(cellOf(page, /Quote request received/, 'triggerLabel')).toHaveText(
        'Form · Quote request'
      )

      // AND: no cell is a bare trigger type
      for (const bare of ['cron', 'record', 'form']) {
        await expect(
          runHistory(page)
            .locator('td[data-field="triggerLabel"]')
            .filter({ hasText: new RegExp(`^${bare}$`) })
        ).toHaveCount(0)
      }

      // AND (wire): the reading travels as `triggerLabel`, and `triggerName`
      // stays the value the trigger filter takes
      const body = (await (await page.request.get('/api/admin/automations/runs')).json()) as {
        readonly items: ReadonlyArray<{
          readonly automationName: string
          readonly triggerName: string
          readonly triggerLabel?: string
        }>
      }
      const digest = body.items.find((item) => item.automationName === 'daily-digest')
      expect(digest?.triggerName).toBe('cron')
      expect(digest?.triggerLabel).toBe('Schedule · daily 06:00')

      // WHEN: the admin reads the console in French
      const saved = await page.request.post('/api/auth/update-user', {
        data: { language: 'fr-FR' },
      })
      expect(saved.status()).toBe(200)
      await page.goto('/_admin/runs')

      // THEN: the kinds of trigger read in French; the app's own names (the
      // table label, the form title, the value watched) read as the app wrote them
      await expect(cellOf(page, /Quote request received/, 'triggerLabel')).toHaveText(
        'Formulaire · Quote request'
      )
      await expect(cellOf(page, /Daily digest/, 'triggerLabel')).not.toContainText('Schedule')
      await expect(cellOf(page, /Daily digest/, 'triggerLabel')).toContainText('06:00')
      await expect(cellOf(page, /Quote signed/, 'triggerLabel')).toHaveText(
        'Quotes · status → Signed'
      )
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-007: the Automations tab’s Triggers column reads each trigger as the history does, and « Filter by trigger » offers readable choices whose values stay the trigger names, in English and French',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: three schedules, a record trigger and a form, every trigger
      // declared without a name — so the three schedules share the name `cron`
      await startServerWithSchema(readingRunsApp, { adminBootstrap: ADMIN })
      await signInAndPauseSchedules(page, signIn)

      // WHEN: the admin opens the Automations tab
      await page.goto('/_admin/runs?tab=automations')

      // THEN: each automation's trigger reads as what it is
      await expect(triggersOf(page, /Daily digest/)).toHaveText('Schedule · daily 06:00')
      await expect(triggersOf(page, /Calendar sync/)).toHaveText('Schedule · every 15 min')
      await expect(triggersOf(page, /Quote signed/)).toHaveText('Quotes · status → Signed')
      await expect(triggersOf(page, /Quote request received/)).toHaveText('Form · Quote request')

      // AND: no cell is a bare trigger type
      for (const bare of ['cron', 'record', 'form']) {
        await expect(
          catalogue(page)
            .locator('td[data-field="triggers"]')
            .filter({ hasText: new RegExp(`^${bare}$`) })
        ).toHaveCount(0)
      }

      // WHEN: the admin opens the run history's trigger filter
      await page.goto('/_admin/runs')
      const filter = await triggerFilter(page)

      // THEN: each choice is readable, and its value is still the trigger name —
      // the three schedules differ in their times, so their shared choice reads
      // the kind
      await expect(filter.locator('option[value="cron"]')).toHaveText('Schedule')
      await expect(filter.locator('option[value="record"]')).toHaveText('Quotes · status → Signed')
      await expect(filter.locator('option[value="form"]')).toHaveText('Form · Quote request')

      // AND: choosing « Schedule » asks for the runs the name `cron` started
      const narrowed = page.waitForRequest(
        (req) =>
          req.url().includes('/api/admin/automations/runs') &&
          req.url().includes('triggerName=cron')
      )
      await filter.selectOption({ label: 'Schedule' })
      await narrowed

      // AND (wire): the catalogue carries each reading beside the name it reads
      const body = (await (await page.request.get('/api/admin/automations')).json()) as {
        readonly items: ReadonlyArray<{
          readonly name: string
          readonly triggers: ReadonlyArray<{ readonly name: string; readonly label?: string }>
        }>
        readonly triggerNames: ReadonlyArray<{ readonly name: string; readonly label?: string }>
      }
      const signed = body.items.find((item) => item.name === 'quote-signed')
      expect(signed?.triggers).toEqual([
        { type: 'record', name: 'record', label: 'Quotes · status → Signed' },
      ])
      expect(body.triggerNames.find((choice) => choice.name === 'cron')?.label).toBe('Schedule')

      // WHEN: the admin reads the console in French
      const saved = await page.request.post('/api/auth/update-user', {
        data: { language: 'fr-FR' },
      })
      expect(saved.status()).toBe(200)
      await page.goto('/_admin/runs?tab=automations')

      // THEN: the kinds read in French, the app's own names as the app wrote them
      await expect(triggersOf(page, /Quote request received/)).toHaveText(
        'Formulaire · Quote request'
      )
      await expect(triggersOf(page, /Quote signed/)).toHaveText('Quotes · status → Signed')

      // AND: so do the filter's choices, whose values do not change
      await page.goto('/_admin/runs')
      const frenchFilter = await triggerFilter(page)
      await expect(frenchFilter.locator('option[value="cron"]')).toHaveText('Planification')
      await expect(frenchFilter.locator('option[value="form"]')).toHaveText(
        'Formulaire · Quote request'
      )
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-008: a run’s page states its Trigger in the words of its history row, never its name beside its type',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: the run a signed quote started, and one scheduled run
      await startServerWithSchema(readingRunsApp, { adminBootstrap: ADMIN })
      await signInAndPauseSchedules(page, signIn)
      await signQuote(page, executeQuery)
      await insertRun(executeQuery, 'daily-digest', 'cron', '2026-10-17T06:00:00Z')
      const runs = (await (await page.request.get('/api/admin/automations/runs')).json()) as {
        readonly items: ReadonlyArray<{ readonly id: string; readonly automationName: string }>
      }
      const idOf = (automation: string): string =>
        runs.items.find((run) => run.automationName === automation)?.id ?? ''

      // WHEN: the admin opens the signed quote's run
      await page.goto(`/_admin/runs/${idOf('quote-signed')}`)

      // THEN: its Trigger reads as its history row does
      await expect(runFact(page, 'Trigger')).toHaveText('Quotes · status → Signed')

      // AND: never as the name beside the type
      await expect(runFact(page, 'Trigger')).not.toContainText('record (record)')

      // WHEN: the admin opens the scheduled run
      await page.goto(`/_admin/runs/${idOf('daily-digest')}`)

      // THEN: the schedule reads in words
      await expect(runFact(page, 'Trigger')).toHaveText('Schedule · daily 06:00')
      await expect(runFact(page, 'Trigger')).not.toContainText('cron')
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-009: the Automations tab’s Paused column writes its moment as the history’s Started column writes the same instant — one date order, in the operator app’s region, in English and French',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an app writing its English in the British region, one run of the
      // daily digest at 09:15 UTC on 30 December 2025, and the digest paused by
      // the admin at that same instant
      await startServerWithSchema(britishReadingRunsApp, { adminBootstrap: ADMIN })
      await insertRun(executeQuery, 'daily-digest', 'cron', '2025-12-30T09:15:00Z')
      await signInAndPauseSchedules(page, signIn)
      await executeQuery(
        `UPDATE system.automation_pauses SET paused_at = '2025-12-30T09:15:00Z'
         WHERE automation_name = 'daily-digest'`
      )
      await page.clock.setFixedTime(NOW)

      // WHEN: the admin reads the run history
      await page.goto('/_admin/runs')

      // THEN: the run's start reads day first, as the British write it
      await expect(cellOf(page, /Daily digest/, 'startedAt')).toHaveText('30 Dec 2025, 09:15')

      // WHEN: the admin opens the Automations tab
      await page.goto('/_admin/runs?tab=automations')

      // THEN: the pause reads who, then the same instant in the same words —
      // never month first (`Dec 30, 09:15`) beside a day-first history
      await expect(pausedOf(page, /Daily digest/)).toHaveText(
        'Dashboard Admin · 30 Dec 2025, 09:15'
      )

      // WHEN: the same admin reads the console in French
      const saved = await page.request.post('/api/auth/update-user', {
        data: { language: 'fr-FR' },
      })
      expect(saved.status()).toBe(200)
      await page.goto('/_admin/runs')
      await expect(cellOf(page, /Daily digest/, 'startedAt')).toHaveText('30 déc. 2025, 09:15')
      await page.goto('/_admin/runs?tab=automations')

      // THEN: the pause reads the instant as the French history does
      await expect(pausedOf(page, /Daily digest/)).toHaveText(
        'Dashboard Admin · 30 déc. 2025, 09:15'
      )
    }
  )

  // (DEC-770) A run the engine abandoned on an internal error is the one run whose
  // fault is Sovrium's, so its page offers « Report on GitHub ». The defect is a REAL
  // one — the non-production `SOVRIUM_FAULT_INJECTION` seam (`action:<automation>`)
  // makes the first action of `stock-sync` die instead of failing, so the run is closed
  // by the defect guard exactly as a bug in an action handler would close it. A run
  // that failed on its own step (`price-check` throws from its code) is the author's,
  // and offers no report. The address is the server's: the run page links what
  // `GET /api/admin/reports/runs/:runId` answers (DEC-771), and a run that read
  // refuses with 404 offers none. Spawned, because the seam is read from the
  // server's environment.
  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-010: a run that stopped with an internal error offers Report on GitHub, the prefilled bug report the server answers for that run; a run that failed on its own step offers none',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: two webhook automations, one whose action handler will die
      await startServerWithSchema(defectRunsApp, {
        mode: 'spawn',
        adminBootstrap: ADMIN,
        env: { SOVRIUM_FAULT_INJECTION: 'action:stock-sync' },
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: each automation runs once
      await page.request.post('/api/automations/stock-sync/webhook', { data: { sku: 'SKU-4471' } })
      await page.request.post('/api/automations/price-check/webhook', { data: { sku: 'SKU-4471' } })
      const defectRun = await finishedRunOf(executeQuery, 'stock-sync')
      const stepRun = await finishedRunOf(executeQuery, 'price-check')

      // THEN: the abandoned run's page says it stopped with an internal error
      await page.goto(`/_admin/runs/${defectRun}`)
      const main = page.locator('#admin-surface-content')
      await expect(main.getByText(DEFECT_TITLE)).toBeVisible()

      // AND: offers a report, opening a prefilled bug report in a new tab
      const reportLink = main.getByRole('link', { name: REPORT_LINK_NAME, exact: true })
      await expect(reportLink).toBeVisible()
      await expect(reportLink).toHaveAttribute('target', '_blank')
      await expect(reportLink).toHaveAttribute('rel', /noopener/)
      const rawHref = (await reportLink.getAttribute('href')) ?? ''
      const href = new URL(rawHref)
      expect(`${href.origin}${href.pathname}`).toBe('https://github.com/sovrium/sovrium/issues/new')
      expect(href.searchParams.get('template')).toBe('bug.yml')
      expect(href.searchParams.get('title') ?? '').toMatch(
        /^[a-z]+: InjectedFaultError \[sig:[0-9a-f]{8}\]$/
      )

      // AND: it is exactly the address the server's report read answers for the
      // run — the page links it, it does not build one
      const answered = await page.request.get(`/api/admin/reports/runs/${defectRun}`)
      expect(answered.status()).toBe(200)
      expect(((await answered.json()) as { readonly url: string }).url).toBe(rawHref)
      expect(href.searchParams.get('logs') ?? '').toContain(defectRun)
      for (const key of ['labels', 'assignees', 'milestone', 'projects']) {
        expect(href.searchParams.has(key)).toBe(false)
      }

      // AND: the report carries nothing the trigger sent
      expect(decodeURIComponent(href.toString())).not.toContain('SKU-4471')

      // WHEN: the admin opens the run that failed on its own step, for which the
      // report read answers 404
      expect((await page.request.get(`/api/admin/reports/runs/${stepRun}`)).status()).toBe(404)
      await page.goto(`/_admin/runs/${stepRun}`)

      // THEN: its page is drawn (the breadcrumb names the run), it is not an
      // internal error, and it offers no report
      await expect(
        page.getByRole('navigation', { name: /breadcrumb/i }).getByText('Run', { exact: true })
      ).toBeVisible()
      await expect(main.getByText(DEFECT_TITLE)).toHaveCount(0)
      await expect(main.getByRole('link', { name: REPORT_LINK_NAME, exact: true })).toHaveCount(0)
    }
  )

  // (DEC-791) A run the engine stopped and a run that failed on its own step are two
  // different failures, and the page must say which: one static row telling both to
  // "fix the cause" in the connections or the environment, with the report as a fourth
  // peer, would not. The run read says whose fault it is (`failureKind`), so the page
  // chooses its callout with a plain record gate. Behaviour only: which words, which
  // actions, no report for a step failure.
  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-012: a run the engine stopped on an internal error reads as Sovrium’s fault and offers the report and Retry, never the connections or environment links; a run that failed on its own step names the step and its reason, points at what to fix and offers no report',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: two webhook automations, one whose action handler will die
      await startServerWithSchema(defectRunsApp, {
        mode: 'spawn',
        adminBootstrap: ADMIN,
        env: { SOVRIUM_FAULT_INJECTION: 'action:stock-sync' },
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.request.post('/api/automations/stock-sync/webhook', { data: { sku: 'SKU-4471' } })
      await page.request.post('/api/automations/price-check/webhook', { data: { sku: 'SKU-4471' } })
      const defectRun = await finishedRunOf(executeQuery, 'stock-sync')
      const stepRun = await finishedRunOf(executeQuery, 'price-check')
      const main = page.locator('#admin-surface-content')

      const failure = main.getByTestId('run-failure')

      // WHEN: the admin opens the run the engine stopped
      await page.goto(`/_admin/runs/${defectRun}`)

      // THEN: the header's badge names the failure for what it is
      await expect(main.getByText('Failed · internal error', { exact: true })).toBeVisible()

      // AND: the failure alert says it is Sovrium's fault, not the app config's
      const defectAlert = failure.getByRole('alert').filter({ hasText: DEFECT_TITLE })
      await expect(defectAlert).toBeVisible()
      await expect(defectAlert).toContainText(
        'This is a fault in Sovrium, not in your app config. Retrying may fail the same way.'
      )

      // AND: the failure offers the report and Retry
      await expect(failure.getByRole('link', { name: REPORT_LINK_NAME, exact: true })).toBeVisible()
      await expect(failure.getByRole('button', { name: 'Retry', exact: true })).toBeVisible()

      // AND: nothing sends the operator to fix a config that is not at fault
      await expect(main.getByText('Fix the cause, then retry this run.')).toHaveCount(0)
      await expect(main.getByText(STEP_FAILURE_TITLE)).toHaveCount(0)
      await expect(main.getByRole('link', { name: 'Open connections' })).toHaveCount(0)
      await expect(main.getByRole('link', { name: 'Open environment' })).toHaveCount(0)

      // WHEN: the admin opens the run that failed on its own step
      await page.goto(`/_admin/runs/${stepRun}`)

      // THEN: the failure alert names the step that failed — its number,
      // counted from 1, and its label — and says why
      const stepAlert = failure.getByRole('alert').filter({ hasText: STEP_FAILURE_TITLE })
      await expect(stepAlert).toBeVisible()
      await expect(stepAlert).toContainText('supplier price feed returned 0 rows')
      await expect(main.getByText('This run failed on one of its steps')).toHaveCount(0)

      // AND: the step it names is a step the page lists
      await expect(main.getByTestId('run-step').filter({ hasText: 'Compare prices' })).toHaveCount(
        1
      )

      // AND: it points at what to fix
      await expect(stepAlert).toContainText('Fix the cause, then retry this run.')
      await expect(failure.getByRole('link', { name: 'Open environment' })).toBeVisible()

      // AND: it is not called Sovrium's fault, its badge says nothing of an
      // internal error, and it offers no report
      await expect(main.getByText(DEFECT_TITLE)).toHaveCount(0)
      await expect(main.getByText('Failed · internal error', { exact: true })).toHaveCount(0)
      await expect(main.getByRole('link', { name: REPORT_LINK_NAME, exact: true })).toHaveCount(0)
    }
  )

  // (DEC-791) The report a defect run opens quotes the run id, so the page names it and
  // lets it be copied.
  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-013: a failed run’s page shows the run id the report quotes, with a control that copies it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery, context }) => {
      // GIVEN: a run the engine stopped on an internal error
      await startServerWithSchema(defectRunsApp, {
        mode: 'spawn',
        adminBootstrap: ADMIN,
        env: { SOVRIUM_FAULT_INJECTION: 'action:stock-sync' },
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.request.post('/api/automations/stock-sync/webhook', { data: { sku: 'SKU-4471' } })
      const defectRun = await finishedRunOf(executeQuery, 'stock-sync')

      // WHEN: the admin opens its page
      await page.goto(`/_admin/runs/${defectRun}`)

      // THEN: the run's facts name its full id, as the report's logs name it
      const facts = page.getByTestId('run-facts-strip')
      await expect(facts).toContainText('Run ID')
      await expect(facts.getByText(defectRun, { exact: true })).toBeVisible()

      // WHEN: the admin copies it
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      await facts.getByRole('button', { name: 'Copy run ID', exact: true }).click()

      // THEN: the run id is on the clipboard
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(defectRun)
    }
  )

  // The run report read can miss in two ways, and the page says which. Both
  // answers are given at the browser, where the run page's report link asks:
  // a run whose error details are no longer kept answers 404, and a read that
  // fails answers 5xx. A failed read still opens a blank issue, prefilled with
  // the installation's facts.
  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-014: on a run the engine stopped, a report read answering 404 says the run’s error details are no longer kept, and one that fails says the report couldn’t be prepared and opens a blank issue; both keep the copyable run id and offer no prefilled report',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: a run the engine stopped on an internal error
      await startServerWithSchema(defectRunsApp, {
        mode: 'spawn',
        adminBootstrap: ADMIN,
        env: { SOVRIUM_FAULT_INJECTION: 'action:stock-sync' },
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.request.post('/api/automations/stock-sync/webhook', { data: { sku: 'SKU-4471' } })
      const defectRun = await finishedRunOf(executeQuery, 'stock-sync')
      const failure = page.getByTestId('run-failure')

      // AND: its report read answering that nothing is kept for it any more
      await page.route(`**/api/admin/reports/runs/${defectRun}`, (route) =>
        route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: '{"success":false,"code":"NOT_FOUND"}',
        })
      )

      // WHEN: the admin opens the run
      await page.goto(`/_admin/runs/${defectRun}`)

      // THEN: the failure says why it cannot be reported from here
      await expect(failure.locator('[data-report-expired]')).toHaveText(
        'This run’s error details are no longer kept, so it can’t be reported from here. Copy the run ID instead.'
      )
      await expect(failure.getByRole('link', { name: REPORT_LINK_NAME, exact: true })).toHaveCount(
        0
      )
      await expect(failure.getByRole('link', { name: /^Open a blank issue/ })).toHaveCount(0)

      // AND: the run id is still there to copy
      await expect(
        page.getByTestId('run-facts-strip').getByRole('button', { name: 'Copy run ID' })
      ).toBeVisible()

      // WHEN: the report read fails instead
      await page.unroute(`**/api/admin/reports/runs/${defectRun}`)
      await page.route(`**/api/admin/reports/runs/${defectRun}`, (route) =>
        route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: '{"success":false,"code":"SERVICE_UNAVAILABLE"}',
        })
      )
      await page.goto(`/_admin/runs/${defectRun}`)

      // THEN: the failure says the report couldn't be prepared, and to quote the run id
      await expect(failure.locator('[data-report-unavailable]')).toHaveText(
        'Couldn’t prepare the report. Copy the run ID and add it to an issue on GitHub.'
      )
      await expect(failure.getByRole('link', { name: REPORT_LINK_NAME, exact: true })).toHaveCount(
        0
      )

      // AND: a blank issue still opens, at the installation report's address
      const installation = await page.request.get('/api/admin/reports/installation')
      expect(installation.status()).toBe(200)
      const blankIssue = failure.getByRole('link', {
        name: 'Open a blank issue (opens GitHub in a new tab)',
        exact: true,
      })
      await expect(blankIssue).toHaveAttribute(
        'href',
        ((await installation.json()) as { readonly url: string }).url
      )
      await expect(blankIssue).toHaveAttribute('target', '_blank')
    }
  )

  // (DEC-787) Every console read shows the request id a 5xx names, and the report the
  // server answers for it — not only the records grid. Run history is the system-source
  // case: its list read is the admin registry's `GET /api/admin/automations/runs`,
  // whose real 500 already carries `requestId`. The id here is a REAL kept one, from
  // `GET /test/error`; the list read is answered at the browser with the envelope
  // naming it, the pattern of ADMIN-DASHBOARD-ASYNC-STATE-035. The page comes without
  // its data, as when the server's own read of the list failed: the grid then reads,
  // and says what it was answered. The link is found by its address, not its label, so
  // the label's wording stays the console copy's to choose.

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-011: a Run history read that fails with an internal error shows the request id it names and links the prefilled bug report the server answers for that request',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin, and an internal error the server kept under a request id
      await startServerWithSchema(defectRunsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const thrown = await page.request.get('/test/error', { headers: { Accept: 'text/html' } })
      expect(thrown.status()).toBe(500)
      const requestId = thrown.headers()['x-request-id'] ?? ''
      expect(requestId).not.toBe('')
      const answered = await page.request.get(`/api/admin/reports/requests/${requestId}`)
      expect(answered.status()).toBe(200)
      const { url } = (await answered.json()) as { readonly url: string }

      // AND: the run history read answers that internal error
      await serveWithoutPageData(page, '/_admin/runs')
      await page.route(/\/api\/admin\/automations\/runs(\?.*)?$/, (route) =>
        route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({
            success: false,
            error: 'Internal Server Error',
            code: 'INTERNAL_ERROR',
            message: 'An unexpected error occurred. Please try again later.',
            requestId,
          }),
        })
      )

      // WHEN: the admin opens Run history, whose list read meets that failure
      const listRead = page.waitForResponse((response) =>
        /\/api\/admin\/automations\/runs(\?.*)?$/.test(response.url())
      )
      await page.goto('/_admin/runs')
      expect((await listRead).status()).toBe(500)

      // THEN: the failure names the request, so it can be quoted
      const main = page.locator('#admin-surface-content')
      await expect(main.getByText(requestId)).toBeVisible()

      // AND: it links the very address the report read answers, in a new tab
      const reportLink = main.locator('a[href^="https://github.com/sovrium/sovrium/issues/new"]')
      await expect(reportLink).toHaveCount(1)
      await expect(reportLink).toHaveAttribute('href', url)
      await expect(reportLink).toHaveAttribute('target', '_blank')
      await expect(reportLink).toHaveAttribute('rel', /noopener/)
    }
  )

  // ── @regression ──────────────────────────────────────────────────────────
  //
  // ONE boot serves every step but the last: the app is bilingual, so French
  // is a saved preference rather than a second config, and each step's seed is
  // additive or cleared with a DELETE. The date step pins the browser clock; it
  // runs after the others so no earlier step reads under a fixed clock. The
  // pause-stamp step reboots, its app writing English in the British region.

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-015: the history’s column heads stay on screen while the page scrolls the runs under them',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: 35 runs, a page of 25 drawn
      await startServerWithSchema(readingRunsApp, { adminBootstrap: ADMIN })
      await insertThirtyFiveRuns(executeQuery)
      await signInAndPauseSchedules(page, signIn)
      await page.goto('/_admin/runs')
      await expect(runHistory(page).locator('tbody tr')).toHaveCount(25)

      // WHEN: the operator scrolls the page down by four hundred pixels
      // THEN: the runs travel up and the column heads stay above them
      await expectHeaderHeldThroughContentScroll({
        grid: runHistory(page),
        header: runHistory(page).locator('thead'),
        firstRow: runHistory(page).locator('tbody tr').first(),
      })
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-016: the run history draws Automation, Trigger, Status, Started and Duration, while Steps and Attempt start hidden, listed unchecked under View › Hide fields, and come back when checked',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: 35 runs in the history
      await startServerWithSchema(readingRunsApp, { adminBootstrap: ADMIN })
      await insertThirtyFiveRuns(executeQuery)
      await signInAndPauseSchedules(page, signIn)

      // WHEN: the operator opens the run history
      await page.goto('/_admin/runs')
      await expect(runHistory(page).locator('tbody tr')).toHaveCount(25)

      // THEN: the five columns read on every visit are drawn
      for (const column of RUN_COLUMNS) {
        await expect(
          runHistory(page).getByRole('columnheader', { name: column, exact: true })
        ).toBeVisible()
      }

      // AND: the two read only when chasing one run are not
      for (const column of HIDDEN_RUN_COLUMNS) {
        await expect(
          runHistory(page).getByRole('columnheader', { name: column, exact: true })
        ).toHaveCount(0)
      }

      // AND: each is listed, unchecked, under View › Hide fields — View sits at
      // the end of the search-and-filters row above the grid, beside the
      // controls that narrow it, not in a row of the grid's own
      await openHideFields(page)
      for (const column of HIDDEN_RUN_COLUMNS) {
        await expect(
          page.getByRole('menuitemcheckbox', { name: column, exact: true })
        ).toHaveAttribute('aria-checked', 'false')
      }

      // WHEN: the operator checks Attempt
      await page.getByRole('menuitemcheckbox', { name: 'Attempt', exact: true }).click()
      await page.keyboard.press('Escape')

      // THEN: its column is drawn again, and Steps stays out
      await expect(
        runHistory(page).getByRole('columnheader', { name: 'Attempt', exact: true })
      ).toBeVisible()
      await expect(
        runHistory(page).getByRole('columnheader', { name: 'Steps', exact: true })
      ).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-017: the failure count leads to the failed runs — Show failed runs narrows the history to them, and the address keeps the filter across a reload',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: 35 runs, three of them failed
      await startServerWithSchema(readingRunsApp, { adminBootstrap: ADMIN })
      await insertThirtyFiveRuns(executeQuery)
      await signInAndPauseSchedules(page, signIn)

      // WHEN: the operator opens Runs and follows Show failed runs under the
      // failure count
      await page.goto('/_admin/runs')
      const showFailed = page.getByTestId('runs-show-failed')
      await expect(showFailed).toHaveText('Show failed only')
      await showFailed.click()

      // THEN: the address carries the status filter, and its control says so …
      await expect(page).toHaveURL(/[?&]automation-runs-filter\.status=failed(&|$)/)
      await expect(await statusFilter(page)).toHaveValue('failed')

      // … and the history lists the three failed runs alone
      await expect(runHistory(page).locator('tbody tr')).toHaveCount(3)
      await expect(
        runHistory(page).getByRole('cell', { name: 'Success', exact: true })
      ).toHaveCount(0)

      // AND: a reload keeps both
      await page.reload()
      await expect(await statusFilter(page)).toHaveValue('failed')
      await expect(runHistory(page).locator('tbody tr')).toHaveCount(3)
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-018: Filter by period narrows the history to the runs started in the chosen period — Today keeps today’s twelve runs, Last month keeps none — and asks the runs endpoint for that period as `from` and `to`',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: 35 runs, one an hour back from 11:00 UTC on Saturday 17 October
      // 2026 — twelve of them today, three of those failed and one waiting —
      // and a reader whose clock reads noon that day
      await startServerWithSchema(readingRunsApp, { adminBootstrap: ADMIN })
      await insertThirtyFiveRuns(executeQuery)
      await signInAndPauseSchedules(page, signIn)
      await page.clock.setFixedTime(NOW)
      const reads: string[] = []
      page.on('request', (request) => {
        if (request.url().includes('/api/admin/automations/runs?')) reads.push(request.url())
      })
      await page.goto('/_admin/runs')
      await expect(pager(page)).toContainText('35 runs · 3 failed · 1 waiting')

      // THEN: before anything is chosen the filter reads « Any time », in the
      // panel the search-and-filters row's Filters button opens
      await expect(gridControls(page).locator('#runs-period-filter')).toBeHidden()
      await expect((await openRunFilters(page)).locator('#runs-period-filter')).toBeVisible()
      await expect(periodFilter(page)).toHaveText('Any time')

      // WHEN: the operator chooses Today
      await choosePeriod(page, 'today')

      // THEN: the history keeps today’s twelve runs, and its summary counts them
      await expect(pager(page)).toContainText('12 runs · 3 failed · 1 waiting')
      await expect(runHistory(page).locator('tbody tr')).toHaveCount(12)

      // AND: the period reached the runs endpoint as its two ends
      await expect
        .poll(() =>
          reads.some((url) => url.includes('from=2026-10-17') && url.includes('to=2026-10-17'))
        )
        .toBe(true)

      // WHEN: the operator chooses Last month, in which nothing ran
      await choosePeriod(page, 'last-month')

      // THEN: the history says it holds no runs for that period
      await expect(runHistory(page).getByText('No runs', { exact: true })).toBeVisible()
      await expect
        .poll(() =>
          reads.some((url) => url.includes('from=2026-09-01') && url.includes('to=2026-09-30'))
        )
        .toBe(true)
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-019: the history refreshes itself — a run that starts while the operator watches joins the list and the count within the next fifteen seconds, with no reload',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: 35 runs, and the operator reading the history
      await startServerWithSchema(readingRunsApp, { adminBootstrap: ADMIN })
      await insertThirtyFiveRuns(executeQuery)
      await signInAndPauseSchedules(page, signIn)
      await page.goto('/_admin/runs')
      await expect(pager(page)).toContainText('35 runs')
      // A mark on this document: a reload would wipe it
      await page.evaluate(() => {
        ;(window as unknown as { runsStillOpen?: boolean }).runsStillOpen = true
      })

      // WHEN: a calendar sync starts after the page loaded, newer than every run
      await insertRun(executeQuery, 'calendar-sync', 'cron', '2026-10-17T11:30:00Z')

      // THEN: within the next refresh it heads the history and the count says 36
      await expect(pager(page)).toContainText('36 runs', { timeout: 25_000 })
      await expect(runHistory(page).locator('tbody tr').first()).toContainText('Calendar sync')

      // AND: the page was never reloaded to get there
      expect(
        await page.evaluate(
          () => (window as unknown as { runsStillOpen?: boolean }).runsStillOpen === true
        )
      ).toBe(true)
    }
  )

  // `-020`: a run lasting a few milliseconds starts and ends within the same minute, so
  // a start without seconds says nothing about it; and a relative stamp must carry its
  // absolute instant for a hover and a screen reader.
  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-020: the run page writes its start to the second, and every relative stamp of the history and the run page is a time element carrying its instant and its absolute date and time as a title',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: a daily digest that started at 06:00:07 today, operator zone UTC
      await startServerWithSchema(readingRunsApp, { adminBootstrap: ADMIN })
      await insertRun(executeQuery, 'daily-digest', 'cron', STARTED_TO_THE_SECOND)
      await signInAndPauseSchedules(page, signIn)
      await page.clock.setFixedTime(NOW)

      // WHEN: the admin reads the run history
      await page.goto('/_admin/runs')

      // THEN: the Started cell still reads the minute, and carries the instant
      const cell = cellOf(page, /Daily digest/, 'startedAt')
      await expect(cell).toHaveText('Today 06:00')
      await expectStampOf(cell)

      // WHEN: the admin opens the run
      await page.goto(`/_admin/runs/${await runStartedToTheSecond(executeQuery)}`)

      // THEN: its start reads to the second. The run page is drawn on the
      // server's real clock (the browser clock above does not reach it), for
      // which the start is a day of a past year, written with its year.
      const main = page.locator('#admin-surface-content')
      await expect(main.getByText(STARTED_ON_THE_RUN_PAGE)).toBeVisible()

      // AND: it carries the same instant and title
      await expectStampOf(main)
    }
  )

  // `-021`: a run whose engine stopped before any step finished has no step to list;
  // the page says so in one sentence instead of an empty list.
  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-021: a run that stopped before its first step finished says so in one sentence where its steps would be listed',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: a daily digest run recorded with no step at all
      await startServerWithSchema(readingRunsApp, { adminBootstrap: ADMIN })
      await insertRun(executeQuery, 'daily-digest', 'cron', STARTED_TO_THE_SECOND)
      await signInAndPauseSchedules(page, signIn)

      // WHEN: the admin opens the run
      await page.goto(`/_admin/runs/${await runStartedToTheSecond(executeQuery)}`)

      // THEN: the steps section reads one sentence, and lists no step
      await expect(page.getByTestId('run-steps-none')).toHaveText(
        'This run stopped before its first step finished.'
      )
    }
  )

  // `-022`: the history polls, and the figure cards above it must move with it, or a
  // failed run heads the list while Failures (24h) still reads 0.
  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-022: the figure cards refresh with the history — a failed run recorded after the page loaded raises Runs (24h) and Failures (24h) by one within the next refresh, with no reload',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: one daily digest run an hour ago, and the operator reading Runs
      await startServerWithSchema(readingRunsApp, { adminBootstrap: ADMIN })
      await ensureDefinition(executeQuery, 'daily-digest')
      await executeQuery(
        `INSERT INTO system.automation_runs
           (automation_id, status, trigger_name, trigger_data, started_at, completed_at, duration_ms)
         SELECT d.id, 'completed', 'cron', '{}'::jsonb,
                now() - interval '1 hour', now() - interval '1 hour' + interval '1 second', 1000
         FROM system.automation_definitions d WHERE d.name = 'daily-digest'`
      )
      await signInAndPauseSchedules(page, signIn)
      await page.goto('/_admin/runs')
      const metrics = page.getByRole('region', { name: 'Run metrics' })
      const figureOf = (label: string): Locator =>
        metrics
          .locator('[data-component="kpi"]')
          .filter({ hasText: label })
          .first()
          .locator('[data-role="kpi-value"]')
      await expect(figureOf('Runs (24h)')).toHaveText(/^\d+$/)
      await expect(figureOf('Failures (24h)')).toHaveText(/^\d+$/)
      const runsBefore = Number(await figureOf('Runs (24h)').textContent())
      const failuresBefore = Number(await figureOf('Failures (24h)').textContent())
      // A mark on this document: a reload would wipe it
      await page.evaluate(() => {
        ;(window as unknown as { runsStillOpen?: boolean }).runsStillOpen = true
      })

      // WHEN: a daily digest run fails after the page loaded
      await executeQuery(
        `INSERT INTO system.automation_runs
           (automation_id, status, trigger_name, trigger_data, started_at, completed_at, duration_ms)
         SELECT d.id, 'failed', 'cron', '{}'::jsonb, now(), now() + interval '1 second', 1000
         FROM system.automation_definitions d WHERE d.name = 'daily-digest'`
      )

      // THEN: within the next fifteen-second refresh both cards count it
      await expect(figureOf('Runs (24h)')).toHaveText(String(runsBefore + 1), { timeout: 25_000 })
      await expect(figureOf('Failures (24h)')).toHaveText(String(failuresBefore + 1), {
        timeout: 25_000,
      })

      // AND: the page was never reloaded to get there
      expect(
        await page.evaluate(
          () => (window as unknown as { runsStillOpen?: boolean }).runsStillOpen === true
        )
      ).toBe(true)
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-023: on a phone the first run is on screen when the history opens, its figures come before the list, the search, the automation filter and the status filter stay in view, and the trigger, period and routine-run filters wait behind one Filters button that still narrows the list',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: 35 runs, three of them failed and one started by hand, read on a
      // 390 × 844 phone
      await startServerWithSchema(readingRunsApp, { adminBootstrap: ADMIN })
      await insertThirtyFiveRuns(executeQuery)
      await signInAndPauseSchedules(page, signIn)
      await page.setViewportSize({ width: 390, height: 844 })

      // WHEN: the operator opens the run history
      await page.goto('/_admin/runs')
      const grid = page.locator('#automation-runs-grid')
      const runItems = phoneItems(grid)

      // THEN: the first run is on screen without scrolling, and the figures are
      // drawn above the list, as on every width (DEC-1689: KPIs on top, the
      // dashboard-01 order)
      await expect(runItems.first()).toBeInViewport()
      const gridBox = await grid.boundingBox()
      const metricsBox = await page.getByRole('region', { name: 'Run metrics' }).boundingBox()
      expect(gridBox && metricsBox, 'the list or its figures are not drawn').toBeTruthy()
      expect((metricsBox?.y ?? 0) + (metricsBox?.height ?? 0)).toBeLessThanOrEqual(gridBox?.y ?? 0)

      // AND: the toolbar keeps one search and two filters in view, automation
      // and status, and none of the other three
      const toolbar = gridControls(page)
      await expect(toolbar.getByRole('searchbox')).toBeVisible()
      await expect(toolbar.getByRole('combobox', { name: 'Filter by automation' })).toBeVisible()
      await expect(toolbar.getByRole('combobox', { name: 'Filter by status' })).toBeVisible()
      await expect(page.getByRole('combobox', { name: 'Filter by trigger' })).toBeHidden()
      await expect(page.locator('#runs-period-filter')).toBeHidden()
      await expect(page.getByRole('switch', { name: 'Show routine runs' })).toBeHidden()
      const button = page.getByRole('button', { name: 'Filters', exact: true })
      await expect(button).toBeVisible()

      // WHEN: the operator presses Filters
      await button.click()

      // THEN: the other three filters are in the panel it opens, and the status
      // filter is not repeated there
      const panel = page.getByTestId('runs-filters-panel')
      await expect(panel.getByRole('combobox', { name: 'Filter by trigger' })).toBeVisible()
      await expect(panel.locator('#runs-period-filter')).toBeVisible()
      await expect(panel.getByRole('switch', { name: 'Show routine runs' })).toBeVisible()
      await expect(panel.getByRole('combobox', { name: 'Filter by status' })).toHaveCount(0)

      // WHEN: the operator narrows the history to one trigger from the panel
      const narrowed = page.waitForRequest(
        (req) =>
          req.url().includes('/api/admin/automations/runs') && req.url().includes('triggerName=')
      )
      await panel.getByRole('combobox', { name: 'Filter by trigger' }).selectOption({ index: 1 })

      // THEN: the history asks the runs endpoint for that trigger alone
      await narrowed
    }
  )

  // DEC-1689 point 15: the Triggers column reads a field by its label, the word on the
  // records page, never by the name the configuration writes.
  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-024: a record trigger names each field it watches or waits on by the label its table gives it — « Suppliers · Lead time (days) changed », « Stock movements · Kind → Dispatched » — and more than three watched fields read the first three and « and N more »',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: three record triggers over labelled fields
      await startServerWithSchema(labelledTriggersApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the Automations tab
      await page.goto('/_admin/runs?tab=automations')

      // THEN: a single watched field reads its label
      await expect(triggersOf(page, /Lead time changed/)).toHaveText(
        'Suppliers · Lead time (days) changed'
      )

      // AND: a field a condition waits on reads its label too
      await expect(triggersOf(page, /New dispatch/)).toHaveText(
        'Stock movements · Kind → Dispatched'
      )

      // AND: six watched fields read the first three and how many more
      await expect(triggersOf(page, /Supplier edited/)).toHaveText(
        'Suppliers · Lead time (days), Rating, Contact email and 3 more changed'
      )

      // AND: no field name the configuration writes reaches a cell (a regular
      // expression keeps the match case-sensitive: « Kind → » is the label)
      for (const name of [/lead_time_days/, /contact_email/, /kind →/]) {
        await expect(catalogue(page).getByText(name)).toHaveCount(0)
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-REGRESSION: an operator pages through every run, reads when each started, what started it and which record it concerns, in English and in French',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      await test.step('GIVEN: 35 scheduled runs and an admin', async () => {
        await startServerWithSchema(readingRunsApp, { adminBootstrap: ADMIN })
        await insertThirtyFiveRuns(executeQuery)
        await signInAndPauseSchedules(page, signIn)
      })

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-016: five columns are drawn, Steps and Attempt start hidden and come back from View › Hide fields', async () => {
        await page.goto('/_admin/runs')
        for (const column of RUN_COLUMNS) {
          await expect(
            runHistory(page).getByRole('columnheader', { name: column, exact: true })
          ).toBeVisible()
        }
        for (const column of HIDDEN_RUN_COLUMNS) {
          await expect(
            runHistory(page).getByRole('columnheader', { name: column, exact: true })
          ).toHaveCount(0)
        }
        await openHideFields(page)
        const steps = page.getByRole('menuitemcheckbox', { name: 'Steps', exact: true })
        await expect(steps).toHaveAttribute('aria-checked', 'false')
        await steps.click()
        await page.keyboard.press('Escape')
        await expect(
          runHistory(page).getByRole('columnheader', { name: 'Steps', exact: true })
        ).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-015: the history’s column heads stay on screen while the page scrolls the runs under them', async () => {
        await expect(runHistory(page).locator('tbody tr')).toHaveCount(25)
        await expectHeaderHeldThroughContentScroll({
          grid: runHistory(page),
          header: runHistory(page).locator('thead'),
          firstRow: runHistory(page).locator('tbody tr').first(),
        })
      })

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-017: Show failed runs narrows the history to them, its control says so, and a reload keeps both', async () => {
        await page.goto('/_admin/runs')
        await page.getByTestId('runs-show-failed').click()
        await expect(page).toHaveURL(/[?&]automation-runs-filter\.status=failed(&|$)/)
        await expect(await statusFilter(page)).toHaveValue('failed')
        await expect(runHistory(page).locator('tbody tr')).toHaveCount(3)
        await page.reload()
        await expect(await statusFilter(page)).toHaveValue('failed')
        await expect(runHistory(page).locator('tbody tr')).toHaveCount(3)
      })

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-023: on a phone the first run is on screen, the figures sit above the list, and trigger, period and routine runs wait behind Filters', async () => {
        const viewport = page.viewportSize()
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto('/_admin/runs')
        const grid = page.locator('#automation-runs-grid')
        await expect(phoneItems(grid).first()).toBeInViewport()
        const gridBox = await grid.boundingBox()
        const metricsBox = await page.getByRole('region', { name: 'Run metrics' }).boundingBox()
        expect((metricsBox?.y ?? 0) + (metricsBox?.height ?? 0)).toBeLessThanOrEqual(
          gridBox?.y ?? 0
        )
        await expect(await statusFilter(page)).toBeVisible()
        await expect(page.getByRole('combobox', { name: 'Filter by trigger' })).toBeHidden()
        await page.getByRole('button', { name: 'Filters', exact: true }).click()
        const panel = page.getByTestId('runs-filters-panel')
        await expect(panel.getByRole('combobox', { name: 'Filter by trigger' })).toBeVisible()
        await expect(panel.getByRole('switch', { name: 'Show routine runs' })).toBeVisible()
        await page.keyboard.press('Escape')
        if (viewport !== null) await page.setViewportSize(viewport)
      })

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-001: a numbered pager counts every matching run', async () => {
        await page.goto('/_admin/runs')
        await expect(pager(page)).toContainText('35 runs · 3 failed · 1 waiting')
        await expect(pager(page)).toContainText('Page 1 of 2')
        await expect(page.getByRole('button', { name: 'Load more' })).toHaveCount(0)
        await expect(page.getByText(/25 most recent/)).toHaveCount(0)
        await pager(page).getByRole('button', { name: 'Next page' }).click()
        await expect(pager(page)).toContainText('Page 2 of 2')
        await expect(runHistory(page).locator('tbody tr')).toHaveCount(10)
        const second = (await (
          await page.request.get('/api/admin/automations/runs?page=2&limit=25')
        ).json()) as { readonly nextCursor: string | null; readonly total?: number }
        expect(second.nextCursor).toBeNull()
        expect(second.total).toBe(35)
      })

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-003: on a phone the pager reads 1 / 2', async () => {
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto('/_admin/runs')
        await expect(pager(page).getByText('1 / 2', { exact: true })).toBeVisible()
        const sentence = pager(page).getByText('Page 1 of 2', { exact: true })
        expect((await sentence.boundingBox())?.width ?? 0).toBeLessThanOrEqual(1)
        await expect(pager(page)).toContainText('35 runs')
        await page.setViewportSize({ width: 1280, height: 720 })
      })

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-018: Filter by period narrows the history to today, or to a month with no runs, asking the endpoint for both ends', async () => {
        await page.clock.setFixedTime(NOW)
        const reads: string[] = []
        const onRequest = (request: { url: () => string }) => {
          if (request.url().includes('/api/admin/automations/runs?')) reads.push(request.url())
        }
        page.on('request', onRequest)
        await page.goto('/_admin/runs')
        await openRunFilters(page)
        await expect(periodFilter(page)).toHaveText('Any time')
        await choosePeriod(page, 'today')
        await expect(pager(page)).toContainText('12 runs · 3 failed · 1 waiting')
        await expect(runHistory(page).locator('tbody tr')).toHaveCount(12)
        expect(
          reads.some((url) => url.includes('from=2026-10-17') && url.includes('to=2026-10-17'))
        ).toBe(true)
        await choosePeriod(page, 'last-month')
        await expect(runHistory(page).getByText('No runs', { exact: true })).toBeVisible()
        page.off('request', onRequest)
      })

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-019: a run that starts while the operator watches joins the history with no reload', async () => {
        await page.goto('/_admin/runs')
        await expect(pager(page)).toContainText('35 runs')
        await insertRun(executeQuery, 'calendar-sync', 'cron', '2026-10-17T11:30:00Z')
        await expect(pager(page)).toContainText('36 runs', { timeout: 25_000 })
        await expect(runHistory(page).locator('tbody tr').first()).toContainText('Calendar sync')
      })

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-022: a failed run recorded after the page loaded raises Runs (24h) and Failures (24h) by one with no reload', async () => {
        const metrics = page.getByRole('region', { name: 'Run metrics' })
        const figureOf = (label: string): Locator =>
          metrics
            .locator('[data-component="kpi"]')
            .filter({ hasText: label })
            .first()
            .locator('[data-role="kpi-value"]')
        await expect(figureOf('Runs (24h)')).toHaveText(/^\d+$/)
        await expect(figureOf('Failures (24h)')).toHaveText(/^\d+$/)
        const runsBefore = Number(await figureOf('Runs (24h)').textContent())
        const failuresBefore = Number(await figureOf('Failures (24h)').textContent())
        await ensureDefinition(executeQuery, 'daily-digest')
        await executeQuery(
          `INSERT INTO system.automation_runs
             (automation_id, status, trigger_name, trigger_data, started_at, completed_at, duration_ms)
           SELECT d.id, 'failed', 'cron', '{}'::jsonb, now(), now() + interval '1 second', 1000
           FROM system.automation_definitions d WHERE d.name = 'daily-digest'`
        )
        await expect(figureOf('Runs (24h)')).toHaveText(String(runsBefore + 1), {
          timeout: 25_000,
        })
        await expect(figureOf('Failures (24h)')).toHaveText(String(failuresBefore + 1), {
          timeout: 25_000,
        })
      })

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-005 + ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-006: the record a run concerns, and what started each run', async () => {
        await executeQuery('DELETE FROM system.automation_runs')
        await signQuote(page, executeQuery)
        await insertRun(executeQuery, 'daily-digest', 'cron', '2026-10-17T06:00:00Z')
        await insertRun(executeQuery, 'calendar-sync', 'cron', '2026-10-16T18:00:00Z')
        await insertRun(executeQuery, 'weekly-report', 'cron', '2026-10-13T07:30:00Z')
        await insertRun(executeQuery, 'quote-request-received', 'form', '2025-12-30T09:15:00Z')
        await page.goto('/_admin/runs')
        await expect(cellOf(page, /Quote signed/, 'recordLabel')).toHaveText('DV-2026-0131')
        await expect(cellOf(page, /Daily digest/, 'recordLabel')).not.toContainText(/\w/)
        await expect(cellOf(page, /Daily digest/, 'triggerLabel')).toHaveText(
          'Schedule · daily 06:00'
        )
        await expect(cellOf(page, /Calendar sync/, 'triggerLabel')).toHaveText(
          'Schedule · every 15 min'
        )
        await expect(cellOf(page, /Weekly report/, 'triggerLabel')).toHaveText(
          'Schedule · Mon 07:30'
        )
        await expect(cellOf(page, /Quote signed/, 'triggerLabel')).toHaveText(
          'Quotes · status → Signed'
        )
        await expect(cellOf(page, /Quote request received/, 'triggerLabel')).toHaveText(
          'Form · Quote request'
        )
      })

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-004: Started reads today, yesterday, this year and another year', async () => {
        await moveRunsOf(executeQuery, 'quote-signed', '2026-10-17T09:12:00Z')
        await page.clock.setFixedTime(NOW)
        await page.goto('/_admin/runs')
        await expect(cellOf(page, /Daily digest/, 'startedAt')).toHaveText('Today 06:00')
        await expect(cellOf(page, /Calendar sync/, 'startedAt')).toHaveText('Yesterday 18:00')
        await expect(cellOf(page, /Weekly report/, 'startedAt')).toHaveText('Oct 13, 07:30')
        await expect(cellOf(page, /Quote request received/, 'startedAt')).toHaveText(
          'Dec 30, 2025, 09:15'
        )
      })

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-020: the run page writes its start to the second, and a relative stamp is a time element with its instant and absolute title', async () => {
        await insertRun(executeQuery, 'weekly-report', 'cron', STARTED_TO_THE_SECOND)
        await page.goto('/_admin/runs')
        await expectStampOf(runHistory(page))
        await page.goto(`/_admin/runs/${await runStartedToTheSecond(executeQuery)}`)
        const main = page.locator('#admin-surface-content')
        await expect(main.getByText(STARTED_ON_THE_RUN_PAGE)).toBeVisible()
        await expectStampOf(main)
      })

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-021: a run that stopped before its first step finished says so in one sentence', async () => {
        await expect(page.getByTestId('run-steps-none')).toHaveText(
          'This run stopped before its first step finished.'
        )
        // The run these two steps added leaves, so the steps below count the seeded
        // history.
        await executeQuery(
          `DELETE FROM system.automation_runs WHERE started_at = $1::timestamptz`,
          [STARTED_TO_THE_SECOND]
        )
      })

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-007: the catalogue and the trigger filter read each trigger as the history does', async () => {
        await page.goto('/_admin/runs?tab=automations')
        await expect(triggersOf(page, /Daily digest/)).toHaveText('Schedule · daily 06:00')
        await expect(triggersOf(page, /Quote signed/)).toHaveText('Quotes · status → Signed')
        await expect(triggersOf(page, /Quote request received/)).toHaveText('Form · Quote request')
        await page.goto('/_admin/runs')
        const filter = await triggerFilter(page)
        await expect(filter.locator('option[value="cron"]')).toHaveText('Schedule')
        await expect(filter.locator('option[value="form"]')).toHaveText('Form · Quote request')
        const narrowed = page.waitForRequest(
          (req) =>
            req.url().includes('/api/admin/automations/runs') &&
            req.url().includes('triggerName=cron')
        )
        await filter.selectOption({ label: 'Schedule' })
        await narrowed
      })

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-008: a run’s page states its Trigger in the words of its history row', async () => {
        const runs = (await (await page.request.get('/api/admin/automations/runs')).json()) as {
          readonly items: ReadonlyArray<{ readonly id: string; readonly automationName: string }>
        }
        const idOf = (automation: string): string =>
          runs.items.find((run) => run.automationName === automation)?.id ?? ''
        await page.goto(`/_admin/runs/${idOf('quote-signed')}`)
        await expect(runFact(page, 'Trigger')).toHaveText('Quotes · status → Signed')
        await page.goto(`/_admin/runs/${idOf('daily-digest')}`)
        await expect(runFact(page, 'Trigger')).toHaveText('Schedule · daily 06:00')
      })

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-002 + ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-004 + ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-006: a French operator reads all of it in French', async () => {
        const saved = await page.request.post('/api/auth/update-user', {
          data: { language: 'fr-FR' },
        })
        expect(saved.status()).toBe(200)
        await page.goto('/_admin/runs')
        await expect(pager(page)).toContainText('5 exécutions')
        await expect(pager(page)).not.toContainText(/\bruns\b|Page 1 of/)
        await expect(cellOf(page, /Calendar sync/, 'startedAt')).toHaveText('Hier 18:00')
        await expect(cellOf(page, /Weekly report/, 'startedAt')).toHaveText('13 oct., 07:30')
        await expect(cellOf(page, /Quote request received/, 'triggerLabel')).toHaveText(
          'Formulaire · Quote request'
        )
        await expect((await triggerFilter(page)).locator('option[value="cron"]')).toHaveText(
          'Planification'
        )
        await page.goto('/_admin/runs?tab=automations')
        await expect(triggersOf(page, /Quote request received/)).toHaveText(
          'Formulaire · Quote request'
        )
      })

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-024: a record trigger names each field it watches or waits on by its label, and more than three read the first three and « and N more »', async () => {
        // Reboot: three record triggers over labelled fields
        await startServerWithSchema(labelledTriggersApp, {
          adminBootstrap: ADMIN,
          freshDatabase: true,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/_admin/runs?tab=automations')
        await expect(triggersOf(page, /Lead time changed/)).toHaveText(
          'Suppliers · Lead time (days) changed'
        )
        await expect(triggersOf(page, /New dispatch/)).toHaveText(
          'Stock movements · Kind → Dispatched'
        )
        await expect(triggersOf(page, /Supplier edited/)).toHaveText(
          'Suppliers · Lead time (days), Rating, Contact email and 3 more changed'
        )
        for (const name of [/lead_time_days/, /contact_email/, /kind →/]) {
          await expect(catalogue(page).getByText(name)).toHaveCount(0)
        }
      })

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-009: the Paused column writes its moment as the Started column does, in the app’s region, in English and French', async () => {
        // Reboot: the app writes its English in the British region
        await startServerWithSchema(britishReadingRunsApp, {
          adminBootstrap: ADMIN,
          freshDatabase: true,
        })
        await insertRun(executeQuery, 'daily-digest', 'cron', '2025-12-30T09:15:00Z')
        await signInAndPauseSchedules(page, signIn)
        await executeQuery(
          `UPDATE system.automation_pauses SET paused_at = '2025-12-30T09:15:00Z'
           WHERE automation_name = 'daily-digest'`
        )
        await page.goto('/_admin/runs')
        await expect(cellOf(page, /Daily digest/, 'startedAt')).toHaveText('30 Dec 2025, 09:15')
        await page.goto('/_admin/runs?tab=automations')
        await expect(pausedOf(page, /Daily digest/)).toHaveText(
          'Dashboard Admin · 30 Dec 2025, 09:15'
        )
        const saved = await page.request.post('/api/auth/update-user', {
          data: { language: 'fr-FR' },
        })
        expect(saved.status()).toBe(200)
        await page.goto('/_admin/runs')
        await expect(cellOf(page, /Daily digest/, 'startedAt')).toHaveText('30 déc. 2025, 09:15')
        await page.goto('/_admin/runs?tab=automations')
        await expect(pausedOf(page, /Daily digest/)).toHaveText(
          'Dashboard Admin · 30 déc. 2025, 09:15'
        )
      })

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-010: a run that stopped with an internal error offers Report on GitHub; a run that failed on its own step offers none', async () => {
        // Reboot, spawned: the fault seam is read from the server's environment
        await startServerWithSchema(defectRunsApp, {
          mode: 'spawn',
          adminBootstrap: ADMIN,
          freshDatabase: true,
          env: { SOVRIUM_FAULT_INJECTION: 'action:stock-sync' },
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.request.post('/api/automations/stock-sync/webhook', {
          data: { sku: 'SKU-4471' },
        })
        await page.request.post('/api/automations/price-check/webhook', {
          data: { sku: 'SKU-4471' },
        })
        const defectRun = await finishedRunOf(executeQuery, 'stock-sync')
        const stepRun = await finishedRunOf(executeQuery, 'price-check')
        await page.goto(`/_admin/runs/${defectRun}`)
        const main = page.locator('#admin-surface-content')
        await expect(main.getByText(DEFECT_TITLE)).toBeVisible()
        const reportLink = main.getByRole('link', { name: REPORT_LINK_NAME, exact: true })
        await expect(reportLink).toHaveAttribute('target', '_blank')
        await expect(reportLink).toHaveAttribute('rel', /noopener/)
        const answered = await page.request.get(`/api/admin/reports/runs/${defectRun}`)
        expect(answered.status()).toBe(200)
        await expect(reportLink).toHaveAttribute(
          'href',
          ((await answered.json()) as { readonly url: string }).url
        )
        await page.goto(`/_admin/runs/${stepRun}`)
        await expect(
          page.getByRole('navigation', { name: /breadcrumb/i }).getByText('Run', { exact: true })
        ).toBeVisible()
        await expect(main.getByText(DEFECT_TITLE)).toHaveCount(0)
        await expect(main.getByRole('link', { name: REPORT_LINK_NAME, exact: true })).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-012 + ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-013: a defect run reads as Sovrium’s fault with the report, Retry and its copyable run id; a step failure points at what to fix', async () => {
        const defectRun = await finishedRunOf(executeQuery, 'stock-sync')
        const stepRun = await finishedRunOf(executeQuery, 'price-check')
        const main = page.locator('#admin-surface-content')
        const failure = main.getByTestId('run-failure')
        await page.goto(`/_admin/runs/${defectRun}`)
        await expect(main.getByText('Failed · internal error', { exact: true })).toBeVisible()
        await expect(failure.getByRole('alert').filter({ hasText: DEFECT_TITLE })).toContainText(
          'This is a fault in Sovrium, not in your app config.'
        )
        await expect(failure.getByRole('button', { name: 'Retry', exact: true })).toBeVisible()
        await expect(main.getByRole('link', { name: 'Open connections' })).toHaveCount(0)
        const facts = page.getByTestId('run-facts-strip')
        await expect(facts.getByText(defectRun, { exact: true })).toBeVisible()
        await expect(facts.getByRole('button', { name: 'Copy run ID', exact: true })).toBeVisible()
        await page.goto(`/_admin/runs/${stepRun}`)
        const stepAlert = failure.getByRole('alert').filter({ hasText: STEP_FAILURE_TITLE })
        await expect(stepAlert).toContainText('Fix the cause, then retry this run.')
        await expect(failure.getByRole('link', { name: 'Open environment' })).toBeVisible()
        await expect(main.getByText('Failed · internal error', { exact: true })).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-014: a defect run whose report read answers 404 says its details are no longer kept; a failed read opens a blank issue', async () => {
        const defectRun = await finishedRunOf(executeQuery, 'stock-sync')
        const failure = page.getByTestId('run-failure')
        await page.route(`**/api/admin/reports/runs/${defectRun}`, (route) =>
          route.fulfill({ status: 404, contentType: 'application/json', body: '{}' })
        )
        await page.goto(`/_admin/runs/${defectRun}`)
        await expect(failure.locator('[data-report-expired]')).toContainText(
          'no longer kept, so it can’t be reported from here'
        )
        await page.unroute(`**/api/admin/reports/runs/${defectRun}`)
        await page.route(`**/api/admin/reports/runs/${defectRun}`, (route) =>
          route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
        )
        await page.goto(`/_admin/runs/${defectRun}`)
        await expect(failure.locator('[data-report-unavailable]')).toContainText(
          'Couldn’t prepare the report. Copy the run ID'
        )
        await expect(
          failure.getByRole('link', { name: 'Open a blank issue (opens GitHub in a new tab)' })
        ).toHaveAttribute('href', /^https:\/\/github\.com\/sovrium\/sovrium\/issues\/new\?/)
        await page.unroute(`**/api/admin/reports/runs/${defectRun}`)
      })

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-011: a Run history read that fails with an internal error shows the request id it names and links the prefilled bug report the server answers for that request', async () => {
        // Same boot: a real internal error kept under its id, then the list read answered with it
        const thrown = await page.request.get('/test/error', { headers: { Accept: 'text/html' } })
        expect(thrown.status()).toBe(500)
        const requestId = thrown.headers()['x-request-id'] ?? ''
        expect(requestId).not.toBe('')
        const answered = await page.request.get(`/api/admin/reports/requests/${requestId}`)
        expect(answered.status()).toBe(200)
        const { url } = (await answered.json()) as { readonly url: string }
        await serveWithoutPageData(page, '/_admin/runs')
        await page.route(/\/api\/admin\/automations\/runs(\?.*)?$/, (route) =>
          route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({
              success: false,
              error: 'Internal Server Error',
              code: 'INTERNAL_ERROR',
              message: 'An unexpected error occurred. Please try again later.',
              requestId,
            }),
          })
        )
        const listRead = page.waitForResponse((response) =>
          /\/api\/admin\/automations\/runs(\?.*)?$/.test(response.url())
        )
        await page.goto('/_admin/runs')
        expect((await listRead).status()).toBe(500)
        const main = page.locator('#admin-surface-content')
        await expect(main.getByText(requestId)).toBeVisible()
        const reportLink = main.locator('a[href^="https://github.com/sovrium/sovrium/issues/new"]')
        await expect(reportLink).toHaveCount(1)
        await expect(reportLink).toHaveAttribute('href', url)
        await expect(reportLink).toHaveAttribute('target', '_blank')
        await expect(reportLink).toHaveAttribute('rel', /noopener/)
      })
    }
  )
})
