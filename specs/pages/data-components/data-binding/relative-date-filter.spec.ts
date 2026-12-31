/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

/**
 * E2E specs for relative date tokens in `dataSource.filter` values.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-binding.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-BINDING-RELATIVE-DATE-FILTER
 *
 * "Due in the next two weeks", "overdue", "this month", "warranties ending within 30 days": views
 * most business apps want, and that a literal filter value cannot write. A formula over
 * `CURRENT_DATE` is computed when the ROW is saved, so a flag stored yesterday says "not overdue"
 * today, and date arithmetic differs by dialect (`date(x, '+30 day')` against `x + interval '30
 * days'`).
 *
 * The tokens are a CLOSED grammar resolved once per request to a calendar day:
 * `$today`, `$today+Nd` / `$today-Nd` (and `w` for weeks), `$startOfMonth`
 * and `$startOfNextMonth`. Months and years are anchors, never offsets — they
 * have no fixed length. Anything else beginning with `$today` or `$startOf` is
 * refused at boot, naming the grammar.
 *
 * DATES: the seed is computed from the real UTC day at test time, because the
 * token is resolved on the server's clock, which a browser clock cannot move.
 */

const FULL_ACCESS = { read: 'all', create: 'all', update: 'all', delete: 'all' } as const

/** `YYYY-MM-DD` for the UTC day `offset` days from today. */
const utcDay = (offset: number): string => {
  const now = new Date()
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + offset))
    .toISOString()
    .slice(0, 10)
}

/** `YYYY-MM-DD` for the first UTC day of the month `monthOffset` months away. */
const utcMonthStart = (monthOffset: number): string => {
  const now = new Date()
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + monthOffset, 1))
    .toISOString()
    .slice(0, 10)
}

/** A task board with three views, each filtered by relative dates. */
const tasksApp = (views: Record<string, readonly Record<string, unknown>[]>) =>
  ({
    name: 'relative-date-filter',
    tables: [
      {
        id: 1,
        name: 'tasks',
        permissions: FULL_ACCESS,
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'due_on', type: 'date' },
        ],
      },
    ],
    pages: Object.entries(views).map(([name, filter]) => ({
      name,
      path: `/${name}`,
      meta: { lang: 'en-US', title: name, description: `Tasks ${name}` },
      components: [
        {
          type: 'table',
          props: { 'data-testid': `${name}-grid` },
          dataSource: { table: 'tasks', filter, sort: [{ field: 'due_on', direction: 'asc' }] },
          columns: [
            { field: 'title', label: 'Task' },
            { field: 'due_on', label: 'Due' },
          ],
        },
      ],
    })),
  }) as never

const VIEWS = {
  'next-two-weeks': [
    { field: 'due_on', operator: 'gte', value: '$today' },
    { field: 'due_on', operator: 'lte', value: '$today+14d' },
  ],
  overdue: [{ field: 'due_on', operator: 'lt', value: '$today' }],
  'this-month': [
    { field: 'due_on', operator: 'gte', value: '$startOfMonth' },
    { field: 'due_on', operator: 'lt', value: '$startOfNextMonth' },
  ],
} as const

/** The seeded tasks: a title and the UTC day it is due, relative to today. */
const TASKS = (): readonly (readonly [string, string])[] => [
  ['File the VAT return', utcDay(-2)],
  ['Archive the invoices', utcDay(0)],
  ['Renew the SSL certificate', utcDay(3)],
  ['Plan the offsite', utcDay(20)],
  ['Close last month', utcDay(-new Date().getUTCDate())],
  ['Open next month', utcMonthStart(1)],
  ['Start this month', utcMonthStart(0)],
]

const TASK_ROWS = (): string[] => [
  `INSERT INTO tasks (title, due_on) VALUES ${TASKS()
    .map(([title, due]) => `('${title}', '${due}')`)
    .join(', ')}`,
]

/**
 * The titles a view must list, computed from the seed with the same bounds the
 * tokens stand for, in due order — so the expectation holds on any day of the
 * month (the first of next month is inside "the next two weeks" near a month's
 * end, and the first of this month is "today" on the 1st).
 */
const expectedTitles = (keep: (due: string) => boolean): readonly string[] =>
  TASKS()
    .filter(([, due]) => keep(due))
    .toSorted(([, a], [, b]) => a.localeCompare(b))
    .map(([title]) => title)

/** The task titles a grid lists, in its order. */
const titlesOn = async (page: Page, view: string): Promise<readonly string[]> => {
  await page.goto(`/${view}`)
  const grid = page.getByTestId(`${view}-grid`)
  await expect(grid.locator('td[data-field="title"]').first()).toBeVisible()
  return grid.locator('td[data-field="title"]').allTextContents()
}

/**
 * `$now` instants (APP-PAGES-RELATIVE-DATE-007 … -010, DEC-463).
 *
 * The server clock is pinned with SOVRIUM_DEV_CLOCK to 15:30 UTC on a whole
 * minute, so the last hour starts at 14:30 on every run, and the seed is
 * written in absolute instants around it.
 */
const PINNED_NOW = '2026-10-09T15:30:00Z'

