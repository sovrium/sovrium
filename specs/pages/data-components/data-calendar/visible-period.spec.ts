/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ExecuteQueryFn, ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext, APIResponse, Page, Response } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for what a calendar reads: every event of the period it draws.
 *
 * Source: docs/user-stories/as-developer/pages/data-components/data-calendar/visible-period.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-CALENDAR-VISIBLE-PERIOD
 * Schema: none (no key; which records are read, and when, is the engine's)
 *
 * A calendar reads every event of the period it draws, however many records its table holds and in
 * whatever order the table returns them. These criteria observe only what reaches the reader (the
 * events drawn), never how they were read: a page data block, a GET or a batched read all count.
 *
 * Seeds are written so that the first hundred records by id are NOT the events
 * of the period under test, which is what makes each criterion discriminate.
 */

const eventsApp = {
  name: 'calendar-visible-period-app',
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
      name: 'calendar',
      path: '/calendar',
      meta: { lang: 'en-US', title: 'Programme', description: 'The season of events' },
      components: [
        {
          type: 'event-calendar' as const,
          // A declared limit caps nothing on a calendar.
          dataSource: { table: 'events', limit: 500 },
          dateField: 'starts_at',
          endDateField: 'ends_at',
          labelField: 'title',
          defaultView: 'month' as const,
        },
      ],
    },
  ],
} as const

/** One event of an hour at 10:00 UTC on `day` (`YYYY-MM-DD`). */
const eventRow = (title: string, day: string): string =>
  `('${title}', '${day}T10:00:00Z', '${day}T11:00:00Z')`

/** `count` events titled `<prefix> NNN`, spread over the days `firstDay`…`lastDay` of `month` (`YYYY-MM`). */
const eventsIn = (
  prefix: string,
  count: number,
  [month, firstDay, lastDay]: readonly [string, number, number]
): readonly string[] =>
  Array.from({ length: count }, (_, index) => {
    const day = firstDay + (index % (lastDay - firstDay + 1))
    return eventRow(
      `${prefix} ${String(index + 1).padStart(3, '0')}`,
      `${month}-${String(day).padStart(2, '0')}`
    )
  })

/** One INSERT of the rows, in the order given: the order decides the ids. */
const insertEvents = (rows: readonly string[]): string =>
  `INSERT INTO events (title, starts_at, ends_at) VALUES ${rows.join(', ')}`

/** The events drawn on the calendar whose title starts with `prefix`. */
const drawn = (page: Page, prefix: string) =>
  page.locator('[data-component="event-calendar"] .fc-event').filter({ hasText: prefix })

/**
 * Every event the calendar accounts for: those drawn, plus those each day
 * counts in its "+N more" link. A day may show only its first events and
 * count the rest; it never leaves one out without counting it.
 */
const drawnOrCounted = async (page: Page): Promise<number> => {
  const calendar = page.locator('[data-component="event-calendar"]')
  const drawnCount = await calendar.locator('.fc-daygrid-day .fc-event').count()
  const moreLinks = await calendar.locator('.fc-daygrid-more-link').allTextContents()
  const counted = moreLinks.reduce((sum, text) => sum + Number(/\d+/.exec(text)?.[0] ?? 0), 0)
  return drawnCount + counted
}

/** The cell of `day` (`YYYY-MM-DD`) on the month grid. */
const dayCell = (page: Page, day: string) =>
  page.locator(`[data-component="event-calendar"] .fc-daygrid-day[data-date="${day}"]`)

/** Whether `text` names a path of the events table's records API. */
const isEventsPath = (text: string): boolean => /\/api\/tables\/(1|events)\//.test(text)

/** Whether a request reads the events table, by any door: a GET or a batched read. */
const readsEvents = (method: string, url: string, postData: string | null): boolean => {
  const { pathname } = new URL(url)
  if (method === 'GET') return isEventsPath(pathname)
  return method === 'POST' && pathname === '/api/reads' && isEventsPath(postData ?? '')
}

/** The period title of the calendar's toolbar. */
const periodTitle = (page: Page) => page.locator('[data-calendar-toolbar]').first()

/** Marks the document, so a later check can tell whether it was loaded again. */
const markDocument = (page: Page): Promise<void> =>
  page.evaluate(() => {
    ;(window as unknown as { __calendarDocument?: string }).__calendarDocument = 'first'
  })

const sameDocument = (page: Page): Promise<boolean> =>
  page.evaluate(
    () => (window as unknown as { __calendarDocument?: string }).__calendarDocument === 'first'
  )

/**
 * A season's table: a hundred events from 1 November to 10 December,
 * then twenty late ones between 21 and 25 December (ids 101 to 120).
 */
const SEASON = insertEvents([
  ...eventsIn('Autumn session', 70, ['2026-11', 2, 27]),
  ...eventsIn('Early winter session', 30, ['2026-12', 1, 10]),
  ...eventsIn('Late event', 20, ['2026-12', 21, 25]),
])

/**
 * A busy December: twelve fittings on the 15th, then 238 workshops on the
 * other days of the month (ids 13 to 250), and four November briefings.
 */
const PACKED_DECEMBER = insertEvents([
  ...eventsIn('Fitting', 12, ['2026-12', 15, 15]),
  ...Array.from({ length: 238 }, (_, index) => {
    const days = [
      ...Array.from({ length: 14 }, (_, d) => d + 1),
      ...Array.from({ length: 15 }, (_, d) => d + 16),
    ]
    const day = days[index % days.length]!
    return eventRow(
      `Workshop ${String(index + 1).padStart(3, '0')}`,
      `2026-12-${String(day).padStart(2, '0')}`
    )
  }),
  ...eventsIn('Briefing', 4, ['2026-11', 3, 6]),
])

/** A hundred and fifty workshops, all in December (ids 1 to 150). */
const BUSY_DECEMBER = insertEvents(eventsIn('Workshop', 150, ['2026-12', 1, 30]))

/**
 * Sixty December workshops first (ids 1 to 60), then seventy November
 * briefings (ids 61 to 130): the first hundred by id hold only forty briefings.
 */
const TWO_MONTHS = insertEvents([
  ...eventsIn('Workshop', 60, ['2026-12', 2, 28]),
  ...eventsIn('Briefing', 70, ['2026-11', 2, 27]),
])

/** One event of `minutes` minutes starting at `instant` (an ISO instant). */
const timedRow = (title: string, instant: string, minutes = 60): string => {
  const end = new Date(Date.parse(instant) + minutes * 60_000).toISOString()
  return `('${title}', '${instant}', '${end}')`
}

/** `NNN`, the three-digit number of a seeded title. */
const nth = (index: number): string => String(index + 1).padStart(3, '0')

/**
 * A packed December: forty rehearsals on the 15th, then 300 workshops, ten on
 * every other day of the month (ids 41 to 340). Every cell is fuller than a
 * month cell can draw, and the month holds more events than three pages of a
 * hundred.
 */
const PACKED_MONTH = insertEvents([
  ...eventsIn('Rehearsal', 40, ['2026-12', 15, 15]),
  ...Array.from({ length: 300 }, (_, index) => {
    const days = [
      ...Array.from({ length: 14 }, (_, d) => d + 1),
      ...Array.from({ length: 16 }, (_, d) => d + 16),
    ]
    const day = days[index % days.length]!
    return eventRow(`Workshop ${nth(index)}`, `2026-12-${String(day).padStart(2, '0')}`)
  }),
])

/** Every event title of the packed month, as the seed writes it. */
const PACKED_TITLE = /(?:Rehearsal|Workshop) \d{3}/g

/** What a day cell of the month grid accounts for: the events it shows, and its "+N more". */
interface DayTally {
  readonly shown: number
  readonly counted: number
}

/**
 * The events the cell of `day` shows to the reader (laid out and visible) and
 * the number its "+N more" link counts (0 without one).
 */
const tallyOf = (page: Page, day: string): Promise<DayTally> =>
  page.evaluate((date) => {
    const cell = document.querySelector(
      `[data-component="event-calendar"] .fc-daygrid-day[data-date="${date}"]`
    )
    if (cell === null) return { shown: -1, counted: 0 }
    const shown = [...cell.querySelectorAll('.fc-event')].filter((chip) =>
      chip.checkVisibility({ visibilityProperty: true })
    ).length
    const more = cell.querySelector('.fc-daygrid-more-link')?.textContent ?? ''
    return { shown, counted: Number(/\d+/.exec(more)?.[0] ?? 0) }
  }, day)

/** The most events any one day cell of the month grid shows. */
const mostShownInACell = (page: Page): Promise<number> =>
  page.evaluate(() =>
    Math.max(
      0,
      ...[...document.querySelectorAll('[data-component="event-calendar"] .fc-daygrid-day')].map(
        (cell) =>
          [...cell.querySelectorAll('.fc-event')].filter((chip) =>
            chip.checkVisibility({ visibilityProperty: true })
          ).length
      )
    )
  )

/**
 * Watches the reads of the events table, by any door (a GET of its records, a
 * batched read naming it), from now on: how many were asked, and the event
 * titles their answers carried, whatever the answer's shape.
 */
