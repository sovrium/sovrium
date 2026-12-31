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
 * E2E specs for a busy day's "+N more" and the list it opens, read without the grid.
 *
 * Source: docs/user-stories/as-developer/pages/data-components/data-calendar/day-more-accessibility.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-CALENDAR-DAY-MORE-ACCESSIBILITY
 * Schema: none (no key; how a busy day announces itself is the engine's)
 *
 * A week view draws at most a bounded number of a day's events, so a Friday of
 * 240 deliveries shows "+140 more" under its date, which opens the day's list.
 * These criteria hold the names, states and focus a screen-reader or keyboard
 * user relies on: never pixels, never a snapshot. The list is a non-modal
 * popover (no focus trap, no `aria-modal`), like the month view's own.
 */

/**
 * A depot's planner: the same deliveries on a week, a month, and a French week.
 * The week's events open their delivery; the month's and the French week's open
 * nothing, as on a calendar that only shows the day.
 */
const depotPlannerApp = {
  name: 'calendar-day-more-a11y-app',
  tables: [
    {
      id: 1,
      name: 'events',
      permissions: { read: 'all' as const },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'starts_at', type: 'datetime' as const },
        { id: 3, name: 'ends_at', type: 'datetime' as const },
      ],
    },
  ],
  pages: [
    {
      name: 'week',
      path: '/week',
      meta: { lang: 'en-US', title: 'Deliveries', description: 'The week of deliveries' },
      components: [
        {
          type: 'event-calendar' as const,
          dataSource: { table: 'events' },
          dateField: 'starts_at',
          endDateField: 'ends_at',
          labelField: 'title',
          defaultView: 'week' as const,
          // Its events open their delivery, so each listed event is a real button.
          calendarEvent: {
            onEventClick: { type: 'navigate' as const, path: '/deliveries/$record.id' },
          },
        },
      ],
    },
    {
      name: 'month',
      path: '/month',
      meta: { lang: 'en-US', title: 'Deliveries', description: 'The month of deliveries' },
      components: [
        {
          type: 'event-calendar' as const,
          dataSource: { table: 'events' },
          dateField: 'starts_at',
          endDateField: 'ends_at',
          labelField: 'title',
          defaultView: 'month' as const,
        },
      ],
    },
    {
      name: 'semaine',
      path: '/semaine',
      meta: { lang: 'fr-FR', title: 'Livraisons', description: 'La semaine des livraisons' },
      components: [
        {
          type: 'event-calendar' as const,
          dataSource: { table: 'events' },
          dateField: 'starts_at',
          endDateField: 'ends_at',
          labelField: 'title',
          defaultView: 'week' as const,
        },
      ],
    },
  ],
} as const

/** Thursday 10 December 2026: the week of the 7th and the month of December are on screen. */
const PINNED_NOW = new Date('2026-12-10T09:00:00Z')

const FRIDAY = '2026-12-11'
const WEDNESDAY = '2026-12-09'

/** `NNN`, the three-digit number of a seeded title. */
const nth = (index: number): string => String(index + 1).padStart(3, '0')

/** `count` events titled `<prefix> NNN` on `day`, `step` minutes apart from 02:00 UTC. */
const slotsOn = (prefix: string, count: number, day: string, step: number): readonly string[] =>
  Array.from({ length: count }, (_, index) => {
    const start = Date.parse(`${day}T02:00:00Z`) + index * step * 60_000
    const startsAt = new Date(start).toISOString()
    const endsAt = new Date(start + 30 * 60_000).toISOString()
    return `('${prefix} ${nth(index)}', '${startsAt}', '${endsAt}')`
  })

/**
 * 240 delivery slots on Friday 11 December, five minutes apart, and 120
 * inspections on Wednesday 9 December, ten minutes apart: two days fuller than
 * one answer carries, the Friday by 140 events, the Wednesday by twenty.
 */
const PACKED_WEEK = `INSERT INTO events (title, starts_at, ends_at) VALUES ${[
  ...slotsOn('Delivery slot', 240, FRIDAY, 5),
  ...slotsOn('Inspection', 120, WEDNESDAY, 10),
].join(', ')}`

/** The "+N more" under the date of `day` on a week view. */
const dayMore = (page: Page, day: string): Locator =>
  page.locator(`[data-component="event-calendar"] [data-date="${day}"] [data-calendar-day-more]`)

/** The day list a week view's "+N more" opened. */
const dayList = (page: Page): Locator =>
  page.locator('[data-component="event-calendar"] [role="dialog"]')

/** The events the open day list lists. */
const listed = (page: Page): Locator => dayList(page).getByRole('listitem')

/** The number a "+N more" shows. */
const shownCount = async (more: Locator): Promise<number> =>
  Number(/\d+/.exec((await more.textContent()) ?? '')?.[0] ?? Number.NaN)

/** Where the focus is: inside the open day list, and on one of its listed events. */
const focusAt = (
  page: Page
): Promise<{ readonly inList: boolean; readonly onListedEvent: boolean }> =>
  page.evaluate(() => {
    const focused = document.activeElement
    const list = document.querySelector('[data-component="event-calendar"] [role="dialog"]')
    return {
      inList: list !== null && list.contains(focused),
      onListedEvent: list !== null && focused?.closest('li') !== null && list.contains(focused),
    }
  })

