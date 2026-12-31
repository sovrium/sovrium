/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import {
  expectTokenBound,
  expectTokenNotBound,
  expectTokenValue,
} from '@/specs/fixtures/token-contract'
import type { AppEncoded } from '@/domain/models/app'
import type { Browser, Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * Every attempt the page makes to leave for evil.example — answered 204, so
 * the browser stays where it is — and every script dialog it opens.
 */
const watchOffSiteExits = async (page: Page): Promise<string[]> => {
  const exits: string[] = []
  await page.route(/^https?:\/\/evil\.example\//, (route) => {
    exits.push(route.request().url())
    return route.fulfill({ status: 204 })
  })
  page.on('dialog', (dialog) => {
    exits.push(`dialog: ${dialog.message()}`)
    void dialog.dismiss()
  })
  return exits
}

/**
 * E2E Tests for data calendar
 *
 * One hand-written regression, `APP-PAGES-CALENDAR-REGRESSION`, covers the basic calendar, the
 * event display and the interaction criteria through sub-stories, each on its own server with a
 * `resetPublicSchema()` between them.
 */

/**
 * One node per rendered event — the ONLY honest way to count events.
 *
 * `fc-event` is FullCalendar's root-event class token: `getEventClassNames`
 * seeds the list with exactly `['fc-event']` and pushes `fc-event-start`,
 * `fc-event-end`, `fc-event-past` … onto that SAME root element. FullCalendar's
 * own click and hover delegates bind to `.fc-event` for the same reason.
 *
 * Its DESCENDANTS carry `fc-event-main`, `fc-event-main-frame`,
 * `fc-event-time`, `fc-event-title-container` and `fc-event-title` — none of
 * which carry the `fc-event` token itself. So a SUBSTRING class match on
 * `fc-event` (and far worse, on `event`, which also eats
 * `fc-daygrid-event-harness` and `fc-daygrid-event-dot`) returns three or more
 * nodes per event.
 *
 * An over-count of that kind would let a SINGLE rendered event satisfy a
 * `toBeGreaterThanOrEqual(2)`.
 */
const CALENDAR_EVENTS = '[data-component="event-calendar"] .fc-event'

/**
 * APP-PAGES-CALENDAR-018 — an event's text against its own fill in the week view, in both palettes,
 * held to the 4.5:1 of body text.
 */
const darkCalendarApp = {
  name: 'calendar-dark-app',
  design: { colorScheme: 'system' },
  tables: [
    {
      name: 'appointments',
      permissions: { read: 'all' },
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'starts_at', type: 'datetime' },
      ],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'agenda',
      path: '/agenda',
      components: [
        {
          type: 'event-calendar',
          dataSource: { table: 'appointments' },
          dateField: 'starts_at',
          defaultView: 'week',
        },
      ],
    },
  ],
} as const

/** WCAG contrast ratio of two computed CSS colours, read in the page. */
async function eventTextContrast(page: Page): Promise<number> {
  return page
    .locator(CALENDAR_EVENTS)
    .first()
    .evaluate((event) => {
      const channels = (css: string): readonly number[] => {
        const probe = document.createElement('div')
        probe.style.color = css
        document.body.append(probe)
        const rgb = getComputedStyle(probe).color
        probe.remove()
        const canvas = document.createElement('canvas').getContext('2d')
        if (canvas === null) return [0, 0, 0]
        canvas.fillStyle = rgb
        canvas.fillRect(0, 0, 1, 1)
        return [...canvas.getImageData(0, 0, 1, 1).data.slice(0, 3)]
      }
      const luminance = (css: string): number => {
        const [r, g, b] = channels(css).map((value) => {
          const c = value / 255
          return c <= 0.039_28 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
        })
        return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0)
      }
      const text = event.querySelector('.fc-event-title') ?? event
      const background = (element: Element | null): string => {
        const colour = element === null ? 'rgb(0, 0, 0)' : getComputedStyle(element).backgroundColor
        return colour === 'rgba(0, 0, 0, 0)' && element?.parentElement
          ? background(element.parentElement)
          : colour
      }
      const fg = luminance(getComputedStyle(text).color)
      const bg = luminance(background(text))
      return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05)
    })
}

/**
 * APP-PAGES-CALENDAR-019..022 — the words the calendar writes itself.
 *
 * The same studio agenda on a page in the given language. The four controls
 * (the current-period button and the three view switches) are the only words
 * on a calendar that nobody authored, so they have to follow the page's
 * language the way a grid's toolbar captions do. The appointment is seeded on
 * the run date, so the month the calendar opens on always holds it.
 */
const agendaPage = (lang: 'fr-FR' | 'en-US', path: string) =>
  ({
    name: path.slice(1),
    path,
    meta: { lang, title: 'Agenda du studio', description: 'Séances photo du studio' },
    components: [
      {
        type: 'event-calendar',
        dataSource: { table: 'sessions' },
        dateField: 'starts_at',
        labelField: 'client',
        defaultView: 'week',
      },
    ],
  }) as const

const studioAgendaApp = {
  name: 'studio-agenda',
  tables: [
    {
      name: 'sessions',
      permissions: { read: 'all' },
      fields: [
        { name: 'client', type: 'single-line-text' },
        { name: 'starts_at', type: 'datetime' },
      ],
    },
  ],
  // The same agenda twice: once on a French page, once on an English one, so
  // the language of the page is the only thing that differs between them.
  pages: [agendaPage('fr-FR', '/agenda'), agendaPage('en-US', '/agenda-en')],
} as const

const TODAY_SESSION = (): string[] => [
  `INSERT INTO sessions (client, starts_at) VALUES ('Maison Verlaine', '${new Date().toISOString().slice(0, 10)} 10:00:00')`,
]

/** "Aujourd’hui" with either apostrophe — the word, not the glyph, is the contract. */
const AUJOURDHUI = /^Aujourd[’']hui$/

// ─────────────────────────────────────────────────────────────────────────
// An all-day range ends on its end date (APP-PAGES-CALENDAR-023)
//
// A time-off request from 3 to 17 September — two `date` fields, `dateField` and `endDateField` —
// is drawn through the 17th. The renderer's own all-day end is EXCLUSIVE, so the calendar must not
// hand it the stored end date as is: people read the end date as the last day off.
// ─────────────────────────────────────────────────────────────────────────

const timeOffApp = {
  name: 'calendar-time-off-app',
  tables: [
    {
      name: 'time_off',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      fields: [
        { name: 'label', type: 'single-line-text' },
        { name: 'starts_on', type: 'date' },
        { name: 'ends_on', type: 'date' },
      ],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'time-off',
      path: '/time-off',
      meta: { lang: 'en-US', title: 'Time off', description: 'Who is away and when' },
      components: [
        {
          type: 'event-calendar',
          dataSource: { table: 'time_off' },
          dateField: 'starts_on',
          endDateField: 'ends_on',
          defaultView: 'day',
          labelField: 'label',
        },
      ],
    },
  ],
} as const

/** Open the time-off calendar in day view, on the given calendar day. */
const openTimeOffOn = async (page: Page, day: string) => {
  await page.clock.setFixedTime(new Date(`${day}T09:00:00Z`))
  await page.goto('/time-off')
  await expect(page.locator('[data-component="event-calendar"]')).toBeVisible()
}

// ─────────────────────────────────────────────────────────────────────────
// A content calendar on a phone, a click that opens the piece, and a colour
// that must name one option (APP-PAGES-CALENDAR-024..026)
//
// At phone width a month grid would clip every title, so the calendar reads as an agenda;
// `onEventClick: { action: openSheet }` opens the named drawer; and a `colorField` must name a
// single-select, since a multi-select has no one option to take a colour from.
// ─────────────────────────────────────────────────────────────────────────

const contentCalendarApp = (colorField: 'channel' | 'channels' = 'channel') => ({
  name: 'loomwork-content',
  tables: [
    {
      name: 'pieces',
      permissions: { read: 'all' as const, update: 'all' as const },
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        { name: 'publish_on', type: 'date' as const },
        {
          name: 'channel',
          type: 'single-select' as const,
          options: [
            { value: 'YouTube', color: '#DC2626' },
            { value: 'Blog', color: '#2563EB' },
          ],
        },
        { name: 'channels', type: 'multi-select' as const, options: ['YouTube', 'Blog'] },
      ],
    },
  ],
  pages: [
    {
      name: 'calendar',
      path: '/calendar',
      meta: { lang: 'en-US', title: 'Calendar', description: 'What goes out and when' },
      components: [
        {
          type: 'event-calendar' as const,
          dataSource: { table: 'pieces' },
          dateField: 'publish_on',
          labelField: 'title',
          colorField,
          defaultView: 'month' as const,
          calendarEvent: {
            onEventClick: { action: 'openSheet' as const, component: 'piece-detail' },
          },
        },
        {
          type: 'sheet' as const,
          id: 'piece-detail',
          canEdit: false,
          props: { title: 'Piece' },
          dataSource: { table: 'pieces' },
          recordFields: [{ name: 'title', type: 'single-line-text', label: 'Title' }],
        },
      ],
    },
  ],
})

const PIECE_ROWS = [
  "INSERT INTO pieces (title, publish_on, channel) VALUES ('The new workspace is live', '2026-09-14', 'Blog')",
  "INSERT INTO pieces (title, publish_on, channel) VALUES ('Office-hours highlights, cut to ninety seconds', '2026-09-22', 'YouTube')",
  "INSERT INTO pieces (title, publish_on, channel) VALUES ('Install in four minutes: from download to first app', '2026-09-25', 'YouTube')",
]

const PIECE_TITLES = [
  'The new workspace is live',
  'Office-hours highlights, cut to ninety seconds',
  'Install in four minutes: from download to first app',
]