const watchEventReads = (page: Page) => {
  const asked: string[] = []
  const answers: Response[] = []
  page.on('request', (request) => {
    if (readsEvents(request.method(), request.url(), request.postData())) asked.push(request.url())
  })
  page.on('response', (response) => {
    const request = response.request()
    if (readsEvents(request.method(), request.url(), request.postData())) answers.push(response)
  })
  return {
    count: (): number => asked.length,
    /** The answers of those reads, in the order they came. */
    answers: (): readonly Response[] => [...answers],
    /**
     * The distinct titles matching `pattern` the answers carried, read once the
     * page has settled (an unreadable body fails the test, never counts as empty).
     */
    titlesReceived: async (pattern: RegExp): Promise<ReadonlySet<string>> => {
      const bodies = await Promise.all(answers.map((answer) => answer.text()))
      return new Set(bodies.flatMap((body) => body.match(pattern) ?? []))
    },
  }
}

/** The database's count of the events of each day, under `where`, days cut in `zone`. */
const countedPerDay = async (
  executeQuery: (sql: string) => Promise<{ readonly rows: readonly Record<string, unknown>[] }>,
  where: string,
  zone = 'UTC'
): Promise<Readonly<Record<string, number>>> => {
  const { rows } = await executeQuery(
    `SELECT to_char(starts_at AT TIME ZONE '${zone}', 'YYYY-MM-DD') AS day, COUNT(*) AS n
       FROM events WHERE ${where} GROUP BY 1`
  )
  return Object.fromEntries(rows.map((row) => [String(row.day), Number(row.n)]))
}

/** The events of the popover a "+N more" link opened, in the order it lists them. */
const popoverTitles = (page: Page) => page.locator('.fc-popover .fc-event')

/**
 * The crew rota: on 15 December thirty briefings a quarter of an hour apart
 * (one in three for the board), then three crew briefings later put in the
 * trash; ten crew shifts on the 8th.
 */
const CREW_ROTA = `INSERT INTO events (title, starts_at, ends_at, audience) VALUES ${[
  ...Array.from({ length: 33 }, (_, index) => {
    const audience = index < 30 && index % 3 === 2 ? 'Board' : 'Crew'
    const start = new Date(Date.parse('2026-12-15T07:00:00Z') + index * 15 * 60_000)
    const end = new Date(start.getTime() + 3_600_000)
    return `('Briefing ${nth(index)}', '${start.toISOString()}', '${end.toISOString()}', '${audience}')`
  }),
  ...Array.from({ length: 10 }, (_, index) => {
    const hour = (offset: number) => String(8 + index + offset).padStart(2, '0')
    return `('Shift ${nth(index)}', '2026-12-08T${hour(0)}:00:00Z', '2026-12-08T${hour(1)}:00:00Z', 'Crew')`
  }),
].join(', ')}`

/** The rota's three trashed briefings. */
const CREW_ROTA_TRASH = `UPDATE events SET deleted_at = CURRENT_TIMESTAMP
  WHERE title IN ('Briefing 031', 'Briefing 032', 'Briefing 033')`

/**
 * Twenty night watches at 11:00 UTC on 14 December (already the 15th on
 * Kiritimati, UTC+14) and ten dawn patrols at 09:00 UTC on the 15th.
 */
const ISLAND_WATCHES = insertEvents([
  ...Array.from({ length: 20 }, (_, index) =>
    timedRow(`Night watch ${nth(index)}`, '2026-12-14T11:00:00Z', 30)
  ),
  ...Array.from({ length: 10 }, (_, index) =>
    timedRow(`Dawn patrol ${nth(index)}`, '2026-12-15T09:00:00Z', 30)
  ),
])

/** The events of `day` the month grid accounts for: drawn, plus its "+N more". */
const accountedOn = async (page: Page, day: string): Promise<number> => {
  const tally = await tallyOf(page, day)
  return tally.shown + tally.counted
}

/** A crew calendar whose viewers read only the crew's events (a row rule). */
const crewCalendarApp = {
  name: 'calendar-crew-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'events',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'starts_at', type: 'datetime' as const },
        { id: 3, name: 'ends_at', type: 'datetime' as const },
        { id: 4, name: 'audience', type: 'single-select' as const, options: ['Crew', 'Board'] },
      ],
      permissions: {
        read: 'authenticated' as const,
        fields: [{ field: 'audience', read: 'authenticated' as const }],
      },
      rowLevelPermissions: {
        read: { when: { field: 'audience', operator: 'eq' as const, value: 'Crew' } },
      },
    },
  ],
  pages: [
    {
      name: 'rota',
      path: '/rota',
      meta: { lang: 'en-US', title: 'Rota', description: 'The crew rota' },
      access: { require: 'authenticated' as const },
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
  ],
} as const

/** A week planner: the same events table, opened on its week view. */
const weekPlannerApp = {
  ...eventsApp,
  name: 'calendar-week-planner-app',
  pages: [
    {
      name: 'week',
      path: '/week',
      meta: { lang: 'en-US', title: 'Week', description: 'The week of shifts' },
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

/** A harbour on Kiritimati (UTC+14): its events table reads its clock in the island's zone. */
const islandHarbourApp = {
  name: 'calendar-island-harbour-app',
  tables: [
    {
      id: 1,
      name: 'events',
      permissions: { read: 'all' as const },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'starts_at',
          type: 'datetime' as const,
          timeZone: 'Pacific/Kiritimati',
        },
        { id: 3, name: 'ends_at', type: 'datetime' as const, timeZone: 'Pacific/Kiritimati' },
      ],
    },
  ],
  pages: eventsApp.pages,
} as const

/** The events calendar whose day click creates an event on that day. */
const bookingCalendarApp = {
  name: 'calendar-booking-app',
  tables: [
    {
      ...eventsApp.tables[0],
      permissions: { read: 'all' as const, create: 'all' as const },
    },
  ],
  pages: [
    {
      name: 'calendar',
      path: '/calendar',
      meta: { lang: 'en-US', title: 'Bookings', description: 'The booking calendar' },
      components: [
        {
          type: 'event-calendar' as const,
          dataSource: { table: 'events' },
          dateField: 'starts_at',
          endDateField: 'ends_at',
          labelField: 'title',
          defaultView: 'month' as const,
          calendarInteraction: {
            onDateClick: { type: 'crud' as const, operation: 'create' as const, table: 'events' },
          },
        },
      ],
    },
  ],
} as const

/**
 * The fitting rota of a tailor's shop: the staff, signed in, watch the
 * calendar; customers book fittings from the shop's public form, so anyone may
 * create an event and only the staff read them.
 */
const fittingRotaApp = {
  name: 'calendar-fitting-rota-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      ...eventsApp.tables[0],
      permissions: { read: 'authenticated' as const, create: 'all' as const },
    },
  ],
  pages: bookingCalendarApp.pages,
} as const

/**
 * A night of 130 shifts on Wednesday 16 December, ten minutes apart from
 * midnight UTC (Night shift 001 first), and twenty day shifts on the other
 * days of that week: one day holding more events than any one answer carries.
 */
const PACKED_NIGHT = insertEvents([
  ...Array.from({ length: 130 }, (_, index) =>
    timedRow(
      `Night shift ${nth(index)}`,
      new Date(Date.parse('2026-12-16T00:00:00Z') + index * 10 * 60_000).toISOString(),
      30
    )
  ),
  ...Array.from({ length: 20 }, (_, index) => {
    const day = [14, 15, 17, 18, 19, 20][index % 6]!
    const hour = String(8 + (index % 8)).padStart(2, '0')
    return timedRow(`Day shift ${nth(index)}`, `2026-12-${day}T${hour}:00:00Z`, 60)
  }),
])

/** Every night-shift title, as the seed writes it. */
const NIGHT_SHIFT = /Night shift \d{3}/g

/**
 * What the week view accounts for on `day`: the events it shows in the day's
 * column and all-day cell, and the numbers of every "+N" link of that day
 * (a slot's, the all-day row's or the day's own).
 */
const weekTallyOf = (page: Page, day: string): Promise<DayTally> =>
  page.evaluate((date) => {
    const calendar = document.querySelector('[data-component="event-calendar"]')
    if (calendar === null) return { shown: -1, counted: 0 }
    const shown = [
      ...calendar.querySelectorAll(
        `.fc-timegrid-col[data-date="${date}"] .fc-event, .fc-daygrid-day[data-date="${date}"] .fc-event`
      ),
    ].filter((chip) => chip.checkVisibility({ visibilityProperty: true })).length
    const links = [
      ...calendar.querySelectorAll(
        `[data-date="${date}"] a, [data-date="${date}"] button, [data-date="${date}"] [role="button"]`
      ),
    ].filter((link) => /^\+\d+( more)?$/.test(link.textContent?.trim() ?? ''))
    const leaves = links.filter(
      (link) => !links.some((other) => other !== link && link.contains(other))
    )
    const counted = leaves.reduce(
      (sum, link) => sum + Number(/\d+/.exec(link.textContent ?? '')?.[0] ?? 0),
      0
    )
    return { shown, counted }
  }, day)

/**
 * The distinct titles matching `pattern` the open popover lists, scrolling it
 * to its end until it lists no new one: a long day may arrive in pages.
 */
const listedToTheEnd = async (page: Page, pattern: RegExp): Promise<ReadonlySet<string>> => {
  const seen = new Set<string>()
  for (let round = 0; round < 20; round += 1) {
    const before = seen.size
    const texts = await popoverTitles(page).allTextContents()
    texts.flatMap((text) => text.match(pattern) ?? []).forEach((title) => seen.add(title))
    if (round > 0 && seen.size === before) break
    await popoverTitles(page).last().scrollIntoViewIfNeeded()
    await page.waitForTimeout(250)
  }
  return seen
}

