/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the GENERIC `table` field-column **`format: 'relative-time'`**
 * display format.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-table.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-TABLE-RELATIVE-TIME
 * Schema: src/domain/models/app/pages/components/component-types/data/table/columns.ts
 *   → ColumnFormatSchema (`'relative-time'`)
 *
 * Existing `format: 'relative-date'` only ever renders PAST offsets in English
 * ("2 days ago"). A forward-looking countdown column — a grace-window "scheduled
 * erasure" date — needs the SIGNED, locale-aware counterpart: a FUTURE date as
 * "dans N j" (fr) and a PAST date as "il y a N j". `format: 'relative-time'` is
 * that format, rendered in the page locale (`meta.lang: fr-FR` here → French
 * "dans / il y a … j", the short `Intl.RelativeTimeFormat` form).
 *
 * Contract this spec locks (driven by a plain reminders grid: any Sovrium app config can use it):
 *  1. A FUTURE date renders as "dans N j" (forward direction — the capability
 *     `relative-date` cannot express).
 *  2. A PAST date renders as "il y a N j" (so the format is bidirectional, not a
 *     French rename of the past-only `relative-date`).
 */

/** A clearly-future due date (~5 days out) — renders forward as "dans N j". */
const FUTURE_DUE = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10)

/** A clearly-past due date (~5 days ago) — renders backward as "il y a N j". */
const PAST_DUE = new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10)

/**
 * A PLAIN app (no auth, no admin) with a reminders grid whose `due_at` date
 * column uses `format: 'relative-time'`. The page is French so the locale-aware
 * format resolves to "dans N j" / "il y a N j".
 */
const relativeTimeApp = {
  name: 'data-table-relative-time-app',
  tables: [
    {
      name: 'reminders',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'due_at', type: 'date' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'reminders',
      name: 'reminders',
      path: '/reminders',
      meta: { lang: 'fr-FR', title: 'Rappels', description: 'Reminders directory' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'reminders' },
          columns: [
            { field: 'title', label: 'Rappel' },
            { field: 'due_at', label: 'Échéance', format: 'relative-time' },
          ],
        },
      ],
    },
  ],
} as const

/** Seed one future-due and one past-due reminder so BOTH directions are exercised. */
const REMINDER_ROWS = [
  `INSERT INTO reminders (title, "due_at") VALUES ('Renouvellement', '${FUTURE_DUE}')`,
  `INSERT INTO reminders (title, "due_at") VALUES ('Rapport', '${PAST_DUE}')`,
]

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE

/** An English activity feed: each event's `at` column is relative-time. */
const activityApp = {
  name: 'data-table-relative-time-activity',
  tables: [
    {
      name: 'events',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'at', type: 'datetime' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'activity',
      name: 'activity',
      path: '/activity',
      meta: { lang: 'en-US', title: 'Activity', description: 'Recent events' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'events' },
          columns: [
            { field: 'title', label: 'Event' },
            { field: 'at', label: 'When', format: 'relative-time' },
          ],
        },
      ],
    },
  ],
} as const

/** Seeds one event per offset (milliseconds from now; negative is past). */
const seedEvents = (offsets: Readonly<Record<string, number>>) => {
  const now = Date.now()
  return Object.entries(offsets).map(
    ([title, offset]) =>
      `INSERT INTO events (title, "at") VALUES ('${title}', '${new Date(now + offset).toISOString()}')`
  )
}