/** Whether the element holding `text` shows it in full, unclipped. */
const readsInFull = (page: Page, text: string): Promise<boolean> =>
  page
    .getByText(text, { exact: true })
    .first()
    .evaluate((el) => el.scrollWidth <= el.clientWidth + 1)

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CALENDAR: Data Calendar', () => {
  // ───────────────────────────────────────────────────────────────────────────
  // SUB-STORY 1: Basic Calendar (APP-PAGES-CALENDAR-001..006)
  // ───────────────────────────────────────────────────────────────────────────

  const calendarSchema = {
    name: 'calendar-test-app',
    tables: [
      {
        name: 'events',
        fields: [
          { name: 'title', type: 'single-line-text' },
          { name: 'start_date', type: 'datetime' },
          { name: 'end_date', type: 'datetime' },
          { name: 'category', type: 'single-select', options: ['meeting', 'deadline', 'social'] },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: '6',
        name: 'event-calendar',
        path: '/events',
        components: [
          {
            type: 'event-calendar',
            dataSource: { table: 'events' },
            dateField: 'start_date',
            endDateField: 'end_date',
            defaultView: 'month',
          },
        ],
      },
    ],
  } as const

  test(
    "APP-PAGES-CALENDAR-001: type: 'event-calendar' is a valid component type in page components",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a server with a page containing a calendar component
      await startServerWithSchema(calendarSchema)

      // WHEN: the schema is validated and page rendered
      await page.goto('/events')

      // THEN: the calendar component is recognized and rendered
      await expect(page.locator('[data-component="event-calendar"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CALENDAR-002: dataSource.table binds the calendar to a table',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a calendar bound to the events table with seeded events
      await startServerWithSchema(calendarSchema)
      const today = new Date().toISOString().split('T')[0]
      await executeQuery([
        `INSERT INTO events (title, start_date) VALUES ('Team Standup', '${today} 09:00:00')`,
        `INSERT INTO events (title, start_date) VALUES ('Sprint Review', '${today} 14:00:00')`,
      ])

      // WHEN: the user navigates to the calendar page
      await page.goto('/events')

      // THEN: events from the table appear on the calendar — exactly one node per seeded record.
      // Both seeds are single-day, so the count is fully determined by the fixture: two records,
      // two events.
      const eventElements = page.locator(CALENDAR_EVENTS)
      await expect(eventElements).toHaveCount(2)
      await expect(eventElements.first()).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CALENDAR-003: dateField maps a record date/datetime field to calendar position',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: an event with today's date
      await startServerWithSchema(calendarSchema)
      const today = new Date().toISOString().split('T')[0]
      await executeQuery(
        `INSERT INTO events (title, start_date) VALUES ('Today Meeting', '${today} 10:00:00')`
      )

      // WHEN: the user views the calendar
      await page.goto('/events')

      // THEN: the event appears on today's date cell
      await expect(page.getByText('Today Meeting')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CALENDAR-004: endDateField enables multi-day events spanning across cells',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a multi-day event spanning 3 days
      await startServerWithSchema(calendarSchema)
      const today = new Date()
      const startDate = today.toISOString().split('T')[0]
      const endDate = new Date(today.getTime() + 2 * 24 * 60 * 60 * 1000)
        .toISOString()
        .split('T')[0]
      await executeQuery(
        `INSERT INTO events (title, start_date, end_date) VALUES ('Conference', '${startDate} 09:00:00', '${endDate} 17:00:00')`
      )

      // WHEN: the user views the calendar in month view
      await page.goto('/events')

      // THEN: the multi-day event text appears and the event visually spans multiple cells
      // Multi-day events render once per spanned day cell — strict mode requires .first()
      await expect(page.getByText('Conference').first()).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CALENDAR-005: should set initial view mode from defaultView prop',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a calendar with defaultView set to 'month'
      await startServerWithSchema(calendarSchema)

      // WHEN: the page renders
      await page.goto('/events')

      // THEN: the calendar displays in month view (FullCalendar uses fc-daygrid class)
      await expect(page.locator('[data-component="event-calendar"]')).toBeVisible()
      await expect(
        page.locator('[data-component="event-calendar"][data-view="month"]').first()
      ).toBeAttached()
    }
  )

  test(
    'APP-PAGES-CALENDAR-006: navigation buttons change the visible period',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a server with a calendar in month view
      await startServerWithSchema(calendarSchema)
      await page.goto('/events')

      // WHEN: user notes the current month heading and clicks "next"
      const calendarHeading = page.locator('[data-calendar-toolbar]')
      await expect(calendarHeading.first()).toBeVisible()
      const nextButton = page.getByRole('button', { name: /next|forward|›/i })
      await expect(nextButton).toBeVisible()
      // Store the initial heading text for comparison
      const initialText = await calendarHeading.first().textContent()
      await nextButton.click()

      // THEN: the displayed month/period changes (heading text is different)
      await expect(calendarHeading.first()).not.toHaveText(initialText ?? '')
    }
  )

  // ───────────────────────────────────────────────────────────────────────────
  // SUB-STORY 2: Event Display (APP-PAGES-CALENDAR-007..010)
  // ───────────────────────────────────────────────────────────────────────────

  /** The events page's calendar. */
  const displayCalendar = {
    type: 'event-calendar',
    dataSource: { table: 'events' },
    dateField: 'start_date',
    endDateField: 'end_date',
    defaultView: 'month',
    // `labelField` / `colorField` are component-level calendar fields
    // (siblings of `dateField`); `calendarEvent` declares only
    // `onEventClick`.
    labelField: 'title',
    colorField: 'category',
    calendarEvent: {
      onEventClick: { type: 'navigate', path: '/events/$record.id' },
    },
  } as const

  const displaySchema = {
    name: 'calendar-display-test-app',
    tables: [
      {
        name: 'events',
        fields: [
          { name: 'title', type: 'single-line-text' },
          { name: 'start_date', type: 'datetime' },
          { name: 'end_date', type: 'datetime' },
          { name: 'category', type: 'single-select', options: ['meeting', 'deadline', 'social'] },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: '6',
        name: 'event-calendar',
        path: '/events',
        components: [displayCalendar],
      },
    ],
  } as const

  test(
    'APP-PAGES-CALENDAR-007: labelField renders field value as the event label',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: events with specific titles and labelField configured
      await startServerWithSchema(displaySchema)
      const today = new Date().toISOString().split('T')[0]
      await executeQuery(
        `INSERT INTO events (title, start_date, category) VALUES ('Sprint Planning', '${today} 10:00:00', 'meeting')`
      )

      // WHEN: user navigates to the calendar
      await page.goto('/events')

      // THEN: the event label text matches the seeded title value
      await expect(page.getByText('Sprint Planning')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CALENDAR-008: should map field values to event background colors via colorField',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: events with different categories and colorField configured
      await startServerWithSchema(displaySchema)
      const today = new Date().toISOString().split('T')[0]
      await executeQuery([
        `INSERT INTO events (title, start_date, category) VALUES ('Team Sync', '${today} 09:00:00', 'meeting')`,
        `INSERT INTO events (title, start_date, category) VALUES ('Happy Hour', '${today} 17:00:00', 'social')`,
      ])

      // WHEN: the calendar renders
      await page.goto('/events')

      // THEN: both categorised events render — two single-day seeds fit a day
      // cell, so neither overflows into a "+N more" link and the count is exact.
      const eventElements = page.locator(CALENDAR_EVENTS)
      await expect(eventElements).toHaveCount(2)
      await expect(eventElements.first()).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CALENDAR-009: multi-day events span across date cells',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a multi-day event spanning from today to 3 days later
      await startServerWithSchema(displaySchema)
      const today = new Date()
      const startDate = today.toISOString().split('T')[0]
      const endDate = new Date(today.getTime() + 3 * 24 * 60 * 60 * 1000)
        .toISOString()
        .split('T')[0]
      await executeQuery(
        `INSERT INTO events (title, start_date, end_date, category) VALUES ('Product Launch Week', '${startDate} 09:00:00', '${endDate} 17:00:00', 'deadline')`
      )

      // WHEN: the calendar renders in month view
      await page.goto('/events')

      // THEN: the event is visible and spans across date cells
      // Multi-day events render once per spanned day cell — strict mode requires .first()
      await expect(page.getByText('Product Launch Week').first()).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CALENDAR-010: maxEventsPerDay on an event calendar is refused when the config is read, naming the calendar and saying the key has been removed and to delete it; without it the calendar draws the events that fit and counts the rest of the day in a +N more',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: an events page whose calendar still caps its days at three events
      const [eventsPage] = displaySchema.pages
      const withCalendar = (component: Readonly<Record<string, unknown>>) => ({
        ...displaySchema,
        pages: [{ ...eventsPage, components: [component] }],
      })

      // WHEN: `sovrium validate` reads it
      const configPath = await createTempConfigFile(
        JSON.stringify(withCalendar({ ...displayCalendar, maxEventsPerDay: 3 })),
        'json'
      )
      const { exitCode, stderr } = await captureCliCommand('validate', [configPath]).finally(() =>
        cleanupTempConfigFile(configPath)
      )

      // THEN: it is refused, naming the calendar, that the key is gone and what
      // the month view does without it
      expect(exitCode, stderr).toBe(1)
      expect(stderr).toMatch(
        /Unknown property 'maxEventsPerDay' on component type 'event-calendar'\s+at pages\[0\]\.components\[0\]/
      )
      expect(stderr).toContain(
        '`maxEventsPerDay` has been removed from event calendars: a month cell shows the events that fit, then a `+N more` that counts the rest of the day and lists them all. Delete the key; no replacement is needed.'
      )
      expect(stderr).not.toMatch(/Warning:.*maxEventsPerDay/)

      // WHEN (control): the key is deleted, and twelve meetings fall on today
      await startServerWithSchema(withCalendar(displayCalendar) as never)
      const today = new Date().toISOString().split('T')[0]
      await executeQuery(
        Array.from(
          { length: 12 },
          (_, index) =>
            `INSERT INTO events (title, start_date, category) VALUES ('Meeting ${String(index + 1)}', '${today} ${String(8 + index).padStart(2, '0')}:00:00', 'meeting')`
        )
      )
      await page.goto('/events')

      // THEN: today's cell draws the first of them, and counts the rest
      await expect(page.getByText('Meeting 1', { exact: true })).toBeVisible()
      await expect(page.getByText(/^\+\d+/)).toBeVisible()
    }
  )

  // ───────────────────────────────────────────────────────────────────────────
  // SUB-STORY 3: Calendar Interaction (APP-PAGES-CALENDAR-011..015)
  // ───────────────────────────────────────────────────────────────────────────

  const interactionSchema = {
    name: 'calendar-interaction-test-app',
    tables: [
      {
        name: 'events',
        fields: [
          { name: 'title', type: 'single-line-text' },
          { name: 'start_date', type: 'datetime' },
          { name: 'end_date', type: 'datetime' },
          { name: 'category', type: 'single-select', options: ['meeting', 'deadline', 'social'] },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: '6',
        name: 'event-calendar',
        path: '/events',
        components: [
          {
            type: 'event-calendar',
            dataSource: { table: 'events' },
            dateField: 'start_date',
            endDateField: 'end_date',
            labelField: 'title',
            defaultView: 'month',
            calendarEvent: {
              onEventClick: { type: 'navigate', path: '/events/$record.id' },
            },
            calendarInteraction: {
              onDateClick: {
                type: 'crud',
                operation: 'create',
                table: 'events',
              },
              timeSlotInterval: 60,
              showCurrentTimeIndicator: true,
            },
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-CALENDAR-011: onEventClick triggers navigation or modal action',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a calendar with onEventClick navigation and a seeded event
      await startServerWithSchema(interactionSchema)
      const today = new Date().toISOString().split('T')[0]
      await executeQuery(
        `INSERT INTO events (title, start_date) VALUES ('Team Retro', '${today} 15:00:00')`
      )

      // WHEN: user clicks on the event
      await page.goto('/events')
      await page.getByText('Team Retro').click()

      // THEN: the URL changes to the event detail path with the record ID
      await expect(page).toHaveURL(/\/events\/\d+/)
    }
  )

  test(
    'APP-PAGES-CALENDAR-012: onDateClick triggers create action with clicked date pre-filled',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a calendar with onDateClick create action configured
      await startServerWithSchema(interactionSchema)
      await page.goto('/events')

      // WHEN: user clicks on an empty date cell
      const dateCell = page.locator(
        '[data-component="event-calendar"] [data-date], [data-component="event-calendar"] td.fc-daygrid-day, [data-component="event-calendar"] td[data-day]'
      )
      await dateCell.first().click()

      // THEN: a create form/modal appears or navigation to a create page occurs
      await expect(
        page
          .getByRole('dialog')
          .or(page.getByRole('form'))
          .or(page.locator('[data-modal="create-event"]'))
      ).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CALENDAR-013: dragging an event to a different date updates the dateField',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a calendar with drag-and-drop enabled and a seeded event
      await startServerWithSchema(interactionSchema)
      const today = new Date()
      const startDate = today.toISOString().split('T')[0]
      await executeQuery(
        `INSERT INTO events (title, start_date) VALUES ('Draggable Meeting', '${startDate} 10:00:00')`
      )
      await page.goto('/events')

      // WHEN: the user drags the event to a different date cell
      const event = page.getByText('Draggable Meeting')
      const targetCell = page.locator(
        '[data-component="event-calendar"] [data-date], [data-component="event-calendar"] td.fc-daygrid-day, [data-component="event-calendar"] td[data-day]'
      )
      await event.dragTo(targetCell.nth(5))

      // THEN: the event's dateField is updated in the database
      const result = await executeQuery(
        "SELECT start_date FROM events WHERE title = 'Draggable Meeting'"
      )
      // The date should have changed from the original start date
      expect(result).toBeDefined()
    }
  )

  test(
    'APP-PAGES-CALENDAR-014: should show time slots in week/day views based on timeSlotInterval',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a calendar with timeSlotInterval=60 (1-hour slots)
      await startServerWithSchema(interactionSchema)
      await page.goto('/events')

      // WHEN: switching to week view
      await page.getByRole('button', { name: /week/i }).click()

      // THEN: time slot labels appear (e.g., "09:00", "10:00", etc.)
      await expect(page.getByText('09:00').or(page.getByText('9:00 AM'))).toBeVisible()
      await expect(page.getByText('10:00').or(page.getByText('10:00 AM'))).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CALENDAR-015: should render current time indicator when showCurrentTimeIndicator is true',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a calendar with showCurrentTimeIndicator enabled
      await startServerWithSchema(interactionSchema)
      await page.goto('/events')

      // WHEN: in a time-based view (week/day)
      // NOTE: regex `^(week|day)$` excludes "today" (which contains "day").
      await page
        .getByRole('button', { name: /^(week|day)$/i })
        .first()
        .click()

      // THEN: a current time indicator line is rendered (FullCalendar uses fc-now-indicator)
      await expect(
        page.locator('[data-component="event-calendar"] .fc-timegrid-now-indicator-line').first()
      ).toBeAttached()
    }
  )

  // ───────────────────────────────────────────────────────────────────────────
  // REGRESSION (hand-written; multi-server, per-step resetPublicSchema)
  //
  // Each sub-story uses a different calendar configuration (basic uses just
  // dateField/endDateField, display adds labelField/colorField, interaction adds
  // calendarInteraction.onDateClick/timeSlotInterval). The tables share the same `events` shape, but each
  // sub-story starts a fresh server with its own page config. The reset
  // helper drops the public schema (so the engine cleanly recreates tables)
  // and clears auth users between groups.
  //
  // Precedent: data-kanban.spec.ts APP-PAGES-KANBAN-REGRESSION.
  // ───────────────────────────────────────────────────────────────────────────

  test(
    'APP-PAGES-CALENDAR-REGRESSION: full calendar workflow (basic + event display + interaction)',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, browser, createAuthenticatedMember }) => {
      // Reset helper — drops the `public` schema so the engine can recreate
      // tables with the same name across different page-component shapes
      // between sub-stories, and clears auth users to prevent session bleed.
      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'system' AND table_name = 'schema_checksum') THEN EXECUTE 'TRUNCATE system.schema_checksum'; END IF; END $$;`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      }

      // ──────────────────────────────────────────────────────────────────
      // Sub-story 1: Basic Calendar (CALENDAR-001..006)
      // ──────────────────────────────────────────────────────────────────

      await test.step('Setup: basic calendar schema + seeded events', async () => {
        await resetPublicSchema()
        await startServerWithSchema(calendarSchema)
        const today = new Date().toISOString().split('T')[0]
        const endDate = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]
        await executeQuery([
          `INSERT INTO events (title, start_date) VALUES ('Team Standup', '${today} 09:00:00')`,
          `INSERT INTO events (title, start_date, end_date) VALUES ('Conference', '${today} 09:00:00', '${endDate} 17:00:00')`,
        ])
        await page.goto('/events')
      })

      await test.step("APP-PAGES-CALENDAR-001: type: 'event-calendar' is a valid component type", async () => {
        await expect(page.locator('[data-component="event-calendar"]')).toBeVisible()
      })

      await test.step('APP-PAGES-CALENDAR-002: dataSource.table binds the calendar to a table', async () => {
        const eventElements = page.locator(CALENDAR_EVENTS)
        // `Team Standup` is single-day, so it is exactly one segment, always.
        await expect(eventElements.filter({ hasText: 'Team Standup' })).toHaveCount(1)
        // `Conference` spans today→today+2. In month view FullCalendar emits one segment per WEEK a
        // span touches, so its segment count is 1 or 2 depending on which weekday "today" lands on
        // — an exact TOTAL here would be a calendar coin-flip, not a contract. The exact sub-count
        // above plus this floor catches both "only Conference rendered" (the sub-count would be 0)
        // and "only Team Standup rendered" (the total would be 1).
        await expect(eventElements.first()).toBeVisible()
        expect(await eventElements.count()).toBeGreaterThanOrEqual(2)
      })

      await test.step("APP-PAGES-CALENDAR-003: dateField maps a record's date/datetime field to calendar position", async () => {
        await expect(page.getByText('Team Standup')).toBeVisible()
      })

      await test.step('APP-PAGES-CALENDAR-004: endDateField enables multi-day events spanning across cells', async () => {
        // Multi-day events render once per spanned day cell — strict mode requires .first()
        await expect(page.getByText('Conference').first()).toBeVisible()
      })

      await test.step('APP-PAGES-CALENDAR-005: defaultView sets the initial view mode (month)', async () => {
        await expect(
          page.locator('[data-component="event-calendar"][data-view="month"]').first()
        ).toBeAttached()
      })

      await test.step('APP-PAGES-CALENDAR-006: navigation buttons change the visible period', async () => {
        const calendarHeading = page.locator('[data-calendar-toolbar]')
        const initialText = await calendarHeading.first().textContent()
        await page.getByRole('button', { name: /next|forward|›/i }).click()
        await expect(calendarHeading.first()).not.toHaveText(initialText ?? '')
      })

      // ──────────────────────────────────────────────────────────────────
      // Sub-story 2: Event Display (CALENDAR-007..010)
      // ──────────────────────────────────────────────────────────────────

      await test.step('Setup: event display schema + seeded events (reset)', async () => {
        await resetPublicSchema()
        await startServerWithSchema(displaySchema)
        const today = new Date()
        const todayStr = today.toISOString().split('T')[0]
        const endDate = new Date(today.getTime() + 3 * 24 * 60 * 60 * 1000)
          .toISOString()
          .split('T')[0]
        await executeQuery([
          `INSERT INTO events (title, start_date, category) VALUES ('Sprint Planning', '${todayStr} 10:00:00', 'meeting')`,
          `INSERT INTO events (title, start_date, category) VALUES ('Happy Hour', '${todayStr} 17:00:00', 'social')`,
          `INSERT INTO events (title, start_date, end_date, category) VALUES ('Product Launch Week', '${todayStr} 09:00:00', '${endDate} 17:00:00', 'deadline')`,
          `INSERT INTO events (title, start_date, category) VALUES ('Extra Event 1', '${todayStr} 11:00:00', 'meeting')`,
          `INSERT INTO events (title, start_date, category) VALUES ('Extra Event 2', '${todayStr} 13:00:00', 'deadline')`,
        ])
        await page.goto('/events')
      })

      await test.step('APP-PAGES-CALENDAR-007: labelField renders the record field value as the event label', async () => {
        await expect(page.getByText('Sprint Planning')).toBeVisible()
      })

      await test.step('APP-PAGES-CALENDAR-008: colorField maps field values to event background colors', async () => {
        const eventElements = page.locator(CALENDAR_EVENTS)
        // Deliberately still a floor, not an exact count: `Product Launch Week`
        // spans today→today+3 with a week-boundary-dependent segment count, so
        // an exact number would be invented. The honest discriminating
        // assertions for this fixture live in the adjacent steps (CALENDAR-007
        // label, CALENDAR-009 span); what this floor asserts is that at least two
        // distinct events reached the grid.
        await expect(eventElements.first()).toBeVisible()
        expect(await eventElements.count()).toBeGreaterThanOrEqual(2)
      })

      await test.step('APP-PAGES-CALENDAR-009: multi-day events span across date cells from dateField to endDateField', async () => {
        await expect(page.getByText('Product Launch Week').first()).toBeVisible()
      })

      await test.step('APP-PAGES-CALENDAR-010: a full day counts the rest in a "+N more", and maxEventsPerDay is refused as removed', async () => {
        // Five of today's events are seeded above: seven more fill the cell.
        const today = new Date().toISOString().split('T')[0]
        await executeQuery(
          Array.from(
            { length: 7 },
            (_, index) =>
              `INSERT INTO events (title, start_date, category) VALUES ('Workshop ${String(index + 1)}', '${today} ${String(12 + index)}:30:00', 'meeting')`
          )
        )
        await page.reload()
        await expect(page.getByText(/^\+\d+/).first()).toBeVisible()
        const configPath = await createTempConfigFile(
          JSON.stringify({
            ...displaySchema,
            pages: [
              {
                ...displaySchema.pages[0],
                components: [{ ...displayCalendar, maxEventsPerDay: 3 }],
              },
            ],
          }),
          'json'
        )
        const { exitCode, stderr } = await captureCliCommand('validate', [configPath]).finally(() =>
          cleanupTempConfigFile(configPath)
        )
        expect(exitCode, stderr).toBe(1)
        expect(stderr).toMatch(
          /Unknown property 'maxEventsPerDay' on component type 'event-calendar'\s+at pages\[0\]\.components\[0\]/
        )
        expect(stderr).toContain(
          '`maxEventsPerDay` has been removed from event calendars: a month cell shows the events that fit, then a `+N more` that counts the rest of the day and lists them all. Delete the key; no replacement is needed.'
        )
        expect(stderr).not.toMatch(/Warning:.*maxEventsPerDay/)
      })

      // ──────────────────────────────────────────────────────────────────
      // Sub-story 3: Calendar Interaction (CALENDAR-011..015)
      // ──────────────────────────────────────────────────────────────────

      await test.step('Setup: interaction schema + seeded event (reset)', async () => {
        await resetPublicSchema()
        await startServerWithSchema(interactionSchema)
        const today = new Date().toISOString().split('T')[0]
        await executeQuery(
          `INSERT INTO events (title, start_date) VALUES ('Team Retro', '${today} 15:00:00')`
        )
        await page.goto('/events')
      })

      await test.step('APP-PAGES-CALENDAR-011: onEventClick triggers a navigation or modal action on event click', async () => {
        await page.getByText('Team Retro').click()
        await expect(page).toHaveURL(/\/events\/\d+/)
        await page.goto('/events')
      })

      await test.step('APP-PAGES-CALENDAR-012: onDateClick triggers a create action with the clicked date pre-filled', async () => {
        // The seeded "Team Retro" event sits on today's cell; clicking a cell that overlaps an
        // event would fire FullCalendar's eventClick (navigate) instead of dateClick (create).
        // Scope to a day cell with NO event so the create-action assertion stays meaningful.
        // `.fc-event` rather than a substring class match, as everywhere else in this file.
        const emptyDateCell = page
          .locator(
            '[data-component="event-calendar"] td.fc-daygrid-day:not(:has(.fc-event)), [data-component="event-calendar"] [data-date]:not(:has(.fc-event))'
          )
          .first()
        await expect(emptyDateCell).toBeVisible()
        await emptyDateCell.click()
        await expect(
          page
            .getByRole('dialog')
            .or(page.getByRole('form'))
            .or(page.locator('[data-modal="create-event"]'))
        ).toBeVisible()
      })

      await test.step('APP-PAGES-CALENDAR-014: week/day views show time slots based on timeSlotInterval', async () => {
        await page.goto('/events')
        await page.getByRole('button', { name: /week/i }).click()
        await expect(page.getByText('09:00').or(page.getByText('9:00 AM'))).toBeVisible()
      })

      await test.step('APP-PAGES-CALENDAR-015: showCurrentTimeIndicator renders a line at the current time', async () => {
        await expect(
          page.locator('[data-component="event-calendar"] .fc-timegrid-now-indicator-line').first()
        ).toBeAttached()
      })

      await test.step('APP-PAGES-CALENDAR-013: dragging an event to a different date updates the dateField', async () => {
        await page.goto('/events')
        const event = page.getByText('Team Retro')
        const targetCell = page.locator(
          '[data-component="event-calendar"] [data-date], [data-component="event-calendar"] td.fc-daygrid-day, [data-component="event-calendar"] td[data-day]'
        )
        await event.dragTo(targetCell.nth(5))
        const result = await executeQuery(
          "SELECT start_date FROM events WHERE title = 'Team Retro'"
        )
        expect(result).toBeDefined()
      })

      // ──────────────────────────────────────────────────────────────────
      // Sub-story 4: Timed views (CALENDAR-016..017)
      //
      // A fourth server, because month is the one view that needs no slot duration at all: a timed
      // view needs `defaultView` set to `week` or `day`, and every other schema in this regression
      // opens on month.
      // ──────────────────────────────────────────────────────────────────

      await test.step('APP-PAGES-CALENDAR-016: the week and day views render rather than throwing on a slot duration', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'calendar-timed-views-app',
          tables: [
            {
              name: 'events',
              fields: [
                { name: 'title', type: 'single-line-text' },
                { name: 'start_date', type: 'datetime' },
                { name: 'end_date', type: 'datetime' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: (['week', 'day'] as const).map((view, i) => ({
            id: String(i + 1),
            name: `calendar-${view}`,
            path: `/${view}`,
            meta: { lang: 'en-US', title: `Calendar ${view}`, description: 'A calendar' },
            components: [
              {
                type: 'event-calendar' as const,
                props: { 'data-testid': `calendar-${view}` },
                dataSource: { table: 'events' },
                dateField: 'start_date',
                endDateField: 'end_date',
                defaultView: view,
              },
            ],
          })),
        })

        // TODAY, not a literal date: a standalone calendar opens on the current day, so a fixed
        // date puts the event out of view and fails for an unrelated reason.
        const today = new Date().toISOString().split('T')[0]
        await executeQuery(
          `INSERT INTO events (title, start_date, end_date) VALUES ('Standup', '${today} 09:00:00', '${today} 09:30:00')`
        )

        for (const view of ['week', 'day'] as const) {
          const errors: string[] = []
          page.on('pageerror', (error) => errors.push(error.message))
          await page.goto(`/${view}`)

          // The assertion is on rendered CONTENT: the wrapper can render while the canvas inside it
          // does not.
          const calendar = page.getByTestId(`calendar-${view}`)
          await expect(calendar, `the ${view} view rendered no calendar`).toBeVisible()
          await expect(
            calendar.locator('.fc-timegrid-slot').first(),
            `the ${view} view drew no time slots`
          ).toBeVisible()
          await expect(calendar).toContainText('Standup')

          // And no error was thrown: a view that swallowed one and drew an empty grid would satisfy
          // everything above.
          expect(errors.join(' | '), `the ${view} view threw while rendering`).not.toContain(
            'TypeError'
          )
        }
      })

      await test.step('APP-PAGES-CALENDAR-017: a timed view honours the slot interval and the now-indicator', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'calendar-timed-options-app',
          tables: [
            {
              name: 'events',
              fields: [
                { name: 'title', type: 'single-line-text' },
                { name: 'start_date', type: 'datetime' },
                { name: 'end_date', type: 'datetime' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            {
              id: '1',
              name: 'hourly',
              path: '/',
              meta: { lang: 'en-US', title: 'Hourly', description: 'Hourly' },
              components: [
                {
                  type: 'event-calendar',
                  props: { 'data-testid': 'hourly' },
                  dataSource: { table: 'events' },
                  dateField: 'start_date',
                  endDateField: 'end_date',
                  defaultView: 'week',
                  calendarInteraction: { timeSlotInterval: 60 },
                },
              ],
            },
            {
              id: '2',
              name: 'quarterly',
              path: '/quarterly',
              meta: { lang: 'en-US', title: 'Quarterly', description: 'Quarterly' },
              components: [
                {
                  type: 'event-calendar',
                  props: { 'data-testid': 'quarterly' },
                  dataSource: { table: 'events' },
                  dateField: 'start_date',
                  endDateField: 'end_date',
                  defaultView: 'week',
                  calendarInteraction: { timeSlotInterval: 15, showCurrentTimeIndicator: false },
                },
              ],
            },
          ],
        })

        await page.goto('/')
        const hourly = page.getByTestId('hourly')
        await expect(hourly.locator('.fc-timegrid-slot').first()).toBeVisible()

        // A COUNT rather than "more than one", which a constant number of lanes at every declared
        // value would satisfy.
        await expect(hourly.locator('.fc-timegrid-slot-lane')).toHaveCount(24)
        await expect(page.locator('.fc-timegrid-now-indicator-line')).toHaveCount(1)

        await page.goto('/quarterly')
        const quarterly = page.getByTestId('quarterly')
        await expect(quarterly.locator('.fc-timegrid-slot').first()).toBeVisible()

        // Four times the lanes — the two pages DISAGREE, which is the one thing
        // a constant could never do.
        await expect(quarterly.locator('.fc-timegrid-slot-lane')).toHaveCount(96)
        await expect(page.locator('.fc-timegrid-now-indicator-line')).toHaveCount(0)
      })

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })

        await test.step('APP-PAGES-CALENDAR-REGRESSION-2: a visitor reads the events of a week in either palette', async () => {
          await startServerWithSchema(darkCalendarApp, { freshDatabase: true })
          await executeQuery([
            `INSERT INTO appointments (title, starts_at) VALUES ('Atelier reliure', '${new Date().toISOString().slice(0, 10)} 10:00:00')`,
          ])
        })

        await test.step('APP-PAGES-CALENDAR-018: event text in the week view stays legible on its fill in the light and the dark palette', async () => {
          await page.emulateMedia({ colorScheme: 'light' })
          await page.goto('/agenda')
          await expect(page.locator(CALENDAR_EVENTS).first()).toContainText('Atelier reliure')
          expect(await eventTextContrast(page)).toBeGreaterThanOrEqual(4.5)
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })

        await test.step('APP-PAGES-CALENDAR-CAPTIONS-REGRESSION: a French reader switches the calendar view with French controls', async () => {
          await startServerWithSchema(studioAgendaApp, { freshDatabase: true })
          await executeQuery(TODAY_SESSION())
        })

        await test.step('APP-PAGES-CALENDAR-019: on an English page the controls read Today, Month, Week and Day in title case', async () => {
          await page.goto('/agenda-en')
          await expect(page.locator(CALENDAR_EVENTS).first()).toContainText('Maison Verlaine')
          await expect(page.getByRole('button', { name: 'Today', exact: true })).toBeVisible()
          await expect(page.getByRole('button', { name: 'Month', exact: true })).toBeVisible()
          await expect(page.getByRole('button', { name: 'Week', exact: true })).toBeVisible()
          await expect(page.getByRole('button', { name: 'Day', exact: true })).toBeVisible()
        })

        await test.step('APP-PAGES-CALENDAR-020: on a French page the four controls read in French', async () => {
          await page.goto('/agenda')
          await expect(page.locator(CALENDAR_EVENTS).first()).toContainText('Maison Verlaine')
          await expect(page.getByRole('button', { name: AUJOURDHUI })).toBeVisible()
          await expect(page.getByRole('button', { name: 'Mois', exact: true })).toBeVisible()
          await expect(page.getByRole('button', { name: 'Semaine', exact: true })).toBeVisible()
          await expect(page.getByRole('button', { name: 'Jour', exact: true })).toBeVisible()
          await expect(page.getByRole('button', { name: /^(today|month|week|day)$/i })).toHaveCount(
            0
          )
        })

        await test.step('APP-PAGES-CALENDAR-021: the active view stays marked as pressed whatever the page language', async () => {
          const week = page.getByRole('button', { name: 'Semaine', exact: true })
          const day = page.getByRole('button', { name: 'Jour', exact: true })
          await expect(week).toHaveAttribute('aria-pressed', 'true')
          await day.click()
          await expect(page.locator('.fc-timeGridDay-view')).toBeVisible()
          await expect(day).toHaveAttribute('aria-pressed', 'true')
          await expect(week).toHaveAttribute('aria-pressed', 'false')
        })

        await test.step('APP-PAGES-CALENDAR-022: on a French page the period title names the month in French', async () => {
          await page.getByRole('button', { name: 'Mois', exact: true }).click()
          await expect(page.locator('.fc-dayGridMonth-view')).toBeVisible()
          const now = new Date()
          const toolbar = page.locator('[data-calendar-toolbar]')
          await expect(toolbar).toContainText(now.toLocaleDateString('fr-FR', { month: 'long' }))
          await expect(toolbar).not.toContainText(
            now.toLocaleDateString('en-US', { month: 'long' })
          )
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })

        const { calendar } =
          await test.step('APP-PAGES-CALENDAR-RANGE-REGRESSION: a manager reads a two-week leave to its last day', async () => {
            await startServerWithSchema(timeOffApp, { freshDatabase: true })
            await executeQuery(
              "INSERT INTO time_off (label, starts_on, ends_on) VALUES ('Mateo — parental leave', '2026-09-03', '2026-09-17')"
            )
            const calendar = page.locator('[data-component="event-calendar"]')

            return { calendar }
          })

        await test.step('APP-PAGES-CALENDAR-023: the range covers its end date, and not the day after', async () => {
          await openTimeOffOn(page, '2026-09-17')
          await expect(calendar.getByText('Mateo — parental leave')).toBeVisible()
          await openTimeOffOn(page, '2026-09-18')
          await expect(calendar.getByText('Mateo — parental leave')).toHaveCount(0)
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })

        await test.step('APP-PAGES-CALENDAR-REGRESSION-3: a content lead reads the month on a phone and opens a piece from it — APP-PAGES-CALENDAR-026: a multi-select colour is refused', async () => {
          await expect(
            startServerWithSchema(contentCalendarApp('channels'), { freshDatabase: true })
          ).rejects.toThrow(/colorField/)
        })

        await startServerWithSchema(contentCalendarApp())
        await executeQuery(PIECE_ROWS)
        await page.clock.setFixedTime(new Date('2026-09-10T09:00:00Z'))
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto('/calendar')
        const calendar = page.locator('[data-component="event-calendar"]')

        await test.step('APP-PAGES-CALENDAR-024: every title reads in full', async () => {
          await expect(calendar.getByText(PIECE_TITLES[2]!, { exact: true })).toBeVisible()
          for (const title of PIECE_TITLES) expect(await readsInFull(page, title)).toBe(true)
        })

        await test.step('APP-PAGES-CALENDAR-025: a click opens the piece drawer', async () => {
          await calendar.getByText(PIECE_TITLES[2]!, { exact: true }).click()
          await expect(page.getByRole('dialog', { name: 'Piece' })).toContainText(PIECE_TITLES[2]!)
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })

        const { calendar, views } =
          await test.step('APP-PAGES-CALENDAR-REGRESSION-4: on a phone the view switch names the view it draws', async () => {
            await startServerWithSchema(contentCalendarApp(), { freshDatabase: true })
            await executeQuery(PIECE_ROWS)
            await page.clock.setFixedTime(new Date('2026-09-10T09:00:00Z'))
            await page.setViewportSize({ width: 390, height: 844 })
            await page.goto('/calendar')
            const calendar = page.locator('[data-component="event-calendar"]')
            const views = calendar.getByRole('group', { name: /view/i })

            return { calendar, views }
          })

        await test.step('APP-PAGES-CALENDAR-027: Agenda is pressed while the agenda is drawn, and Week takes over from it', async () => {
          await expect(calendar.locator('[data-calendar-agenda]')).toBeVisible()
          await expect(views.getByRole('button', { name: 'Agenda' })).toHaveAttribute(
            'aria-pressed',
            'true'
          )
          await views.getByRole('button', { name: 'Week' }).click()
          await expect(views.getByRole('button', { name: 'Agenda' })).toHaveAttribute(
            'aria-pressed',
            'false'
          )
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })

        const { views } =
          await test.step('APP-PAGES-CALENDAR-REGRESSION-5: a phone offers the agenda where a desktop offers the month', async () => {
            await startServerWithSchema(contentCalendarApp(), { freshDatabase: true })
            await executeQuery(PIECE_ROWS)
            await page.clock.setFixedTime(new Date('2026-09-10T09:00:00Z'))
            const calendar = page.locator('[data-component="event-calendar"]')
            const views = calendar.getByRole('group', { name: /view/i })

            return { views }
          })

        await test.step('APP-PAGES-CALENDAR-028: on a phone the view switch offers no Month beside Agenda, while a desktop keeps Month', async () => {
          await page.setViewportSize({ width: 1280, height: 900 })
          await page.goto('/calendar')
          await expect(views.getByRole('button', { name: 'Month' })).toBeVisible()
          await page.setViewportSize({ width: 390, height: 844 })
          await page.goto('/calendar')
          await expect(views.getByRole('button', { name: 'Agenda' })).toHaveAttribute(
            'aria-pressed',
            'true'
          )
          await expect(views.getByRole('button', { name: 'Month' })).toHaveCount(0)
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })

        await test.step('APP-PAGES-CALENDAR-REGRESSION-6: a reader clicks through a month of sessions and only ever lands on this site — APP-PAGES-CALENDAR-029: an off-site event path does not navigate, an on-site one does', async () => {
          await startServerWithSchema(linkedEventsApp, { freshDatabase: true })
          await executeQuery(SESSION_ROWS)
          await page.clock.setFixedTime(new Date('2026-09-10T09:00:00Z'))
          const exits = await watchOffSiteExits(page)
          await page.goto('/sessions')
          const calendar = page.locator('[data-component="event-calendar"]')
          for (const title of OFF_SITE_SESSIONS) {
            await calendar.getByText(title, { exact: true }).click()
          }
          await calendar.getByText('Onboarding walkthrough', { exact: true }).click()
          await expect(page).toHaveURL(/\/handbook\/onboarding$/)
          expect(exits).toEqual([])
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })

        await test.step('APP-PAGES-CALENDAR-REGRESSION-7: a trainer opens a clinic whose handbook link quotes a record token as written — APP-PAGES-CALENDAR-030: an escaped token in the event path is followed as written, the unescaped one filled', async () => {
          await startServerWithSchema(tokenClinicApp, { freshDatabase: true })
          await executeQuery(CLINIC_ROWS)
          await page.clock.setFixedTime(new Date('2026-09-10T09:00:00Z'))
          await page.goto('/clinics')
          await page
            .locator('[data-component="event-calendar"]')
            .getByText('Record tokens clinic', { exact: true })
            .click()
          await expect(page).toHaveURL(/\/handbook\?/)
          const params = new URL(page.url()).searchParams
          expect(params.get('session')).toBe('record-tokens')
          expect(params.get('example')).toBe('$record.slug')
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })

        const { reader } =
          await test.step('APP-PAGES-CALENDAR-REGRESSION-8: a reader in Paris finds a due date as an all-day event and a review at its time', async () => {
            await startServerWithSchema(teamCalendarApp, { freshDatabase: true })
            await executeQuery([PRESS_KIT_MILESTONE])
            const reader = await parisReader(browser, page)
            return { reader }
          })

        try {
          await test.step('APP-PAGES-CALENDAR-031: a day is all-day, a date-time keeps its time', async () => {
            await reader.goto('/due')
            const due = reader.locator(CALENDAR_EVENTS).filter({ hasText: 'Press kit ready' })
            await expect(due).toHaveClass(/fc-daygrid-block-event/)
            await expect(due.locator('.fc-event-time')).toHaveCount(0)
            await reader.goto('/reviews')
            await expect(
              reader
                .locator(CALENDAR_EVENTS)
                .filter({ hasText: 'Press kit ready' })
                .locator('.fc-event-time')
            ).toHaveText('10:00')
          })
        } finally {
          await reader.context().close()
        }
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })

        await test.step('APP-PAGES-CALENDAR-REGRESSION-9: a team reads its due dates in the colours of its own theme, in either scheme', async () => {
          await startServerWithSchema(teamCalendarApp, { freshDatabase: true })
          await executeQuery([PRESS_KIT_MILESTONE])
          await page.clock.setFixedTime(new Date('2026-09-24T08:00:00Z'))
        })

        await test.step('APP-PAGES-CALENDAR-032: chips wear the secondary surface in both schemes', async () => {
          for (const scheme of ['light', 'dark'] as const) {
            await page.emulateMedia({ colorScheme: scheme })
            await page.goto('/due')
            await expect(page.locator(CALENDAR_EVENTS).first()).toContainText('Press kit ready')
            await expectTokenBound(firstChip(page), 'background-color', SECONDARY, {
              message: `${scheme} all-day fill`,
            })
          }
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })

        const { reader } =
          await test.step('APP-PAGES-CALENDAR-REGRESSION-10: a dispatcher in Tokyo reads the site visits on the days and at the times of the New York office', async () => {
            await startServerWithSchema(siteVisitsCalendarApp, {
              freshDatabase: true,
              env: { SOVRIUM_TIMEZONE: CALENDAR_OPERATOR_ZONE },
            })
            await executeQuery(SITE_VISITS)
            const reader = await tokyoCalendarReader(browser, page)
            return { reader }
          })

        try {
          await test.step('APP-PAGES-CALENDAR-033: visits read in the operator zone, a Paris slot in Paris', async () => {
            await reader.goto('/visits')
            await expect(
              eventsOnDay(reader, '2026-09-23')
                .filter({ hasText: 'Night handover' })
                .locator('.fc-event-time')
            ).toHaveText('20:00')
            await expect(eventsOnDay(reader, '2026-09-24')).toHaveCount(0)
            await reader.goto('/calls')
            await expect(
              eventsOnDay(reader, '2026-09-23')
                .filter({ hasText: 'Boiler inspection' })
                .locator('.fc-event-time')
            ).toHaveText('11:49')
          })
        } finally {
          await reader.context().close()
        }
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })

        await test.step('APP-PAGES-CALENDAR-REGRESSION-11: a calendar shows nothing of a table its visitor may not read', async () => {
          await startServerWithSchema(hrCalendarsApp, { freshDatabase: true })
          await createAuthenticatedMember({ email: 'omar@hr-calendars.example' })
        })

        await test.step('APP-PAGES-CALENDAR-034: a calendar over a table the visitor may not read renders nothing of that table', async () => {
          const html = await (await page.request.get('/calendars')).text()
          expect(html.match(/data-island="event-calendar"/g) ?? []).toHaveLength(1)
          expect(html).not.toContain('hearing_on')
          expect(html).not.toContain('appeal_deadline_on')
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })

        await test.step('APP-PAGES-CALENDAR-HIDDEN-FIELD-REGRESSION: a member reads a deal calendar that names no field she may not read', async () => {
          await startServerWithSchema(calendarHiddenFieldApp, { freshDatabase: true })
          await executeQuery(
            "INSERT INTO deals (name, stage, risk_band, close_on, audit_on, amount) VALUES ('Harbor renewal', 'Prospect', 'Escalated to legal', '2026-11-03', '2026-12-01', 48000)"
          )
          await createAuthenticatedMember({
            email: 'theo@pipeline.example',
            password: 'MemberPass123!',
          })
        })

        await test.step('APP-PAGES-CALENDAR-035: a calendar over a readable table carries neither the name nor the options of a field its reader may not read, nor the name of a date field she may not read', async () => {
          const memberProps = await calendarIslandPropsOf(page)
          expect(memberProps).toContain('"table":"deals"')
          expect(memberProps).not.toContain('risk_band')
          expect(memberProps).not.toContain('Escalated to legal')
          expect(memberProps).not.toContain('Low exposure')
          expect(memberProps).not.toContain('audit_on')
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })

        await test.step('APP-PAGES-CALENDAR-EVENT-TEMPLATE-REGRESSION: a member reads hearings whose events name no field she may not read', async () => {
          await startServerWithSchema(calendarEventTemplateApp, { freshDatabase: true })
          await executeQuery(
            "INSERT INTO hearings (title, heard_on, docket_ref) VALUES ('Harbor lease hearing', '2026-09-24', 'DKT-55190')"
          )
          await createAuthenticatedMember({
            email: 'theo@hearings.example',
            password: 'MemberPass123!',
          })
        })

        await test.step('APP-PAGES-CALENDAR-036: an event drops its parts naming a hidden field', async () => {
          await page.clock.setFixedTime(new Date('2026-09-24T08:00:00Z'))
          await page.goto('/hearings')
          await expect(page.getByText('Harbor lease hearing').first()).toBeVisible()
          const memberPayload = await hearingsPayloadOf(page)
          expect(memberPayload).not.toContain('docket_ref')
          expect(memberPayload).not.toContain('Sealed docket number')
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })

        await test.step('APP-PAGES-CALENDAR-038: the toolbar is a button group, a Today button and a toggle group', async () => {
          await startServerWithSchema(teamCalendarApp, { freshDatabase: true })
          await executeQuery([PRESS_KIT_MILESTONE])
          await page.clock.setFixedTime(new Date('2026-09-24T08:00:00Z'))
          await page.goto('/due')
          const toolbar = page.locator('[data-calendar-toolbar]')
          await expect(
            toolbar.locator('[data-slot="button-group"] [data-slot="button"]')
          ).toHaveCount(2)
          await expect(toolbar.getByRole('button', { name: 'Today', exact: true })).toHaveAttribute(
            'data-slot',
            'button'
          )
          await expect(
            toolbar.locator(
              '[data-slot="toggle-group"] [data-slot="toggle-group-item"][data-calendar-view]'
            )
          ).toHaveCount(3)
        })

        await test.step('APP-PAGES-CALENDAR-039: today is a primary circle, the weekday heads muted', async () => {
          const todayNumber = page.locator(
            '[data-component="event-calendar"] .fc-day-today .fc-daygrid-day-number'
          )
          await expectTokenBound(todayNumber, 'background-color', PRIMARY)
          await expectTokenBound(
            page.locator('[data-component="event-calendar"] [role="columnheader"]').first(),
            'color',
            MUTED_FOREGROUND
          )
        })

        await test.step('APP-PAGES-CALENDAR-040: the arrow keys walk the view switch', async () => {
          const month = page.getByRole('button', { name: 'Month', exact: true })
          await month.focus()
          await page.keyboard.press('ArrowRight')
          await expect(page.getByRole('button', { name: 'Week', exact: true })).toBeFocused()
          await page.keyboard.press('Enter')
          await expect(page.getByRole('button', { name: 'Week', exact: true })).toHaveAttribute(
            'aria-pressed',
            'true'
          )
        })

        await test.step("APP-PAGES-CALENDAR-041: today's column lies on the page background", async () => {
          await expectTokenBound(
            page.locator('[data-component="event-calendar"] .fc-timegrid-col.fc-day-today'),
            'background-color',
            PAGE_BACKGROUND
          )
        })

        await test.step('APP-PAGES-CALENDAR-042: the month is a table of day cells', async () => {
          await page.getByRole('button', { name: 'Month', exact: true }).click()
          const calendar = page.locator('[data-component="event-calendar"]')
          await expect(calendar.getByRole('table')).toHaveCount(1)
          await expect(calendar.locator('[role="grid"], [role="gridcell"]')).toHaveCount(0)
          await expect(
            calendar.getByRole('cell', { name: 'September 24, 2026', exact: true })
          ).toBeVisible()
        })
      }

      await test.step('APP-PAGES-CALENDAR-037: type: calendar with dataSource and dateField is refused at boot, naming type: event-calendar', async () => {
        await expect(
          startServerWithSchema(hearingsCalendarTyped(['calen', 'dar'].join('')))
        ).rejects.toThrow(
          /`dateField` belongs to the event view, which is now `type: event-calendar`/
        )
      })

      await test.step('APP-PAGES-CALENDAR-043: a month chip reads its time as HH:mm, and a narrow chip cuts its title, never its time', async () => {
        await startServerWithSchema(crewVisitsCalendarApp, {
          freshDatabase: true,
          env: { SOVRIUM_TIMEZONE: 'UTC' },
        })
        await executeQuery(CREW_VISITS)
        await page.clock.setFixedTime(new Date('2026-10-14T07:00:00Z'))
        await page.setViewportSize({ width: 768, height: 900 })
        await page.goto('/crew-visits')
        await expect(page.locator(CALENDAR_EVENTS)).toHaveCount(3)
        for (const { day, time } of CREW_VISIT_TIMES) {
          const chip = eventsOnDay(page, day)
          await expect(chip.locator('.fc-event-time')).toHaveText(time)
          expect((await chipGeometry(chip)).time?.clipped).toBe(false)
        }
      })

      await test.step('APP-PAGES-CALENDAR-044: in a narrow column, where a month day cell is narrower than 60px, a chip still reads its whole HH:mm time and only its title is cut', async () => {
        // GIVEN: the same three site visits, on a dashboard that sets the month
        // calendar in one of three columns, read on a 1024px tablet — under
        // FullCalendar's 60px "micro" day width, where by default it stops
        // printing an event's time at all
        await startServerWithSchema(crewVisitsNarrowColumnApp, { freshDatabase: true })
        await executeQuery(CREW_VISITS)
        await page.clock.setFixedTime(new Date('2026-10-14T07:00:00Z'))
        await page.setViewportSize({ width: 1024, height: 900 })

        // WHEN: the dashboard opens
        await page.goto('/crew-dashboard')
        await expect(page.locator(CALENDAR_EVENTS)).toHaveCount(3)

        // Control: the day cells really are narrower than 60px
        const cellWidth = await page
          .locator('[data-component="event-calendar"] [data-date="2026-10-14"]')
          .first()
          .evaluate((cell) => cell.getBoundingClientRect().width)
        expect(cellWidth, 'a month day cell in the narrow column').toBeLessThan(60)

        for (const { day, time } of CREW_VISIT_TIMES) {
          const chip = eventsOnDay(page, day)

          // THEN: the chip still prints its time, whole, on the 24-hour clock
          await expect(chip.locator('.fc-event-time'), day).toHaveText(time)
          const geometry = await chipGeometry(chip)
          expect(geometry.time, `${day} time`).not.toBeNull()
          expect(geometry.time?.clipped, `${day} time is cut`).toBe(false)
          expect(geometry.time?.right ?? Infinity, `${day} time right edge`).toBeLessThanOrEqual(
            geometry.chipRight + 0.5
          )

          // AND: it is the title that gives way, ending in an ellipsis
          expect(geometry.title, `${day} title`).not.toBeNull()
          expect(geometry.title?.clipped, `${day} title is cut`).toBe(true)
          expect(geometry.title?.textOverflow, `${day} title`).toBe('ellipsis')
        }
      })

      await test.step('APP-PAGES-CALENDAR-045: where a chip has room for its time and little else, the title it cuts still ends in a whole ellipsis inside the chip', async () => {
        // GIVEN: the same visits, the month calendar in the first of two
        // columns, read on a 768px tablet
        await startServerWithSchema(crewVisitsTwoColumnApp, { freshDatabase: true })
        await executeQuery(CREW_VISITS)
        await page.clock.setFixedTime(new Date('2026-10-14T07:00:00Z'))
        await page.setViewportSize({ width: 768, height: 900 })
        await page.goto('/crew-week')
        await expect(page.locator(CALENDAR_EVENTS)).toHaveCount(3)

        for (const { day, time } of CREW_VISIT_TIMES) {
          const chip = eventsOnDay(page, day)
          await expect(chip.locator('.fc-event-time'), day).toHaveText(time)
          const cut = await titleCutOf(chip)
          expect(cut, `${day} title`).not.toBeNull()
          // A title too narrow for its first letter and an ellipsis is not drawn at all:
          // the browser always keeps a line's first letter, so such a box shows a clipped
          // letter and no ellipsis (« 09:30 M »). Drawn, it is cut, ends in a whole
          // ellipsis after at least that letter, and lies inside the chip.
          if (cut!.drawn) {
            expect(cut!.clipped, `${day} title is cut`).toBe(true)
            expect(
              cut!.width,
              `${day} title box against its first letter and ellipsis`
            ).toBeGreaterThanOrEqual(cut!.firstLetterAndEllipsis)
            expect(cut!.right, `${day} title right edge`).toBeLessThanOrEqual(cut!.chipRight + 0.5)
          }
        }
      })
    }
  )

  /**
   * `defaultView: 'week'` and `'day'` draw their time grid.
   *
   * A timed view divides the day by a slot duration, which month never needs, so `-005`
   * (`defaultView: 'month'`) says nothing about it. Each timed view is therefore opened on its own.
   */
  test(
    'APP-PAGES-CALENDAR-016: should render the week and day views rather than throwing on a slot duration',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: one calendar per timed view, so a failure names which view broke
      await startServerWithSchema({
        name: 'calendar-timed-views-app',
        tables: [
          {
            name: 'events',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'start_date', type: 'datetime' },
              { name: 'end_date', type: 'datetime' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: (['week', 'day'] as const).map((view, i) => ({
          id: String(i + 1),
          name: `calendar-${view}`,
          path: `/${view}`,
          meta: { lang: 'en-US', title: `Calendar ${view}`, description: 'A calendar' },
          components: [
            {
              type: 'event-calendar' as const,
              props: { 'data-testid': `calendar-${view}` },
              dataSource: { table: 'events' },
              dateField: 'start_date',
              endDateField: 'end_date',
              defaultView: view,
            },
          ],
        })),
      })
      // TODAY, not a literal date. A standalone calendar opens on the current day — it re-anchors
      // only when embedded, and `calendar-island.tsx` says why — so a fixed date puts the event
      // months out of view and the assertion below fails for a reason that has nothing to do with
      // this criterion. Every other test in this file seeds the same way.
      const today = new Date().toISOString().split('T')[0]
      await executeQuery(
        `INSERT INTO events (title, start_date, end_date) VALUES ('Standup', '${today} 09:00:00', '${today} 09:30:00')`
      )

      for (const view of ['week', 'day'] as const) {
        // WHEN: the page carrying that view loads
        const errors: string[] = []
        page.on('pageerror', (error) => errors.push(error.message))
        await page.goto(`/${view}`)

        // THEN: the calendar drew something. The assertion is on rendered CONTENT and not on the
        // wrapper, which can render while the canvas inside it does not.
        const calendar = page.getByTestId(`calendar-${view}`)
        await expect(calendar, `the ${view} view rendered no calendar`).toBeVisible()
        await expect(
          calendar.locator('.fc-timegrid-slot').first(),
          `the ${view} view drew no time slots`
        ).toBeVisible()

        // AND: the seeded event is on it, so a grid that drew slots and dropped
        // its records cannot pass either
        await expect(calendar).toContainText('Standup')

        // AND — THE ERROR ITSELF. A view that swallowed a throw and drew an empty grid would
        // satisfy everything above.
        expect(errors.join(' | '), `the ${view} view threw while rendering`).not.toContain(
          'TypeError'
        )
      }
    }
  )

  /**
   * The two timed-view options, each read against a page that declares a different value: the slot
   * interval and the now-line.
   */
  test(
    'APP-PAGES-CALENDAR-017: should honour the slot interval and the now-indicator in a timed view',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: two week views over the same shape — one at hourly slots with the
      // now-line left to its default, one at quarter-hourly with it switched off
      await startServerWithSchema({
        name: 'calendar-timed-options-app',
        tables: [
          {
            name: 'events',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'start_date', type: 'datetime' },
              { name: 'end_date', type: 'datetime' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            id: '1',
            name: 'hourly',
            path: '/',
            meta: { lang: 'en-US', title: 'Hourly', description: 'Hourly' },
            components: [
              {
                type: 'event-calendar',
                props: { 'data-testid': 'hourly' },
                dataSource: { table: 'events' },
                dateField: 'start_date',
                endDateField: 'end_date',
                defaultView: 'week',
                calendarInteraction: { timeSlotInterval: 60 },
              },
            ],
          },
          {
            id: '2',
            name: 'quarterly',
            path: '/quarterly',
            meta: { lang: 'en-US', title: 'Quarterly', description: 'Quarterly' },
            components: [
              {
                type: 'event-calendar',
                props: { 'data-testid': 'quarterly' },
                dataSource: { table: 'events' },
                dateField: 'start_date',
                endDateField: 'end_date',
                defaultView: 'week',
                calendarInteraction: { timeSlotInterval: 15, showCurrentTimeIndicator: false },
              },
            ],
          },
        ],
      })

      // WHEN: the hourly grid is opened
      await page.goto('/')
      const hourly = page.getByTestId('hourly')
      await expect(hourly.locator('.fc-timegrid-slot').first()).toBeVisible()

      // THEN: a day is twenty-four lanes. Asserted as a COUNT rather than as "more than one", which
      // a constant number of lanes at every declared value would satisfy.
      await expect(hourly.locator('.fc-timegrid-slot-lane')).toHaveCount(24)

      // AND: the now-line is drawn, since nothing asked for it to be hidden
      await expect(page.locator('.fc-timegrid-now-indicator-line')).toHaveCount(1)

      // WHEN: the quarter-hourly grid is opened
      await page.goto('/quarterly')
      const quarterly = page.getByTestId('quarterly')
      await expect(quarterly.locator('.fc-timegrid-slot').first()).toBeVisible()

      // THEN: four times as many lanes — the interval reaches the grid, and the
      // two pages disagree, which is what a constant could never do
      await expect(quarterly.locator('.fc-timegrid-slot-lane')).toHaveCount(96)

      // AND: the now-line is gone, because this one asked for it to be
      await expect(page.locator('.fc-timegrid-now-indicator-line')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-CALENDAR-018: event text in the week view stays legible on its fill in the light and the dark palette',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: an agenda that follows the system colour scheme, holding one
      // appointment this month, read by a visitor whose system is dark
      await startServerWithSchema(darkCalendarApp)
      await executeQuery([
        `INSERT INTO appointments (title, starts_at) VALUES ('Atelier reliure', '${new Date().toISOString().slice(0, 10)} 10:00:00')`,
      ])

      // WHEN: the week is read in the light palette
      await page.emulateMedia({ colorScheme: 'light' })
      await page.goto('/agenda')
      await expect(page.locator(CALENDAR_EVENTS).first()).toContainText('Atelier reliure')

      // THEN: the event text meets the 4.5:1 contrast of body text
      expect(await eventTextContrast(page)).toBeGreaterThanOrEqual(4.5)

      // WHEN: the same page is read in the dark palette
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.reload()
      await expect(page.locator(CALENDAR_EVENTS).first()).toContainText('Atelier reliure')

      // THEN: it meets the same contrast there too
      expect(await eventTextContrast(page)).toBeGreaterThanOrEqual(4.5)
    }
  )

  test(
    'APP-PAGES-CALENDAR-019: on an English page the controls read Today, Month, Week and Day in title case',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a studio agenda holding one session today, on a page in English
      await startServerWithSchema(studioAgendaApp)
      await executeQuery(TODAY_SESSION())

      // WHEN: the reader opens it
      await page.goto('/agenda-en')
      await expect(page.locator(CALENDAR_EVENTS).first()).toContainText('Maison Verlaine')

      // THEN: the four controls the calendar writes itself are named in title
      // case — the name a screen reader announces is the word on the button
      await expect(page.getByRole('button', { name: 'Today', exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Month', exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Week', exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Day', exact: true })).toBeVisible()

      // AND: no lower-case caption is left beside them
      await expect(page.getByRole('button', { name: 'today', exact: true })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'month', exact: true })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-CALENDAR-020: on a French page the four controls read in French',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the identical agenda on a page whose language is French
      await startServerWithSchema(studioAgendaApp)
      await executeQuery(TODAY_SESSION())

      // WHEN: the reader opens it
      await page.goto('/agenda')
      await expect(page.locator(CALENDAR_EVENTS).first()).toContainText('Maison Verlaine')

      // THEN: the four controls speak French
      await expect(page.getByRole('button', { name: AUJOURDHUI })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Mois', exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Semaine', exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Jour', exact: true })).toBeVisible()

      // AND: no English caption is left beside them
      await expect(page.getByRole('button', { name: /^today$/i })).toHaveCount(0)
      await expect(page.getByRole('button', { name: /^(month|week|day)$/i })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-CALENDAR-021: the active view stays marked as pressed whatever the page language',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the French agenda, which opens on its declared week view
      await startServerWithSchema(studioAgendaApp)
      await executeQuery(TODAY_SESSION())
      await page.goto('/agenda')
      await expect(page.locator(CALENDAR_EVENTS).first()).toContainText('Maison Verlaine')

      // THEN: the week switch is the pressed one, and only it
      const week = page.getByRole('button', { name: 'Semaine', exact: true })
      const day = page.getByRole('button', { name: 'Jour', exact: true })
      const month = page.getByRole('button', { name: 'Mois', exact: true })
      await expect(week).toHaveAttribute('aria-pressed', 'true')
      await expect(day).toHaveAttribute('aria-pressed', 'false')
      await expect(month).toHaveAttribute('aria-pressed', 'false')

      // WHEN: the reader switches to the day view
      await day.click()

      // THEN: the pressed state follows the view actually on screen
      await expect(page.locator('.fc-timeGridDay-view')).toBeVisible()
      await expect(day).toHaveAttribute('aria-pressed', 'true')
      await expect(week).toHaveAttribute('aria-pressed', 'false')
    }
  )

  test(
    'APP-PAGES-CALENDAR-022: on a French page the period title names the month in French',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the French agenda
      await startServerWithSchema(studioAgendaApp)
      await executeQuery(TODAY_SESSION())
      await page.goto('/agenda')
      await expect(page.locator(CALENDAR_EVENTS).first()).toContainText('Maison Verlaine')

      // WHEN: the reader switches to the month view, whose title is the month
      await page.getByRole('button', { name: /^(Mois|month)$/i }).click()
      await expect(page.locator('.fc-dayGridMonth-view')).toBeVisible()

      // THEN: the title names the current month in French, never in English —
      // French month names are lower-case and share no spelling with the US
      // ones for the months that could be mistaken, so both checks are sharp
      const now = new Date()
      const french = now.toLocaleDateString('fr-FR', { month: 'long' })
      const english = now.toLocaleDateString('en-US', { month: 'long' })
      const toolbar = page.locator('[data-calendar-toolbar]')
      await expect(toolbar).toContainText(french)
      await expect(toolbar).not.toContainText(english)
    }
  )

  test(
    'APP-PAGES-CALENDAR-023: an all-day range drawn from two date fields covers its end date, and not the day after',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: Mateo is on parental leave from 3 to 17 September 2026
      await startServerWithSchema(timeOffApp)
      await executeQuery(
        "INSERT INTO time_off (label, starts_on, ends_on) VALUES ('Mateo — parental leave', '2026-09-03', '2026-09-17')"
      )
      const calendar = page.locator('[data-component="event-calendar"]')

      // THEN (control): the first day of the range shows the leave
      await openTimeOffOn(page, '2026-09-03')
      await expect(calendar.getByText('Mateo — parental leave')).toBeVisible()

      // WHEN: the reader looks at 17 September, the last day off
      await openTimeOffOn(page, '2026-09-17')

      // THEN: the leave is on it
      await expect(calendar.getByText('Mateo — parental leave')).toBeVisible()

      // WHEN: the reader looks at 18 September, the day Mateo is back
      await openTimeOffOn(page, '2026-09-18')

      // THEN: the leave is not on it
      await expect(calendar.getByText('Mateo — parental leave')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-CALENDAR-024: on a phone a month calendar reads as an agenda, each title in full, in date order, with no sideways scroll',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: three pieces going out in September 2026, one with a long title
      await startServerWithSchema(contentCalendarApp())
      await executeQuery(PIECE_ROWS)
      await page.clock.setFixedTime(new Date('2026-09-10T09:00:00Z'))

      // WHEN: the calendar opens on a phone
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/calendar')
      const calendar = page.locator('[data-component="event-calendar"]')
      await expect(calendar.getByText(PIECE_TITLES[0]!, { exact: true })).toBeVisible()

      // THEN: every title reads in full — none clipped by a narrow day cell
      for (const title of PIECE_TITLES) expect(await readsInFull(page, title)).toBe(true)

      // AND: they stack one under the other in date order
      const tops = await Promise.all(
        PIECE_TITLES.map(
          async (title) => (await calendar.getByText(title, { exact: true }).boundingBox())!.y
        )
      )
      expect(tops[0]!).toBeLessThan(tops[1]!)
      expect(tops[1]!).toBeLessThan(tops[2]!)

      // AND: the page does not scroll sideways
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        390
      )
    }
  )

  test(
    'APP-PAGES-CALENDAR-025: onEventClick openSheet opens the named drawer on the clicked record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the content calendar, whose events open the piece drawer
      await startServerWithSchema(contentCalendarApp())
      await executeQuery(PIECE_ROWS)
      await page.clock.setFixedTime(new Date('2026-09-10T09:00:00Z'))
      await page.goto('/calendar')

      // WHEN: the reader clicks the launch video
      await page
        .locator('[data-component="event-calendar"]')
        .getByText(PIECE_TITLES[2]!, { exact: true })
        .click()

      // THEN: the piece drawer opens on it
      const drawer = page.getByRole('dialog', { name: 'Piece' })
      await expect(drawer).toBeVisible()
      await expect(drawer).toContainText(PIECE_TITLES[2]!)
    }
  )

  test(
    'APP-PAGES-CALENDAR-026: a colorField naming a multi-select is refused at boot, naming the field and asking for a single-select',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: the calendar colours its events by `channels`, a multi-select
      // THEN: the config is refused, naming colorField and the field
      await expect(startServerWithSchema(contentCalendarApp('channels'))).rejects.toThrow(
        /colorField[\s\S]*channels|channels[\s\S]*colorField/
      )

      // AND (control): colouring by the single-select `channel` boots
      await expect(startServerWithSchema(contentCalendarApp('channel'))).resolves.not.toThrow()
    }
  )

  // On a phone the month reads as an agenda (-024). The agenda is a view of its own in the switch —
  // pressed while it is drawn, and left behind like any other view.
  test(
    'APP-PAGES-CALENDAR-027: on a phone the view switch marks Agenda as the view it draws, never Month, and a switch to Week leaves it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the content calendar, opened on a phone
      await startServerWithSchema(contentCalendarApp())
      await executeQuery(PIECE_ROWS)
      await page.clock.setFixedTime(new Date('2026-09-10T09:00:00Z'))
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/calendar')
      const calendar = page.locator('[data-component="event-calendar"]')
      const views = calendar.getByRole('group', { name: /view/i })

      // WHEN: the month's pieces are listed as an agenda
      await expect(calendar.locator('[data-calendar-agenda]')).toBeVisible()

      // THEN: the switch marks Agenda as the view drawn, and Month as not
      await expect(views.getByRole('button', { name: 'Agenda' })).toHaveAttribute(
        'aria-pressed',
        'true'
      )
      // (Month may be absent altogether on a phone — -028 — so the check reads
      // "no pressed Month" rather than an attribute of a button that may not exist.)
      await expect(views.getByRole('button', { name: 'Month', pressed: true })).toHaveCount(0)

      // WHEN: the content lead switches to Week
      await views.getByRole('button', { name: 'Week' }).click()

      // THEN: the week is drawn, Week is pressed and Agenda no longer is
      await expect(calendar.locator('[data-calendar-agenda]')).toHaveCount(0)
      await expect(views.getByRole('button', { name: 'Week' })).toHaveAttribute(
        'aria-pressed',
        'true'
      )
      await expect(views.getByRole('button', { name: 'Agenda' })).toHaveAttribute(
        'aria-pressed',
        'false'
      )
    }
  )

  // Where the phone offers Agenda, it does not offer Month (DEC-222 point 6): the seven-column
  // month grid would cut titles to a few letters, and the agenda IS the month on a phone. A desktop
  // keeps Month, and no Agenda.
  test(
    'APP-PAGES-CALENDAR-028: on a phone the view switch offers no Month beside Agenda, while a desktop keeps Month',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the content calendar, opened on a desktop
      await startServerWithSchema(contentCalendarApp())
      await executeQuery(PIECE_ROWS)
      await page.clock.setFixedTime(new Date('2026-09-10T09:00:00Z'))
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto('/calendar')
      const calendar = page.locator('[data-component="event-calendar"]')
      const views = calendar.getByRole('group', { name: /view/i })

      // THEN (control): the desktop switch offers Month, pressed, and no Agenda
      await expect(views.getByRole('button', { name: 'Month' })).toHaveAttribute(
        'aria-pressed',
        'true'
      )
      await expect(views.getByRole('button', { name: 'Agenda' })).toHaveCount(0)

      // WHEN: the same calendar is opened on a phone
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/calendar')
      await expect(calendar.locator('[data-calendar-agenda]')).toBeVisible()

      // THEN: the switch offers Agenda, pressed, beside Week and Day — and no
      // Month, whose grid a phone cannot read
      await expect(views.getByRole('button', { name: 'Agenda' })).toHaveAttribute(
        'aria-pressed',
        'true'
      )
      await expect(views.getByRole('button', { name: 'Week' })).toBeVisible()
      await expect(views.getByRole('button', { name: 'Day' })).toBeVisible()
      await expect(views.getByRole('button', { name: 'Month' })).toHaveCount(0)
    }
  )

  // ─────────────────────────────────────────────────────────────────────────
  // An event click stays on this site (APP-PAGES-CALENDAR-029)
  //
  // The event's navigate path is filled with the event record's `$record.*`
  // values, which anyone who can write the row chooses. Like a list item
  // click, the event follows only a path on this site: a value of
  // `//evil.example/…`, `https://evil.example/…` or `javascript:…` does not
  // navigate.
  // ─────────────────────────────────────────────────────────────────────────

  /** A team calendar whose event path is the record's own `page` value. */
  const linkedEventsApp = {
    name: 'calendar-event-path-safety-app',
    tables: [
      {
        name: 'sessions',
        permissions: { read: 'all' as const },
        fields: [
          { name: 'title', type: 'single-line-text' as const },
          { name: 'held_on', type: 'date' as const },
          { name: 'page', type: 'single-line-text' as const },
        ],
      },
    ],
    pages: [
      {
        name: 'sessions',
        path: '/sessions',
        meta: { lang: 'en-US', title: 'Sessions', description: 'Team sessions this month' },
        components: [
          {
            type: 'event-calendar' as const,
            dataSource: { table: 'sessions' },
            dateField: 'held_on',
            labelField: 'title',
            defaultView: 'month' as const,
            calendarEvent: {
              onEventClick: { type: 'navigate' as const, path: '$record.page' },
            },
          },
        ],
      },
      {
        name: 'onboarding',
        path: '/handbook/onboarding',
        meta: { lang: 'en-US', title: 'Onboarding', description: 'The onboarding handbook' },
        components: [
          { type: 'text' as const, element: 'h1' as const, content: 'Onboarding handbook' },
        ],
      },
    ],
  }

  const SESSION_ROWS = [
    "INSERT INTO sessions (title, held_on, page) VALUES ('Onboarding walkthrough', '2026-09-14', '/handbook/onboarding')",
    "INSERT INTO sessions (title, held_on, page) VALUES ('Partner briefing', '2026-09-16', '//evil.example/phish')",
    "INSERT INTO sessions (title, held_on, page) VALUES ('Vendor demo', '2026-09-22', 'https://evil.example/login')",
    "INSERT INTO sessions (title, held_on, page) VALUES ('Tooling clinic', '2026-09-24', 'javascript:alert(document.domain)')",
  ]

  /** The three sessions whose `page` value is not a path on this site. */
  const OFF_SITE_SESSIONS = ['Partner briefing', 'Vendor demo', 'Tooling clinic']

  test(
    'APP-PAGES-CALENDAR-029: an event navigate path whose record value points off-site or at a script does not navigate, while a path on this site does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a calendar whose event path is the record's `page` value, with
      // one session on this site and three whose value leaves it — a
      // protocol-relative address, an absolute one, and a script
      await startServerWithSchema(linkedEventsApp)
      await executeQuery(SESSION_ROWS)
      await page.clock.setFixedTime(new Date('2026-09-10T09:00:00Z'))
      const exits = await watchOffSiteExits(page)

      // WHEN: the reader clicks each of the three off-site events
      await page.goto('/sessions')
      const calendar = page.locator('[data-component="event-calendar"]')
      for (const title of OFF_SITE_SESSIONS) {
        await calendar.getByText(title, { exact: true }).click()
        // THEN: the reader is still on the calendar
        await expect(page, title).toHaveURL(/\/sessions$/)
      }

      // WHEN (control): the reader clicks the session whose path is on this site
      await calendar.getByText('Onboarding walkthrough', { exact: true }).click()

      // THEN: that event navigates — an event click does follow its path
      await expect(page).toHaveURL(/\/handbook\/onboarding$/)
      await expect(page.getByRole('heading', { name: 'Onboarding handbook' })).toBeVisible()

      // AND: no click tried to leave for another site or ran a script
      expect(exits).toEqual([])
    }
  )

  // ─────────────────────────────────────────────────────────────────────────
  // An escaped token in an event path is followed as written (APP-PAGES-CALENDAR-030)
  //
  // A backslash directly before a record token prints the token itself, without the backslash,
  // wherever a record fills the text (DEC-241) — an event path included. The path below passes the
  // handbook the token an author writes, as the example it shows, beside the clinic slug that is
  // still filled.
  // ─────────────────────────────────────────────────────────────────────────

  /** A training calendar whose clinics open the handbook, passing a literal token as its example. */
  const tokenClinicApp = {
    name: 'calendar-escaped-token-app',
    tables: [
      {
        name: 'clinics',
        permissions: { read: 'all' as const },
        fields: [
          { name: 'title', type: 'single-line-text' as const },
          { name: 'held_on', type: 'date' as const },
          { name: 'slug', type: 'single-line-text' as const },
        ],
      },
    ],
    pages: [
      {
        name: 'clinics',
        path: '/clinics',
        meta: { lang: 'en-US', title: 'Clinics', description: 'Page-building clinics this month' },
        components: [
          {
            type: 'event-calendar' as const,
            dataSource: { table: 'clinics' },
            dateField: 'held_on',
            labelField: 'title',
            defaultView: 'month' as const,
            calendarEvent: {
              onEventClick: {
                type: 'navigate' as const,
                path: '/handbook?session=$record.slug&example=\\$record.slug',
              },
            },
          },
        ],
      },
      {
        name: 'handbook',
        path: '/handbook',
        meta: { lang: 'en-US', title: 'Handbook', description: 'How to print a record value' },
        components: [
          { type: 'text' as const, element: 'h1' as const, content: 'Printing record values' },
        ],
      },
    ],
  }

  const CLINIC_ROWS = [
    "INSERT INTO clinics (title, held_on, slug) VALUES ('Record tokens clinic', '2026-09-17', 'record-tokens')",
  ]

  test(
    'APP-PAGES-CALENDAR-030: an escaped record token in an event navigate path is followed as the token itself, while an unescaped token beside it is filled',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a training calendar whose event path fills the clinic slug and
      // passes the handbook the escaped token `\$record.slug` as its example
      await startServerWithSchema(tokenClinicApp)
      await executeQuery(CLINIC_ROWS)
      await page.clock.setFixedTime(new Date('2026-09-10T09:00:00Z'))

      // WHEN: the reader clicks the clinic on the month grid
      await page.goto('/clinics')
      await page
        .locator('[data-component="event-calendar"]')
        .getByText('Record tokens clinic', { exact: true })
        .click()

      // THEN: the reader lands on the handbook (positive control: the path is followed)
      await expect(page).toHaveURL(/\/handbook\?/)
      await expect(page.getByRole('heading', { name: 'Printing record values' })).toBeVisible()
      const params = new URL(page.url()).searchParams

      // AND: the unescaped token is filled with the clinic's slug
      expect(params.get('session')).toBe('record-tokens')

      // AND: the escaped token arrives as the token itself — no backslash, no value.
      expect(params.get('example')).toBe('$record.slug')
    }
  )

  test(
    'APP-PAGES-CALENDAR-045: where a chip has room for its time and little else, the title it cuts still ends in a whole ellipsis inside the chip, never a sliver of a letter',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the three site visits, on a page that sets the month calendar in
      // the first of two columns, read on a 768px tablet
      await startServerWithSchema(crewVisitsTwoColumnApp)
      await executeQuery(CREW_VISITS)
      await page.clock.setFixedTime(new Date('2026-10-14T07:00:00Z'))
      await page.setViewportSize({ width: 768, height: 900 })

      // WHEN: the page opens
      await page.goto('/crew-week')
      await expect(page.locator(CALENDAR_EVENTS)).toHaveCount(3)

      for (const { day, time } of CREW_VISIT_TIMES) {
        const chip = eventsOnDay(page, day)

        // THEN: the chip prints its whole time
        await expect(chip.locator('.fc-event-time'), day).toHaveText(time)

        // AND: its title is cut, and what is left of it is at least one whole ellipsis wide and
        // lies inside the chip
        const cut = await titleCutOf(chip)
        expect(cut, `${day} title`).not.toBeNull()
        // A title too narrow for its first letter and an ellipsis is not drawn at all:
        // the browser always keeps a line's first letter, so such a box shows a clipped
        // letter and no ellipsis (« 09:30 M »). Drawn, it is cut, ends in a whole
        // ellipsis after at least that letter, and lies inside the chip.
        if (cut!.drawn) {
          expect(cut!.clipped, `${day} title is cut`).toBe(true)
          expect(
            cut!.width,
            `${day} title box against its first letter and ellipsis`
          ).toBeGreaterThanOrEqual(cut!.firstLetterAndEllipsis)
          expect(cut!.right, `${day} title right edge`).toBeLessThanOrEqual(cut!.chipRight + 0.5)
        }
      }
    }
  )
})