/** One record of a records-API answer, in either of its shapes. */
interface ListedRecord {
  readonly id: string | number
  readonly fields?: Readonly<Record<string, unknown>>
  readonly title?: string
}

/** The pagination block of a records-API answer. */
interface PaginationBlock {
  readonly page?: number
  readonly limit?: number
  readonly offset?: number
  readonly total?: number
  readonly totalPages?: number
  readonly hasNextPage?: boolean
  readonly hasPreviousPage?: boolean
}

/** The answer of a records list carrying a day window. */
interface DayWindowAnswer {
  readonly records: readonly ListedRecord[]
  readonly pagination?: PaginationBlock
  readonly days?: readonly { readonly day: string; readonly count: number }[]
}

/** The days of the week of 14 December, by their start and end, as a client asks them. */
const PACKED_WEEK =
  '/api/tables/events/records?dayField=starts_at,ends_at&days=2026-12-14/2026-12-21'

/** The answer of `path`, which must be 200. */
const dayWindowOf = async (page: Page, path: string): Promise<DayWindowAnswer> => {
  const answer = await page.request.get(path)
  expect(answer.status(), path).toBe(200)
  return (await answer.json()) as DayWindowAnswer
}

/** The statements one answer cost the database. */
const statementsOf = (answer: Response | APIResponse): number => {
  const queries = answer.headers()['x-sovrium-db-queries']
  expect(queries, 'X-Sovrium-Db-Queries missing: nothing is measured').toMatch(/^\d+$/)
  return Number(queries)
}

/** The same request the page made, asked again by the same reader. */
const askedAgain = (page: Page, answer: Response): Promise<APIResponse> => {
  const asked = answer.request()
  const body = asked.postData()
  return page.request.fetch(asked.url(), {
    method: asked.method(),
    ...(body === null ? {} : { data: body, headers: { 'content-type': 'application/json' } }),
  })
}

/** The title of a listed record. */
const titleOf = (record: ListedRecord): string => String(record.fields?.title ?? record.title ?? '')

/** A harbour's berth bookings, keyed by the berth and the arrival together: no `id` column. */
const berthBookingsApp = {
  name: 'calendar-berth-bookings-app',
  tables: [
    {
      id: 1,
      name: 'berth_bookings',
      permissions: { read: 'all' as const },
      fields: [
        { id: 1, name: 'berth', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'arrives_at', type: 'datetime' as const, required: true },
        { id: 3, name: 'vessel', type: 'single-line-text' as const },
      ],
      primaryKey: { type: 'composite' as const, fields: ['berth', 'arrives_at'] },
    },
  ],
} as const

/** A delivery schedule whose due day is a `date` field offering a time picker. */
const deliveryScheduleApp = {
  name: 'calendar-delivery-schedule-app',
  tables: [
    {
      id: 1,
      name: 'deliveries',
      permissions: { read: 'all' as const },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'due', type: 'date' as const, includeTime: true },
      ],
    },
  ],
} as const

/**
 * Twenty berth inspections, all from 09:00 to 10:00 UTC on 20 January 2027,
 * stored so that their creation order is the reverse of their titles' order
 * and their case alternates (Berth 020 first, then berth 019, ...): a day of
 * tied events where the title, the case and the creation order disagree.
 */
const TIED_INSPECTIONS = insertEvents(
  Array.from({ length: 20 }, (_, index) =>
    timedRow(
      `${index % 2 === 0 ? 'Berth' : 'berth'} ${String(20 - index).padStart(3, '0')} inspection`,
      '2027-01-20T09:00:00Z',
      60
    )
  )
)

/** The tied inspections in the order they were created. */
const TIED_IN_CREATION_ORDER = Array.from(
  { length: 20 },
  (_, index) =>
    `${index % 2 === 0 ? 'Berth' : 'berth'} ${String(20 - index).padStart(3, '0')} inspection`
)

/** The titles the cell of `day` shows, top to bottom. */
const cellTitles = (page: Page, day: string): Promise<readonly string[]> =>
  page.evaluate((date) => {
    const cell = document.querySelector(
      `[data-component="event-calendar"] .fc-daygrid-day[data-date="${date}"]`
    )
    return [...(cell?.querySelectorAll('.fc-event') ?? [])]
      .filter((chip) => chip.checkVisibility({ visibilityProperty: true }))
      .map((chip) => /[Bb]erth \d{3} inspection/.exec(chip.textContent ?? '')?.[0] ?? '')
  }, day)

/** The fixtures APP-CALENDAR-PERIOD-019 drives. */
interface PeerBookingFixtures {
  readonly page: Page
  readonly request: APIRequestContext
  readonly startServerWithSchema: ServerFixtures['startServerWithSchema']
  readonly executeQuery: ExecuteQueryFn
  readonly createAuthenticatedMember: (user: { email: string }) => Promise<unknown>
}

/**
 * APP-CALENDAR-PERIOD-019, shared by its @spec and the regression step: a
 * customer books a fitting on a packed day of the rota Margaux has open.
 */