/** An uptime board with one view per filter, over the checks of its monitors. */
const checksApp = (views: Record<string, readonly Record<string, unknown>[]>) =>
  ({
    name: 'relative-instant-filter',
    tables: [
      {
        id: 1,
        name: 'checks',
        permissions: FULL_ACCESS,
        fields: [
          { id: 1, name: 'monitor', type: 'single-line-text' },
          { id: 2, name: 'checked_at', type: 'datetime' },
        ],
      },
    ],
    pages: Object.entries(views).map(([name, filter]) => ({
      name,
      path: `/${name}`,
      meta: { lang: 'en-US', title: name, description: `Checks ${name}` },
      components: [
        {
          type: 'table',
          props: { 'data-testid': `${name}-grid` },
          dataSource: {
            table: 'checks',
            filter,
            sort: [{ field: 'checked_at', direction: 'asc' }],
          },
          columns: [
            { field: 'monitor', label: 'Monitor' },
            { field: 'checked_at', label: 'Checked' },
          ],
        },
      ],
    })),
  }) as never

const INSTANT_VIEWS = {
  'last-hour': [{ field: 'checked_at', operator: 'gte', value: '$now-1h' }],
  'last-day': [{ field: 'checked_at', operator: 'gte', value: '$now-24h' }],
  'last-week': [{ field: 'checked_at', operator: 'gte', value: '$now-7d' }],
} as const

/**
 * Seven checks around 15:30 UTC on 9 October: three in the last hour, one 70
 * minutes old, one three hours old, one 30 hours old (yesterday morning, which
 * `$today-1d` would still include) and one eight days old.
 */
const CHECK_ROWS = [
  `INSERT INTO checks (monitor, checked_at) VALUES
    ('api-us', '2026-10-09T14:45:00.000Z'),
    ('api-eu', '2026-10-09T15:10:00.000Z'),
    ('database', '2026-10-09T15:29:30.000Z'),
    ('website', '2026-10-09T14:20:00.000Z'),
    ('cdn', '2026-10-09T12:30:00.000Z'),
    ('backup', '2026-10-08T09:30:00.000Z'),
    ('mail', '2026-10-01T15:30:00.000Z')`,
]

/** The monitors a grid lists, in its order. */
const monitorsOn = async (page: Page, view: string): Promise<readonly string[]> => {
  await page.goto(`/${view}`)
  const grid = page.getByTestId(`${view}-grid`)
  await expect(grid.locator('td[data-field="monitor"]').first()).toBeVisible()
  return grid.locator('td[data-field="monitor"]').allTextContents()
}

/** A records API `filter` keeping the checks at or after `value`, URL-encoded. */
const instantFilter = (value: string): string =>
  encodeURIComponent(
    JSON.stringify({ and: [{ field: 'checked_at', operator: 'greaterThanOrEqual', value }] })
  )

/** The message a boot is refused with, or `''` when it boots. */
const bootRefusal = (boot: Promise<unknown>): Promise<string> =>
  boot.then(
    () => '',
    (error: unknown) => (error instanceof Error ? error.message : String(error))
  )

/**
 * The instance's day (APP-PAGES-RELATIVE-DATE-011 … -015, DEC-1699).
 *
 * A day token names a day of the instance's time zone, `SOVRIUM_TIMEZONE`,
 * else UTC. Each criterion pins the server clock to an instant whose day in
 * the zone is not its UTC day, so a token still read in UTC answers visibly
 * wrong: 23:30 UTC on 24 November is already the 25th in Paris, 03:00 UTC on
 * the 25th is still the 24th in Los Angeles, and noon UTC on 30 November is
 * already 1 December in Auckland. The zone is latched at boot, so every server
 * here is spawned (the file's default).
 */
const PARIS_AFTER_MIDNIGHT = {
  SOVRIUM_DEV_CLOCK: '2026-11-24T23:30:00Z',
  SOVRIUM_TIMEZONE: 'Europe/Paris',
} as const

/** Meetings, and what to prepare for each, which reads its meeting's hour (016). */
const preparationView = (name: string, filter: readonly Record<string, unknown>[]) => ({
  name,
  path: `/${name}`,
  meta: { lang: 'en-US', title: name, description: `Preparations ${name}` },
  components: [
    {
      type: 'table',
      props: { 'data-testid': `${name}-grid` },
      dataSource: { table: 'preparations', filter, sort: [{ field: 'title', direction: 'asc' }] },
      columns: [{ field: 'title', label: 'Title' }],
    },
  ],
})