/** Asserts `control` is named with each of `parts`, in any order. */
const expectNamedWith = async (control: Locator, parts: readonly RegExp[]): Promise<void> => {
  for (const part of parts) await expect(control).toHaveAccessibleName(part)
}

/**
 * Holds every read of `day`'s further pages until `release()` is called. The
 * read is recognised by whichever door it takes: a GET naming the day, or a
 * batched read whose body names it.
 */
const holdDayReads = async (
  page: Page,
  day: string
): Promise<{ readonly asked: () => number; readonly release: () => void }> => {
  const { promise: released, resolve: release } = Promise.withResolvers<void>()
  let asked = 0
  const namesDay = new RegExp(`day["=:]+"?${day}`)
  await page.route(
    (url) => url.pathname.startsWith('/api/'),
    async (route) => {
      const request = route.request()
      const carried = `${decodeURIComponent(request.url())} ${request.postData() ?? ''}`
      if (!namesDay.test(carried)) return route.fallback()
      asked += 1
      await released
      return route.fallback()
    }
  )
  return { asked: () => asked, release }
}

/** The opacity a computed colour carries: 0 for `transparent`, 1 when it states none. */
const alphaOf = (color: string): number => {
  if (color === 'transparent') return 0
  const slashed = /\/\s*([\d.]+)(%?)\s*\)$/.exec(color)
  if (slashed !== null) return Number(slashed[1]) / (slashed[2] === '%' ? 100 : 1)
  const rgba = /^rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)$/.exec(color)
  return rgba === null ? 1 : Number(rgba[1])
}