async function expectPeerBookingAccountedOnClosedDay({
  page,
  request,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedMember,
}: PeerBookingFixtures): Promise<void> {
  // GIVEN: the shop's fitting rota, whose 15 December holds twenty
  // fittings, more than its cell draws, open on Margaux's screen, the
  // day's list closed
  await page.clock.setFixedTime(new Date('2026-12-10T09:00:00Z'))
  await startServerWithSchema(fittingRotaApp, { env: { SOVRIUM_DB_QUERY_HEADER: 'on' } })
  await executeQuery(insertEvents(eventsIn('Fitting', 20, ['2026-12', 15, 15])))
  await createAuthenticatedMember({ email: 'margaux@atelier.example' })
  await page.goto('/calendar')
  await expect.poll(() => accountedOn(page, '2026-12-15')).toBe(20)
  expect((await tallyOf(page, '2026-12-15')).counted).toBeGreaterThan(0)
  await markDocument(page)
  const reads = watchEventReads(page)

  // WHEN: a customer books a twenty-first fitting that day from the shop's form
  const booked = await request.post('/api/tables/events/records', {
    data: {
      fields: {
        title: 'Fitting 021',
        starts_at: '2026-12-15T14:00:00Z',
        ends_at: '2026-12-15T15:00:00Z',
      },
    },
  })
  expect(booked.status(), await booked.text()).toBe(201)

  // THEN: the day's "+N more" accounts for it, as the database counts the
  // day, with no document load
  const day = (await countedPerDay(executeQuery, 'deleted_at IS NULL'))['2026-12-15']
  expect(day).toBe(21)
  await expect.poll(() => accountedOn(page, '2026-12-15')).toBe(day)
  expect(await sameDocument(page)).toBe(true)

  // AND: the page read the events once to learn it
  expect(reads.count()).toBe(1)

  // AND: that read cost at most four statements live, and asked again with
  // nothing written, no more than live
  const [refresh] = reads.answers()
  expect(refresh, 'the read that brought the booking').toBeDefined()
  const live = statementsOf(refresh!)
  const again = await askedAgain(page, refresh!)
  expect(again.status()).toBe(200)
  expect(live).toBeLessThanOrEqual(4)
  expect(statementsOf(again)).toBeLessThanOrEqual(live)
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CALENDAR-VISIBLE-PERIOD: every event of the period on screen', () => {
  test(
    'APP-CALENDAR-PERIOD-001: a calendar over more than a hundred events shows every event of a later month when its reader moves on to it, with no document load',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a season of 120 events, the last twenty between 21 and 25 December
      await page.clock.setFixedTime(new Date('2026-11-16T09:00:00Z'))
      await startServerWithSchema(eventsApp)
      await executeQuery(SEASON)

      // WHEN: the coordinator opens the calendar on November
      await page.goto('/calendar')
      await expect(periodTitle(page)).toContainText('November 2026')
      await expect(drawn(page, 'Autumn session')).toHaveCount(70)
      await markDocument(page)

      // AND: moves on to December
      await page.getByRole('button', { name: /next/i }).click()
      await expect(periodTitle(page)).toContainText('December 2026')

      // THEN: every December event is drawn, the twenty late ones included
      await expect(drawn(page, 'Late event')).toHaveCount(20)
      await expect(drawn(page, 'Early winter session')).toHaveCount(30)
      await expect(drawn(page, 'Late event 020')).toBeVisible()

      // AND: the page was not loaded again to show them
      expect(await sameDocument(page)).toBe(true)
    }
  )

  test(
    "APP-CALENDAR-PERIOD-002: a month holding more than a hundred events shows all of them, each drawn or counted in its day's +N more, the first one in the table drawn",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: 150 workshops booked across December
      await page.clock.setFixedTime(new Date('2026-12-10T09:00:00Z'))
      await startServerWithSchema(eventsApp)
      await executeQuery(BUSY_DECEMBER)

      // WHEN: the coordinator opens the calendar on December
      await page.goto('/calendar')
      await expect(periodTitle(page)).toContainText('December 2026')

      // THEN: all 150 workshops are on it: drawn, or counted in their day's
      // "+N more" when the day is too full to draw them all
      await expect.poll(() => drawnOrCounted(page)).toBe(150)

      // AND: the first workshop the table holds is drawn
      await expect(drawn(page, 'Workshop 001')).toBeVisible()
    }
  )

  test(
    'APP-CALENDAR-PERIOD-003: moving back to an earlier month and forward again shows each month events in full, however the table orders them',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: sixty December workshops stored first, then seventy November briefings
      await page.clock.setFixedTime(new Date('2026-12-10T09:00:00Z'))
      await startServerWithSchema(eventsApp)
      await executeQuery(TWO_MONTHS)

      // WHEN: the coordinator opens the calendar on December
      await page.goto('/calendar')
      await expect(periodTitle(page)).toContainText('December 2026')
      await expect(drawn(page, 'Workshop')).toHaveCount(60)
      await markDocument(page)

      // AND: steps back to November
      await page.getByRole('button', { name: /previous/i }).click()
      await expect(periodTitle(page)).toContainText('November 2026')

      // THEN: all seventy briefings are drawn, the last one stored included
      await expect(drawn(page, 'Briefing')).toHaveCount(70)
      await expect(drawn(page, 'Briefing 070')).toBeVisible()

      // WHEN: the coordinator returns to December
      await page.getByRole('button', { name: /next/i }).click()
      await expect(periodTitle(page)).toContainText('December 2026')

      // THEN: the sixty workshops are drawn again, on the same page
      await expect(drawn(page, 'Workshop')).toHaveCount(60)
      expect(await sameDocument(page)).toBe(true)
    }
  )

  test(
    'APP-CALENDAR-PERIOD-004: moving to a month of 250 events reads the events once, and a day too full to draw shows +N more with the true count of the rest',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a packed December of 250 events, twelve fittings on the 15th,
      // and a calendar open on November
      await page.clock.setFixedTime(new Date('2026-11-16T09:00:00Z'))
      await startServerWithSchema(eventsApp)
      await executeQuery(PACKED_DECEMBER)
      await page.goto('/calendar')
      await expect(periodTitle(page)).toContainText('November 2026')
      await expect(drawn(page, 'Briefing')).toHaveCount(4)
      await markDocument(page)
      const reads: string[] = []
      page.on('request', (request) => {
        if (readsEvents(request.method(), request.url(), request.postData())) {
          reads.push(request.url())
        }
      })

      // WHEN: the coordinator moves on to December
      await page.getByRole('button', { name: /next/i }).click()
      await expect(periodTitle(page)).toContainText('December 2026')

      // THEN: every one of the 250 events is drawn or counted
      await expect.poll(() => drawnOrCounted(page)).toBe(250)

      // AND: the 15th shows its first fittings and counts the rest in
      // "+N more", whose N is exactly what it did not draw
      const fifteenth = dayCell(page, '2026-12-15')
      const more = fifteenth.locator('.fc-daygrid-more-link')
      await expect(more).toHaveText(/^\+\d+ more$/)
      const shown = await fifteenth.locator('.fc-event').count()
      const counted = Number(/\d+/.exec((await more.textContent()) ?? '')?.[0])
      expect(shown).toBeGreaterThan(0)
      expect(shown + counted).toBe(12)

      // AND: opening it lists all twelve fittings of the day
      await more.click()
      await expect(
        page.locator('.fc-popover .fc-event').filter({ hasText: 'Fitting' })
      ).toHaveCount(12)

      // AND: the month was read in one request, on the same page
      expect(reads, `the move to December read the events ${reads.length} times`).toHaveLength(1)
      expect(await sameDocument(page)).toBe(true)
    }
  )

  test(
    "APP-CALENDAR-PERIOD-005: opening a month of 340 events reads them in one request on both engines, receiving no more events than the grid draws, each day's events drawn or counted",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      for (const engine of ['postgres', 'sqlite'] as const) {
        // GIVEN: a packed December of 340 events, forty rehearsals on the
        // 15th and ten workshops on every other day, on this engine
        await page.clock.setFixedTime(new Date('2026-12-10T09:00:00Z'))
        await startServerWithSchema(
          eventsApp,
          // SQLite boots in its own process: an in-process worker stays on its first engine.
          engine === 'sqlite'
            ? { databaseEngine: 'sqlite', mode: 'spawn' }
            : { freshDatabase: true }
        )
        await executeQuery(PACKED_MONTH)
        const reads = watchEventReads(page)

        // WHEN: the coordinator opens the calendar on December
        await page.goto('/calendar')
        await expect(periodTitle(page)).toContainText('December 2026')

        // THEN: every one of the 340 events is drawn or counted in its day's +N more
        await expect.poll(() => drawnOrCounted(page)).toBe(340)
        expect(await drawnOrCounted(page)).toBe(340)

        // AND: the month was read in one request, whatever the number of events
        expect(
          reads.count(),
          `${engine}: opening December read the events ${reads.count()} times`
        ).toBe(1)

        // AND: the answer carried no event the grid does not draw: at most as
        // many as the fullest cell shows, for each of the 42 days on screen,
        // fewer than the month holds
        const received = (await reads.titlesReceived(PACKED_TITLE)).size
        expect(received, `${engine}: events received`).toBeLessThanOrEqual(
          42 * (await mostShownInACell(page))
        )
        expect(received, `${engine}: events received`).toBeLessThan(340)

        // AND: the 15th shows its first rehearsals and counts the rest
        const fifteenth = await tallyOf(page, '2026-12-15')
        expect(fifteenth.shown).toBeGreaterThan(0)
        expect(fifteenth.shown + fifteenth.counted).toBe(40)
      }
    }
  )

  test(
    "APP-CALENDAR-PERIOD-006: each day's events drawn or counted equal the database's count of the events of that day the reader may read, another audience's and trashed ones never counted",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedViewer }) => {
      // GIVEN: a crew rota whose viewers read only the crew's events: on the
      // 15th, thirty briefings (one in three for the board) and three crew
      // briefings in the trash; ten crew shifts on the 8th
      await page.clock.setFixedTime(new Date('2026-12-10T09:00:00Z'))
      await startServerWithSchema(crewCalendarApp)
      await executeQuery(CREW_ROTA)
      await executeQuery(CREW_ROTA_TRASH)

      // WHEN: a viewer opens the rota on December
      await createAuthenticatedViewer({ email: 'deckhand@harbour.example' })
      await page.goto('/rota')
      await expect(periodTitle(page)).toContainText('December 2026')

      // THEN: each day accounts for exactly the database's count of the crew's
      // live events of that day: twenty on the 15th, ten on the 8th
      const truth = await countedPerDay(executeQuery, "audience = 'Crew' AND deleted_at IS NULL")
      expect(truth).toEqual({ '2026-12-08': 10, '2026-12-15': 20 })
      for (const [day, count] of Object.entries(truth)) {
        await expect
          .poll(
            async () => {
              const tally = await tallyOf(page, day)
              return tally.shown + tally.counted
            },
            { message: `events of ${day} drawn or counted` }
          )
          .toBe(count)
      }
      const fifteenth = await tallyOf(page, '2026-12-15')
      expect(fifteenth.shown + fifteenth.counted).toBe(20)

      // AND: no board briefing and no trashed briefing is drawn anywhere
      await expect(drawn(page, 'Briefing 003')).toHaveCount(0)
      await expect(drawn(page, 'Briefing 031')).toHaveCount(0)
      await expect(drawn(page, 'Briefing 001')).toHaveCount(1)
    }
  )

  test(
    "APP-CALENDAR-PERIOD-007: opening a day's +N more reads that day alone, in at most one request, and lists every event of the day in start order",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a packed December whose 15th holds 25 fittings stored in the
      // reverse of their start times (Fitting 001 starts last, at 12:00)
      await page.clock.setFixedTime(new Date('2026-12-10T09:00:00Z'))
      await startServerWithSchema(eventsApp)
      await executeQuery(
        insertEvents([
          ...Array.from({ length: 25 }, (_, index) =>
            timedRow(
              `Fitting ${nth(index)}`,
              new Date(Date.parse('2026-12-15T12:00:00Z') - index * 10 * 60_000).toISOString(),
              30
            )
          ),
          ...eventsIn('Workshop', 120, ['2026-12', 1, 14]),
        ])
      )
      await page.goto('/calendar')
      await expect(periodTitle(page)).toContainText('December 2026')
      const more = dayCell(page, '2026-12-15').locator('.fc-daygrid-more-link')
      await expect(more).toHaveText(/^\+\d+ more$/)
      const reads = watchEventReads(page)

      // WHEN: the coordinator opens the 15th's +N more
      await more.click()

      // THEN: the popover lists all 25 fittings, earliest first
      await expect(popoverTitles(page)).toHaveCount(25)
      const expected = Array.from({ length: 25 }, (_, index) => `Fitting ${nth(24 - index)}`)
      await expect(popoverTitles(page)).toContainText(expected)

      // AND: it read at most one request, carrying the 15th's events and no
      // other day's
      expect(reads.count(), 'requests to open the day').toBeLessThanOrEqual(1)
      expect([...(await reads.titlesReceived(/Workshop \d{3}/g))]).toEqual([])
    }
  )

  test(
    "APP-CALENDAR-PERIOD-008: an event spanning three packed days is counted on each day it covers and listed when that day's +N more is opened",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a harbour conference from the 14th to the 16th of December, and
      // twelve inspections on each of those three days
      await page.clock.setFixedTime(new Date('2026-12-10T09:00:00Z'))
      await startServerWithSchema(eventsApp)
      await executeQuery(
        insertEvents([
          `('Harbour conference', '2026-12-14T09:00:00Z', '2026-12-16T17:00:00Z')`,
          ...eventsIn('Inspection', 36, ['2026-12', 14, 16]),
        ])
      )

      // WHEN: the coordinator opens December
      await page.goto('/calendar')
      await expect(periodTitle(page)).toContainText('December 2026')

      // THEN: on each covered day, opening +N more lists the conference with
      // the day's twelve inspections: the database's thirteen events covering it
      for (const day of ['2026-12-14', '2026-12-15', '2026-12-16']) {
        const { rows } = await executeQuery(
          `SELECT COUNT(*) AS n FROM events
            WHERE to_char(starts_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') <= '${day}'
              AND to_char(ends_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') >= '${day}'`
        )
        expect(Number(rows[0]?.n)).toBe(13)
        const more = dayCell(page, day).locator('.fc-daygrid-more-link')
        await expect(more, `the +N more of ${day}`).toHaveText(/^\+\d+ more$/)
        await more.click()
        await expect(popoverTitles(page)).toHaveCount(13)
        await expect(popoverTitles(page).filter({ hasText: 'Harbour conference' })).toHaveCount(1)
        await page.keyboard.press('Escape')
        await expect(page.locator('.fc-popover')).toHaveCount(0)
      }
    }
  )

  test(
    'APP-CALENDAR-PERIOD-009: opening a week of 150 timed shifts reads it in one request and draws every shift in its slot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: 150 shifts across the week of 14 December, a hundred more
      // events later in the month, and a planner opening on its week view
      await page.clock.setFixedTime(new Date('2026-12-16T09:00:00Z'))
      await startServerWithSchema(weekPlannerApp)
      await executeQuery(
        insertEvents([
          ...Array.from({ length: 150 }, (_, index) => {
            const day = 14 + (index % 7)
            const hour = 7 + (Math.floor(index / 7) % 13)
            return timedRow(
              `Shift ${nth(index)}`,
              `2026-12-${day}T${String(hour).padStart(2, '0')}:00:00Z`,
              45
            )
          }),
          ...eventsIn('Workshop', 100, ['2026-12', 22, 31]),
        ])
      )
      const reads = watchEventReads(page)

      // WHEN: the coordinator opens the week planner
      await page.goto('/week')

      // THEN: every one of the 150 shifts is drawn in its slot
      await expect(drawn(page, 'Shift')).toHaveCount(150)

      // AND: the week was read in one request
      expect(reads.count(), `opening the week read the events ${reads.count()} times`).toBe(1)
    }
  )

  test.describe('in a browser whose clock is in Los Angeles', () => {
    test.use({ timezoneId: 'America/Los_Angeles' })

    test(
      "APP-CALENDAR-PERIOD-010: a day is cut in the zone the date field reads in, never the browser's, and its events drawn or counted equal the database's count of that zone's day",
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema, executeQuery }) => {
        // GIVEN: a harbour on Kiritimati (UTC+14): twenty night watches at
        // 11:00 UTC on 14 December, already the 15th on the island, and ten
        // dawn patrols at 09:00 UTC on the 15th, still the 15th on the island
        await page.clock.setFixedTime(new Date('2026-12-10T09:00:00Z'))
        await startServerWithSchema(islandHarbourApp)
        await executeQuery(ISLAND_WATCHES)

        // WHEN: the harbour master opens December from Los Angeles
        await page.goto('/calendar')
        await expect(periodTitle(page)).toContainText('December 2026')

        // THEN: the island's 15th accounts for all thirty, the database's count
        // of that day cut on Kiritimati, and the 14th for none
        const truth = await countedPerDay(executeQuery, 'deleted_at IS NULL', 'Pacific/Kiritimati')
        expect(truth).toEqual({ '2026-12-15': 30 })
        await expect
          .poll(async () => {
            const tally = await tallyOf(page, '2026-12-15')
            return tally.shown + tally.counted
          })
          .toBe(30)
        const fourteenth = await tallyOf(page, '2026-12-14')
        expect(fourteenth.shown + fourteenth.counted).toBe(0)
      }
    )
  })

  test(
    "APP-CALENDAR-PERIOD-011: an event the reader creates on a packed day is drawn or counted in that day at once, the day matching the database's count, with no document load",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a booking calendar whose 15 December holds twenty fittings
      await page.clock.setFixedTime(new Date('2026-12-10T09:00:00Z'))
      await startServerWithSchema(bookingCalendarApp)
      await executeQuery(insertEvents(eventsIn('Fitting', 20, ['2026-12', 15, 15])))
      await page.goto('/calendar')
      await expect(periodTitle(page)).toContainText('December 2026')
      await expect
        .poll(async () => {
          const tally = await tallyOf(page, '2026-12-15')
          return tally.shown + tally.counted
        })
        .toBe(20)
      await markDocument(page)

      // WHEN: the coordinator clicks the 15th and books a tailor's visit
      await dayCell(page, '2026-12-15').locator('.fc-daygrid-day-top').click()
      await page.getByLabel('Title').fill("Tailor's visit")
      await page.getByRole('button', { name: 'Create' }).click()

      // THEN: the 15th accounts for 21 events, the database's count of that day
      await expect
        .poll(async () => {
          const tally = await tallyOf(page, '2026-12-15')
          return tally.shown + tally.counted
        })
        .toBe(21)
      const { rows } = await executeQuery(
        `SELECT COUNT(*) AS n FROM events
          WHERE to_char(starts_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') = '2026-12-15'
            AND deleted_at IS NULL`
      )
      expect(Number(rows[0]?.n)).toBe(21)

      // AND: no document was loaded to show it
      expect(await sameDocument(page)).toBe(true)
    }
  )

  test(
    'APP-CALENDAR-PERIOD-012: a week whose one day holds more events than one answer carries receives fewer of them than the day holds, draws or counts every one, and its +N more lists the rest',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a week planner whose Wednesday 16 December holds 130 night
      // shifts, the other days twenty day shifts between them
      await page.clock.setFixedTime(new Date('2026-12-16T09:00:00Z'))
      await startServerWithSchema(weekPlannerApp)
      await executeQuery(PACKED_NIGHT)
      const reads = watchEventReads(page)

      // WHEN: the coordinator opens the week
      await page.goto('/week')
      await expect(drawn(page, 'Day shift')).toHaveCount(20)

      // THEN: the week was read in one request whose answer carried fewer of
      // the 16th's night shifts than the night holds: the answer is bounded by
      // the days on screen, never by the busiest day
      expect(reads.count(), 'requests to open the week').toBe(1)
      const received = (await reads.titlesReceived(NIGHT_SHIFT)).size
      expect(received, 'night shifts received').toBeGreaterThan(0)
      expect(received, 'night shifts received').toBeLessThan(130)

      // AND: every night shift is drawn in its slot or counted in a "+N" of
      // the 16th: the database's 130
      const { rows } = await executeQuery(
        `SELECT COUNT(*) AS n FROM events
          WHERE to_char(starts_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') = '2026-12-16'`
      )
      expect(Number(rows[0]?.n)).toBe(130)
      await expect
        .poll(async () => {
          const tally = await weekTallyOf(page, '2026-12-16')
          return tally.shown + tally.counted
        })
        .toBe(130)

      // AND: the 16th's "+N more" opens a list that reaches every night shift
      await page
        .locator('[data-component="event-calendar"] [data-date="2026-12-16"]')
        .getByText(/^\+\d+ more$/)
        .first()
        .click()
      expect((await listedToTheEnd(page, NIGHT_SHIFT)).size).toBe(130)
    }
  )

  test(
    "APP-CALENDAR-PERIOD-013: the records API answers a period's days with at most a bounded number of records per day whether or not the caller names one, each day's true count, and a day's records in pages that together list it once, in day order",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the week of 14 December, whose 16th holds 130 night shifts
      await startServerWithSchema(eventsApp)
      await executeQuery(PACKED_NIGHT)
      const week =
        '/api/tables/events/records?dayField=starts_at,ends_at&days=2026-12-14/2026-12-21'

      // WHEN: a client asks for the week's days without naming a number per day
      const weekAnswer = await page.request.get(week)

      // THEN: it is answered, with fewer of the 16th's records than the day
      // holds, the 16th's true count, and the week's true total
      expect(weekAnswer.status()).toBe(200)
      const weekBody = (await weekAnswer.json()) as DayWindowAnswer
      const nightShifts = weekBody.records.filter((record) =>
        titleOf(record).startsWith('Night shift')
      )
      expect(nightShifts.length).toBeGreaterThan(0)
      expect(nightShifts.length).toBeLessThan(130)
      expect(weekBody.days?.find((figure) => figure.day === '2026-12-16')?.count).toBe(130)
      expect(weekBody.pagination?.total).toBe(150)

      // WHEN: it asks for the 16th alone, page after page from where the
      // last answer stopped
      const pages: ListedRecord[][] = []
      for (let offset = 0; pages.length < 10;) {
        const answer = await page.request.get(`${week}&day=2026-12-16&offset=${offset}`)
        expect(answer.status(), `the page from ${offset}`).toBe(200)
        const body = (await answer.json()) as DayWindowAnswer
        expect(body.days?.find((figure) => figure.day === '2026-12-16')?.count).toBe(130)
        if (body.records.length === 0) break
        pages.push([...body.records])
        offset += body.records.length
        if (offset >= 130) break
      }

      // THEN: no page carries the whole night, and the pages together list
      // every night shift once, earliest start first
      expect(pages.length).toBeGreaterThan(1)
      pages.forEach((records) => expect(records.length).toBeLessThan(130))
      const listed = pages.flat()
      expect(new Set(listed.map((record) => record.id)).size).toBe(130)
      expect(listed.map(titleOf)).toEqual(
        Array.from({ length: 130 }, (_, index) => `Night shift ${nth(index)}`)
      )
    }
  )

  test(
    'APP-CALENDAR-PERIOD-014: a day of more tied events than its cell draws shows the first ones by start, the longer first, then the order they were created in, and lists them in that order, on both engines',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      for (const engine of ['postgres', 'sqlite'] as const) {
        // GIVEN: twenty berth inspections tied at 09:00 to 10:00 on 20
        // January 2027, created in the reverse of their titles' order, on
        // this engine
        await page.clock.setFixedTime(new Date('2027-01-15T09:00:00Z'))
        await startServerWithSchema(
          eventsApp,
          // SQLite boots in its own process: an in-process worker stays on its first engine.
          engine === 'sqlite'
            ? { databaseEngine: 'sqlite', mode: 'spawn' }
            : { freshDatabase: true }
        )
        await executeQuery(TIED_INSPECTIONS)

        // WHEN: the harbour master opens January
        await page.goto('/calendar')
        await expect(periodTitle(page)).toContainText('January 2027')
        await expect
          .poll(() => accountedOn(page, '2027-01-20'), { message: `${engine}: the 20th` })
          .toBe(20)

        // THEN: the 20th shows the first inspections in the order they were
        // created, whatever their titles or case
        const shown = await cellTitles(page, '2027-01-20')
        expect(shown.length, `${engine}: inspections shown`).toBeGreaterThan(0)
        expect(shown.length, `${engine}: inspections shown`).toBeLessThan(20)
        expect(shown, engine).toEqual(TIED_IN_CREATION_ORDER.slice(0, shown.length))

        // AND: its "+N more" lists all twenty in that same order
        await dayCell(page, '2027-01-20').locator('.fc-daygrid-more-link').click()
        await expect(popoverTitles(page)).toHaveCount(20)
        await expect(popoverTitles(page)).toContainText(TIED_IN_CREATION_ORDER)
        await page.keyboard.press('Escape')
      }
    }
  )

  test(
    'APP-CALENDAR-PERIOD-015: asking the days of a table whose records carry no id is refused as a malformed request naming the missing id',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: berth bookings keyed by the berth and the arrival together
      await startServerWithSchema(berthBookingsApp)
      await executeQuery(
        `INSERT INTO berth_bookings (berth, arrives_at, vessel) VALUES
           ('North 4', '2026-12-15T06:00:00Z', 'Morning Star'),
           ('South 1', '2026-12-15T09:30:00Z', 'Harbour Lark')`
      )

      // WHEN: a client asks for the week's days of arrivals
      const answer = await page.request.get(
        '/api/tables/berth_bookings/records?dayField=arrives_at&days=2026-12-14/2026-12-21'
      )

      // THEN: it is told why the request cannot be answered (its records
      // carry no id), never a failed statement passed off as an unknown field
      expect(answer.status()).toBe(400)
      const body = (await answer.json()) as { readonly code?: string; readonly message?: string }
      expect(body.code).toBe('VALIDATION_ERROR')
      expect(body.message).toMatch(/\bid\b/i)
    }
  )

  test(
    'APP-CALENDAR-PERIOD-016: a date field offering a time picker places each record on the day it stores, whatever the zone of the instance',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an instance in Los Angeles whose crane delivery is due on 15
      // December, a date field offering a time picker
      await startServerWithSchema(deliveryScheduleApp, {
        mode: 'spawn',
        env: { SOVRIUM_TIMEZONE: 'America/Los_Angeles' },
      })
      await executeQuery(
        `INSERT INTO deliveries (title, due) VALUES ('Crane delivery', '2026-12-15')`
      )

      // WHEN: a client asks for the days around it
      const answer = await page.request.get(
        '/api/tables/deliveries/records?dayField=due&days=2026-12-13/2026-12-18'
      )

      // THEN: the delivery is counted on the 15th, its stored day, and on no other
      expect(answer.status()).toBe(200)
      const body = (await answer.json()) as DayWindowAnswer
      expect(body.days?.map(({ day, count }) => ({ day, count }))).toEqual([
        { day: '2026-12-15', count: 1 },
      ])
    }
  )

  test(
    "APP-CALENDAR-PERIOD-017: the pagination block of a day window describes that answer: a period answer is one page as wide as the most records it answers for a day, never echoing an offset it does not read, and a day's pages count that day and lead from one to the next until every record is listed once",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the week of 14 December, 150 shifts, 130 of them on the night of the 16th
      await startServerWithSchema(eventsApp)
      await executeQuery(PACKED_NIGHT)

      // WHEN: a client asks for the week's days, five records a day
      const five = await dayWindowOf(page, `${PACKED_WEEK}&dayLimit=5`)

      // THEN: the answer is the whole week on one page, five records a day wide,
      // its total every shift of the week
      expect(five.pagination).toEqual({
        page: 1,
        limit: 5,
        offset: 0,
        total: 150,
        totalPages: 1,
        hasNextPage: false,
        hasPreviousPage: false,
      })

      // WHEN: it asks without a number per day, then names an offset the period does not read
      const plain = await dayWindowOf(page, PACKED_WEEK)
      const shifted = await dayWindowOf(page, `${PACKED_WEEK}&offset=40`)

      // THEN: the page is as wide as the most records one day answers: the
      // 16th, fuller than that, answers exactly that many
      const nightsAnswered = plain.records.filter((record) =>
        titleOf(record).startsWith('Night shift')
      ).length
      expect(nightsAnswered).toBeLessThan(130)
      expect(plain.pagination).toEqual({
        page: 1,
        limit: nightsAnswered,
        offset: 0,
        total: 150,
        totalPages: 1,
        hasNextPage: false,
        hasPreviousPage: false,
      })
      // AND: the offset is not read: the same records, and the block says so
      expect(shifted.records.map((record) => record.id)).toEqual(
        plain.records.map((record) => record.id)
      )
      expect(shifted.pagination).toEqual(plain.pagination)

      // WHEN: it asks the 16th alone, fifty records from the fiftieth
      const second = await dayWindowOf(page, `${PACKED_WEEK}&day=2026-12-16&limit=50&offset=50`)

      // THEN: the block counts the day: its second page of three, one before and one after
      expect(second.records).toHaveLength(50)
      expect(second.pagination).toEqual({
        page: 2,
        limit: 50,
        offset: 50,
        total: 130,
        totalPages: 3,
        hasNextPage: true,
        hasPreviousPage: true,
      })

      // WHEN: it follows the block from the 16th's first page until it says there is no next
      const listed: ListedRecord[] = []
      for (let offset = 0, pages = 0; pages < 10; pages += 1) {
        const answer = await dayWindowOf(
          page,
          `${PACKED_WEEK}&day=2026-12-16&limit=50&offset=${offset}`
        )
        listed.push(...answer.records)
        if (answer.pagination?.hasNextPage !== true) break
        offset += answer.pagination.limit ?? 0
      }

      // THEN: the pages list every night shift once, in the day's order
      expect(listed.map(titleOf)).toEqual(
        Array.from({ length: 130 }, (_, index) => `Night shift ${nth(index)}`)
      )
    }
  )

  test(
    "APP-CALENDAR-PERIOD-018: a page of one day's records counts that day alone, truly, while the period's answer counts every day of the period",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the week of 14 December, a shift on each of its days but the
      // 21st, 130 of them on the night of the 16th
      await startServerWithSchema(eventsApp)
      await executeQuery(PACKED_NIGHT)
      const counted = await countedPerDay(executeQuery, 'deleted_at IS NULL')

      // WHEN: a client asks for the week's days, then for the 16th alone, twice
      const week = await dayWindowOf(page, PACKED_WEEK)
      const first = await dayWindowOf(page, `${PACKED_WEEK}&day=2026-12-16`)
      const next = await dayWindowOf(
        page,
        `${PACKED_WEEK}&day=2026-12-16&offset=${first.records.length}`
      )

      // THEN: the week's answer counts each day holding a shift, as the database does
      expect(
        [...(week.days ?? [])]
          .map(({ day, count }) => ({ day, count }))
          .sort((a, b) => a.day.localeCompare(b.day))
      ).toEqual(
        Object.keys(counted)
          .sort()
          .map((day) => ({ day, count: counted[day] }))
      )
      // AND: each page of the 16th counts the 16th alone, its true count
      expect(counted['2026-12-16']).toBe(130)
      for (const answer of [first, next]) {
        expect(answer.records.length).toBeGreaterThan(0)
        expect(answer.days?.map(({ day, count }) => ({ day, count }))).toEqual([
          { day: '2026-12-16', count: 130 },
        ])
      }
    }
  )

  test(
    'APP-CALENDAR-PERIOD-019: another person booking an event on a packed day whose list is closed is accounted for in that day at once on a signed-in reader’s calendar, as the database counts the day, by one read and no document load; that read costs at most a few statements, and asked again no more',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: Margaux's fitting rota open on a packed 15 December, its list closed
      // WHEN: a customer books one more fitting that day from the shop's form
      // THEN: the day accounts for it at once, as the database counts it, by one
      // read of at most 4 statements live and no more asked again
      await expectPeerBookingAccountedOnClosedDay({
        page,
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
      })
    }
  )

  test(
    'APP-CALENDAR-PERIOD-REGRESSION: a coordinator plans a season of events and finds every one of them, month after month',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedViewer,
      createAuthenticatedMember,
    }) => {
      await page.clock.setFixedTime(new Date('2026-11-16T09:00:00Z'))
      await startServerWithSchema(eventsApp)
      await executeQuery(SEASON)

      await test.step('APP-CALENDAR-PERIOD-001: moving on to December shows its late events in place', async () => {
        await page.goto('/calendar')
        await expect(drawn(page, 'Autumn session')).toHaveCount(70)
        await markDocument(page)
        await page.getByRole('button', { name: /next/i }).click()
        await expect(periodTitle(page)).toContainText('December 2026')
        await expect(drawn(page, 'Late event')).toHaveCount(20)
        expect(await sameDocument(page)).toBe(true)
      })

      // A busier table is another seed: a fresh database, the same app.
      await test.step('APP-CALENDAR-PERIOD-002: a month of 150 workshops shows all of them', async () => {
        await startServerWithSchema(eventsApp, { freshDatabase: true })
        await executeQuery(BUSY_DECEMBER)
        await page.clock.setFixedTime(new Date('2026-12-10T09:00:00Z'))
        await page.goto('/calendar')
        await expect.poll(() => drawnOrCounted(page)).toBe(150)
        await expect(drawn(page, 'Workshop 001')).toBeVisible()
      })

      await test.step('APP-CALENDAR-PERIOD-003: back to November and forward again, each month in full', async () => {
        await startServerWithSchema(eventsApp, { freshDatabase: true })
        await executeQuery(TWO_MONTHS)
        await page.goto('/calendar')
        await expect(drawn(page, 'Workshop')).toHaveCount(60)
        await page.getByRole('button', { name: /previous/i }).click()
        await expect(drawn(page, 'Briefing')).toHaveCount(70)
        await page.getByRole('button', { name: /next/i }).click()
        await expect(drawn(page, 'Workshop')).toHaveCount(60)
      })

      await test.step('APP-CALENDAR-PERIOD-004: a move to a packed month is one read, its +N more counting the rest', async () => {
        await startServerWithSchema(eventsApp, { freshDatabase: true })
        await executeQuery(PACKED_DECEMBER)
        await page.clock.setFixedTime(new Date('2026-11-16T09:00:00Z'))
        await page.goto('/calendar')
        await expect(drawn(page, 'Briefing')).toHaveCount(4)
        const reads = watchEventReads(page)
        await page.getByRole('button', { name: /next/i }).click()
        await expect(periodTitle(page)).toContainText('December 2026')
        await expect.poll(() => drawnOrCounted(page)).toBe(250)
        await expect.poll(() => accountedOn(page, '2026-12-15')).toBe(12)
        await dayCell(page, '2026-12-15').locator('.fc-daygrid-more-link').click()
        await expect(popoverTitles(page).filter({ hasText: 'Fitting' })).toHaveCount(12)
        expect(reads.count()).toBe(1)
      })

      await test.step("APP-CALENDAR-PERIOD-007: a day's +N more reads that day alone and lists it in start order", async () => {
        await startServerWithSchema(eventsApp, { freshDatabase: true })
        await executeQuery(
          insertEvents([
            ...Array.from({ length: 25 }, (_, index) =>
              timedRow(
                `Fitting ${nth(index)}`,
                new Date(Date.parse('2026-12-15T12:00:00Z') - index * 10 * 60_000).toISOString(),
                30
              )
            ),
            ...eventsIn('Workshop', 120, ['2026-12', 1, 14]),
          ])
        )
        await page.clock.setFixedTime(new Date('2026-12-10T09:00:00Z'))
        await page.goto('/calendar')
        const more = dayCell(page, '2026-12-15').locator('.fc-daygrid-more-link')
        await expect(more).toHaveText(/^\+\d+ more$/)
        const reads = watchEventReads(page)
        await more.click()
        await expect(popoverTitles(page)).toHaveCount(25)
        await expect(popoverTitles(page).first()).toContainText('Fitting 025')
        expect(reads.count()).toBeLessThanOrEqual(1)
        expect([...(await reads.titlesReceived(/Workshop \d{3}/g))]).toEqual([])
      })

      await test.step('APP-CALENDAR-PERIOD-008: an event spanning three packed days is counted and listed on each', async () => {
        await startServerWithSchema(eventsApp, { freshDatabase: true })
        await executeQuery(
          insertEvents([
            `('Harbour conference', '2026-12-14T09:00:00Z', '2026-12-16T17:00:00Z')`,
            ...eventsIn('Inspection', 36, ['2026-12', 14, 16]),
          ])
        )
        await page.goto('/calendar')
        for (const day of ['2026-12-14', '2026-12-15', '2026-12-16']) {
          await dayCell(page, day).locator('.fc-daygrid-more-link').click()
          await expect(popoverTitles(page)).toHaveCount(13)
          await expect(popoverTitles(page).filter({ hasText: 'Harbour conference' })).toHaveCount(1)
          await page.keyboard.press('Escape')
          await expect(page.locator('.fc-popover')).toHaveCount(0)
        }
      })

      // SQLite boots in its own process: an in-process worker stays on its first engine.
      // Each engine's boot holds the packed December and the tied January together.
      for (const engine of ['postgres', 'sqlite'] as const) {
        await startServerWithSchema(
          eventsApp,
          engine === 'sqlite'
            ? { databaseEngine: 'sqlite', mode: 'spawn' }
            : { freshDatabase: true }
        )
        await executeQuery(PACKED_MONTH)
        await executeQuery(TIED_INSPECTIONS)

        await test.step('APP-CALENDAR-PERIOD-005: a month of 340 events is one read on both engines, no more than the grid draws', async () => {
          await page.clock.setFixedTime(new Date('2026-12-10T09:00:00Z'))
          const reads = watchEventReads(page)
          await page.goto('/calendar')
          await expect.poll(() => drawnOrCounted(page)).toBe(340)
          expect(reads.count(), engine).toBe(1)
          const received = (await reads.titlesReceived(PACKED_TITLE)).size
          expect(received, engine).toBeLessThanOrEqual(42 * (await mostShownInACell(page)))
          expect(received, engine).toBeLessThan(340)
          expect(await accountedOn(page, '2026-12-15')).toBe(40)
        })

        await test.step('APP-CALENDAR-PERIOD-014: a day of tied events shows and lists them by start, length, then creation, on both engines', async () => {
          await page.clock.setFixedTime(new Date('2027-01-15T09:00:00Z'))
          await page.goto('/calendar')
          await expect(periodTitle(page)).toContainText('January 2027')
          await expect
            .poll(() => accountedOn(page, '2027-01-20'), { message: `${engine}: the 20th` })
            .toBe(20)
          const shown = await cellTitles(page, '2027-01-20')
          expect(shown.length, `${engine}: inspections shown`).toBeGreaterThan(0)
          expect(shown.length, `${engine}: inspections shown`).toBeLessThan(20)
          expect(shown, engine).toEqual(TIED_IN_CREATION_ORDER.slice(0, shown.length))
          await dayCell(page, '2027-01-20').locator('.fc-daygrid-more-link').click()
          await expect(popoverTitles(page)).toHaveCount(20)
          await expect(popoverTitles(page)).toContainText(TIED_IN_CREATION_ORDER)
          await page.keyboard.press('Escape')
        })
      }

      // A week whose one night holds more shifts than one answer carries: a seed of its own,
      // since every title of it is a "shift" the week of -009 would count too.
      await test.step('APP-CALENDAR-PERIOD-012: a week whose packed night holds more than one answer carries draws or counts every shift, its +N more listing the rest', async () => {
        await page.clock.setFixedTime(new Date('2026-12-16T09:00:00Z'))
        await startServerWithSchema(weekPlannerApp, { freshDatabase: true })
        await executeQuery(PACKED_NIGHT)
        const reads = watchEventReads(page)
        await page.goto('/week')
        await expect(drawn(page, 'Day shift')).toHaveCount(20)
        expect(reads.count(), 'requests to open the week').toBe(1)
        const received = (await reads.titlesReceived(NIGHT_SHIFT)).size
        expect(received, 'night shifts received').toBeGreaterThan(0)
        expect(received, 'night shifts received').toBeLessThan(130)
        const { rows } = await executeQuery(
          `SELECT COUNT(*) AS n FROM events
            WHERE to_char(starts_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') = '2026-12-16'`
        )
        expect(Number(rows[0]?.n)).toBe(130)
        await expect
          .poll(async () => {
            const tally = await weekTallyOf(page, '2026-12-16')
            return tally.shown + tally.counted
          })
          .toBe(130)
        await page
          .locator('[data-component="event-calendar"] [data-date="2026-12-16"]')
          .getByText(/^\+\d+ more$/)
          .first()
          .click()
        expect((await listedToTheEnd(page, NIGHT_SHIFT)).size).toBe(130)
      })

      await test.step('APP-CALENDAR-PERIOD-013: the records API bounds each day of a period, counts it whole, and pages one day in day order', async () => {
        const week =
          '/api/tables/events/records?dayField=starts_at,ends_at&days=2026-12-14/2026-12-21'
        const weekAnswer = await page.request.get(week)
        expect(weekAnswer.status()).toBe(200)
        const weekBody = (await weekAnswer.json()) as DayWindowAnswer
        const nightShifts = weekBody.records.filter((record) =>
          titleOf(record).startsWith('Night shift')
        )
        expect(nightShifts.length).toBeGreaterThan(0)
        expect(nightShifts.length).toBeLessThan(130)
        expect(weekBody.days?.find((figure) => figure.day === '2026-12-16')?.count).toBe(130)
        expect(weekBody.pagination?.total).toBe(150)
        const pages: ListedRecord[][] = []
        for (let offset = 0; pages.length < 10;) {
          const answer = await page.request.get(`${week}&day=2026-12-16&offset=${offset}`)
          expect(answer.status(), `the page from ${offset}`).toBe(200)
          const body = (await answer.json()) as DayWindowAnswer
          expect(body.days?.find((figure) => figure.day === '2026-12-16')?.count).toBe(130)
          if (body.records.length === 0) break
          pages.push([...body.records])
          offset += body.records.length
          if (offset >= 130) break
        }
        expect(pages.length).toBeGreaterThan(1)
        pages.forEach((records) => expect(records.length).toBeLessThan(130))
        const listed = pages.flat()
        expect(new Set(listed.map((record) => record.id)).size).toBe(130)
        expect(listed.map(titleOf)).toEqual(
          Array.from({ length: 130 }, (_, index) => `Night shift ${nth(index)}`)
        )
      })

      await test.step("APP-CALENDAR-PERIOD-017: a day window's pagination describes its answer, a period one page, a day's pages leading to its end", async () => {
        const five = await dayWindowOf(page, `${PACKED_WEEK}&dayLimit=5`)
        expect(five.pagination).toEqual({
          page: 1,
          limit: 5,
          offset: 0,
          total: 150,
          totalPages: 1,
          hasNextPage: false,
          hasPreviousPage: false,
        })
        const plain = await dayWindowOf(page, PACKED_WEEK)
        const shifted = await dayWindowOf(page, `${PACKED_WEEK}&offset=40`)
        const nightsAnswered = plain.records.filter((record) =>
          titleOf(record).startsWith('Night shift')
        ).length
        expect(nightsAnswered).toBeLessThan(130)
        expect(plain.pagination).toEqual({
          page: 1,
          limit: nightsAnswered,
          offset: 0,
          total: 150,
          totalPages: 1,
          hasNextPage: false,
          hasPreviousPage: false,
        })
        expect(shifted.records.map((record) => record.id)).toEqual(
          plain.records.map((record) => record.id)
        )
        expect(shifted.pagination).toEqual(plain.pagination)
        const second = await dayWindowOf(page, `${PACKED_WEEK}&day=2026-12-16&limit=50&offset=50`)
        expect(second.records).toHaveLength(50)
        expect(second.pagination).toEqual({
          page: 2,
          limit: 50,
          offset: 50,
          total: 130,
          totalPages: 3,
          hasNextPage: true,
          hasPreviousPage: true,
        })
        const listed: ListedRecord[] = []
        for (let offset = 0, pages = 0; pages < 10; pages += 1) {
          const answer = await dayWindowOf(
            page,
            `${PACKED_WEEK}&day=2026-12-16&limit=50&offset=${offset}`
          )
          listed.push(...answer.records)
          if (answer.pagination?.hasNextPage !== true) break
          offset += answer.pagination.limit ?? 0
        }
        expect(listed.map(titleOf)).toEqual(
          Array.from({ length: 130 }, (_, index) => `Night shift ${nth(index)}`)
        )
      })

      await test.step("APP-CALENDAR-PERIOD-018: a page of one day's records counts that day alone, the period's answer every day", async () => {
        const counted = await countedPerDay(executeQuery, 'deleted_at IS NULL')
        const week = await dayWindowOf(page, PACKED_WEEK)
        const first = await dayWindowOf(page, `${PACKED_WEEK}&day=2026-12-16`)
        const next = await dayWindowOf(
          page,
          `${PACKED_WEEK}&day=2026-12-16&offset=${first.records.length}`
        )
        expect(
          [...(week.days ?? [])]
            .map(({ day, count }) => ({ day, count }))
            .sort((a, b) => a.day.localeCompare(b.day))
        ).toEqual(
          Object.keys(counted)
            .sort()
            .map((day) => ({ day, count: counted[day] }))
        )
        expect(counted['2026-12-16']).toBe(130)
        for (const answer of [first, next]) {
          expect(answer.records.length).toBeGreaterThan(0)
          expect(answer.days?.map(({ day, count }) => ({ day, count }))).toEqual([
            { day: '2026-12-16', count: 130 },
          ])
        }
      })

      await test.step('APP-CALENDAR-PERIOD-009: a week of 150 timed shifts is one read, every shift drawn', async () => {
        await startServerWithSchema(weekPlannerApp, { freshDatabase: true })
        await executeQuery(
          insertEvents(
            Array.from({ length: 150 }, (_, index) =>
              timedRow(
                `Shift ${nth(index)}`,
                `2026-12-${14 + (index % 7)}T${String(7 + (Math.floor(index / 7) % 13)).padStart(2, '0')}:00:00Z`,
                45
              )
            )
          )
        )
        await page.clock.setFixedTime(new Date('2026-12-16T09:00:00Z'))
        const reads = watchEventReads(page)
        await page.goto('/week')
        await expect(drawn(page, 'Shift')).toHaveCount(150)
        expect(reads.count()).toBe(1)
      })

      await test.step('APP-CALENDAR-PERIOD-011: an event booked on a packed day is accounted for on it at once', async () => {
        await startServerWithSchema(bookingCalendarApp, { freshDatabase: true })
        await executeQuery(insertEvents(eventsIn('Fitting', 20, ['2026-12', 15, 15])))
        await page.clock.setFixedTime(new Date('2026-12-10T09:00:00Z'))
        await page.goto('/calendar')
        await expect.poll(() => accountedOn(page, '2026-12-15')).toBe(20)
        await markDocument(page)
        await dayCell(page, '2026-12-15').locator('.fc-daygrid-day-top').click()
        await page.getByLabel('Title').fill("Tailor's visit")
        await page.getByRole('button', { name: 'Create' }).click()
        await expect.poll(() => accountedOn(page, '2026-12-15')).toBe(21)
        expect(await sameDocument(page)).toBe(true)
      })

      await test.step('APP-CALENDAR-PERIOD-010: a day is cut in the zone its date field reads in', async () => {
        await startServerWithSchema(islandHarbourApp, { freshDatabase: true })
        await executeQuery(ISLAND_WATCHES)
        await page.goto('/calendar')
        await expect.poll(() => accountedOn(page, '2026-12-15')).toBe(30)
        expect(await accountedOn(page, '2026-12-14')).toBe(0)
      })

      await test.step('APP-CALENDAR-PERIOD-015: the days of a table whose records carry no id are refused, naming the id', async () => {
        await startServerWithSchema(berthBookingsApp, { freshDatabase: true })
        await executeQuery(
          `INSERT INTO berth_bookings (berth, arrives_at, vessel) VALUES
             ('North 4', '2026-12-15T06:00:00Z', 'Morning Star'),
             ('South 1', '2026-12-15T09:30:00Z', 'Harbour Lark')`
        )
        const answer = await page.request.get(
          '/api/tables/berth_bookings/records?dayField=arrives_at&days=2026-12-14/2026-12-21'
        )
        expect(answer.status()).toBe(400)
        const body = (await answer.json()) as { readonly code?: string; readonly message?: string }
        expect(body.code).toBe('VALIDATION_ERROR')
        expect(body.message).toMatch(/\bid\b/i)
      })

      // The instance's zone is the subject: a process of its own.
      await test.step('APP-CALENDAR-PERIOD-016: a date field offering a time picker is counted on the day it stores, west of UTC', async () => {
        await startServerWithSchema(deliveryScheduleApp, {
          mode: 'spawn',
          freshDatabase: true,
          env: { SOVRIUM_TIMEZONE: 'America/Los_Angeles' },
        })
        await executeQuery(
          `INSERT INTO deliveries (title, due) VALUES ('Crane delivery', '2026-12-15')`
        )
        const answer = await page.request.get(
          '/api/tables/deliveries/records?dayField=due&days=2026-12-13/2026-12-18'
        )
        expect(answer.status()).toBe(200)
        const body = (await answer.json()) as DayWindowAnswer
        expect(body.days?.map(({ day, count }) => ({ day, count }))).toEqual([
          { day: '2026-12-15', count: 1 },
        ])
      })

      // The row rule needs a signed-in viewer: the last boot, so no later step is signed in.
      await test.step('APP-CALENDAR-PERIOD-006: each day accounts for the events its reader may read', async () => {
        await startServerWithSchema(crewCalendarApp, { freshDatabase: true })
        await executeQuery(CREW_ROTA)
        await executeQuery(CREW_ROTA_TRASH)
        await createAuthenticatedViewer({ email: 'deckhand@harbour.example' })
        await page.goto('/rota')
        await expect.poll(() => accountedOn(page, '2026-12-15')).toBe(20)
        expect(await accountedOn(page, '2026-12-08')).toBe(10)
        await expect(drawn(page, 'Briefing 003')).toHaveCount(0)
      })

      await test.step('APP-CALENDAR-PERIOD-019: a booking made by someone else is counted in its packed, closed day at once', async () => {
        await expectPeerBookingAccountedOnClosedDay({
          page,
          request,
          startServerWithSchema: (app, options) =>
            startServerWithSchema(app, { ...options, freshDatabase: true }),
          executeQuery,
          createAuthenticatedMember,
        })
      })
    }
  )
})