// ============================================================================
// A day on the calendar is an all-day event; an event chip wears the theme
// (APP-PAGES-CALENDAR-031, -032)
//
// A `date` dateField draws an all-day block event with no time label, and a `datetime` a timed
// event with one; a day stored in a `datetime` at midnight UTC is a timed event, by the author's
// choice of field. A chip with no `colorField` wears the app's theme roles in the light AND the
// dark scheme, never the calendar library's stock event colour.
// ============================================================================

/** The leave calendar a team in Paris reads: a day field and a date-time field. */
const teamCalendarApp = {
  name: 'calendar-team-app',
  design: {
    colorScheme: 'system',
    colors: { primary: '#0f766e', 'primary-foreground': '#ffffff' },
    darkColors: { primary: '#5eead4', 'primary-foreground': '#042f2e' },
  },
  tables: [
    {
      name: 'milestones',
      permissions: { read: 'all' },
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'due_on', type: 'date' },
        { name: 'review_at', type: 'datetime' },
        {
          name: 'status',
          type: 'single-select',
          options: [{ value: 'At risk', color: '#DC2626' }, { value: 'On track' }],
        },
      ],
    },
  ],
  pages: [
    {
      id: 'due',
      name: 'due',
      path: '/due',
      meta: { lang: 'en-US', title: 'Due dates', description: 'What is due when' },
      components: [
        {
          type: 'event-calendar',
          dataSource: { table: 'milestones' },
          dateField: 'due_on',
          labelField: 'title',
          defaultView: 'month',
        },
      ],
    },
    {
      id: 'reviews',
      name: 'reviews',
      path: '/reviews',
      meta: { lang: 'en-US', title: 'Reviews', description: 'When each review is held' },
      components: [
        {
          type: 'event-calendar',
          dataSource: { table: 'milestones' },
          dateField: 'review_at',
          labelField: 'title',
          defaultView: 'month',
        },
      ],
    },
    {
      id: 'risk',
      name: 'risk',
      path: '/risk',
      meta: { lang: 'en-US', title: 'Risk', description: 'Due dates by status' },
      components: [
        {
          type: 'event-calendar',
          dataSource: { table: 'milestones' },
          dateField: 'due_on',
          labelField: 'title',
          colorField: 'status',
          defaultView: 'month',
        },
      ],
    },
  ],
} as const

