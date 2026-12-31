/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for `allDayField`: a checkbox that draws a date-time event in the
 * all-day row.
 *
 * Source: docs/user-stories/as-developer/pages/data-components/data-calendar/all-day-field.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-CALENDAR-ALL-DAY-FIELD
 * Schema: src/domain/models/app/pages/components/component-types/data/calendar/fields.ts (allDayField)
 *
 * A team's calendar imported from another tool: every event is two date-times
 * plus an "all day" checkbox. Christmas Eve, when the office is closed, runs
 * from midnight to midnight and is ticked; the stand-up and the vendor call
 * keep their times.
 *
 * Every placement check below is first run on a CONTROL page, which draws the
 * same Christmas Eve from a `date` field (all-day today): the locators are
 * proven on it before they are trusted on the checkbox page.
 */

const teamCalendarApp = (allDayFieldType: 'checkbox' | 'single-line-text' = 'checkbox') =>
  ({
    name: 'calendar-all-day-field-app',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        id: 1,
        name: 'events',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const },
          { id: 2, name: 'starts_at', type: 'datetime' as const },
          { id: 3, name: 'ends_at', type: 'datetime' as const },
          { id: 4, name: 'all_day', type: allDayFieldType },
          { id: 5, name: 'observed_on', type: 'date' as const },
        ],
        permissions: {
          read: ['admin', 'member'],
          fields: [{ field: 'all_day', read: ['admin'] }],
        },
      },
    ],
    pages: [
      {
        name: 'week',
        path: '/week',
        meta: { lang: 'en-US', title: 'Team week', description: 'The team’s week' },
        components: [
          {
            type: 'event-calendar' as const,
            dataSource: { table: 'events' },
            dateField: 'starts_at',
            endDateField: 'ends_at',
            allDayField: 'all_day',
            labelField: 'title',
            defaultView: 'week' as const,
          },
        ],
      },
      {
        // The control: the same closure drawn from a `date` field.
        name: 'observed',
        path: '/observed',
        meta: { lang: 'en-US', title: 'Observed days', description: 'Days the office observes' },
        components: [
          {
            type: 'event-calendar' as const,
            dataSource: { table: 'events' },
            dateField: 'observed_on',
            labelField: 'title',
            defaultView: 'week' as const,
          },
        ],
      },
    ],
  }) as const

const TEAM_WEEK = [
  "INSERT INTO events (title, starts_at, ends_at, all_day, observed_on) VALUES ('Office closed for Christmas Eve', '2026-12-24T00:00:00Z', '2026-12-25T00:00:00Z', true, '2026-12-24')",
  "INSERT INTO events (title, starts_at, ends_at, all_day) VALUES ('Team stand-up', '2026-12-22T09:00:00Z', '2026-12-22T09:15:00Z', false)",
  "INSERT INTO events (title, starts_at, ends_at, all_day) VALUES ('Vendor call', '2026-12-23T15:00:00Z', '2026-12-23T16:00:00Z', NULL)",
]

const CLOSED = 'Office closed for Christmas Eve'

/** The event drawn with `title`. */
const eventOf = (page: Page, title: string): Locator =>
  page.locator('[data-component="event-calendar"] .fc-event').filter({ hasText: title })

/**
 * Where an event sits in the week view: in the all-day row or the time grid,
 * and over which day columns (by the day number their header shows).
 */