const meetingPreparationApp = {
  name: 'relative-date-through-a-link',
  tables: [
    {
      id: 1,
      name: 'meetings',
      permissions: FULL_ACCESS,
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'starts_at', type: 'datetime' },
      ],
    },
    {
      id: 2,
      name: 'preparations',
      permissions: FULL_ACCESS,
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        {
          id: 2,
          name: 'meeting',
          type: 'relationship',
          relatedTable: 'meetings',
          relationType: 'many-to-one',
          displayField: 'name',
        },
        {
          id: 3,
          name: 'starts_at',
          type: 'lookup',
          relationshipField: 'meeting',
          relatedField: 'starts_at',
        },
      ],
    },
  ],
  pages: [
    {
      name: 'meetings-after-today',
      path: '/meetings-after-today',
      meta: { lang: 'en-US', title: 'Meetings', description: 'Meetings from tomorrow on' },
      components: [
        {
          type: 'table',
          props: { 'data-testid': 'meetings-after-today-grid' },
          dataSource: {
            table: 'meetings',
            filter: [{ field: 'starts_at', operator: 'gte', value: '$today+1d' }],
            sort: [{ field: 'starts_at', direction: 'asc' }],
          },
          columns: [{ field: 'name', label: 'Name' }],
        },
      ],
    },
    preparationView('prepare-after-today', [
      { field: 'starts_at', operator: 'gte', value: '$today+1d' },
    ]),
    preparationView('prepare-today', [
      { field: 'starts_at', operator: 'gte', value: '$today' },
      { field: 'starts_at', operator: 'lt', value: '$today+1d' },
    ]),
  ],
} as unknown as Parameters<ServerFixtures['startServerWithSchema']>[0]

/** Three meetings around the Paris midnight of 25 to 26 November, each with one thing to prepare. */
const MEETING_PREPARATION_ROWS = [
  `INSERT INTO meetings (id, name, starts_at) VALUES
    (1, 'Late call', '2026-11-25T22:50:00.000Z'),
    (2, 'Night handover', '2026-11-25T23:10:00.000Z'),
    (3, 'Lunch with the board', '2026-11-26T11:00:00.000Z')`,
  `INSERT INTO preparations (id, title, meeting) VALUES
    (1, 'Test the line', 1), (2, 'Print the rota', 2), (3, 'Send the minutes', 3)`,
]

/** Three tasks around the Paris midnight of 24 to 25 November. */
const MIDNIGHT_TASK_ROWS = [
  `INSERT INTO tasks (title, due_on) VALUES
    ('Send the November invoices', '2026-11-24'),
    ('Book the venue', '2026-11-25'),
    ('Print the badges', '2026-11-26')`,
]

/** The task views a day-boundary reader opens. */
const DAY_VIEWS = {
  today: [{ field: 'due_on', operator: 'eq', value: '$today' }],
  tomorrow: [{ field: 'due_on', operator: 'eq', value: '$today+1d' }],
  'a-week-ago': [{ field: 'due_on', operator: 'eq', value: '$today-1w' }],
  'this-month': [
    { field: 'due_on', operator: 'gte', value: '$startOfMonth' },
    { field: 'due_on', operator: 'lt', value: '$startOfNextMonth' },
  ],
} as const

/** A records API `filter` keeping the tasks due on `value`, URL-encoded. */
const dueOnFilter = (value: string): string =>
  encodeURIComponent(JSON.stringify({ and: [{ field: 'due_on', operator: 'equals', value }] }))