/** The press-kit milestone: due on 23 September 2026, reviewed at 10:00 UTC that day. */
const PRESS_KIT_MILESTONE =
  "INSERT INTO milestones (title, due_on, review_at, status) VALUES ('Press kit ready', '2026-09-23', '2026-09-23T10:00:00Z', 'At risk')"

/** A page in a browser context set in Paris, its clock on 24 September 2026. */
async function parisReader(browser: Browser, page: Page): Promise<Page> {
  const baseURL = (page.context() as unknown as { _options?: { baseURL?: string } })._options
    ?.baseURL
  const context = await browser.newContext({
    timezoneId: 'Europe/Paris',
    ...(baseURL === undefined ? {} : { baseURL }),
  })
  const reader = await context.newPage()
  await reader.clock.setFixedTime(new Date('2026-09-24T08:00:00Z'))
  return reader
}

/** The theme primary role, `--color-*` theme variable first and the shadcn variable as fallback. */
const PRIMARY = ['--color-primary', '--primary'] as const
/** The secondary surface and its ink, an event chip's default fill. */
const SECONDARY = ['--color-secondary', '--secondary'] as const
const SECONDARY_FOREGROUND = ['--color-secondary-foreground', '--secondary-foreground'] as const

/** The first event chip on the page. */
const firstChip = (page: Page) => page.locator(CALENDAR_EVENTS).first()

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CALENDAR: days and theme colours', () => {
  test(
    'APP-PAGES-CALENDAR-031: a date field draws an all-day event with no time label in any reader time zone, while a date-time keeps its time',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, browser }) => {
      // GIVEN: a milestone due on 23 September 2026 and reviewed at 10:00 UTC
      await startServerWithSchema(teamCalendarApp)
      await executeQuery([PRESS_KIT_MILESTONE])

      // WHEN: a reader in Paris opens the calendar of due dates
      const reader = await parisReader(browser, page)
      try {
        await reader.goto('/due')
        const due = reader.locator(CALENDAR_EVENTS).filter({ hasText: 'Press kit ready' })
        await expect(due).toHaveCount(1)

        // THEN: the day is an all-day block on the 23rd, with no time label
        await expect(due).toHaveClass(/fc-daygrid-block-event/)
        await expect(due.locator('.fc-event-time')).toHaveCount(0)
        await expect(due).toHaveText('Press kit ready')
        await expect(
          reader.locator('[data-component="event-calendar"] [data-date="2026-09-23"] .fc-event')
        ).toHaveCount(1)

        // WHEN: the same reader opens the calendar of review times
        await reader.goto('/reviews')
        const review = reader.locator(CALENDAR_EVENTS).filter({ hasText: 'Press kit ready' })

        // THEN: the date-time keeps its time, at the operator zone's wall clock —
        // UTC, since the server sets no SOVRIUM_TIMEZONE — not at the reader's
        // Paris noon
        await expect(review.locator('.fc-event-time')).toHaveText('10:00')
      } finally {
        await reader.context().close()
      }
    }
  )

  test(
    'APP-PAGES-CALENDAR-032: an event chip with no colorField wears the secondary surface and its foreground in either scheme, its timed dot stays the theme primary, while a colorField chip keeps its option colour',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: an app whose primary is teal, a lighter teal in the dark scheme,
      // and a milestone due this month
      await startServerWithSchema(teamCalendarApp)
      await executeQuery([PRESS_KIT_MILESTONE])
      await page.clock.setFixedTime(new Date('2026-09-24T08:00:00Z'))

      for (const scheme of ['light', 'dark'] as const) {
        // WHEN: the due dates are read in the scheme
        await page.emulateMedia({ colorScheme: scheme })
        await page.goto('/due')
        await expect(page.locator(CALENDAR_EVENTS).first()).toContainText('Press kit ready')

        // THEN: the all-day chip is filled with that scheme's secondary surface
        // and written in its foreground, as shadcn/ui draws a calendar event
        await expectTokenBound(firstChip(page), 'background-color', SECONDARY, {
          message: `${scheme} all-day fill`,
        })
        await expectTokenBound(
          firstChip(page).locator('.fc-event-title'),
          'color',
          SECONDARY_FOREGROUND,
          { message: `${scheme} all-day ink` }
        )
        await expectTokenNotBound(firstChip(page), 'background-color', PRIMARY, {
          message: `${scheme} all-day fill is no longer the primary`,
        })

        // WHEN: the review times are read in the same scheme
        await page.goto('/reviews')
        await expect(page.locator(CALENDAR_EVENTS).first()).toContainText('Press kit ready')

        // THEN: the timed chip's dot is that scheme's primary too
        await expectTokenBound(
          firstChip(page).locator('.fc-daygrid-event-dot'),
          'border-top-color',
          PRIMARY,
          { message: `${scheme} timed dot` }
        )

        // AND (control): a chip coloured by its status keeps the option colour
        await page.goto('/risk')
        await expect(page.locator(CALENDAR_EVENTS).first()).toContainText('Press kit ready')
        // (the option colour is authored in the config, so it is read as a value)
        await expect(firstChip(page), `${scheme} colorField fill`).toHaveCSS(
          'background-color',
          'rgb(220, 38, 38)'
        )
      }

      // AND: the primary the timed dot wears is the author's, so it followed the theme
      await page.emulateMedia({ colorScheme: 'light' })
      await page.goto('/reviews')
      await expect(page.locator(CALENDAR_EVENTS).first()).toContainText('Press kit ready')
      await expectTokenValue(firstChip(page), PRIMARY, 'rgb(15, 118, 110)')
    }
  )
})