/** The text of the `at` cell on the row titled `title`. */
const whenCell = (page: Page, title: string) =>
  page.getByRole('row').filter({ hasText: title }).locator('td[data-field="at"]')

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-RELATIVE-TIME: relative-time column format', () => {
  test(
    'APP-PAGES-DATATABLE-RELATIVE-TIME-001: a future date in a relative-time column renders as "dans N j"',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a reminders grid whose `due_at` column is format: relative-time,
      // with a row whose due date is ~5 days in the FUTURE
      await startServerWithSchema(relativeTimeApp)
      await executeQuery(REMINDER_ROWS)

      // WHEN: the grid renders
      await page.goto('/reminders')
      await expect(page.getByRole('table')).toBeVisible()
      const futureRow = page.getByRole('row').filter({ hasText: 'Renouvellement' })

      // THEN: the future date renders forward as "dans N j" in the page locale — the capability
      // relative-date (past-only English) cannot express.
      await expect(futureRow).toContainText(/dans \d+\s?j/)
    }
  )

  test(
    'APP-PAGES-DATATABLE-RELATIVE-TIME-002: a past date in the same relative-time column renders as "il y a N j" (bidirectional)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same grid, reading a row whose due date is ~5 days in the PAST
      await startServerWithSchema(relativeTimeApp)
      await executeQuery(REMINDER_ROWS)

      // WHEN: the grid renders
      await page.goto('/reminders')
      await expect(page.getByRole('table')).toBeVisible()
      const pastRow = page.getByRole('row').filter({ hasText: 'Rapport' })

      // THEN: the past date renders backward as "il y a N j" — proving relative-time is
      // signed/bidirectional (not a French rename of the past-only relative-date).
      await expect(pastRow).toContainText(/il y a \d+\s?j/)
    }
  )

  // ==========================================================================
  // Sub-day offsets (APP-PAGES-DATATABLE-RELATIVE-TIME-003 .. -004)
  //
  // The format picks the largest unit that keeps the number whole: under a minute is "now", then
  // minutes, hours, and days, with the neighbouring day named ("yesterday", "tomorrow"). On an
  // activity feed or an alert list, the last hour is what an operator reads. The phrasing is
  // `Intl.RelativeTimeFormat`'s short form in the page language — the same one -001 and -002 pin in
  // French — so no word is written by hand.
  //
  // Every instant is written relative to the moment the row is seeded, with a
  // margin that keeps the unit's number the same whether the cell rounds or
  // truncates and whether the page renders a few seconds later.
  // ==========================================================================

  test(
    'APP-PAGES-DATATABLE-RELATIVE-TIME-003: a past instant reads in the largest whole unit — now, minutes, hours, yesterday, days',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: five events, 30 seconds to three days old, on an English page
      await startServerWithSchema(activityApp)
      await executeQuery(
        seedEvents({
          'Deploy finished': -30 * SECOND,
          'Check failed': -(5 * MINUTE + 10 * SECOND),
          'Backup ran': -(3 * HOUR + 10 * MINUTE),
          'Invoice sent': -26 * HOUR,
          'Account opened': -(3 * 24 * HOUR + HOUR),
        })
      )

      // WHEN: the feed renders
      await page.goto('/activity')
      await expect(page.getByRole('table')).toBeVisible()

      // THEN (control): an offset of whole days reads as it always has
      await expect(whenCell(page, 'Account opened')).toHaveText('3 days ago')

      // THEN: each younger event names its own unit rather than "0 days ago"
      await expect(whenCell(page, 'Deploy finished')).toHaveText('now')
      await expect(whenCell(page, 'Check failed')).toHaveText('5 min. ago')
      await expect(whenCell(page, 'Backup ran')).toHaveText('3 hr. ago')
      await expect(whenCell(page, 'Invoice sent')).toHaveText('yesterday')
    }
  )

  test(
    'APP-PAGES-DATATABLE-RELATIVE-TIME-004: a future instant reads forward in the same units — in minutes, in hours, tomorrow',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: three scheduled events, 5 minutes to a day and two hours ahead
      await startServerWithSchema(activityApp)
      await executeQuery(
        seedEvents({
          'Maintenance window': 5 * MINUTE + 20 * SECOND,
          'Certificate renewal': 3 * HOUR + 10 * MINUTE,
          'Quarterly report': 26 * HOUR,
        })
      )

      // WHEN: the feed renders
      await page.goto('/activity')
      await expect(page.getByRole('table')).toBeVisible()

      // THEN: each reads forward in the unit that keeps its number whole
      await expect(whenCell(page, 'Maintenance window')).toHaveText('in 5 min.')
      await expect(whenCell(page, 'Certificate renewal')).toHaveText('in 3 hr.')
      await expect(whenCell(page, 'Quarterly report')).toHaveText('tomorrow')
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized workflow. Single-dialect (postgres):
  // the relative-time FORMAT is a client-side `Intl.RelativeTimeFormat` render, so
  // the "dans N j" / "il y a N j" output is dialect-agnostic (the real date-column
  // round-trip is covered by the dedicated date-coercion specs).
  // ==========================================================================
  test(
    'APP-PAGES-DATATABLE-RELATIVE-TIME-REGRESSION: a relative-time column renders a future date forward ("dans N j") and a past date backward ("il y a N j") in the page locale (regression)',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      await startServerWithSchema(relativeTimeApp)
      await executeQuery(REMINDER_ROWS)

      await page.goto('/reminders')
      await expect(page.getByRole('table')).toBeVisible()
      const futureRow = page.getByRole('row').filter({ hasText: 'Renouvellement' })
      const pastRow = page.getByRole('row').filter({ hasText: 'Rapport' })

      await test.step('APP-PAGES-DATATABLE-RELATIVE-TIME-001: future date renders forward as "dans N j"', async () => {
        await expect(futureRow).toContainText(/dans \d+\s?j/)
      })

      await test.step('APP-PAGES-DATATABLE-RELATIVE-TIME-002: past date renders backward as "il y a N j"', async () => {
        await expect(pastRow).toContainText(/il y a \d+\s?j/)
      })

      await test.step('APP-PAGES-DATATABLE-RELATIVE-TIME-REGRESSION-2 + APP-PAGES-DATATABLE-RELATIVE-TIME-003: a past instant reads in minutes', async () => {
        await startServerWithSchema(activityApp, { freshDatabase: true })
        await executeQuery(
          seedEvents({
            'Check failed': -(5 * MINUTE + 10 * SECOND),
            'Maintenance window': 5 * MINUTE + 20 * SECOND,
          })
        )
        await page.goto('/activity')
        await expect(page.getByRole('table')).toBeVisible()
        await expect(whenCell(page, 'Check failed')).toHaveText('5 min. ago')
      })

      await test.step('APP-PAGES-DATATABLE-RELATIVE-TIME-004: a future instant reads forward in minutes', async () => {
        await expect(whenCell(page, 'Maintenance window')).toHaveText('in 5 min.')
      })
    }
  )
})
