/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for a calendar under its table's business rules: the calendar reads
 * each record's `_locks` block, so an event whose date the rules keep cannot be
 * dragged, and a move the server refuses goes back with the rule's message.
 *
 * Source: docs/user-stories/as-developer/pages/data-components/data-calendar/locked-events.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-CALENDAR-LOCKED-EVENTS
 * Schema: src/domain/models/app/tables/rules.ts (TableRulesSchema)
 * Read hint: src/domain/models/api/tables/record-blocks.ts (recordLocksSchema)
 *
 * A planner's month of room bookings. A confirmed booking keeps its date (a
 * lock); a tentative one can be moved.
 *
 * UI contract the calendar owes:
 *   - an event whose date field is locked cannot be dragged: an attempted drag
 *     sends no write and leaves it on its day
 *   - a move the server refuses (the booking was confirmed after the calendar
 *     loaded) returns the event to its day and shows the rule's message (a toast)
 */

const CONFIRMED_MESSAGE = 'A confirmed booking keeps its date.'

const bookingsApp = {
  name: 'calendar-locked-events-app',
  tables: [
    {
      id: 1,
      name: 'bookings',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'start_date', type: 'date' as const },
        {
          id: 3,
          name: 'status',
          type: 'single-select' as const,
          options: ['tentative', 'confirmed'],
        },
      ],
      rules: [
        {
          name: 'confirmed-booking-date-frozen',
          kind: 'lock' as const,
          when: { field: 'status', operator: 'eq' as const, value: 'confirmed' },
          fields: ['start_date'],
          message: CONFIRMED_MESSAGE,
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      name: 'planning',
      path: '/planning',
      components: [
        {
          type: 'event-calendar' as const,
          dataSource: { table: 'bookings' },
          dateField: 'start_date',
          labelField: 'title',
          defaultView: 'month' as const,
        },
      ],
    },
  ],
} as const

/** `YYYY-MM-DD` of `day` in the current month — always inside the month grid. */
const dayOfThisMonth = (day: number): string => {
  const now = new Date()
  return `${String(now.getFullYear())}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

const LUNCH_DAY = dayOfThisMonth(12)
const OFFSITE_DAY = dayOfThisMonth(15)
const TARGET_DAY = dayOfThisMonth(20)

const BOOKING_ROWS = [
  `INSERT INTO bookings (id, title, start_date, status) VALUES (1, 'Team lunch', '${LUNCH_DAY}', 'tentative')`,
  `INSERT INTO bookings (id, title, start_date, status) VALUES (2, 'Board offsite', '${OFFSITE_DAY}', 'confirmed')`,
]

/** The day cell of `day` in the month grid. */
const dayCell = (page: Page, day: string): Locator =>
  page.locator(`[data-component="event-calendar"] [data-date="${day}"]`)

/** The day a booking is stored on. */
const storedDay = async (executeQuery: ExecuteQueryFn, id: number): Promise<string> => {
  const { rows } = await executeQuery(`SELECT start_date FROM bookings WHERE id = ${String(id)}`)
  return new Date(rows[0]?.start_date as string).toISOString().split('T')[0] ?? ''
}

/** Count every calendar write: a PATCH of one `bookings` record. */
const countMovePatches = (page: Page): (() => number) => {
  const seen = { count: 0 }
  page.on('request', (request) => {
    if (request.method() === 'PATCH' && /\/api\/tables\/bookings\/records\//.test(request.url()))
      seen.count += 1
  })
  return () => seen.count
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CALENDAR-LOCKED-EVENTS: move only the events a rule lets move', () => {
  test(
    'APP-CALENDAR-LOCKS-001: a calendar does not let an event be moved when a lock rule keeps its date field from changing, and a move a rule refuses goes back with the rule message',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a tentative team lunch on the 12th and a confirmed board offsite on the 15th
      await startServerWithSchema(bookingsApp)
      await executeQuery(BOOKING_ROWS)
      const patches = countMovePatches(page)
      await page.goto('/planning')
      await expect(dayCell(page, OFFSITE_DAY).getByText('Board offsite')).toBeVisible()
      await expect(dayCell(page, TARGET_DAY)).toBeVisible()

      // WHEN: the planner drags the confirmed offsite onto the 20th
      await dayCell(page, OFFSITE_DAY).getByText('Board offsite').dragTo(dayCell(page, TARGET_DAY))

      // THEN: it stays on the 15th, nothing was sent, and its date is unchanged
      await page.waitForTimeout(2000)
      await expect(dayCell(page, OFFSITE_DAY).getByText('Board offsite')).toBeVisible()
      await expect(dayCell(page, TARGET_DAY).getByText('Board offsite')).toHaveCount(0)
      expect(patches()).toBe(0)
      expect(await storedDay(executeQuery, 2)).toBe(OFFSITE_DAY)

      // WHEN: a colleague confirms the lunch after the calendar loaded, and the
      // planner, whose calendar still shows it tentative, drags it onto the 20th
      await executeQuery("UPDATE bookings SET status = 'confirmed' WHERE id = 1")
      await dayCell(page, LUNCH_DAY).getByText('Team lunch').dragTo(dayCell(page, TARGET_DAY))

      // THEN: the save was attempted and refused with the rule's message
      await expect.poll(patches, { timeout: 5000 }).toBeGreaterThanOrEqual(1)
      await expect(page.getByText(CONFIRMED_MESSAGE)).toBeVisible()

      // AND: the lunch is drawn back on the 12th, where it is still stored
      await expect(dayCell(page, LUNCH_DAY).getByText('Team lunch')).toBeVisible()
      expect(await storedDay(executeQuery, 1)).toBe(LUNCH_DAY)
    }
  )

  test(
    'APP-CALENDAR-LOCKS-REGRESSION: a planner reschedules a tentative booking and cannot drag a confirmed one',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      await startServerWithSchema(bookingsApp)
      await executeQuery(BOOKING_ROWS)
      const patches = countMovePatches(page)
      await page.goto('/planning')
      await expect(dayCell(page, LUNCH_DAY).getByText('Team lunch')).toBeVisible()

      await test.step('a tentative booking moves to the 20th', async () => {
        await dayCell(page, LUNCH_DAY).getByText('Team lunch').dragTo(dayCell(page, TARGET_DAY))
        await expect.poll(() => storedDay(executeQuery, 1), { timeout: 5000 }).toBe(TARGET_DAY)
      })

      await test.step('APP-CALENDAR-LOCKS-001: the confirmed offsite cannot be moved, and a move refused after load goes back with the rule message', async () => {
        const sent = patches()
        await dayCell(page, OFFSITE_DAY)
          .getByText('Board offsite')
          .dragTo(dayCell(page, TARGET_DAY))
        await page.waitForTimeout(2000)
        expect(patches()).toBe(sent)
        expect(await storedDay(executeQuery, 2)).toBe(OFFSITE_DAY)

        await executeQuery("UPDATE bookings SET status = 'confirmed' WHERE id = 1")
        await dayCell(page, TARGET_DAY).getByText('Team lunch').dragTo(dayCell(page, LUNCH_DAY))
        await expect(page.getByText(CONFIRMED_MESSAGE)).toBeVisible()
        await expect(dayCell(page, TARGET_DAY).getByText('Team lunch')).toBeVisible()
        expect(await storedDay(executeQuery, 1)).toBe(TARGET_DAY)
      })
    }
  )
})