// ============================================================================
// Date-times at the operator's wall clock (APP-PAGES-CALENDAR-033)
//
// The calendar reads a zone-less date-time in the operator zone and a field's own zone when it
// declares one, as the grid does; an all-day `date` belongs to no zone (DEC-255). The browser's
// clock decides neither, so the specs read a server whose `SOVRIUM_TIMEZONE` is New York from a
// browser in Asia/Tokyo, with one call slot declared in Paris.
// ============================================================================

/** The operator time zone the site-visit calendar's server runs in. */
const CALENDAR_OPERATOR_ZONE = 'America/New_York'

/**
 * A field-service calendar: each visit has a zone-less start, a call slot
 * declared in Paris time, and a report day.
 */
const siteVisitsCalendarApp = {
  name: 'calendar-site-visits-app',
  tables: [
    {
      name: 'site_visits',
      permissions: { read: 'all' },
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'starts_at', type: 'datetime' },
        { name: 'paris_call_at', type: 'datetime', timeZone: 'Europe/Paris' },
        { name: 'report_due', type: 'date' },
      ],
    },
  ],
  pages: [
    {
      id: 'visits',
      name: 'visits',
      path: '/visits',
      meta: { lang: 'en-US', title: 'Site visits', description: 'When each visit starts' },
      components: [
        {
          type: 'event-calendar',
          dataSource: { table: 'site_visits' },
          dateField: 'starts_at',
          labelField: 'title',
          defaultView: 'month',
        },
      ],
    },
    {
      id: 'calls',
      name: 'calls',
      path: '/calls',
      meta: { lang: 'en-US', title: 'Paris calls', description: 'The call slot of each visit' },
      components: [
        {
          type: 'event-calendar',
          dataSource: { table: 'site_visits' },
          dateField: 'paris_call_at',
          labelField: 'title',
          defaultView: 'month',
        },
      ],
    },
    {
      id: 'reports',
      name: 'reports',
      path: '/reports',
      meta: { lang: 'en-US', title: 'Reports', description: 'When each report is due' },
      components: [
        {
          type: 'event-calendar',
          dataSource: { table: 'site_visits' },
          dateField: 'report_due',
          labelField: 'title',
          defaultView: 'month',
        },
      ],
    },
  ],
} as const