/** The task titles a records API read answers, in due order. */
const titlesFromApi = async (
  page: Page,
  query: string
): Promise<{ readonly status: number; readonly titles: readonly string[] }> => {
  const response = await page.request.get(`/api/tables/tasks/records?sort=due_on:asc&${query}`)
  if (response.status() !== 200) return { status: response.status(), titles: [] }
  const body: { records: readonly { fields: { title: string } }[] } = await response.json()
  return { status: 200, titles: body.records.map((record) => record.fields.title) }
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-BINDING-RELATIVE-DATE-FILTER: Relative date filter', () => {
  test(
    'APP-PAGES-RELATIVE-DATE-001: $today and $today+14d bound a filter to the next two weeks, resolved on the day of the request',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: tasks due two days ago, today, in three days and in twenty days,
      // and a view of what is due between today and two weeks from today
      await startServerWithSchema(tasksApp(VIEWS))
      await executeQuery(TASK_ROWS())

      // WHEN: the reader opens the view
      const titles = await titlesOn(page, 'next-two-weeks')

      // THEN: exactly the tasks due from today to fourteen days out are listed
      expect(titles).toEqual(expectedTitles((due) => due >= utcDay(0) && due <= utcDay(14)))
      expect(titles).toContain('Renew the SSL certificate')
      expect(titles).not.toContain('Plan the offsite')
    }
  )

  test(
    'APP-PAGES-RELATIVE-DATE-002: a filter lt $today lists the overdue tasks and nothing due today',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the same tasks, and an Overdue view — on SQLite, deliberately: PostgreSQL's own date
      // parser reads the literal '$today' as its 'today' keyword, so on PostgreSQL this view passes
      // without the token being resolved at all, while '$today+14d' fails
      await startServerWithSchema(tasksApp(VIEWS), { databaseEngine: 'sqlite' })
      await executeQuery(TASK_ROWS())

      // WHEN: the reader opens Overdue
      const titles = await titlesOn(page, 'overdue')

      // THEN: exactly the tasks due before today, and not the one due today
      expect(titles).toEqual(expectedTitles((due) => due < utcDay(0)))
      expect(titles).toContain('File the VAT return')
      expect(titles).not.toContain('Archive the invoices')
    }
  )

  test(
    'APP-PAGES-RELATIVE-DATE-003: $startOfMonth and $startOfNextMonth bound a filter to the calendar month of the request',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: tasks due on the first of this month, the last day of last month
      // and the first of next month, and a This month view
      await startServerWithSchema(tasksApp(VIEWS))
      await executeQuery(TASK_ROWS())

      // WHEN: the reader opens This month
      const titles = await titlesOn(page, 'this-month')

      // THEN: exactly the tasks due this calendar month — the first of this
      // month is in, both neighbours are out
      expect(titles).toEqual(
        expectedTitles((due) => due >= utcMonthStart(0) && due < utcMonthStart(1))
      )
      expect(titles).toContain('Start this month')
      expect(titles).not.toContain('Close last month')
      expect(titles).not.toContain('Open next month')
    }
  )

  test(
    'APP-PAGES-RELATIVE-DATE-004: the same next-two-weeks view lists the same tasks on SQLite',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the task board on the zero-config SQLite engine
      await startServerWithSchema(tasksApp(VIEWS), { databaseEngine: 'sqlite' })
      await executeQuery(TASK_ROWS())

      // WHEN: the reader opens the next-two-weeks view
      const titles = await titlesOn(page, 'next-two-weeks')

      // THEN: the dialect does not change the answer
      expect(titles).toEqual(expectedTitles((due) => due >= utcDay(0) && due <= utcDay(14)))
    }
  )

  test(
    'APP-PAGES-RELATIVE-DATE-005: a relative token outside the grammar is refused at boot, naming the grammar',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a view filtered on `$today+1m` — a month has no fixed length
      // WHEN: the app boots
      const message = await startServerWithSchema(
        tasksApp({ 'next-month': [{ field: 'due_on', operator: 'lte', value: '$today+1m' }] })
      ).then(
        () => '',
        (error: unknown) => (error instanceof Error ? error.message : String(error))
      )

      // THEN: it is refused, naming the value and the tokens it may use
      expect(message, 'an unknown relative token must be refused').not.toBe('')
      expect(message).toContain('$today+1m')
      expect(message).toContain('$startOfMonth')
    }
  )

  test(
    'APP-PAGES-RELATIVE-DATE-006: the records API answers 400 to a relative token outside the grammar, naming the grammar',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the task board on SQLite, which compares a date column with any
      // string and so never refuses an unresolved token on its own
      await startServerWithSchema(tasksApp(VIEWS), { databaseEngine: 'sqlite' })
      await executeQuery(TASK_ROWS())

      // WHEN: a client asks the records API for the tasks due before `$today+1m`
      // — a month has no fixed length, so the token is outside the grammar
      const filter = JSON.stringify({
        and: [{ field: 'due_on', operator: 'lte', value: '$today+1m' }],
      })
      const response = await page.request.get(
        `/api/tables/tasks/records?filter=${encodeURIComponent(filter)}`
      )

      // THEN: the request is refused rather than run against the literal string,
      // naming the value and the tokens that exist
      expect(response.status()).toBe(400)
      const body = await response.text()
      expect(body).toContain('$today+1m')
      expect(body).toContain('$startOfMonth')
    }
  )

  test(
    'APP-PAGES-RELATIVE-DATE-007: $now-1h bounds a datetime filter to the last hour, resolved at the request, the same on SQLite and on PostgreSQL',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: a server whose clock reads 15:30 UTC, three checks since
        // 14:30 and four older ones, and a view of the last hour
        await startServerWithSchema(checksApp(INSTANT_VIEWS), {
          databaseEngine: dialect,
          env: { SOVRIUM_DEV_CLOCK: PINNED_NOW },
        })
        await executeQuery(CHECK_ROWS)

        // WHEN: the operator opens the last hour
        const monitors = await monitorsOn(page, 'last-hour')

        // THEN: exactly the three checks since 14:30, oldest first — not the
        // one of 14:20, seventy minutes old
        expect(monitors, dialect).toEqual(['api-us', 'api-eu', 'database'])
      }
    }
  )

  test(
    'APP-PAGES-RELATIVE-DATE-008: $now-24h and $now-7d bound a view by elapsed time, so a check 30 hours old is in the last 7 days and not in the last 24 hours',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the clock at 15:30 UTC on 9 October, a backup check of 09:30 on
      // 8 October (30 hours old) and a mail check of 1 October (8 days old)
      await startServerWithSchema(checksApp(INSTANT_VIEWS), {
        env: { SOVRIUM_DEV_CLOCK: PINNED_NOW },
      })
      await executeQuery(CHECK_ROWS)

      // WHEN: the operator opens the last day, then the last week
      const lastDay = await monitorsOn(page, 'last-day')
      const lastWeek = await monitorsOn(page, 'last-week')

      // THEN: the last day reaches back 24 hours exactly — the backup, which
      // a calendar-day filter from yesterday would list, is not in it
      expect(lastDay).toEqual(['cdn', 'website', 'api-us', 'api-eu', 'database'])
      expect(lastDay).not.toContain('backup')

      // AND: the last week holds the backup and not the mail check
      expect(lastWeek).toEqual(['backup', 'cdn', 'website', 'api-us', 'api-eu', 'database'])
      expect(lastWeek).not.toContain('mail')
    }
  )

  test(
    'APP-PAGES-RELATIVE-DATE-009: a $now token outside the grammar is refused at boot, naming the value and the tokens that exist',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a view filtered on `$now-1y` — a year has no fixed length
      // WHEN: the app boots
      const year = await bootRefusal(
        startServerWithSchema(
          checksApp({ 'last-year': [{ field: 'checked_at', operator: 'gte', value: '$now-1y' }] })
        )
      )

      // THEN: it is refused, naming the value and the tokens it may use
      expect(year, 'an unknown $now token must be refused').not.toBe('')
      expect(year).toContain('$now-1y')
      expect(year).toContain('$startOfMonth')

      // AND: seconds are not a unit either
      const seconds = await bootRefusal(
        startServerWithSchema(
          checksApp({ recent: [{ field: 'checked_at', operator: 'gte', value: '$now-90s' }] })
        )
      )
      expect(seconds).toContain('$now-90s')
    }
  )

  test(
    'APP-PAGES-RELATIVE-DATE-010: the records API resolves $now-1h in its filter at the request, and answers 400 to a $now token outside the grammar',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the uptime board on SQLite — which compares a datetime column
      // with any string as text, so an unresolved token filters nothing out
      await startServerWithSchema(checksApp(INSTANT_VIEWS), {
        databaseEngine: 'sqlite',
        env: { SOVRIUM_DEV_CLOCK: PINNED_NOW },
      })
      await executeQuery(CHECK_ROWS)
      const records = (value: string) =>
        page.request.get(
          `/api/tables/checks/records?sort=checked_at:asc&filter=${instantFilter(value)}`
        )

      // WHEN: a client asks the records API for the checks of the last hour
      const lastHour = await records('$now-1h')

      // THEN: exactly the three checks since 14:30
      expect(lastHour.status()).toBe(200)
      const body: { records: readonly { fields: { monitor: string } }[] } = await lastHour.json()
      expect(body.records.map((record) => record.fields.monitor)).toEqual([
        'api-us',
        'api-eu',
        'database',
      ])

      // WHEN: a client asks for the checks of the last year
      const lastYear = await records('$now-1y')

      // THEN: the request is refused, naming the value and the tokens that exist
      expect(lastYear.status()).toBe(400)
      const refusal = await lastYear.text()
      expect(refusal).toContain('$now-1y')
      expect(refusal).toContain('$startOfMonth')
    }
  )

  test(
    'APP-PAGES-RELATIVE-DATE-011: in an instance set to Paris, $today on a page names the Paris day, so at 00:30 in Paris the view lists what is due on the 25th, on SQLite and on PostgreSQL',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: an instance in Paris whose clock reads 23:30 UTC on 24
        // November (00:30 on the 25th in Paris), tasks due on the 24th, the
        // 25th and the 26th, and a view of what is due today
        await startServerWithSchema(tasksApp(DAY_VIEWS), {
          databaseEngine: dialect,
          env: PARIS_AFTER_MIDNIGHT,
        })
        await executeQuery(MIDNIGHT_TASK_ROWS)

        // WHEN: the reader opens the view
        const titles = await titlesOn(page, 'today')

        // THEN: it lists the task due on the 25th, the day it is in Paris, and
        // not the one due on the 24th, which is only the server's UTC day
        expect(titles, dialect).toEqual(['Book the venue'])
      }
    }
  )

  test(
    "APP-PAGES-RELATIVE-DATE-012: the records API reads $today in the instance's zone, ahead of UTC in Paris and behind it in Los Angeles, on SQLite and on PostgreSQL",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      const zones = [
        // Paris at 23:30 UTC on the 24th is already the 25th
        { env: PARIS_AFTER_MIDNIGHT, expected: ['Book the venue'] },
        // Los Angeles at 03:00 UTC on the 25th is still 19:00 on the 24th
        {
          env: {
            SOVRIUM_DEV_CLOCK: '2026-11-25T03:00:00Z',
            SOVRIUM_TIMEZONE: 'America/Los_Angeles',
          },
          expected: ['Send the November invoices'],
        },
      ] as const
      for (const dialect of ['sqlite', 'postgres'] as const) {
        for (const { env, expected } of zones) {
          // GIVEN: the three tasks around the 24th and the 25th, on an
          // instance in that zone, its clock pinned to that instant
          await startServerWithSchema(tasksApp(DAY_VIEWS), {
            databaseEngine: dialect,
            freshDatabase: true,
            env,
          })
          await executeQuery(MIDNIGHT_TASK_ROWS)

          // WHEN: a client asks the records API for the tasks due today
          const { status, titles } = await titlesFromApi(page, `filter=${dueOnFilter('$today')}`)

          // THEN: it answers the tasks due on the zone's day, not the UTC one
          const label = `${dialect} ${env.SOVRIUM_TIMEZONE}`
          expect(status, label).toBe(200)
          expect(titles, label).toEqual(expected)
        }
      }
    }
  )

  test(
    "APP-PAGES-RELATIVE-DATE-013: $today+1d, $today-1w, $startOfMonth and $startOfNextMonth count from the instance's day, so at 01:00 on 1 December in Auckland the month is December",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: an instance in Auckland whose clock reads noon UTC on
        // 30 November — 01:00 on 1 December there — and tasks spread from
        // 23 November to 1 January
        await startServerWithSchema(tasksApp(DAY_VIEWS), {
          databaseEngine: dialect,
          env: { SOVRIUM_DEV_CLOCK: '2026-11-30T12:00:00Z', SOVRIUM_TIMEZONE: 'Pacific/Auckland' },
        })
        await executeQuery([
          `INSERT INTO tasks (title, due_on) VALUES
            ('Order the stationery', '2026-11-23'),
            ('Pay the rent', '2026-11-24'),
            ('Close November', '2026-11-30'),
            ('Open December', '2026-12-01'),
            ('Send the newsletter', '2026-12-02'),
            ('Lock the year', '2026-12-31'),
            ('Open the new year', '2027-01-01')`,
        ])

        // WHEN: the reader opens tomorrow, a week ago and this month
        const tomorrow = await titlesOn(page, 'tomorrow')
        const aWeekAgo = await titlesOn(page, 'a-week-ago')
        const thisMonth = await titlesOn(page, 'this-month')

        // THEN: each counts from 1 December, the Auckland day — not from the
        // UTC 30 November, which would give 1 December, 23 November and the
        // month of November
        expect(tomorrow, dialect).toEqual(['Send the newsletter'])
        expect(aWeekAgo, dialect).toEqual(['Pay the rent'])
        expect(thisMonth, dialect).toEqual([
          'Open December',
          'Send the newsletter',
          'Lock the year',
        ])
      }
    }
  )

  test(
    "APP-PAGES-RELATIVE-DATE-014: against a datetime field, a day token starts at the instance zone's midnight, so in Paris $today begins at 23:00 UTC on the 24th, on SQLite and on PostgreSQL",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: an instance in Paris at 23:30 UTC on 24 November, a check at
        // 22:50 UTC (23:50 on the 24th in Paris), one at 23:10 UTC (00:10 on
        // the 25th) and one at 23:25 UTC, and views of the checks since today
        // and before today
        await startServerWithSchema(
          checksApp({
            'since-today': [{ field: 'checked_at', operator: 'gte', value: '$today' }],
            'before-today': [{ field: 'checked_at', operator: 'lt', value: '$today' }],
          }),
          { databaseEngine: dialect, env: PARIS_AFTER_MIDNIGHT }
        )
        await executeQuery([
          `INSERT INTO checks (monitor, checked_at) VALUES
            ('late-evening', '2026-11-24T22:50:00.000Z'),
            ('after-midnight', '2026-11-24T23:10:00.000Z'),
            ('just-now', '2026-11-24T23:25:00.000Z')`,
        ])

        // WHEN: the operator opens the checks since today
        // THEN: today began at Paris midnight, 23:00 UTC: the two checks after
        // it are listed, and not the one of 23:50 Paris time
        expect(await monitorsOn(page, 'since-today'), dialect).toEqual([
          'after-midnight',
          'just-now',
        ])

        // WHEN: the operator opens the checks before today
        // THEN: the check of 23:50 Paris time belongs to yesterday
        expect(await monitorsOn(page, 'before-today'), dialect).toEqual(['late-evening'])
      }
    }
  )

  test(
    'APP-PAGES-RELATIVE-DATE-015: with no instance zone the day tokens name UTC days, and under a zone $now-1h still names the same instant',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: an instance with no SOVRIUM_TIMEZONE whose clock reads 23:30
      // UTC on 24 November, and the three tasks around that midnight
      await startServerWithSchema(tasksApp(DAY_VIEWS), {
        env: { SOVRIUM_DEV_CLOCK: '2026-11-24T23:30:00Z' },
      })
      await executeQuery(MIDNIGHT_TASK_ROWS)

      // WHEN: the reader opens the view of what is due today
      // THEN: today is the UTC 24th
      expect(await titlesOn(page, 'today')).toEqual(['Send the November invoices'])

      // GIVEN: an instance in Auckland, thirteen hours ahead, whose clock
      // reads 15:30 UTC, and the checks around that instant
      await startServerWithSchema(checksApp(INSTANT_VIEWS), {
        freshDatabase: true,
        env: { SOVRIUM_DEV_CLOCK: PINNED_NOW, SOVRIUM_TIMEZONE: 'Pacific/Auckland' },
      })
      await executeQuery(CHECK_ROWS)

      // WHEN: the operator opens the last hour
      // THEN: it is the same hour as anywhere: the three checks since 14:30 UTC
      expect(await monitorsOn(page, 'last-hour')).toEqual(['api-us', 'api-eu', 'database'])
    }
  )

  test(
    'APP-PAGES-RELATIVE-DATE-016: a day token against a datetime read through a link starts at the same midnight as against the field itself, on SQLite and on PostgreSQL',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: an instance in Paris at 00:30 on 25 November, a meeting at
        // 23:50 that evening, one at 00:10 on the 26th and one at noon on the
        // 26th, each with a thing to prepare that reads the hour of its meeting
        await startServerWithSchema(meetingPreparationApp, {
          databaseEngine: dialect,
          env: PARIS_AFTER_MIDNIGHT,
        })
        await executeQuery(MEETING_PREPARATION_ROWS)

        // WHEN: the reader opens the meetings from tomorrow on, by their own hour
        await page.goto('/meetings-after-today')
        const meetings = page.getByTestId('meetings-after-today-grid')
        // THEN: tomorrow began at Paris midnight, 23:00 UTC (the control)
        await expect(meetings.locator('td[data-field="name"]'), dialect).toHaveText([
          'Night handover',
          'Lunch with the board',
        ])

        // WHEN: she opens what to prepare from tomorrow on, by the hour read
        // through the link
        const after = await titlesOn(page, 'prepare-after-today')
        const today = await titlesOn(page, 'prepare-today')
        // THEN: each thing to prepare falls on the day of its meeting
        expect(after, dialect).toEqual(['Print the rota', 'Send the minutes'])
        expect(today, dialect).toEqual(['Test the line'])
      }
    }
  )

  test(
    'APP-PAGES-RELATIVE-DATE-REGRESSION: a team lead reads what is due soon, what is late and what is due this month',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      await test.step('APP-PAGES-RELATIVE-DATE-005: an unknown token is refused', async () => {
        const message = await startServerWithSchema(
          tasksApp({ 'next-month': [{ field: 'due_on', operator: 'lte', value: '$today+1m' }] })
        ).then(
          () => '',
          (error: unknown) => (error instanceof Error ? error.message : String(error))
        )
        expect(message).toContain('$today+1m')
      })

      await startServerWithSchema(tasksApp(VIEWS))
      await executeQuery(TASK_ROWS())

      await test.step('APP-PAGES-RELATIVE-DATE-001: the next two weeks', async () => {
        expect(await titlesOn(page, 'next-two-weeks')).toEqual(
          expectedTitles((due) => due >= utcDay(0) && due <= utcDay(14))
        )
      })

      await test.step('APP-PAGES-RELATIVE-DATE-002: overdue', async () => {
        expect(await titlesOn(page, 'overdue')).toEqual(expectedTitles((due) => due < utcDay(0)))
      })

      await test.step('APP-PAGES-RELATIVE-DATE-003: this month', async () => {
        const titles = await titlesOn(page, 'this-month')
        expect(titles).toContain('Start this month')
        expect(titles).not.toContain('Open next month')
      })

      {
        await test.step('APP-PAGES-RELATIVE-DATE-REGRESSION-2: the same views answer the same on SQLite', async () => {
          await startServerWithSchema(tasksApp(VIEWS), {
            freshDatabase: true,
            databaseEngine: 'sqlite',
          })
          await executeQuery(TASK_ROWS())
        })

        await test.step('APP-PAGES-RELATIVE-DATE-004: the next two weeks on SQLite', async () => {
          expect(await titlesOn(page, 'next-two-weeks')).toEqual(
            expectedTitles((due) => due >= utcDay(0) && due <= utcDay(14))
          )
        })

        await test.step('APP-PAGES-RELATIVE-DATE-006: the API refuses a token outside the grammar', async () => {
          const filter = JSON.stringify({
            and: [{ field: 'due_on', operator: 'lte', value: '$today+1m' }],
          })
          const response = await page.request.get(
            `/api/tables/tasks/records?filter=${encodeURIComponent(filter)}`
          )
          expect(response.status()).toBe(400)
          expect(await response.text()).toContain('$startOfMonth')
        })
      }

      {
        await test.step('APP-PAGES-RELATIVE-DATE-REGRESSION-3: an operator reads the checks of the last hour, the last day and the last week, and a mistyped window is refused', async () => {
          const message = await bootRefusal(
            startServerWithSchema(
              checksApp({
                'last-year': [{ field: 'checked_at', operator: 'gte', value: '$now-1y' }],
              })
            )
          )
          expect(message).toContain('$now-1y')
        })

        await test.step('APP-PAGES-RELATIVE-DATE-009: an unknown $now token is refused', async () => {
          const message = await bootRefusal(
            startServerWithSchema(
              checksApp({ recent: [{ field: 'checked_at', operator: 'gte', value: '$now-90s' }] })
            )
          )
          expect(message).toContain('$now-90s')
        })

        // A refused boot leaves no server running, so the board boots after both refusals.
        await startServerWithSchema(checksApp(INSTANT_VIEWS), {
          freshDatabase: true,
          env: { SOVRIUM_DEV_CLOCK: PINNED_NOW },
        })
        await executeQuery(CHECK_ROWS)

        await test.step('APP-PAGES-RELATIVE-DATE-007: the last hour', async () => {
          expect(await monitorsOn(page, 'last-hour')).toEqual(['api-us', 'api-eu', 'database'])
        })

        await test.step('APP-PAGES-RELATIVE-DATE-008: the last day and the last week', async () => {
          expect(await monitorsOn(page, 'last-day')).not.toContain('backup')
          expect(await monitorsOn(page, 'last-week')).toContain('backup')
        })

        await test.step('APP-PAGES-RELATIVE-DATE-010: the records API resolves and refuses', async () => {
          const lastHour = await page.request.get(
            `/api/tables/checks/records?filter=${instantFilter('$now-1h')}`
          )
          expect(lastHour.status()).toBe(200)
          const body: { records: readonly unknown[] } = await lastHour.json()
          expect(body.records).toHaveLength(3)
          const lastYear = await page.request.get(
            `/api/tables/checks/records?filter=${instantFilter('$now-1y')}`
          )
          expect(lastYear.status()).toBe(400)
        })
      }

      {
        await test.step('APP-PAGES-RELATIVE-DATE-015: with no instance zone today is the UTC day, and under a zone $now-1h names the same instant', async () => {
          await startServerWithSchema(tasksApp(DAY_VIEWS), {
            freshDatabase: true,
            env: { SOVRIUM_DEV_CLOCK: '2026-11-24T23:30:00Z' },
          })
          await executeQuery(MIDNIGHT_TASK_ROWS)
          expect(await titlesOn(page, 'today')).toEqual(['Send the November invoices'])

          await startServerWithSchema(checksApp(INSTANT_VIEWS), {
            freshDatabase: true,
            env: { SOVRIUM_DEV_CLOCK: PINNED_NOW, SOVRIUM_TIMEZONE: 'Pacific/Auckland' },
          })
          await executeQuery(CHECK_ROWS)
          expect(await monitorsOn(page, 'last-hour')).toEqual(['api-us', 'api-eu', 'database'])
        })
      }

      {
        await test.step('APP-PAGES-RELATIVE-DATE-011: in an instance set to Paris, $today on a page names the Paris day', async () => {
          await startServerWithSchema(tasksApp(DAY_VIEWS), {
            freshDatabase: true,
            env: PARIS_AFTER_MIDNIGHT,
          })
          await executeQuery(MIDNIGHT_TASK_ROWS)
          expect(await titlesOn(page, 'today')).toEqual(['Book the venue'])
        })

        await test.step('APP-PAGES-RELATIVE-DATE-012: the records API reads $today in the Paris day', async () => {
          const { status, titles } = await titlesFromApi(page, `filter=${dueOnFilter('$today')}`)
          expect(status).toBe(200)
          expect(titles).toEqual(['Book the venue'])
        })

        await test.step('APP-PAGES-RELATIVE-DATE-014: against a datetime field, today begins at Paris midnight', async () => {
          await startServerWithSchema(
            checksApp({
              'since-today': [{ field: 'checked_at', operator: 'gte', value: '$today' }],
              'before-today': [{ field: 'checked_at', operator: 'lt', value: '$today' }],
            }),
            { freshDatabase: true, databaseEngine: 'sqlite', env: PARIS_AFTER_MIDNIGHT }
          )
          await executeQuery([
            `INSERT INTO checks (monitor, checked_at) VALUES
              ('late-evening', '2026-11-24T22:50:00.000Z'),
              ('after-midnight', '2026-11-24T23:10:00.000Z'),
              ('just-now', '2026-11-24T23:25:00.000Z')`,
          ])
          expect(await monitorsOn(page, 'since-today')).toEqual(['after-midnight', 'just-now'])
          expect(await monitorsOn(page, 'before-today')).toEqual(['late-evening'])
        })

        await test.step('APP-PAGES-RELATIVE-DATE-016: against a datetime read through a link, a day starts at the same midnight', async () => {
          await startServerWithSchema(meetingPreparationApp, {
            freshDatabase: true,
            databaseEngine: 'sqlite',
            env: PARIS_AFTER_MIDNIGHT,
          })
          await executeQuery(MEETING_PREPARATION_ROWS)
          expect(await titlesOn(page, 'prepare-after-today')).toEqual([
            'Print the rota',
            'Send the minutes',
          ])
          expect(await titlesOn(page, 'prepare-today')).toEqual(['Test the line'])
        })

        await test.step('APP-PAGES-RELATIVE-DATE-013: in Auckland on 1 December, tomorrow, a week ago and this month count from that day', async () => {
          await startServerWithSchema(tasksApp(DAY_VIEWS), {
            freshDatabase: true,
            env: {
              SOVRIUM_DEV_CLOCK: '2026-11-30T12:00:00Z',
              SOVRIUM_TIMEZONE: 'Pacific/Auckland',
            },
          })
          await executeQuery([
            `INSERT INTO tasks (title, due_on) VALUES
              ('Pay the rent', '2026-11-24'),
              ('Close November', '2026-11-30'),
              ('Open December', '2026-12-01'),
              ('Send the newsletter', '2026-12-02'),
              ('Open the new year', '2027-01-01')`,
          ])
          expect(await titlesOn(page, 'tomorrow')).toEqual(['Send the newsletter'])
          expect(await titlesOn(page, 'a-week-ago')).toEqual(['Pay the rent'])
          expect(await titlesOn(page, 'this-month')).toEqual([
            'Open December',
            'Send the newsletter',
          ])
        })
      }
    }
  )
})
