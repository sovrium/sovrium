/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createServer } from 'node:http'
import { expect, test } from '@/specs/fixtures/hermetic'
import { scaffoldFile, useSeededTemplate, withSeededTemplate } from './harbor'

/**
 * E2E Tests for the hiring template: booking an interview (area FRM)
 *
 * Source: docs/user-stories/template-apps/hiring/stories.md (US-TEMPLATE-HIRING-017)
 * Rows: docs/user-stories/template-apps/hiring/stories.md, FRM-59 and FRM-61
 *
 * This file holds the interview booking. Each criterion asserts what the template does, and the
 * regression replays them all. The slots are read as a stranger does, with no session.
 */

const DAY = 86_400_000

/** The first Monday to Thursday at least three days ahead, as a UTC date. */
function busyDay(): string {
  for (let ahead = 3; ; ahead += 1) {
    const day = new Date(Date.now() + ahead * DAY)
    if (day.getUTCDay() >= 1 && day.getUTCDay() <= 4) return day.toISOString().slice(0, 10)
  }
}

/** A calendar feed on 127.0.0.1 answering one event that fills `day` from 06:00 to 20:00 UTC. */
async function startBusyCalendar(day: string): Promise<{ url: string; stop: () => Promise<void> }> {
  const compact = day.replaceAll('-', '')
  const body = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Harbor and Co//Hiring manager//EN',
    'BEGIN:VEVENT',
    'UID:supplier-day@harborandco.example',
    'DTSTAMP:20261101T080000Z',
    `DTSTART:${compact}T060000Z`,
    `DTEND:${compact}T200000Z`,
    'SUMMARY:Supplier visits, all three cafés',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n')
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8' })
    res.end(body)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('the calendar did not bind')
  return {
    url: `http://127.0.0.1:${String(address.port)}/hiring-manager.ics`,
    stop: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}

/** APP-TEMPLATE-HIRING-113 — FRM-59 */
async function expectInterviewSlotsOffered(url: string) {
  const day = 86_400_000
  const from = new Date(Date.now() + day).toISOString().slice(0, 10)
  const to = new Date(Date.now() + 30 * day).toISOString().slice(0, 10)
  // The interview form answers the hiring team's free times in the applicant's own zone
  const response = await fetch(
    `${url}/api/forms/book-an-interview/slots?question=slot&from=${from}&to=${to}&tz=Europe/London`
  )
  expect(response.status).toBe(200)
  const body = (await response.json()) as {
    readonly timezone: string
    readonly hostTimezone: string
    readonly slots: readonly { readonly start: string; readonly end: string }[]
  }
  expect(body.timezone).toBe('Europe/London')
  expect(body.hostTimezone).toBe('Europe/Paris')
  expect(body.slots.length).toBeGreaterThan(0)
  // Each time offered is a 20-minute interview
  for (const slot of body.slots) {
    expect(Date.parse(slot.end) - Date.parse(slot.start)).toBe(20 * 60_000)
  }
  // The form declares the appointment question, writing into an interviews table
  expect(await scaffoldFile('config/forms/book-an-interview.yaml')).toMatch(/kind: appointment/)
  expect(await scaffoldFile('config/tables/interviews.yaml')).toMatch(/fields: \[starts_at, seat\]/)
}

/** APP-TEMPLATE-HIRING-116 — FRM-61 */
async function expectBusyTimesLeftOut() {
  const day = busyDay()
  const feed = await startBusyCalendar(day)
  try {
    // The operator names the hiring manager's calendar in the environment the template declares
    await withSeededTemplate(
      {
        HARBOR_INTERVIEW_CALENDAR: feed.url,
        SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: '127.0.0.1',
      },
      async (booked) => {
        const from = new Date(Date.now() + DAY).toISOString().slice(0, 10)
        const to = new Date(Date.now() + 30 * DAY).toISOString().slice(0, 10)
        const response = await fetch(
          `${booked.url}/api/forms/book-an-interview/slots?question=slot&from=${from}&to=${to}&tz=Europe/Paris`
        )
        expect(response.status).toBe(200)
        const body = (await response.json()) as {
          readonly slots: readonly { readonly start: string }[]
        }
        // The other afternoons are still offered
        expect(body.slots.some((slot) => !slot.start.startsWith(day))).toBe(true)
        // But no interview is offered on the day she is busy in her calendar
        expect(body.slots.filter((slot) => slot.start.startsWith(day))).toEqual([])
      }
    )
  } finally {
    await feed.stop()
  }
  // The form names the calendar by its variable, never by its address
  const form = await scaffoldFile('config/forms/book-an-interview.yaml')
  expect(form).toMatch(/busyTimes:/)
  expect(form).toContain('$env.HARBOR_INTERVIEW_CALENDAR')
}

test.describe('US-TEMPLATE-HIRING-017: Booking an interview', () => {
  const app = useSeededTemplate()

  test(
    'APP-TEMPLATE-HIRING-113: FRM-59 · the template lets a shortlisted applicant book a 20-minute interview at /forms/book-an-interview, offered the hiring team’s free times in Paris hours shown in her own time zone',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where /forms/book-an-interview asks an appointment question writing into an interviews table
      // WHEN: the slots of the next thirty days are read in a London applicant's zone
      // THEN: 20-minute times from the Paris hours are offered in her zone, the table holding the unique index over start and seat
      await expectInterviewSlotsOffered(app.url())
    }
  )

  test(
    "APP-TEMPLATE-HIRING-116: FRM-61 · the template names the hiring manager's calendar feed, so an interview slot she is busy in is not offered",
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where the interview question reads busy times from a calendar named by HARBOR_INTERVIEW_CALENDAR
      // WHEN: a copy boots with that variable set to a calendar holding a whole busy weekday, and the slots of the next thirty days are read
      // THEN: no slot is offered on that day, while the other afternoons still are
      await expectBusyTimesLeftOut()
    }
  )

  test(
    'APP-TEMPLATE-HIRING-BOOKING-REGRESSION: the interview form offers and books the times the template declares',
    { tag: ['@regression', '@domain:templates'] },
    async () => {
      await test.step('APP-TEMPLATE-HIRING-113: the interview slots offered', async () => {
        await expectInterviewSlotsOffered(app.url())
      })

      await test.step('APP-TEMPLATE-HIRING-116: busy times left out', async () => {
        await expectBusyTimesLeftOut()
      })
    }
  )
})