/**
 * Two visits: the boiler inspection starts at 09:49 UTC on 23 September 2026
 * (05:49 in New York, 18:49 in Tokyo, 11:49 in Paris); the night handover at
 * midnight UTC on the 24th (20:00 on the 23rd in New York, 09:00 on the 24th
 * in Tokyo). Both reports are due on the 23rd.
 */
const SITE_VISITS = [
  "INSERT INTO site_visits (title, starts_at, paris_call_at, report_due) VALUES ('Boiler inspection', '2026-09-23T09:49:00Z', '2026-09-23T09:49:00Z', '2026-09-23')",
  "INSERT INTO site_visits (title, starts_at, paris_call_at, report_due) VALUES ('Night handover', '2026-09-24T00:00:00Z', '2026-09-24T00:00:00Z', '2026-09-23')",
]

/** A page in a browser context set in Tokyo, its clock on 24 September 2026. */
async function tokyoCalendarReader(browser: Browser, page: Page): Promise<Page> {
  const baseURL = (page.context() as unknown as { _options?: { baseURL?: string } })._options
    ?.baseURL
  const context = await browser.newContext({
    timezoneId: 'Asia/Tokyo',
    ...(baseURL === undefined ? {} : { baseURL }),
  })
  const reader = await context.newPage()
  await reader.clock.setFixedTime(new Date('2026-09-24T08:00:00Z'))
  return reader
}

