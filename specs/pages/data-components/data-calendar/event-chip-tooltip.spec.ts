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
 * E2E specs for the tooltip every calendar event chip carries.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-calendar/event-chip-tooltip.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-CALENDAR-EVENT-CHIP-TOOLTIP
 *
 * The narrow case is the month calendar in the first of two columns, read on a
 * 768px tablet: a day cell is about 55px wide, room for a chip's time and
 * little else, so the title is cut to nothing (the chip-geometry criteria of
 * the main calendar story). The tooltip is then the only place a sighted reader
 * finds which visit a chip is.
 *
 * VACUITY: the spec first proves that at least one chip shows no readable title
 * at that width, so the tooltip assertion is about a chip that needs it; and it
 * reads the tooltip again at 1440px, so a tooltip added only to cut chips fails.
 */

/** The month calendar in the first of two columns, beside a note. */
const crewWeekApp = {
  name: 'calendar-chip-tooltip-app',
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

/**
 * A visit calendar labelled by the client each visit is for: `client` is a
 * relationship to the clients table, so the label is the linked client's
 * name, never the stored id (APP-CALENDAR-CHIP-TOOLTIP-002).
 */
const clientVisitsApp = {
  name: 'calendar-relationship-label-app',
  tables: [
    {
      name: 'clients',
      permissions: { read: 'all' },
      fields: [{ name: 'name', type: 'single-line-text' }],
    },
    {
      name: 'visits',
      permissions: { read: 'all' },
      fields: [
        { name: 'starts_at', type: 'datetime' },
        {
          name: 'client',
          type: 'relationship',
          relatedTable: 'clients',
          relationType: 'many-to-one',
        },
      ],
    },
  ],
  pages: [
    {
      id: 'visits',
      name: 'visits',
      path: '/visits',
      meta: { lang: 'en-GB', title: 'Visits', description: 'Visits by client' },
      components: [
        {
          type: 'event-calendar',
          dataSource: { table: 'visits' },
          dateField: 'starts_at',
          labelField: 'client',
          defaultView: 'month',
        },
      ],
    },
  ],
} as const

/** Three site visits on three days of October 2026, and the title each chip names. */
const CREW_VISITS = [
  { day: '2026-10-13', title: 'Lefèvre — kitchen survey before the renovation quote' },
  { day: '2026-10-14', title: 'Mairie de Valbrume — accessibility ramp inspection' },
  { day: '2026-10-15', title: 'Dubois & Fils — handover of the workshop extension' },
] as const

const CREW_VISIT_ROWS = [
  "INSERT INTO crew_visits (title, starts_at) VALUES ('Lefèvre — kitchen survey before the renovation quote', '2026-10-13T08:00:00Z')",
  "INSERT INTO crew_visits (title, starts_at) VALUES ('Mairie de Valbrume — accessibility ramp inspection', '2026-10-14T09:30:00Z')",
  "INSERT INTO crew_visits (title, starts_at) VALUES ('Dubois & Fils — handover of the workshop extension', '2026-10-15T14:00:00Z')",
]

/** FullCalendar's root event element: one per event, carrying the `fc-event` token itself. */
const CALENDAR_EVENTS = '[data-component="event-calendar"] .fc-event'

/** The event chips on one calendar day. */
const eventsOnDay = (page: Page, day: string): Locator =>
  page.locator(`[data-component="event-calendar"] [data-date="${day}"] .fc-event`)

/** Whether a chip shows none of its title a reader could recognise: not drawn, or cut. */
const titleIsCut = (chip: Locator): Promise<boolean> =>
  chip.evaluate((root) => {
    const title = root.querySelector<HTMLElement>('.fc-event-title')
    if (title === null) return true
    if (getComputedStyle(title).display === 'none') return true
    if (title.getBoundingClientRect().width < 0.5) return true
    return title.scrollWidth > title.clientWidth + 1
  })

/** Open the crew week at a width, on 14 October 2026. */
const openCrewWeek = async (page: Page, width: number): Promise<void> => {
  await page.clock.setFixedTime(new Date('2026-10-14T07:00:00Z'))
  await page.setViewportSize({ width, height: 900 })
  await page.goto('/crew-week')
  await expect(page.locator(CALENDAR_EVENTS)).toHaveCount(3)
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CALENDAR-EVENT-CHIP-TOOLTIP: every chip names its event on hover', () => {
  test(
    'APP-CALENDAR-CHIP-TOOLTIP-001: every event chip carries its whole title as a hover tooltip, so a chip too narrow to show its title still names the event, and the chip text an assistive technology reads is unchanged',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: three site visits, the month calendar in the first of two
      // columns, read on a 768px tablet
      await startServerWithSchema(crewWeekApp)
      await executeQuery(CREW_VISIT_ROWS)

      // WHEN: the page opens
      await openCrewWeek(page, 768)

      // Control: the narrow case is real — at least one chip shows no title a
      // reader could recognise
      const cut = await Promise.all(
        CREW_VISITS.map(({ day }) => titleIsCut(eventsOnDay(page, day)))
      )
      expect(cut.some(Boolean), 'a chip whose title is cut at 768px').toBe(true)

      for (const { day, title } of CREW_VISITS) {
        const chip = eventsOnDay(page, day)

        // THEN: the chip names the whole visit in its `title`, which the
        // browser shows on hover
        await expect(chip, `${day} chip`).toHaveAttribute('title', title)

        // AND: the chip's own text still holds the whole title, so what a
        // screen reader announces does not change
        await expect(chip, `${day} chip text`).toContainText(title)
      }

      // WHEN: the same calendar is read on a 1440px desktop, where the titles
      // have room
      await openCrewWeek(page, 1440)

      // THEN: every chip still carries its title — the tooltip does not depend
      // on whether the title happens to be cut
      for (const { day, title } of CREW_VISITS) {
        await expect(eventsOnDay(page, day), `${day} chip at 1440px`).toHaveAttribute(
          'title',
          title
        )
      }
    }
  )

  test(
    'APP-CALENDAR-CHIP-TOOLTIP-002: a labelField naming a relationship labels each chip, and its tooltip, with the linked record name, never its id',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: two clients and one visit each, on a month calendar labelled by the client
      await startServerWithSchema(clientVisitsApp)
      await executeQuery([
        "INSERT INTO clients (name) VALUES ('Boulangerie Lefèvre')",
        "INSERT INTO clients (name) VALUES ('Mairie de Valbrume')",
        "INSERT INTO visits (starts_at, client) VALUES ('2026-10-13T08:00:00Z', (SELECT id FROM clients WHERE name = 'Boulangerie Lefèvre'))",
        "INSERT INTO visits (starts_at, client) VALUES ('2026-10-14T09:30:00Z', (SELECT id FROM clients WHERE name = 'Mairie de Valbrume'))",
      ])

      // WHEN: the calendar opens on that month
      await page.clock.setFixedTime(new Date('2026-10-14T07:00:00Z'))
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('/visits')
      await expect(page.locator(CALENDAR_EVENTS)).toHaveCount(2)

      // THEN: each chip names its client, in its text and its tooltip
      for (const [day, client] of [
        ['2026-10-13', 'Boulangerie Lefèvre'],
        ['2026-10-14', 'Mairie de Valbrume'],
      ] as const) {
        const chip = eventsOnDay(page, day)
        await expect(chip, `${day} chip text`).toContainText(client)
        await expect(chip, `${day} chip tooltip`).toHaveAttribute('title', client)
        await expect(chip.locator('.fc-event-title'), `${day} chip id`).not.toHaveText(/^\d+$/)
      }
    }
  )

  test(
    'APP-CALENDAR-CHIP-TOOLTIP-REGRESSION: a dispatcher on a tablet hovers a cut chip and reads which site visit it is',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      await startServerWithSchema(crewWeekApp)
      await executeQuery(CREW_VISIT_ROWS)

      await test.step('APP-CALENDAR-CHIP-TOOLTIP-001: every event chip carries its whole title as a hover tooltip, so a chip too narrow to show its title still names the event, and the chip text an assistive technology reads is unchanged', async () => {
        await openCrewWeek(page, 768)
        const cut = await Promise.all(
          CREW_VISITS.map(({ day }) => titleIsCut(eventsOnDay(page, day)))
        )
        expect(cut.some(Boolean)).toBe(true)
        for (const { day, title } of CREW_VISITS) {
          await expect(eventsOnDay(page, day)).toHaveAttribute('title', title)
          await expect(eventsOnDay(page, day)).toContainText(title)
        }
        await openCrewWeek(page, 1440)
        for (const { day, title } of CREW_VISITS) {
          await expect(eventsOnDay(page, day)).toHaveAttribute('title', title)
        }
      })

      await test.step('APP-CALENDAR-CHIP-TOOLTIP-002: a relationship labelField names the linked record', async () => {
        await startServerWithSchema(clientVisitsApp, { freshDatabase: true })
        await executeQuery([
          "INSERT INTO clients (name) VALUES ('Boulangerie Lefèvre')",
          "INSERT INTO visits (starts_at, client) VALUES ('2026-10-13T08:00:00Z', (SELECT id FROM clients WHERE name = 'Boulangerie Lefèvre'))",
        ])
        await page.clock.setFixedTime(new Date('2026-10-14T07:00:00Z'))
        await page.goto('/visits')
        const chip = eventsOnDay(page, '2026-10-13')
        await expect(chip).toContainText('Boulangerie Lefèvre')
        await expect(chip).toHaveAttribute('title', 'Boulangerie Lefèvre')
      })
    }
  )
})