/** Opens `path` on the pinned Thursday, the packed week seeded. */
const openPlanner = async (
  page: Page,
  startServerWithSchema: (schema: typeof depotPlannerApp) => Promise<unknown>,
  executeQuery: (sql: string) => Promise<unknown>,
  path: string
): Promise<void> => {
  await page.clock.setFixedTime(PINNED_NOW)
  await startServerWithSchema(depotPlannerApp)
  await executeQuery(PACKED_WEEK)
  await page.goto(path)
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CALENDAR-DAY-MORE-ACCESSIBILITY: a busy day for every reader', () => {
  test(
    "APP-CALENDAR-DAY-MORE-001: should name a week view's +N more with the number of events it holds and the full day it opens",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a depot's week planner whose Friday 11 December holds 240 delivery slots
      await openPlanner(page, startServerWithSchema, executeQuery, '/week')

      // WHEN: a screen-reader user reaches the Friday's "+N more"
      const friday = dayMore(page, FRIDAY)
      await expect(friday).toHaveText('+140 more')

      // THEN: it is named with the count it shows and the full day it opens
      await expectNamedWith(friday, [/\b140 more events\b/, /Friday/, /December/, /\b11\b/])
    }
  )

  test(
    "APP-CALENDAR-DAY-MORE-002: should name a month cell's +N more with the count it shows and the full day, and carry no count that contradicts it",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same depot's month view, Friday 11 December holding 240 slots
      await openPlanner(page, startServerWithSchema, executeQuery, '/month')
      const friday = page.locator(
        `[data-component="event-calendar"] .fc-daygrid-day[data-date="${FRIDAY}"] .fc-daygrid-more-link`
      )
      await expect(friday).toHaveText(/^\+\d+ more$/)
      const count = await shownCount(friday)

      // WHEN: a screen-reader user reaches the Friday's "+N more"
      // THEN: it is named with the count it shows and the full day
      await expectNamedWith(friday, [
        new RegExp(`\\b${count} more events\\b`),
        /Friday/,
        /December/,
        /\b11\b/,
      ])

      // AND: no other count it carries, its tooltip included, contradicts the one it shows
      const title = (await friday.getAttribute('title')) ?? ''
      const carried = [...title.matchAll(/(\d+)\s+(?:more|events?)\b/g)].map((m) => Number(m[1]))
      expect(
        carried.filter((other) => other !== count),
        `counts in "${title}"`
      ).toEqual([])
    }
  )

  test(
    'APP-CALENDAR-DAY-MORE-003: should name the +N more, head the day list and announce its loading in French on a French page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the French week planner, the Friday holding 240 delivery slots
      await openPlanner(page, startServerWithSchema, executeQuery, '/semaine')
      const friday = dayMore(page, FRIDAY)
      await expect(friday).toHaveText(/^\+140 /)

      // THEN: the Friday's "+N more" is named in French with its count and the full day
      await expectNamedWith(friday, [
        /\b140 événements en plus\b/,
        /vendredi/,
        /décembre/,
        /\b11\b/,
      ])

      // WHEN: the reader opens it while the rest of the day is still being read
      const held = await holdDayReads(page, FRIDAY)
      await friday.click()

      // THEN: the list is headed by the full day in French
      await expect(dayList(page)).toHaveAccessibleName(/vendredi 11 décembre/)

      // AND: its loading line reads in French until the page arrives
      await expect.poll(held.asked).toBeGreaterThan(0)
      const loading = dayList(page).getByText('Chargement d’autres événements')
      await expect(loading).toBeVisible()
      held.release()
      await expect(loading).toBeHidden()
    }
  )

  test(
    "APP-CALENDAR-DAY-MORE-004: should open a week view's day list as a non-modal dialog named by its visible heading, which names the full day",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the week planner, the Friday holding 240 delivery slots
      await openPlanner(page, startServerWithSchema, executeQuery, '/week')

      // WHEN: the dispatcher opens the Friday's "+N more"
      await dayMore(page, FRIDAY).click()

      // THEN: a dialog opens listing the Friday's deliveries
      const list = dayList(page)
      await expect(list).toBeVisible()
      await expect(listed(page).first()).toContainText('Delivery slot')

      // AND: it is named by its visible heading, which names the full day
      await expect(list).toHaveAccessibleName(/Friday, December 11/)
      await expect(list, 'the list names its heading').toHaveAttribute('aria-labelledby', /\S/)
      const labelledBy = await list.getAttribute('aria-labelledby')
      const heading = list.locator(`[id="${labelledBy}"]`)
      await expect(heading).toBeVisible()
      await expect(heading).toHaveText(/Friday, December 11/)

      // AND: it is a popover, not a modal: nothing marks it modal
      await expect(list).not.toHaveAttribute('aria-modal', 'true')
    }
  )

  test(
    "APP-CALENDAR-DAY-MORE-005: should mark a week view's +N more expanded only while its own day's list is open, pointing at that list",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the week planner, its Wednesday and its Friday both fuller than one answer
      await openPlanner(page, startServerWithSchema, executeQuery, '/week')
      const friday = dayMore(page, FRIDAY)
      const wednesday = dayMore(page, WEDNESDAY)

      // THEN: both announce a dialog, and both are collapsed while nothing is open
      await expect(friday).toHaveAttribute('aria-haspopup', 'dialog')
      await expect(friday).toHaveAttribute('aria-expanded', 'false')
      await expect(wednesday).toHaveAttribute('aria-expanded', 'false')

      // WHEN: the dispatcher opens the Friday's list
      await friday.click()
      await expect(dayList(page)).toBeVisible()

      // THEN: the Friday's is expanded and points at the list; the Wednesday's stays collapsed
      await expect(friday).toHaveAttribute('aria-expanded', 'true')
      await expect(wednesday).toHaveAttribute('aria-expanded', 'false')
      await expect(dayList(page), 'the list has an id to point at').toHaveAttribute('id', /\S/)
      const listId = await dayList(page).getAttribute('id')
      await expect(friday).toHaveAttribute('aria-controls', listId ?? '')

      // WHEN: the list closes
      await page.keyboard.press('Escape')
      await expect(dayList(page)).toBeHidden()

      // THEN: the Friday's is collapsed again
      await expect(friday).toHaveAttribute('aria-expanded', 'false')
    }
  )

  test(
    'APP-CALENDAR-DAY-MORE-006: should move the focus into the day list on opening and close it on Escape, a press outside, or the focus leaving it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the week planner, its Friday holding 240 delivery slots (+140 more)
      await openPlanner(page, startServerWithSchema, executeQuery, '/week')
      const friday = dayMore(page, FRIDAY)
      await expect(friday).toHaveText('+140 more')
      const list = dayList(page)
      const focusIsInList = (): Promise<boolean> =>
        list.evaluate((element) => element.contains(document.activeElement))

      // WHEN: a keyboard user opens it with Enter
      await friday.focus()
      await page.keyboard.press('Enter')

      // THEN: the list opens with the focus inside it
      await expect(list).toBeVisible()
      await expect.poll(focusIsInList).toBe(true)

      // WHEN: they press Escape
      await page.keyboard.press('Escape')

      // THEN: the list closes and the focus is back on the Friday's "+N more"
      // (which now counts only what is still unread)
      await expect(list).toBeHidden()
      await expect(friday).toBeFocused()

      // WHEN: they open it again and press outside it
      await page.keyboard.press('Enter')
      await expect(list).toBeVisible()
      await page.locator('[data-calendar-toolbar] .sv-calendar-title').click()

      // THEN: it closes
      await expect(list).toBeHidden()

      // WHEN: they open it again and tab back out of it
      await friday.click()
      await expect(list).toBeVisible()
      await expect.poll(focusIsInList).toBe(true)
      await page.keyboard.press('Shift+Tab')

      // THEN: the list is closed
      await expect(list).toBeHidden()

      // WHEN: they open it again, scroll it until the whole Friday is listed,
      // and tab past its last delivery slot
      await friday.click()
      await expect(list).toBeVisible()
      await expect
        .poll(async () => {
          await listed(page).last().scrollIntoViewIfNeeded()
          return listed(page).count()
        })
        .toBe(240)
      const lastSlot = listed(page).last().getByRole('button')
      await lastSlot.focus()
      await expect(lastSlot, 'the last delivery slot takes the focus').toBeFocused()
      await page.keyboard.press('Tab')

      // THEN: the focus has left the list, and the list is closed
      await expect(list).toBeHidden()
    }
  )

  test(
    'APP-CALENDAR-DAY-MORE-007: should mark the day list busy with a quiet loading line while it reads a further page of its day, and leave the listed events in place',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the week planner, the Friday holding 240 delivery slots, the
      // reads of the Friday's further pages held
      await openPlanner(page, startServerWithSchema, executeQuery, '/week')
      const held = await holdDayReads(page, FRIDAY)

      // WHEN: the dispatcher opens the Friday's list
      await dayMore(page, FRIDAY).click()
      const list = dayList(page)
      await expect(list).toBeVisible()
      await expect.poll(held.asked).toBeGreaterThan(0)
      const firstListed = listed(page).first()
      await expect(firstListed).toContainText('Delivery slot 001')
      const shownBefore = await listed(page).count()

      // THEN: while the further page is on its way, the list is busy and says so
      await expect(list).toHaveAttribute('aria-busy', 'true')
      const loading = list.getByText('Loading more events')
      await expect(loading).toBeVisible()
      const placeOf = (): Promise<number> =>
        firstListed.evaluate(
          (item) =>
            item.getBoundingClientRect().top -
            (item.closest('[role="dialog"]')?.getBoundingClientRect().top ?? 0)
        )
      const placeBefore = await placeOf()

      // WHEN: the page arrives
      held.release()

      // THEN: it is listed, the list is no longer busy and the loading line is gone
      await expect.poll(() => listed(page).count()).toBeGreaterThan(shownBefore)
      await expect(list).not.toHaveAttribute('aria-busy', 'true')
      await expect(loading).toBeHidden()

      // AND: the events already listed have not moved
      await expect(firstListed).toContainText('Delivery slot 001')
      expect(await placeOf()).toBe(placeBefore)
    }
  )

  test(
    'APP-CALENDAR-DAY-MORE-008: should let a keyboard user tab out of a day list whose events open nothing, closing it and never stopping on an event',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the French week planner, whose events open nothing, its Friday
      // holding 240 delivery slots
      await openPlanner(page, startServerWithSchema, executeQuery, '/semaine')
      const friday = dayMore(page, FRIDAY)
      await expect(friday).toHaveText(/^\+140 /)
      const list = dayList(page)

      // WHEN: a keyboard user opens the Friday's list with Enter
      await friday.focus()
      await page.keyboard.press('Enter')
      await expect(list).toBeVisible()
      await expect.poll(async () => (await focusAt(page)).inList).toBe(true)

      // AND: presses Tab while the focus is still in the list, twice at most
      // (the list's own stops: itself, then the area that scrolls its events)
      for (let press = 0; press < 2 && (await focusAt(page)).inList; press += 1) {
        await page.keyboard.press('Tab')
        // THEN: the focus never stops on a listed event, which opens nothing
        expect((await focusAt(page)).onListedEvent, `Tab ${press + 1} stopped on an event`).toBe(
          false
        )
      }

      // THEN: the focus has left the list, and the list is closed
      expect((await focusAt(page)).inList, 'the focus left the list').toBe(false)
      await expect(list).toBeHidden()
    }
  )

  test(
    'APP-CALENDAR-DAY-MORE-009: should give the focus to the day itself when Escape closes a list whose day is now read in full and whose +N more is gone',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the week planner, its Friday holding 240 delivery slots (+140 more)
      await openPlanner(page, startServerWithSchema, executeQuery, '/week')
      const friday = dayMore(page, FRIDAY)
      await expect(friday).toHaveText('+140 more')
      const list = dayList(page)

      // WHEN: a keyboard user opens the Friday's list with Enter and reads it
      // to its last delivery slot
      await friday.focus()
      await page.keyboard.press('Enter')
      await expect(list).toBeVisible()
      await expect
        .poll(async () => {
          await listed(page).last().scrollIntoViewIfNeeded()
          return listed(page).count()
        })
        .toBe(240)

      // AND: closes it with Escape
      await page.keyboard.press('Escape')

      // THEN: the list is closed, and the Friday, read in full, has no "+N more" left
      await expect(list).toBeHidden()
      await expect(friday).toHaveCount(0)

      // AND: the focus is on the Friday itself (its column header or one of its
      // events), not dropped on the page, where the reader would start over
      const whereFocusIs = (): Promise<string> =>
        page.evaluate((day) => {
          const focused = document.activeElement
          if (focused === null || focused === document.body) return 'the page'
          return focused.closest(`[data-date="${day}"]`) !== null ? 'the Friday' : focused.tagName
        }, FRIDAY)
      await expect.poll(whereFocusIs).toBe('the Friday')
    }
  )

  test(
    "APP-CALENDAR-DAY-MORE-010: should open a month cell's day list as an opaque surface that fits the window and scrolls its events, busy while it reads a further page",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the month view, Friday 11 December holding 240 slots, the reads
      // of the Friday's further pages held
      await openPlanner(page, startServerWithSchema, executeQuery, '/month')
      const friday = page.locator(
        `[data-component="event-calendar"] .fc-daygrid-day[data-date="${FRIDAY}"] .fc-daygrid-more-link`
      )
      await expect(friday).toHaveText(/^\+\d+ more$/)
      const held = await holdDayReads(page, FRIDAY)

      // WHEN: the dispatcher opens the Friday's "+N more"
      await friday.click()
      // (the month's popover is drawn at the end of the page, not inside the calendar)
      const popover = page.getByRole('dialog', { name: /December 11/ })
      await expect(popover).toBeVisible()
      await expect.poll(held.asked).toBeGreaterThan(0)

      // THEN: while the further page is on its way, the list is busy and says so
      await expect(popover).toHaveAttribute('aria-busy', 'true')
      const loading = popover.getByText('Loading more events')
      await expect(loading).toBeVisible()

      // AND: its surface is opaque: the grid does not show through its events
      const background = await popover.evaluate(
        (element) => getComputedStyle(element).backgroundColor
      )
      expect(alphaOf(background), `the popover's background is ${background}`).toBe(1)

      // AND: it fits the window, and its events scroll inside it
      const shape = await popover.evaluate((element) => {
        const box = element.getBoundingClientRect()
        const scrolls = [element, ...element.querySelectorAll('*')].some((node) => {
          const overflow = getComputedStyle(node).overflowY
          return (
            (overflow === 'auto' || overflow === 'scroll') && node.scrollHeight > node.clientHeight
          )
        })
        return { top: box.top, bottom: box.bottom, window: window.innerHeight, scrolls }
      })
      expect(shape.top, 'the popover starts inside the window').toBeGreaterThanOrEqual(0)
      expect(shape.bottom, 'the popover ends inside the window').toBeLessThanOrEqual(shape.window)
      expect(shape.scrolls, 'the popover scrolls its events').toBe(true)

      // WHEN: the page arrives
      held.release()

      // THEN: the list is no longer busy and the loading line is gone
      await expect(popover).not.toHaveAttribute('aria-busy', 'true')
      await expect(loading).toBeHidden()
    }
  )

  test(
    "APP-CALENDAR-DAY-MORE-011: should show a week view's +N more whole on a phone, inside its day's header and large enough to press, with its full accessible name",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a phone 375 px wide
      await page.setViewportSize({ width: 375, height: 740 })

      // WHEN: the dispatcher opens the French week planner on it, its Friday
      // holding 240 delivery slots
      await openPlanner(page, startServerWithSchema, executeQuery, '/semaine')
      const friday = dayMore(page, FRIDAY)
      await expect(friday).toBeVisible()

      // THEN: it keeps its full name, the count and the day, in French
      await expectNamedWith(friday, [
        /\b140 événements en plus\b/,
        /vendredi/,
        /décembre/,
        /\b11\b/,
      ])

      // AND: it shows its count, nothing of what it shows is cut, it sits
      // inside its day's header, and it is at least 24 px each way
      await expect(friday).toContainText('140')
      const shape = await friday.evaluate((element) => {
        const box = element.getBoundingClientRect()
        const cell = element.closest('[data-date]')?.getBoundingClientRect()
        return {
          overflowsWidth: element.scrollWidth > element.clientWidth,
          overflowsHeight: element.scrollHeight > element.clientHeight,
          insideCell:
            cell !== undefined && box.left >= cell.left - 0.5 && box.right <= cell.right + 0.5,
          width: box.width,
          height: box.height,
        }
      })
      expect(shape.overflowsWidth, 'its text overflows its width').toBe(false)
      expect(shape.overflowsHeight, 'its text overflows its height').toBe(false)
      expect(shape.insideCell, "it sits inside the Friday's header").toBe(true)
      expect(shape.width).toBeGreaterThanOrEqual(24)
      expect(shape.height).toBeGreaterThanOrEqual(24)
    }
  )

  test(
    "APP-CALENDAR-DAY-MORE-012: should draw a day's overlapping events inside its column, each at least a quarter of its width, and count the ones not drawn",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the week planner, whose Tuesday 8 December also holds sixty
      // site visits, all from 09:00 to 10:00
      const TUESDAY = '2026-12-08'
      const SITE_VISITS = 60
      await page.clock.setFixedTime(PINNED_NOW)
      await startServerWithSchema(depotPlannerApp)
      await executeQuery(PACKED_WEEK)
      await executeQuery(
        `INSERT INTO events (title, starts_at, ends_at) VALUES ${Array.from(
          { length: SITE_VISITS },
          (_, index) =>
            `('Site visit ${nth(index)}', '${TUESDAY}T09:00:00Z', '${TUESDAY}T10:00:00Z')`
        ).join(', ')}`
      )

      // WHEN: the dispatcher opens the week
      await page.goto('/week')
      const column = page.locator(
        `[data-component="event-calendar"] .fc-timegrid-col[data-date="${TUESDAY}"]`
      )
      await expect(column.locator('.fc-event').first()).toBeAttached()

      // THEN: every visit drawn sits inside the Tuesday's column and is at
      // least a quarter of it wide
      const drawn = await column.evaluate((element) => {
        const col = element.getBoundingClientRect()
        return [...element.querySelectorAll('.fc-event')].map((event) => {
          const box = event.getBoundingClientRect()
          return {
            inside: box.left >= col.left - 0.5 && box.right <= col.right + 0.5,
            readable: box.width >= col.width / 4 - 0.5,
          }
        })
      })
      expect(drawn.length, 'some visits are drawn').toBeGreaterThan(0)
      expect(
        drawn.filter((visit) => !visit.inside),
        'visits spilling out of the day'
      ).toHaveLength(0)
      expect(
        drawn.filter((visit) => !visit.readable),
        'visits narrower than a quarter'
      ).toHaveLength(0)

      // AND: the visits not drawn are counted by a "+N more" in the Tuesday,
      // so drawn and counted together are the sixty
      const counted = await page.evaluate(
        (day) =>
          [
            ...document.querySelectorAll(
              `[data-component="event-calendar"] [data-date="${day}"] :is(a, button)`
            ),
          ]
            .map((control) => /^\+(\d+)/.exec(control.textContent?.trim() ?? '')?.[1])
            .reduce((sum, n) => sum + (n === undefined ? 0 : Number(n)), 0),
        TUESDAY
      )
      expect(drawn.length + counted).toBe(SITE_VISITS)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // Generated from 12 @spec tests. One boot: the month and the French week are
  // read first, each on a fresh page (the month twice: its names, then its
  // busy popover; the French week three times: its busy read, its keyboard
  // exit on a Friday not yet read on, then on a phone); on the week the busy
  // read runs before anything has read the Friday on, the focus walks, which
  // read the whole Friday, run next, and the overlapping visits, which add a
  // seed of their own, run last.
  // ============================================================================

  test(
    'APP-CALENDAR-DAY-MORE-REGRESSION: a coordinator using a screen reader opens a packed Friday, reads its events and closes it again',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      await page.clock.setFixedTime(PINNED_NOW)
      await startServerWithSchema(depotPlannerApp)
      await executeQuery(PACKED_WEEK)
      const list = dayList(page)
      const focusIsInList = (): Promise<boolean> =>
        list.evaluate((element) => element.contains(document.activeElement))

      await test.step('APP-CALENDAR-DAY-MORE-002: a month +N more names its day and count', async () => {
        await page.goto('/month')
        const friday = page.locator(
          `[data-component="event-calendar"] .fc-daygrid-day[data-date="${FRIDAY}"] .fc-daygrid-more-link`
        )
        await expect(friday).toHaveText(/^\+\d+ more$/)
        const count = await shownCount(friday)
        await expectNamedWith(friday, [
          new RegExp(`\\b${count} more events\\b`),
          /Friday/,
          /December/,
          /\b11\b/,
        ])
        const title = (await friday.getAttribute('title')) ?? ''
        const carried = [...title.matchAll(/(\d+)\s+(?:more|events?)\b/g)].map((m) => Number(m[1]))
        expect(
          carried.filter((other) => other !== count),
          `counts in "${title}"`
        ).toEqual([])
      })

      await test.step("APP-CALENDAR-DAY-MORE-010: the month's popover is opaque, fits the window, scrolls and is busy while it reads", async () => {
        await page.goto('/month')
        const friday = page.locator(
          `[data-component="event-calendar"] .fc-daygrid-day[data-date="${FRIDAY}"] .fc-daygrid-more-link`
        )
        await expect(friday).toHaveText(/^\+\d+ more$/)
        const held = await holdDayReads(page, FRIDAY)
        await friday.click()
        const popover = page.getByRole('dialog', { name: /December 11/ })
        await expect(popover).toBeVisible()
        await expect.poll(held.asked).toBeGreaterThan(0)
        await expect(popover).toHaveAttribute('aria-busy', 'true')
        const loading = popover.getByText('Loading more events')
        await expect(loading).toBeVisible()
        const background = await popover.evaluate(
          (element) => getComputedStyle(element).backgroundColor
        )
        expect(alphaOf(background), `the popover's background is ${background}`).toBe(1)
        const shape = await popover.evaluate((element) => {
          const box = element.getBoundingClientRect()
          const scrolls = [element, ...element.querySelectorAll('*')].some((node) => {
            const overflow = getComputedStyle(node).overflowY
            return (
              (overflow === 'auto' || overflow === 'scroll') &&
              node.scrollHeight > node.clientHeight
            )
          })
          return { top: box.top, bottom: box.bottom, window: window.innerHeight, scrolls }
        })
        expect(shape.top, 'the popover starts inside the window').toBeGreaterThanOrEqual(0)
        expect(shape.bottom, 'the popover ends inside the window').toBeLessThanOrEqual(shape.window)
        expect(shape.scrolls, 'the popover scrolls its events').toBe(true)
        held.release()
        await expect(popover).not.toHaveAttribute('aria-busy', 'true')
        await expect(loading).toBeHidden()
      })

      await test.step('APP-CALENDAR-DAY-MORE-003: the French page names and loads in French', async () => {
        await page.goto('/semaine')
        const friday = dayMore(page, FRIDAY)
        await expect(friday).toHaveText(/^\+140 /)
        await expectNamedWith(friday, [
          /\b140 événements en plus\b/,
          /vendredi/,
          /décembre/,
          /\b11\b/,
        ])
        const held = await holdDayReads(page, FRIDAY)
        await friday.click()
        await expect(list).toHaveAccessibleName(/vendredi 11 décembre/)
        await expect.poll(held.asked).toBeGreaterThan(0)
        const loading = list.getByText('Chargement d’autres événements')
        await expect(loading).toBeVisible()
        held.release()
        await expect(loading).toBeHidden()
      })

      await test.step('APP-CALENDAR-DAY-MORE-008: Tab leaves a list whose events open nothing', async () => {
        await page.goto('/semaine')
        const friday = dayMore(page, FRIDAY)
        await expect(friday).toHaveText(/^\+140 /)
        await friday.focus()
        await page.keyboard.press('Enter')
        await expect(list).toBeVisible()
        await expect.poll(async () => (await focusAt(page)).inList).toBe(true)
        for (let press = 0; press < 2 && (await focusAt(page)).inList; press += 1) {
          await page.keyboard.press('Tab')
          expect((await focusAt(page)).onListedEvent, `Tab ${press + 1} stopped on an event`).toBe(
            false
          )
        }
        expect((await focusAt(page)).inList, 'the focus left the list').toBe(false)
        await expect(list).toBeHidden()
      })

      // A phone's width is the subject: set for this step alone.
      await test.step("APP-CALENDAR-DAY-MORE-011: a week's +N more shows whole on a phone, large enough to press", async () => {
        const wide = page.viewportSize()
        await page.setViewportSize({ width: 375, height: 740 })
        await page.goto('/semaine')
        const friday = dayMore(page, FRIDAY)
        await expect(friday).toBeVisible()
        await expectNamedWith(friday, [
          /\b140 événements en plus\b/,
          /vendredi/,
          /décembre/,
          /\b11\b/,
        ])
        await expect(friday).toContainText('140')
        const shape = await friday.evaluate((element) => {
          const box = element.getBoundingClientRect()
          const cell = element.closest('[data-date]')?.getBoundingClientRect()
          return {
            overflowsWidth: element.scrollWidth > element.clientWidth,
            overflowsHeight: element.scrollHeight > element.clientHeight,
            insideCell:
              cell !== undefined && box.left >= cell.left - 0.5 && box.right <= cell.right + 0.5,
            width: box.width,
            height: box.height,
          }
        })
        expect(shape.overflowsWidth, 'its text overflows its width').toBe(false)
        expect(shape.overflowsHeight, 'its text overflows its height').toBe(false)
        expect(shape.insideCell, "it sits inside the Friday's header").toBe(true)
        expect(shape.width).toBeGreaterThanOrEqual(24)
        expect(shape.height).toBeGreaterThanOrEqual(24)
        if (wide !== null) await page.setViewportSize(wide)
      })

      await test.step('APP-CALENDAR-DAY-MORE-001: a week +N more names its day and count', async () => {
        await page.goto('/week')
        const friday = dayMore(page, FRIDAY)
        await expect(friday).toHaveText('+140 more')
        await expectNamedWith(friday, [/\b140 more events\b/, /Friday/, /December/, /\b11\b/])
      })

      await test.step('APP-CALENDAR-DAY-MORE-007: the list is busy while a page is read', async () => {
        const held = await holdDayReads(page, FRIDAY)
        await dayMore(page, FRIDAY).click()
        await expect(list).toBeVisible()
        await expect.poll(held.asked).toBeGreaterThan(0)
        const firstListed = listed(page).first()
        await expect(firstListed).toContainText('Delivery slot 001')
        const shownBefore = await listed(page).count()
        await expect(list).toHaveAttribute('aria-busy', 'true')
        const loading = list.getByText('Loading more events')
        await expect(loading).toBeVisible()
        const placeOf = (): Promise<number> =>
          firstListed.evaluate(
            (item) =>
              item.getBoundingClientRect().top -
              (item.closest('[role="dialog"]')?.getBoundingClientRect().top ?? 0)
          )
        const placeBefore = await placeOf()
        held.release()
        await expect.poll(() => listed(page).count()).toBeGreaterThan(shownBefore)
        await expect(list).not.toHaveAttribute('aria-busy', 'true')
        await expect(loading).toBeHidden()
        expect(await placeOf()).toBe(placeBefore)
        await page.keyboard.press('Escape')
        await expect(list).toBeHidden()
      })

      await test.step('APP-CALENDAR-DAY-MORE-004: the list is a dialog named by its heading', async () => {
        await dayMore(page, FRIDAY).click()
        await expect(listed(page).first()).toContainText('Delivery slot')
        await expect(list).toHaveAccessibleName(/Friday, December 11/)
        await expect(list, 'the list names its heading').toHaveAttribute('aria-labelledby', /\S/)
        const labelledBy = await list.getAttribute('aria-labelledby')
        const heading = list.locator(`[id="${labelledBy}"]`)
        await expect(heading).toBeVisible()
        await expect(heading).toHaveText(/Friday, December 11/)
        await expect(list).not.toHaveAttribute('aria-modal', 'true')
        await page.keyboard.press('Escape')
        await expect(list).toBeHidden()
      })

      await test.step('APP-CALENDAR-DAY-MORE-005: the +N more is expanded for its own list', async () => {
        const friday = dayMore(page, FRIDAY)
        const wednesday = dayMore(page, WEDNESDAY)
        await expect(friday).toHaveAttribute('aria-haspopup', 'dialog')
        await expect(friday).toHaveAttribute('aria-expanded', 'false')
        await expect(wednesday).toHaveAttribute('aria-expanded', 'false')
        await friday.click()
        await expect(list).toBeVisible()
        await expect(friday).toHaveAttribute('aria-expanded', 'true')
        await expect(wednesday).toHaveAttribute('aria-expanded', 'false')
        await expect(list, 'the list has an id to point at').toHaveAttribute('id', /\S/)
        const listId = await list.getAttribute('id')
        await expect(friday).toHaveAttribute('aria-controls', listId ?? '')
        await page.keyboard.press('Escape')
        await expect(list).toBeHidden()
        await expect(friday).toHaveAttribute('aria-expanded', 'false')
      })

      await test.step('APP-CALENDAR-DAY-MORE-006: focus enters the list and leaving it closes it', async () => {
        const friday = dayMore(page, FRIDAY)
        await expect(friday).toHaveText(/^\+\d+ more$/)
        await friday.focus()
        await page.keyboard.press('Enter')
        await expect(list).toBeVisible()
        await expect.poll(focusIsInList).toBe(true)
        await page.keyboard.press('Escape')
        await expect(list).toBeHidden()
        await expect(friday).toBeFocused()
        await page.keyboard.press('Enter')
        await expect(list).toBeVisible()
        await page.locator('[data-calendar-toolbar] .sv-calendar-title').click()
        await expect(list).toBeHidden()
        await friday.click()
        await expect.poll(focusIsInList).toBe(true)
        await page.keyboard.press('Shift+Tab')
        await expect(list).toBeHidden()
        await friday.click()
        await expect(list).toBeVisible()
        await expect
          .poll(async () => {
            await listed(page).last().scrollIntoViewIfNeeded()
            return listed(page).count()
          })
          .toBe(240)
        const lastSlot = listed(page).last().getByRole('button')
        await lastSlot.focus()
        await expect(lastSlot).toBeFocused()
        await page.keyboard.press('Tab')
        await expect(list).toBeHidden()
      })

      await test.step('APP-CALENDAR-DAY-MORE-009: Escape on a day read in full gives the focus to the day', async () => {
        await page.goto('/week')
        const friday = dayMore(page, FRIDAY)
        await expect(friday).toHaveText('+140 more')
        await friday.focus()
        await page.keyboard.press('Enter')
        await expect(list).toBeVisible()
        await expect
          .poll(async () => {
            await listed(page).last().scrollIntoViewIfNeeded()
            return listed(page).count()
          })
          .toBe(240)
        await page.keyboard.press('Escape')
        await expect(list).toBeHidden()
        await expect(friday).toHaveCount(0)
        const whereFocusIs = (): Promise<string> =>
          page.evaluate((day) => {
            const focused = document.activeElement
            if (focused === null || focused === document.body) return 'the page'
            return focused.closest(`[data-date="${day}"]`) !== null ? 'the Friday' : focused.tagName
          }, FRIDAY)
        await expect.poll(whereFocusIs).toBe('the Friday')
      })

      // Sixty overlapping visits are a seed of their own: the last step, so no other reads them.
      await test.step('APP-CALENDAR-DAY-MORE-012: overlapping events are drawn inside their column, a quarter wide at least, the rest counted', async () => {
        const TUESDAY = '2026-12-08'
        const SITE_VISITS = 60
        await executeQuery(
          `INSERT INTO events (title, starts_at, ends_at) VALUES ${Array.from(
            { length: SITE_VISITS },
            (_, index) =>
              `('Site visit ${nth(index)}', '${TUESDAY}T09:00:00Z', '${TUESDAY}T10:00:00Z')`
          ).join(', ')}`
        )
        await page.goto('/week')
        const column = page.locator(
          `[data-component="event-calendar"] .fc-timegrid-col[data-date="${TUESDAY}"]`
        )
        await expect(column.locator('.fc-event').first()).toBeAttached()
        const drawn = await column.evaluate((element) => {
          const col = element.getBoundingClientRect()
          return [...element.querySelectorAll('.fc-event')].map((event) => {
            const box = event.getBoundingClientRect()
            return {
              inside: box.left >= col.left - 0.5 && box.right <= col.right + 0.5,
              readable: box.width >= col.width / 4 - 0.5,
            }
          })
        })
        expect(drawn.length, 'some visits are drawn').toBeGreaterThan(0)
        expect(
          drawn.filter((visit) => !visit.inside),
          'visits spilling out of the day'
        ).toHaveLength(0)
        expect(
          drawn.filter((visit) => !visit.readable),
          'visits narrower than a quarter'
        ).toHaveLength(0)
        const counted = await page.evaluate(
          (day) =>
            [
              ...document.querySelectorAll(
                `[data-component="event-calendar"] [data-date="${day}"] :is(a, button)`
              ),
            ]
              .map((control) => /^\+(\d+)/.exec(control.textContent?.trim() ?? '')?.[1])
              .reduce((sum, n) => sum + (n === undefined ? 0 : Number(n)), 0),
          TUESDAY
        )
        expect(drawn.length + counted).toBe(SITE_VISITS)
      })
    }
  )
})