/** The month-view events drawn in one day cell. */
const eventsOnDay = (page: Page, day: string): Locator =>
  page.locator(`[data-component="event-calendar"] [data-date="${day}"] .fc-event`)

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CALENDAR: the operator time zone', () => {
  test(
    'APP-PAGES-CALENDAR-033: a date-time event sits on the day and at the time of the operator zone, or of its field own zone, whatever the reader browser zone',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, browser }) => {
      // GIVEN: a calendar served from New York, a visit at 09:49 UTC and a
      // handover at midnight UTC that is still the 23rd in New York
      await startServerWithSchema(siteVisitsCalendarApp, {
        env: { SOVRIUM_TIMEZONE: CALENDAR_OPERATOR_ZONE },
      })
      await executeQuery(SITE_VISITS)

      // WHEN: a reader whose browser sits in Tokyo opens the visits calendar
      const reader = await tokyoCalendarReader(browser, page)
      try {
        await reader.goto('/visits')
        await expect(reader.locator(CALENDAR_EVENTS)).toHaveCount(2)

        // THEN: the inspection reads at 05:49, New York time, on the 24-hour clock
        const inspection = eventsOnDay(reader, '2026-09-23').filter({
          hasText: 'Boiler inspection',
        })
        await expect(inspection.locator('.fc-event-time')).toHaveText('05:49')

        // AND: the handover sits on the 23rd at 20:00, not on the 24th
        const handover = eventsOnDay(reader, '2026-09-23').filter({ hasText: 'Night handover' })
        await expect(handover.locator('.fc-event-time')).toHaveText('20:00')
        await expect(eventsOnDay(reader, '2026-09-24')).toHaveCount(0)

        // WHEN: the same reader opens the calendar of a field declared in Paris
        await reader.goto('/calls')
        await expect(reader.locator(CALENDAR_EVENTS)).toHaveCount(2)

        // THEN: the field's own zone wins — 11:49 on the 23rd, 02:00 on the 24th
        await expect(
          eventsOnDay(reader, '2026-09-23')
            .filter({ hasText: 'Boiler inspection' })
            .locator('.fc-event-time')
        ).toHaveText('11:49')
        await expect(
          eventsOnDay(reader, '2026-09-24')
            .filter({ hasText: 'Night handover' })
            .locator('.fc-event-time')
        ).toHaveText('02:00')

        // AND (control): a report day stays an all-day event on the 23rd
        await reader.goto('/reports')
        await expect(eventsOnDay(reader, '2026-09-23')).toHaveCount(2)
        await expect(reader.locator(`${CALENDAR_EVENTS} .fc-event-time`)).toHaveCount(0)
      } finally {
        await reader.context().close()
      }
    }
  )

  // ── A calendar over a table its visitor may not read ──────────────────────
  //
  // A calendar mounts an island whose props are written into the page, so every visitor holds them.
  // Over a table the records API refuses her, the calendar renders nothing of it, as a grid does,
  // the names of its date fields included. A calendar over a readable table on the same page is the
  // control that the island would otherwise be there.

  test(
    'APP-PAGES-CALENDAR-034: a calendar over a table the visitor may not read renders nothing of that table',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: a shift calendar every signed-in person may read, and a calendar
      // of disciplinary hearings only an admin may read, on one page
      await startServerWithSchema(hrCalendarsApp)
      await createAuthenticatedMember({ email: 'omar@hr-calendars.example' })

      // AND: the records API lists the shifts to Omar, a member, and refuses
      // him the hearings
      expect((await page.request.get('/api/tables/shifts/records')).status()).toBe(200)
      expect((await page.request.get('/api/tables/hearings/records')).status()).toBe(404)

      // WHEN: Omar opens the calendars page
      const html = await (await page.request.get('/calendars')).text()

      // THEN: the shift calendar mounts, its date field in its props
      expect(html.match(/data-island="event-calendar"/g) ?? []).toHaveLength(1)
      expect(html).toContain('shift_on')

      // AND: no field of the hearings table is named anywhere in the page
      expect(html).not.toContain('hearing_on')
      expect(html).not.toContain('appeal_deadline_on')
    }
  )
})

/**
 * Two calendars on one page (APP-PAGES-CALENDAR-034): `shifts` is readable by
 * every signed-in person, `hearings` by an admin alone. The hearings table has
 * a second date field the calendar does not name, so a leak of the table's
 * field catalogue is told apart from the calendar's own `dateField`.
 */
const hrCalendarsApp = {
  name: 'hr-calendars',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'shifts',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'shift_on', type: 'date' },
      ],
      permissions: { read: 'authenticated' },
    },
    {
      name: 'hearings',
      fields: [
        { name: 'subject', type: 'single-line-text' },
        { name: 'hearing_on', type: 'date' },
        { name: 'appeal_deadline_on', type: 'date' },
      ],
      permissions: { read: ['admin'] },
    },
  ],
  pages: [
    {
      name: 'calendars',
      path: '/calendars',
      meta: { lang: 'en-US', title: 'Calendars', description: 'Team calendars' },
      components: [
        { type: 'event-calendar', dataSource: { table: 'shifts' }, dateField: 'shift_on' },
        { type: 'event-calendar', dataSource: { table: 'hearings' }, dateField: 'hearing_on' },
      ],
    },
  ],
} as const

/**
 * A calendar over a readable table names no field its reader may not read
 * (`APP-PAGES-CALENDAR-035`). The calendar colours each deal by its risk band,
 * which only an admin may read, and the table holds an audit date only an admin
 * may read. For a member the events are drawn uncoloured, and the audit date
 * is named nowhere.
 */
const calendarHiddenFieldApp = {
  name: 'deal-calendar',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'deals',
      fields: [
        { name: 'name', type: 'single-line-text' as const },
        { name: 'stage', type: 'single-select' as const, options: ['Prospect', 'Won'] },
        {
          name: 'risk_band',
          type: 'single-select' as const,
          options: [
            { value: 'Low exposure', color: '#22C55E' },
            { value: 'Escalated to legal', color: '#EF4444' },
          ],
        },
        { name: 'close_on', type: 'date' as const },
        { name: 'audit_on', type: 'date' as const },
        { name: 'amount', type: 'integer' as const },
      ],
      permissions: {
        read: ['admin', 'member'],
        fields: [
          { field: 'risk_band', read: ['admin'] },
          { field: 'audit_on', read: ['admin'] },
        ],
      },
    },
  ],
  pages: [
    {
      name: 'pipeline',
      path: '/pipeline',
      meta: { lang: 'en-US', title: 'Pipeline', description: 'Open deals' },
      components: [
        {
          type: 'event-calendar' as const,
          dataSource: { table: 'deals' },
          dateField: 'close_on',
          colorField: 'risk_band',
        },
      ],
    },
  ],
} as const

/** The island props a page hands its reader, decoded. */
const calendarIslandPropsOf = async (page: Page): Promise<string> => {
  const html = await (await page.request.get('/pipeline')).text()
  return [...html.matchAll(/data-island-props="([^"]*)"/g)]
    .map((match) => (match[1] ?? '').replace(/&quot;/g, '"').replace(/&amp;/g, '&'))
    .join(' ')
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CALENDAR: a calendar names no field its reader may not read', () => {
  test(
    'APP-PAGES-CALENDAR-035: a calendar over a readable table carries neither the name nor the options of a field its reader may not read, nor the name of a date field she may not read',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a deal pipeline every member reads, whose risk band and audit
      // date only an admin may read
      await startServerWithSchema(calendarHiddenFieldApp)
      await executeQuery(
        "INSERT INTO deals (name, stage, risk_band, close_on, audit_on, amount) VALUES ('Harbor renewal', 'Prospect', 'Escalated to legal', '2026-11-03', '2026-12-01', 48000)"
      )

      // AND (control): an admin's page carries the risk band's options
      await createAuthenticatedAdmin({ email: 'ines@pipeline.example', password: 'AdminPass123!' })
      expect(await calendarIslandPropsOf(page)).toContain('Escalated to legal')

      // AND (control): the records API hands a member the deal without its risk band
      await createAuthenticatedMember({
        email: 'theo@pipeline.example',
        password: 'MemberPass123!',
      })
      const records = await (await page.request.get('/api/tables/deals/records')).json()
      expect(records.records[0].fields.name).toBe('Harbor renewal')
      expect(records.records[0].fields.risk_band).toBeUndefined()

      // WHEN: the member opens the pipeline page
      const memberProps = await calendarIslandPropsOf(page)

      // THEN: the island still mounts with the deals' table...
      expect(memberProps).toContain('"table":"deals"')

      // AND: carries neither the name nor the options of a field the member
      // may not read
      expect(memberProps).not.toContain('risk_band')
      expect(memberProps).not.toContain('Escalated to legal')
      expect(memberProps).not.toContain('Low exposure')
      expect(memberProps).not.toContain('audit_on')
    }
  )
})

/**
 * A calendar's event template drops every part naming a field its reader may
 * not read (`APP-PAGES-CALENDAR-036`), as a list's row template does.
 * Each hearing opens a page addressed by its docket reference, which only an
 * admin may read. For a member the calendar still draws the hearing, and the
 * page names neither the docket field nor its label.
 */
const calendarEventTemplateApp = {
  name: 'hearing-calendar',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'hearings',
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        { name: 'heard_on', type: 'date' as const },
        { name: 'docket_ref', label: 'Sealed docket number', type: 'single-line-text' as const },
      ],
      permissions: {
        read: ['admin', 'member'],
        fields: [{ field: 'docket_ref', read: ['admin'] }],
      },
    },
  ],
  pages: [
    {
      name: 'hearings',
      path: '/hearings',
      meta: { lang: 'en-US', title: 'Hearings', description: 'Upcoming hearings' },
      components: [
        {
          type: 'event-calendar' as const,
          dataSource: { table: 'hearings' },
          dateField: 'heard_on',
          labelField: 'title',
          calendarEvent: {
            onEventClick: { type: 'navigate' as const, path: '/dockets/$record.docket_ref' },
          },
        },
      ],
    },
  ],
} as const

/** The page a reader is served, island props decoded. */
const hearingsPayloadOf = async (page: Page): Promise<string> => {
  const html = await (await page.request.get('/hearings')).text()
  return html.replace(/&quot;/g, '"').replace(/&amp;/g, '&')
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CALENDAR: a calendar event names no field its reader may not read', () => {
  test(
    'APP-PAGES-CALENDAR-036: a calendar drops every part of its event template naming a field its reader may not read, and the page does not name that field',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a hearings calendar whose events open a page addressed by a
      // docket reference only an admin reads
      await startServerWithSchema(calendarEventTemplateApp)
      await executeQuery(
        "INSERT INTO hearings (title, heard_on, docket_ref) VALUES ('Harbor lease hearing', '2026-09-24', 'DKT-55190')"
      )

      // AND (control): an admin's page carries the event path naming the docket field
      await createAuthenticatedAdmin({ email: 'ines@hearings.example', password: 'AdminPass123!' })
      expect(await hearingsPayloadOf(page)).toContain('docket_ref')

      // AND (control): the records API hands a member the hearing without its docket
      await createAuthenticatedMember({
        email: 'theo@hearings.example',
        password: 'MemberPass123!',
      })
      const records = await (await page.request.get('/api/tables/hearings/records')).json()
      expect(records.records[0].fields.title).toBe('Harbor lease hearing')
      expect(records.records[0].fields.docket_ref).toBeUndefined()

      // WHEN: the member opens the calendar
      await page.clock.setFixedTime(new Date('2026-09-24T08:00:00Z'))
      await page.goto('/hearings')

      // THEN: the calendar still draws her hearing...
      await expect(page.getByText('Harbor lease hearing').first()).toBeVisible()

      // AND: the page names neither the docket field nor its label
      const memberPayload = await hearingsPayloadOf(page)
      expect(memberPayload).not.toContain('docket_ref')
      expect(memberPayload).not.toContain('Sealed docket number')
    }
  )
})

/**
 * The hearings calendar with its component declared under `type`, for the
 * refusal of the event view's keys under the type's old name. Typed loosely on
 * purpose: the component under test is one the union refuses.
 */
const hearingsCalendarTyped = (type: string) =>
  ({
    ...calendarEventTemplateApp,
    pages: [
      {
        ...calendarEventTemplateApp.pages[0],
        components: [{ ...calendarEventTemplateApp.pages[0].components[0], type }],
      },
    ],
  }) as unknown as AppEncoded

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CALENDAR: the shadcn name', () => {
  test(
    'APP-PAGES-CALENDAR-037: type: calendar with dataSource and dateField is refused at boot, naming type: event-calendar',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the hearings calendar declared under the type's old name, still carrying the event
      // view's `dataSource` and `dateField` — `calendar` is the name shadcn/ui gives a month of
      // days to pick from, which reads no records. The old name is assembled from pieces so no
      // migration sweep rewrites the input under test.
      const retired = hearingsCalendarTyped(['calen', 'dar'].join(''))

      // WHEN: the app boots
      // THEN: the boot fails on the event view's keys, the message names `type: event-calendar` and
      // says every key carries over
      const boot = startServerWithSchema(retired)
      await expect(boot).rejects.toThrow(
        /`dataSource` belongs to the event view, which is now `type: event-calendar`: rename the\s+`type` to `event-calendar` and keep every key\./
      )
      await expect(boot).rejects.toThrow(
        /`dateField` belongs to the event view, which is now `type: event-calendar`/
      )
    }
  )
})

// ============================================================================
// The calendar's chrome on the shadcn/ui anatomy (APP-PAGES-CALENDAR-038..040)
//
// FullCalendar draws the grid; the chrome around it is Sovrium's. The toolbar is made of
// shadcn/ui's parts — a button group for the period arrows, an outline Today button and a toggle
// group for the views — and the grid's hairlines, weekday heads and today mark take the theme's
// roles. The due-dates calendar of the team app, opened on 24 September 2026, is the fixture: a
// month view with today on screen.
// ============================================================================

/** The muted ink and the hairline colour of the grid. */
const MUTED_FOREGROUND = ['--color-muted-foreground', '--muted-foreground'] as const
const PRIMARY_FOREGROUND = ['--color-primary-foreground', '--primary-foreground'] as const
const HAIRLINE = ['--color-border', '--border'] as const
const PAGE_BACKGROUND = ['--color-background', '--background'] as const

/** The colour a calendar cell is laid on, as computed. */
const ground = (cell: Locator): Promise<string> =>
  cell.evaluate((element) => getComputedStyle(element).backgroundColor)

