/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  IRIS,
  KOFI,
  apiAs,
  createRecord,
  dataGrid,
  linkedId,
  listRecords,
  recordRows,
  removeResponses,
  recordBy,
  responseFields,
  scaffoldFile,
  signIn,
  useSeededTemplate,
} from './northlight'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the survey template: follow-ups and the panel (area AUT)
 *
 * Source: docs/user-stories/template-apps/survey/stories.md (US-TEMPLATE-SURVEY-005)
 * Rows: docs/user-stories/template-apps/survey/stories.md, AUT-01 to AUT-05
 *
 * Every criterion asserts what the template does, and the regression replays them all. No mail
 * server is set: an email is read from the server log. AUT-04, enrichment from a data vendor, is
 * out of scope by product design and has no criterion.
 */

/** The name a volunteer gives beside her address, read from it: rosa.lind@… is Rosa Lind. */
const nameOf = (email: string): string =>
  (email.split('@')[0] ?? '')
    .split('.')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')

/** A respondent who agrees to an interview, sent through the API. */
async function addVolunteer(page: Page, url: string, pain: string, email: string) {
  return createRecord(
    page.request,
    url,
    'research_survey_responses',
    responseFields(pain, { join_panel: true, volunteer_name: nameOf(email), email })
  )
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-SURVEY-051 — AUT-03 */
async function expectEveryResponseScored(page: Page, url: string): Promise<void> {
  // Each seeded response carries its score: the frequency plus twice the satisfaction
  const responses = await listRecords(page.request, url, 'research_survey_responses')
  expect(responses).toHaveLength(6)
  for (const r of responses) {
    const expected = Number(r.fields['research_frequency']) + 2 * Number(r.fields['satisfaction'])
    expect(Number(r.fields['score']), String(r.id)).toBe(expected)
  }
  // And the Responses grid shows it in a column of its own
  await page.goto(`${url}/research_survey_responses`)
  await expect(dataGrid(page).getByRole('columnheader', { name: 'Score' })).toBeVisible()
}

/** APP-TEMPLATE-SURVEY-052 — AUT-05 */
async function expectVolunteerJoinsThePanel(page: Page, url: string): Promise<void> {
  const pain = 'We cannot find users to talk to outside our own network.'
  const email = 'rosa.lind@paperkite.example'
  try {
    const response = await addVolunteer(page, url, pain, email)
    // The volunteer joins the panel as Invited, linked to the response
    await expect
      .poll(
        async () => {
          const panelist = (await listRecords(page.request, url, 'panel')).find(
            (p) => p.fields['email'] === email
          )
          return panelist === undefined
            ? null
            : [panelist.fields['status'], linkedId(panelist.fields['response'])]
        },
        { timeout: 30_000 }
      )
      .toEqual(['Invited', String(response.id)])
    // And the Panelists page lists them
    await page.goto(`${url}/panel`)
    await expect(recordRows(dataGrid(page))).toHaveCount(5)
  } finally {
    await removeResponses(page.request, url, pain)
  }
}

/** APP-TEMPLATE-SURVEY-053 — AUT-01 */
async function expectTeamNotified(page: Page, url: string, output: () => string): Promise<void> {
  const pain = 'Our research lives in twelve different tools.'
  // Only what the server writes from now on: an earlier run may have mailed the team already
  const since = output().length
  const fresh = (): string => output().slice(since)
  try {
    await createRecord(page.request, url, 'research_survey_responses', responseFields(pain))
    await expect
      .poll(() => fresh().includes('To: research@northlight.example'), { timeout: 30_000 })
      .toBe(true)
    const log = fresh()
    expect(log.slice(log.lastIndexOf('To: research@northlight.example'))).toContain(
      'Product manager'
    )
  } finally {
    await removeResponses(page.request, url, pain)
  }
}

/** APP-TEMPLATE-SURVEY-054 — AUT-02 */
async function expectInterviewTimesSent(
  page: Page,
  url: string,
  output: () => string
): Promise<void> {
  const pain = 'Interviews get cancelled at the last minute.'
  const email = 'emeka.obi@larchworks.example'
  const since = output().length
  const fresh = (): string => output().slice(since)
  try {
    await addVolunteer(page, url, pain, email)
    // The volunteer is emailed times to choose from
    await expect.poll(() => fresh().includes(`To: ${email}`), { timeout: 30_000 }).toBe(true)
    const log = fresh()
    expect(log.slice(log.lastIndexOf(`To: ${email}`))).toContain(
      'Subject: Choose a time for your interview'
    )
  } finally {
    await removeResponses(page.request, url, pain)
  }
}

/** A seeded account's user id, read from its own session. */
async function userIdOf(url: string, email: string): Promise<string> {
  const api = await apiAs(url, email)
  try {
    const session = (await (await api.get(`${url}/api/auth/get-session`)).json()) as {
      user?: { id?: string }
    } | null
    return String(session?.user?.id)
  } finally {
    await api.dispose()
  }
}

/** The panelist a volunteer's address became, once the automations have run. */
async function panelistOf(page: Page, url: string, email: string) {
  let found: Awaited<ReturnType<typeof listRecords>>[number] | undefined
  await expect
    .poll(
      async () => {
        found = (await listRecords(page.request, url, 'panel')).find(
          (p) => p.fields['email'] === email
        )
        return found?.fields['interviewer'] ?? null
      },
      { timeout: 30_000 }
    )
    .not.toBeNull()
  return found
}

/** APP-TEMPLATE-SURVEY-090 — AUT-03 */
async function expectVolunteersRouted(page: Page, url: string): Promise<void> {
  const keen = 'We interview every week and need someone to run the panel.'
  const casual = 'We talk to a user now and then.'
  try {
    // A volunteer scoring 13 or more (7 + 2 × 5 = 17) is routed to Iris, who leads the research
    await addVolunteerWith(page, url, {
      pain: keen,
      email: 'amara.diallo@tidewell.example',
      extra: { research_frequency: 7, satisfaction: 5 },
    })
    // Any other volunteer (3 + 2 × 3 = 9) is routed to Kofi
    await addVolunteerWith(page, url, {
      pain: casual,
      email: 'jonas.weber@fernhill.example',
      extra: {},
    })
    expect(
      linkedId(
        (await panelistOf(page, url, 'amara.diallo@tidewell.example'))?.fields['interviewer']
      )
    ).toBe(await userIdOf(url, IRIS))
    expect(
      linkedId((await panelistOf(page, url, 'jonas.weber@fernhill.example'))?.fields['interviewer'])
    ).toBe(await userIdOf(url, KOFI))
  } finally {
    await removeResponses(page.request, url, keen)
    await removeResponses(page.request, url, casual)
  }
}

/** A volunteer with answers of their own, sent through the API. */
async function addVolunteerWith(
  page: Page,
  url: string,
  volunteer: {
    readonly pain: string
    readonly email: string
    readonly extra: Readonly<Record<string, unknown>>
  }
) {
  return createRecord(
    page.request,
    url,
    'research_survey_responses',
    responseFields(volunteer.pain, {
      ...volunteer.extra,
      join_panel: true,
      volunteer_name: nameOf(volunteer.email),
      email: volunteer.email,
    })
  )
}

/** APP-TEMPLATE-SURVEY-091 — AUT-05 */
async function expectPanelFollowsItsChanges(
  page: Page,
  url: string,
  output: () => string
): Promise<void> {
  const hana = await recordBy(page.request, url, 'panel', [
    'email',
    'hana.sato@meridianbank.example',
  ])
  const status = hana.fields['status']
  const since = output().length
  const fresh = (): string => output().slice(since)
  try {
    // A change on the list: a member moves a panelist to Scheduled, on Wednesday 25 November at
    // 10:00 UTC, and she is emailed her booking
    const moved = await page.request.patch(`${url}/api/tables/panel/records/${hana.id}`, {
      data: { fields: { status: 'Scheduled', interview_slot: '2026-11-25T10:00:00.000Z' } },
    })
    expect(moved.status(), await moved.text()).toBe(200)
    await expect
      .poll(() => fresh().includes('To: hana.sato@meridianbank.example'), { timeout: 30_000 })
      .toBe(true)
    const log = fresh()
    const mail = log.slice(log.lastIndexOf('To: hana.sato@meridianbank.example'))
    expect(mail).toContain('Subject: Your interview with Northlight is booked')
    // The day and time in words, in the operator's zone (UTC here, since the boot names no
    // SOVRIUM_TIMEZONE) with no zone suffix, never a timestamp, and no promise of a video link
    expect(mail).toContain('Wednesday 25 November at 10:00.')
    expect(mail).not.toContain('(UTC)')
    expect(mail).not.toContain('2026-11-25T')
    expect(mail).not.toMatch(/video link/i)
  } finally {
    await page.request.patch(`${url}/api/tables/panel/records/${hana.id}`, {
      data: { fields: { status, interview_slot: null } },
    })
  }
  // And on a date: each morning, the panelists interviewed tomorrow are reminded
  const reminders = await scaffoldFile('config/automations/interview-reminders.yaml')
  expect(reminders).toMatch(/type: cron/)
  expect(reminders).toMatch(/table: panel/)
}

/** The next free interview times the booking form offers, as UTC instants. */
async function freeStarts(url: string): Promise<readonly string[]> {
  const day = 86_400_000
  const from = new Date(Date.now()).toISOString().slice(0, 10)
  const to = new Date(Date.now() + 30 * day).toISOString().slice(0, 10)
  const response = await fetch(
    `${url}/api/forms/book-an-interview/slots?question=slot&from=${from}&to=${to}&tz=Europe/London`
  )
  expect(response.status).toBe(200)
  const body = (await response.json()) as { readonly slots: readonly { readonly start: string }[] }
  expect(body.slots.length).toBeGreaterThan(1)
  return body.slots.map((slot) => slot.start)
}

/** A booking sent through the booking form, as the volunteer's browser sends it. */
async function bookThroughTheForm(url: string, name: string, email: string, start: string) {
  const booked = await fetch(`${url}/api/forms/book-an-interview/submissions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ full_name: name, email, slot: { start } }),
  })
  expect(booked.status, await booked.text()).toBeLessThan(300)
}

/** APP-TEMPLATE-SURVEY-096 — AUT-05 */
async function expectBookingSchedulesThePanelist(
  page: Page,
  url: string,
  output: () => string
): Promise<void> {
  const hanaEmail = 'hana.sato@meridianbank.example'
  const stranger = 'walk.in@greyfriars.example'
  // Maya Lindgren, whose interview the team has already set (Scheduled in the seed)
  const mayaEmail = 'maya.lindgren@harbourline.example'
  const hana = await recordBy(page.request, url, 'panel', ['email', hanaEmail])
  const panelSnapshot = async () =>
    (await listRecords(page.request, url, 'panel')).map((p) => [
      p.id,
      p.fields['status'],
      p.fields['interview_slot'] ?? null,
      p.fields['self_booked'] ?? false,
    ])
  const panelBefore = await panelSnapshot()
  const [first, second, third] = await freeStarts(url)
  const since = output().length
  const fresh = (): string => output().slice(since)
  try {
    // Hana, an Invited panelist, books her own time on the booking form
    await bookThroughTheForm(url, 'Hana Sato', hanaEmail, String(first))
    // Her panel record follows: Scheduled, at the booking's start, marked as booked through the form
    await expect
      .poll(
        async () => {
          const row = (await listRecords(page.request, url, 'panel')).find((p) => p.id === hana.id)
          return [
            row?.fields['status'],
            Date.parse(String(row?.fields['interview_slot'] ?? '')),
            row?.fields['self_booked'],
          ]
        },
        { timeout: 30_000 }
      )
      .toEqual(['Scheduled', Date.parse(String(first)), true])
    // The form's own confirmation reaches her, and never the team's "is booked" email on top
    await expect.poll(() => fresh().includes(`To: ${hanaEmail}`), { timeout: 30_000 }).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 5000))
    expect(fresh()).not.toContain('Subject: Your interview with Northlight is booked')

    // A booking from an address that is not on the panel changes no panelist
    await bookThroughTheForm(url, 'Pat Walker', stranger, String(second))
    await expect
      .poll(
        async () =>
          (await listRecords(page.request, url, 'interviews')).some(
            (b) => b.fields['email'] === stranger
          ),
        { timeout: 30_000 }
      )
      .toBe(true)
    // Nor does a booking from a panelist the team has already scheduled: her slot stays the team's.
    // Kept as the form keeps it, a new interviews record, written by the admin: the form's own
    // limit of ten bookings a minute per address is spent by the criteria before this one.
    const thirdStart = new Date(String(third ?? second))
    await createRecord(page.request, url, 'interviews', {
      full_name: 'Maya Lindgren',
      email: mayaEmail,
      starts_at: thirdStart.toISOString(),
      ends_at: new Date(thirdStart.getTime() + 30 * 60_000).toISOString(),
    })
    await expect
      .poll(
        async () =>
          (await listRecords(page.request, url, 'interviews')).some(
            (b) => b.fields['email'] === mayaEmail
          ),
        { timeout: 30_000 }
      )
      .toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 5000))
    const panelAfter = await panelSnapshot()
    expect(panelAfter.filter(([id]) => id !== hana.id)).toEqual(
      panelBefore.filter(([id]) => id !== hana.id)
    )
    expect(
      panelAfter.some(
        ([, , slot]) =>
          slot !== null &&
          [second, third].some((start) => Date.parse(String(slot)) === Date.parse(String(start)))
      )
    ).toBe(false)
  } finally {
    // Put the seed back: the three bookings gone, Hana Invited with no slot
    const booked = new Set([hanaEmail, stranger, mayaEmail])
    for (const booking of await listRecords(page.request, url, 'interviews')) {
      if (booked.has(String(booking.fields['email']))) {
        await page.request.delete(`${url}/api/tables/interviews/records/${booking.id}`)
      }
    }
    await page.request.patch(`${url}/api/tables/panel/records/${hana.id}`, {
      data: { fields: { status: 'Invited', interview_slot: null, self_booked: false } },
    })
  }
}

test.describe('US-TEMPLATE-SURVEY-005: Follow-ups and the panel', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), IRIS)
  })

  test(
    'APP-TEMPLATE-SURVEY-051: AUT-03 · every response is scored from its frequency and its satisfaction, the score in a column of the Responses grid',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the six seeded responses
      // WHEN: their scores are read, and the Responses grid opened
      // THEN: each score is the frequency plus twice the satisfaction, shown in a Score column
      await expectEveryResponseScored(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-052: AUT-05 · a respondent who agrees to an interview joins the panel as Invited, and the Panelists page lists them',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the add-to-panel automation
      // WHEN: a response arrives from a volunteer
      // THEN: a panelist, Invited, linked to it, and five on the Panelists page
      await expectVolunteerJoinsThePanel(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-053: AUT-01 · the template emails the research team at research@northlight.example on each new response, naming the role',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where each new response notifies the team
      // WHEN: a product manager answers
      // THEN: an email to research@northlight.example naming the role
      await expectTeamNotified(page, app.url(), app.output)
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-054: AUT-02 · the template emails a volunteer interview times to choose from',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where joining the panel sends the times
      // WHEN: a volunteer answers
      // THEN: an email to them, Choose a time for your interview
      await expectInterviewTimesSent(page, app.url(), app.output)
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-090: AUT-03 · the template routes each volunteer to an interviewer by score, Iris Okafor from a score of 13, Kofi Mensah below it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, whose panel automation sets the interviewer from the response's score
      // WHEN: a volunteer scoring 17 and another scoring 9 answer
      // THEN: the first panelist's interviewer is Iris, the second's Kofi
      await expectVolunteersRouted(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-091: AUT-05 · the template follows the panel by its changes and by date, a panelist a member moves to Scheduled emailed Your interview with Northlight is booked with the day in words, Wednesday 25 November at 10:00 in the operator time zone with no UTC suffix, and no video link promised, and a daily reminder automation over the panel',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where an automation on panel updates mails a panelist scheduled by hand and a cron automation reminds tomorrow's interviews
      // WHEN: Iris moves Hana Sato to Scheduled on 25 November 2026 at 10:00 UTC, and the reminders file is read
      // THEN: a mail to her with the booking subject and Wednesday 25 November at 10:00. with no (UTC) suffix, no ISO stamp, no video link, and a cron automation over the panel
      await expectPanelFollowsItsChanges(page, app.url(), app.output)
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-096: AUT-05 · a panelist who books her interview on the booking form is moved to Scheduled at the booking start and marked Booked through the form, mailed no second confirmation, while a booking from an address not on the panel, or from a panelist the team has already scheduled, changes no panelist',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where an automation on new bookings schedules the panelist with the booking's email
      // WHEN: Hana Sato, Invited, books a free time through /forms/book-an-interview, then a stranger books another, then Maya Lindgren, already Scheduled, books a third
      // THEN: Hana Scheduled at her booking's start with self_booked set, no Your interview with Northlight is booked mail, and every other panelist, Maya included, unchanged in status, slot and self_booked
      await expectBookingSchedulesThePanelist(page, app.url(), app.output)
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-AUT-REGRESSION: the scores and the panel follow the responses as the template declares them',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      // The steps that add responses or move a panelist come first, each putting the seed back
      await test.step('APP-TEMPLATE-SURVEY-053: the team notified', async () => {
        await expectTeamNotified(page, app.url(), app.output)
      })

      await test.step('APP-TEMPLATE-SURVEY-054: interview times sent', async () => {
        await expectInterviewTimesSent(page, app.url(), app.output)
      })

      await test.step('APP-TEMPLATE-SURVEY-090: volunteers routed by score', async () => {
        await expectVolunteersRouted(page, app.url())
      })

      await test.step('APP-TEMPLATE-SURVEY-091: the panel follows its changes', async () => {
        await expectPanelFollowsItsChanges(page, app.url(), app.output)
      })

      await test.step('APP-TEMPLATE-SURVEY-096: a booking schedules the panelist', async () => {
        await expectBookingSchedulesThePanelist(page, app.url(), app.output)
      })

      await test.step('APP-TEMPLATE-SURVEY-051: every response scored', async () => {
        await expectEveryResponseScored(page, app.url())
      })

      await test.step('APP-TEMPLATE-SURVEY-052: a volunteer joins the panel', async () => {
        await expectVolunteerJoinsThePanel(page, app.url())
      })
    }
  )
})