const placementOf = async (
  page: Page,
  event: Locator
): Promise<{ readonly inAllDayRow: boolean; readonly days: readonly string[] }> => {
  const box = await event.boundingBox()
  const allDay = await page
    .locator('[data-component="event-calendar"] .fc-timegrid-axis')
    .first()
    .boundingBox()
  const headers = page.locator('[data-component="event-calendar"] [role="columnheader"]')
  const count = await headers.count()
  const days: string[] = []
  for (let index = 0; index < count; index += 1) {
    const header = headers.nth(index)
    const headerBox = await header.boundingBox()
    const label = (await header.textContent()) ?? ''
    const day = label.match(/(\d{1,2})\D*$/)?.[1]
    if (box === null || headerBox === null || day === undefined) continue
    const overlap =
      Math.min(box.x + box.width, headerBox.x + headerBox.width) - Math.max(box.x, headerBox.x)
    // More than a sliver of the column: a border or a gap is not a day covered.
    if (overlap > headerBox.width / 3) days.push(day)
  }
  const middle = box === null ? -1 : box.y + box.height / 2
  const inAllDayRow = allDay !== null && middle >= allDay.y && middle <= allDay.y + allDay.height
  return { inAllDayRow, days }
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CALENDAR-ALL-DAY-FIELD: draw a date-time event as all-day', () => {
  test(
    'APP-CALENDAR-ALL-DAY-001: an event ticked all-day from 24 December 00:00 to 25 December 00:00 is drawn in the week all-day row on 24 December only, with no time label',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the team's imported week, Christmas Eve ticked all-day
      await page.clock.setFixedTime(new Date('2026-12-22T08:00:00Z'))
      await startServerWithSchema(teamCalendarApp())
      await executeQuery(TEAM_WEEK)
      await createAuthenticatedAdmin({ email: 'nadia@team.example', password: 'AdminPass123!' })

      // AND (control): drawn from a `date` field, the closure lies in the
      // all-day row over the 24th alone, with no time
      await page.goto('/observed')
      const observed = eventOf(page, CLOSED)
      await expect(observed).toHaveCount(1)
      expect(await placementOf(page, observed)).toEqual({ inAllDayRow: true, days: ['24'] })
      await expect(observed.locator('.fc-event-time')).toHaveCount(0)

      // WHEN: the week is read from the date-times and the checkbox
      await page.goto('/week')
      const closed = eventOf(page, CLOSED)
      await expect(closed).toHaveCount(1)

      // THEN: the closure is in the all-day row, over the 24th only
      expect(await placementOf(page, closed)).toEqual({ inAllDayRow: true, days: ['24'] })

      // AND: it is no block in the time grid, and it reads no time
      await expect(closed).not.toHaveClass(/fc-timegrid-event/)
      await expect(closed.locator('.fc-event-time')).toHaveCount(0)
    }
  )

  test(
    'APP-CALENDAR-ALL-DAY-002: an event unticked, or with its checkbox empty, is drawn at its time in the week view beside an all-day one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the same week: the stand-up unticked, the vendor call never ticked
      await page.clock.setFixedTime(new Date('2026-12-22T08:00:00Z'))
      await startServerWithSchema(teamCalendarApp())
      await executeQuery(TEAM_WEEK)
      await createAuthenticatedAdmin({ email: 'nadia@team.example', password: 'AdminPass123!' })

      // WHEN: the week is read
      await page.goto('/week')
      await expect(eventOf(page, CLOSED)).toHaveCount(1)

      // THEN: the closure is all-day (the contrast this criterion stands beside)
      expect((await placementOf(page, eventOf(page, CLOSED))).inAllDayRow).toBe(true)

      // AND: the stand-up and the vendor call are timed blocks at their hours
      const standUp = eventOf(page, 'Team stand-up')
      const vendor = eventOf(page, 'Vendor call')
      await expect(standUp).toHaveClass(/fc-timegrid-event/)
      await expect(vendor).toHaveClass(/fc-timegrid-event/)
      await expect(standUp.locator('.fc-event-time')).toContainText('09:00')
      await expect(vendor.locator('.fc-event-time')).toContainText('15:00')
      expect(await placementOf(page, standUp)).toEqual({ inAllDayRow: false, days: ['22'] })
      expect(await placementOf(page, vendor)).toEqual({ inAllDayRow: false, days: ['23'] })
    }
  )

  test(
    'APP-CALENDAR-ALL-DAY-003: an allDayField naming a field that is not a checkbox is refused when the config is read, naming the field and asking for a checkbox',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: the calendar names `all_day`, stored as a line of text
      // THEN: the config is refused, naming allDayField, the field and a checkbox
      await expect(startServerWithSchema(teamCalendarApp('single-line-text'))).rejects.toThrow(
        /allDayField[\s\S]*all_day[\s\S]*checkbox|all_day[\s\S]*allDayField[\s\S]*checkbox/
      )

      // AND (control): the same calendar over a checkbox boots
      await expect(startServerWithSchema(teamCalendarApp('checkbox'))).resolves.not.toThrow()
    }
  )

  test(
    'APP-CALENDAR-ALL-DAY-004: a reader the field rules hide the checkbox from reads every event at its time, and the page names neither the field nor its value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the same week, whose all-day checkbox only an admin may read
      await page.clock.setFixedTime(new Date('2026-12-22T08:00:00Z'))
      await startServerWithSchema(teamCalendarApp())
      await executeQuery(TEAM_WEEK)
      await createAuthenticatedMember({ email: 'theo@team.example', password: 'MemberPass123!' })

      // AND (control): the records API hands the member the closure without the flag
      const records = await (await page.request.get('/api/tables/events/records')).json()
      const closure = records.records.find(
        (record: { fields: Record<string, unknown> }) => record.fields.title === CLOSED
      )
      expect(closure.fields.starts_at).toBeDefined()
      expect(closure.fields.all_day).toBeUndefined()

      // WHEN: the member reads the week
      await page.goto('/week')
      const closed = eventOf(page, CLOSED)
      await expect(closed).toHaveCount(1)

      // THEN: the closure is drawn at its time, like every other event
      expect((await placementOf(page, closed)).inAllDayRow).toBe(false)
      await expect(closed).toHaveClass(/fc-timegrid-event/)

      // AND: the page names neither the checkbox nor its value
      const html = (await (await page.request.get('/week')).text())
        .replace(/&quot;/g, '"')
        .replace(/&amp;/g, '&')
      expect(html).toContain('"table":"events"')
      expect(html).not.toContain('all_day')
    }
  )

  test(
    'APP-CALENDAR-ALL-DAY-REGRESSION: a team reads a week of imported events, the holiday across the top and the meetings at their times',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // The refusal first: it is about a config that never starts.
      await test.step('APP-CALENDAR-ALL-DAY-003: a text field named as allDayField is refused', async () => {
        await expect(startServerWithSchema(teamCalendarApp('single-line-text'))).rejects.toThrow(
          /allDayField[\s\S]*all_day[\s\S]*checkbox|all_day[\s\S]*allDayField[\s\S]*checkbox/
        )
      })

      // One boot serves every reading step: the same app and the same week.
      await page.clock.setFixedTime(new Date('2026-12-22T08:00:00Z'))
      await startServerWithSchema(teamCalendarApp())
      await executeQuery(TEAM_WEEK)
      await createAuthenticatedAdmin({ email: 'nadia@team.example', password: 'AdminPass123!' })
      await page.goto('/week')

      await test.step('APP-CALENDAR-ALL-DAY-001: the ticked closure is in the all-day row over the 24th only', async () => {
        const closed = eventOf(page, CLOSED)
        await expect(closed).toHaveCount(1)
        expect(await placementOf(page, closed)).toEqual({ inAllDayRow: true, days: ['24'] })
        await expect(closed.locator('.fc-event-time')).toHaveCount(0)
      })

      await test.step('APP-CALENDAR-ALL-DAY-002: the unticked and the empty ones keep their times', async () => {
        await expect(eventOf(page, 'Team stand-up')).toHaveClass(/fc-timegrid-event/)
        await expect(eventOf(page, 'Vendor call').locator('.fc-event-time')).toContainText('15:00')
      })

      await test.step('APP-CALENDAR-ALL-DAY-004: a member who may not read the checkbox reads every event at its time', async () => {
        await createAuthenticatedMember({ email: 'theo@team.example', password: 'MemberPass123!' })
        await page.goto('/week')
        const closed = eventOf(page, CLOSED)
        await expect(closed).toHaveCount(1)
        expect((await placementOf(page, closed)).inAllDayRow).toBe(false)
      })
    }
  )
})