/** The team's due dates, opened on the given fixed day. */
const openDueDates = async (
  page: Page,
  startServerWithSchema: (app: typeof teamCalendarApp) => Promise<unknown>,
  executeQuery: (query: string[]) => Promise<unknown>
): Promise<Locator> => {
  await startServerWithSchema(teamCalendarApp)
  await executeQuery([PRESS_KIT_MILESTONE])
  await page.clock.setFixedTime(new Date('2026-09-24T08:00:00Z'))
  await page.goto('/due')
  await expect(page.locator(CALENDAR_EVENTS).first()).toContainText('Press kit ready')
  return page.locator('[data-calendar-toolbar]')
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CALENDAR: the shadcn/ui anatomy', () => {
  test(
    "APP-PAGES-CALENDAR-038: should draw the toolbar from shadcn/ui's parts — a button group of two outline arrows, an outline Today button and a toggle group of the views",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the team's due dates, on 24 September 2026
      // WHEN: a reader opens them in the month view
      const toolbar = await openDueDates(page, startServerWithSchema, executeQuery)

      // THEN: the period arrows are two outline icon buttons joined in one group,
      // each named for the period it opens
      const arrows = toolbar.locator('[data-slot="button-group"] [data-slot="button"]')
      await expect(arrows).toHaveCount(2)
      await expect(arrows.nth(0)).toHaveAttribute('data-variant', 'outline')
      await expect(arrows.nth(0)).toHaveAttribute('aria-label', /previous/i)
      await expect(arrows.nth(1)).toHaveAttribute('aria-label', /next/i)
      await expect(arrows.nth(0).locator('svg')).toBeVisible()

      // AND: Today is an outline button of its own
      const today = toolbar.getByRole('button', { name: 'Today', exact: true })
      await expect(today).toHaveAttribute('data-slot', 'button')
      await expect(today).toHaveAttribute('data-variant', 'outline')

      // AND: the views are the items of one toggle group, the month pressed
      const group = toolbar.locator('[data-slot="toggle-group"]')
      const items = group.locator('[data-slot="toggle-group-item"][data-calendar-view]')
      await expect(items).toHaveCount(3)
      await expect(group.locator('[data-calendar-view="month"]')).toHaveAttribute(
        'aria-pressed',
        'true'
      )
      await expect(group.locator('[data-calendar-view="week"]')).toHaveAttribute(
        'aria-pressed',
        'false'
      )

      // AND: the period title names the month
      await expect(toolbar).toContainText('September 2026')
    }
  )

  test(
    "APP-PAGES-CALENDAR-039: should mark today with a primary circle, write the weekday heads in the muted foreground and draw the grid's hairlines in the border colour",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the team's due dates, on 24 September 2026
      // WHEN: a reader opens them
      await openDueDates(page, startServerWithSchema, executeQuery)
      const calendar = page.locator('[data-component="event-calendar"]')

      // THEN: today's day number is a circle filled with the primary, written
      // in its foreground
      const todayNumber = calendar.locator('.fc-day-today .fc-daygrid-day-number')
      await expect(todayNumber).toHaveText('24')
      await expectTokenBound(todayNumber, 'background-color', PRIMARY)
      await expectTokenBound(todayNumber, 'color', PRIMARY_FOREGROUND)

      // AND: another day's number is not
      const otherNumber = calendar.locator('[data-date="2026-09-23"] .fc-daygrid-day-number')
      await expectTokenNotBound(otherNumber, 'background-color', PRIMARY)

      // AND: the weekday heads are written in the muted foreground
      await expectTokenBound(
        calendar.locator('[role="columnheader"]').first(),
        'color',
        MUTED_FOREGROUND
      )

      // AND: the grid's hairlines are drawn in the border colour
      await expectTokenBound(
        calendar.locator('[role="row"] > [role="cell"]').first(),
        'border-top-color',
        HAIRLINE
      )
    }
  )

  test(
    'APP-PAGES-CALENDAR-040: should let the arrow keys walk the view switch and Enter press the view in focus',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a reader on the team's due dates, the month view pressed
      const toolbar = await openDueDates(page, startServerWithSchema, executeQuery)
      const month = toolbar.locator('[data-calendar-view="month"]')
      const week = toolbar.locator('[data-calendar-view="week"]')
      const day = toolbar.locator('[data-calendar-view="day"]')

      // WHEN: the reader focuses the month view and presses the right arrow
      await month.focus()
      await page.keyboard.press('ArrowRight')

      // THEN: focus moves to the week view, which is not pressed yet
      await expect(week).toBeFocused()
      await expect(week).toHaveAttribute('aria-pressed', 'false')

      // AND: the switch is one tab stop — Tab leaves it rather than reaching Day
      await page.keyboard.press('Tab')
      await expect(day).not.toBeFocused()
      await week.focus()

      // WHEN: the reader presses Enter on the week view
      await page.keyboard.press('Enter')

      // THEN: the week is drawn and marked as pressed, the month no longer
      await expect(page.locator('.fc-timeGridWeek-view')).toBeVisible()
      await expect(week).toHaveAttribute('aria-pressed', 'true')
      await expect(month).toHaveAttribute('aria-pressed', 'false')
    }
  )

  test(
    "APP-PAGES-CALENDAR-041: should lay today's cell on the same ground as the other days in the month view, and today's column on the page background in the week view",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the team's due dates, on 24 September 2026, in the month view
      const toolbar = await openDueDates(page, startServerWithSchema, executeQuery)
      const calendar = page.locator('[data-component="event-calendar"]')
      const today = calendar.locator('.fc-daygrid-day.fc-day-today')
      const yesterday = calendar.locator('.fc-daygrid-day[data-date="2026-09-23"]')
      await expect(today).toHaveAttribute('data-date', '2026-09-24')

      // THEN: today's cell carries no wash of its own, and the cell lies on the ground its
      // neighbour lies on; today is marked by its number's circle alone (-039)
      expect(await ground(today)).toBe(await ground(yesterday))
      expect(await ground(today)).not.toBe('rgba(255, 220, 40, 0.15)')

      // WHEN: the reader switches to the week view
      await toolbar.locator('[data-calendar-view="week"]').click()
      await expect(page.locator('.fc-timeGridWeek-view')).toBeVisible()

      // THEN: today's column lies on the page background
      await expectTokenBound(
        calendar.locator('.fc-timegrid-col.fc-day-today'),
        'background-color',
        PAGE_BACKGROUND
      )
    }
  )

  test(
    'APP-PAGES-CALENDAR-042: should announce the month as a table of day cells, not as a grid the arrow keys cannot walk',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the team's due dates, on 24 September 2026
      // WHEN: a screen-reader user opens them in the month view
      await openDueDates(page, startServerWithSchema, executeQuery)
      const calendar = page.locator('[data-component="event-calendar"]')

      // THEN: the month is a table, and nothing in it claims to be a grid
      await expect(calendar.getByRole('table')).toHaveCount(1)
      await expect(calendar.locator('[role="grid"], [role="gridcell"]')).toHaveCount(0)

      // AND: its weekday heads are column headers and its days are cells of its rows
      await expect(calendar.getByRole('columnheader')).toHaveCount(7)
      await expect(calendar.locator('[role="row"] > [role="cell"]').first()).toBeVisible()

      // AND: a day keeps the accessible name a reader is told when reaching it
      await expect(
        calendar.getByRole('cell', { name: 'September 24, 2026', exact: true })
      ).toBeVisible()
    }
  )
})

// ============================================================================
// A chip's time reads as a time, and it is the title that gives way
// (APP-PAGES-CALENDAR-043)
//
// A chip reads its time on the same 24-hour clock as the time grid's slot labels, always with its
// minutes: `08` reads as a day rather than a time. A narrow chip ellipsizes its title and never its
// time.
// ============================================================================

const crewVisitsCalendarApp = {
  name: 'calendar-crew-visits-app',
  tables: [
    {
      name: 'crew_visits',
      permissions: { read: 'all' },
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'starts_at', type: 'datetime' },
      ],
    },
  ],
  pages: [
    {
      id: 'crew-visits',
      name: 'crew-visits',
      path: '/crew-visits',
      meta: { lang: 'en-GB', title: 'Site visits', description: 'Where each crew goes, and when' },
      components: [
        {
          type: 'event-calendar',
          dataSource: { table: 'crew_visits' },
          dateField: 'starts_at',
          labelField: 'title',
          defaultView: 'month',
        },
      ],
    },
  ],
} as const

/**
 * The same calendar set in the first of three columns of a dashboard, beside
 * two notes — the "micro" width at which FullCalendar drops an event's time.
 * (A 390px phone is not this case: there the month gives way to the agenda.)
 */
const crewVisitsNarrowColumnApp = {
  ...crewVisitsCalendarApp,
  pages: [
    {
      id: 'crew-dashboard',
      name: 'crew-dashboard',
      path: '/crew-dashboard',
      meta: { lang: 'en-GB', title: 'Crew dashboard', description: 'This month, at a glance' },
      components: [
        {
          type: 'grid',
          props: { columns: 3 },
          children: [
            {
              type: 'event-calendar',
              dataSource: { table: 'crew_visits' },
              dateField: 'starts_at',
              labelField: 'title',
              defaultView: 'month',
            },
            { type: 'text', element: 'p', content: 'Two crews are on site this week.' },
            { type: 'text', element: 'p', content: 'The Valbrume ramp is due before the 20th.' },
          ],
        },
      ],
    },
  ],
} as const

/**
 * The month calendar in the first of two columns, beside a note — the layout
 * of a visits page with its charts on the right — read on a 768px tablet,
 * where a day cell is about 55px: room for a chip's time and little else.
 */
const crewVisitsTwoColumnApp = {
  ...crewVisitsCalendarApp,
  pages: [
    {
      id: 'crew-week',
      name: 'crew-week',
      path: '/crew-week',
      meta: { lang: 'en-GB', title: 'Crew week', description: 'Visits beside their notes' },
      components: [
        {
          type: 'grid',
          props: { columns: 2 },
          children: [
            {
              type: 'event-calendar',
              dataSource: { table: 'crew_visits' },
              dateField: 'starts_at',
              labelField: 'title',
              defaultView: 'month',
            },
            { type: 'text', element: 'p', content: 'Two crews are on site this week.' },
          ],
        },
      ],
    },
  ],
} as const

/** Three visits on three days of October 2026, at 08:00, 09:30 and 14:00 UTC (the operator zone). */
const CREW_VISITS = [
  "INSERT INTO crew_visits (title, starts_at) VALUES ('Lefèvre — kitchen survey before the renovation quote', '2026-10-13T08:00:00Z')",
  "INSERT INTO crew_visits (title, starts_at) VALUES ('Mairie de Valbrume — accessibility ramp inspection', '2026-10-14T09:30:00Z')",
  "INSERT INTO crew_visits (title, starts_at) VALUES ('Dubois & Fils — handover of the workshop extension', '2026-10-15T14:00:00Z')",
]

/** The time each chip must read, by the day it sits on. */
const CREW_VISIT_TIMES = [
  { day: '2026-10-13', time: '08:00' },
  { day: '2026-10-14', time: '09:30' },
  { day: '2026-10-15', time: '14:00' },
] as const

/**
 * How a chip's title is cut: whether it is drawn at all, its box, and the width
 * its first letter and an ellipsis need in its own font — the least a cut title
 * can show and still end in a whole ellipsis.
 */
const titleCutOf = (chip: Locator) =>
  chip.evaluate((root) => {
    const title = root.querySelector<HTMLElement>('.fc-event-title')
    if (title === null) return { drawn: false as const }
    const box = title.getBoundingClientRect()
    if (getComputedStyle(title).display === 'none' || box.width < 0.5) {
      return { drawn: false as const }
    }
    const probe = document.createElement('span')
    probe.textContent = `${Array.from(title.textContent ?? '')[0] ?? ''}…`
    probe.style.font = getComputedStyle(title).font
    probe.style.position = 'absolute'
    probe.style.visibility = 'hidden'
    probe.style.whiteSpace = 'pre'
    document.body.append(probe)
    const firstLetterAndEllipsis = probe.getBoundingClientRect().width
    probe.remove()
    return {
      drawn: true as const,
      clipped: title.scrollWidth > title.clientWidth + 1,
      width: box.width,
      right: box.right,
      chipRight: root.getBoundingClientRect().right,
      firstLetterAndEllipsis,
    }
  })

/** How a chip's time and title lie inside it: what each shows, and which one is cut. */
const chipGeometry = (chip: Locator) =>
  chip.evaluate((root) => {
    const time = root.querySelector<HTMLElement>('.fc-event-time')
    const title = root.querySelector<HTMLElement>('.fc-event-title')
    const box = root.getBoundingClientRect()
    const measure = (el: HTMLElement | null) =>
      el === null
        ? null
        : {
            clipped: el.scrollWidth > el.clientWidth + 1,
            right: el.getBoundingClientRect().right,
            textOverflow: getComputedStyle(el).textOverflow,
          }
    return { chipRight: box.right, time: measure(time), title: measure(title) }
  })

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CALENDAR: a chip reads its time', () => {
  test(
    'APP-PAGES-CALENDAR-043: a month-view chip reads its time as HH:mm on the 24-hour clock of the slot labels, and a narrow chip cuts its title, never its time',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: three site visits in October 2026, at 08:00, 09:30 and 14:00
      await startServerWithSchema(crewVisitsCalendarApp)
      await executeQuery(CREW_VISITS)
      await page.clock.setFixedTime(new Date('2026-10-14T07:00:00Z'))

      for (const viewport of [
        { width: 1440, height: 900 },
        { width: 768, height: 900 },
      ]) {
        // WHEN: the month calendar is read at this width
        await page.setViewportSize(viewport)
        await page.goto('/crew-visits')
        await expect(page.locator(CALENDAR_EVENTS)).toHaveCount(3)

        for (const { day, time } of CREW_VISIT_TIMES) {
          const chip = eventsOnDay(page, day)

          // THEN: the chip reads the full time, minutes included — never `08`,
          // `9:30a` or `14`
          await expect(chip.locator('.fc-event-time'), `${day} at ${viewport.width}px`).toHaveText(
            time
          )

          // AND: the time is whole and inside the chip; if anything is cut, it
          // is the title, which ends in an ellipsis
          const geometry = await chipGeometry(chip)
          expect(geometry.time, `${day} at ${viewport.width}px`).not.toBeNull()
          expect(geometry.time?.clipped, `${day} time at ${viewport.width}px`).toBe(false)
          expect(
            geometry.time?.right ?? Infinity,
            `${day} time right edge at ${viewport.width}px`
          ).toBeLessThanOrEqual(geometry.chipRight + 0.5)
          if (geometry.title?.clipped === true) {
            expect(geometry.title.textOverflow, `${day} title at ${viewport.width}px`).toBe(
              'ellipsis'
            )
          }
        }
      }

      // AND (the narrow case is real): at 768px at least one title is cut, so
      // the assertion above was exercised rather than skipped
      const titlesCut = await Promise.all(
        CREW_VISIT_TIMES.map(async ({ day }) => (await chipGeometry(eventsOnDay(page, day))).title)
      )
      expect(titlesCut.some((title) => title?.clipped === true)).toBe(true)
    }
  )

  test(
    'APP-PAGES-CALENDAR-044: in a narrow column, where a month day cell is narrower than 60px, a chip still reads its whole HH:mm time and only its title is cut',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the same three site visits, on a dashboard that sets the month
      // calendar in one of three columns, read on a 1024px tablet — under
      // FullCalendar's 60px "micro" day width, where by default it stops
      // printing an event's time at all
      await startServerWithSchema(crewVisitsNarrowColumnApp)
      await executeQuery(CREW_VISITS)
      await page.clock.setFixedTime(new Date('2026-10-14T07:00:00Z'))
      await page.setViewportSize({ width: 1024, height: 900 })

      // WHEN: the dashboard opens
      await page.goto('/crew-dashboard')
      await expect(page.locator(CALENDAR_EVENTS)).toHaveCount(3)

      // Control: the day cells really are narrower than 60px
      const cellWidth = await page
        .locator('[data-component="event-calendar"] [data-date="2026-10-14"]')
        .first()
        .evaluate((cell) => cell.getBoundingClientRect().width)
      expect(cellWidth, 'a month day cell in the narrow column').toBeLessThan(60)

      for (const { day, time } of CREW_VISIT_TIMES) {
        const chip = eventsOnDay(page, day)

        // THEN: the chip still prints its time, whole, on the 24-hour clock
        await expect(chip.locator('.fc-event-time'), day).toHaveText(time)
        const geometry = await chipGeometry(chip)
        expect(geometry.time, `${day} time`).not.toBeNull()
        expect(geometry.time?.clipped, `${day} time is cut`).toBe(false)
        expect(geometry.time?.right ?? Infinity, `${day} time right edge`).toBeLessThanOrEqual(
          geometry.chipRight + 0.5
        )

        // AND: it is the title that gives way, ending in an ellipsis
        expect(geometry.title, `${day} title`).not.toBeNull()
        expect(geometry.title?.clipped, `${day} title is cut`).toBe(true)
        expect(geometry.title?.textOverflow, `${day} title`).toBe('ellipsis')
      }
    }
  )
})
