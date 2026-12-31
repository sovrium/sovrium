/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { join } from 'node:path'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  AMARA,
  INES,
  TOMAS,
  asStranger,
  createRecord,
  dataGrid,
  intakeFields,
  linkedId,
  listRecords,
  openRowDrawer,
  recordBy,
  removeIntakesOf,
  restoreIntake,
  scaffoldFile,
  scaffoldTemplate,
  signIn,
  useSeededTemplate,
  withSeededCopy,
} from './brightwell'
import type { Browser, Page } from '@playwright/test'

/**
 * E2E Tests for the client-intake template: workflows, approvals and reminders (area AUT)
 *
 * Source: docs/user-stories/template-apps/client-intake/stories.md (US-TEMPLATE-CLIENT-INTAKE-006)
 * Rows: docs/user-stories/template-apps/client-intake/stories.md, AUT-01 to AUT-11
 *
 * Every criterion asserts what the template's automations and review queue do, and the regression
 * replays them all. No mail server is set: an email is read from the server log.
 */

/**
 * The intake's review status, put back after an approval moved it. Its consent
 * status is kept by the signing flow and cannot be written back.
 */
const reviewFields = (intake: { readonly fields: Readonly<Record<string, unknown>> }) => ({
  status: intake.fields['status'],
})

/** An automation file of the scaffold, or '' when there is none. */
async function scaffoldAutomation(name: string): Promise<string> {
  const scaffold = await scaffoldTemplate({ demo: false })
  try {
    return await readFile(join(scaffold.dir, 'config', 'automations', name), 'utf8').catch(() => '')
  } finally {
    await scaffold.cleanup()
  }
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-CLIENT-INTAKE-058 — AUT-03 */
async function expectUrgentFlagged(page: Page, url: string): Promise<void> {
  const severe = 'jamal.wright@mailbox.example'
  const mild = 'clara.weiss@mailbox.example'
  try {
    await createRecord(
      page.request,
      url,
      'patient_intake_responses',
      intakeFields(severe, { full_name: 'Jamal Wright', pain_level: 9 })
    )
    await createRecord(
      page.request,
      url,
      'patient_intake_responses',
      intakeFields(mild, { full_name: 'Clara Weiss', pain_level: 5 })
    )
    // A pain of 9 arrives Urgent; one of 5 stays Routine
    await expect
      .poll(
        async () =>
          (await recordBy(page.request, url, 'patient_intake_responses', ['email', severe])).fields[
            'priority'
          ],
        { timeout: 30_000 }
      )
      .toBe('Urgent')
    await page.waitForTimeout(2000)
    expect(
      (await recordBy(page.request, url, 'patient_intake_responses', ['email', mild])).fields[
        'priority'
      ]
    ).toBe('Routine')
  } finally {
    await removeIntakesOf(page.request, url, severe)
    await removeIntakesOf(page.request, url, mild)
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-059 — AUT-04 */
async function expectAskForInformation(page: Page, url: string): Promise<void> {
  const felix = await recordBy(page.request, url, 'patient_intake_responses', [
    'full_name',
    'Felix Brandt',
  ])
  try {
    await page.goto(`${url}/review`)
    const drawer = await openRowDrawer(page, 'full_name', 'Felix Brandt')
    // Ask for information sends the intake back to the patient's side, still in the queue
    await drawer.getByRole('button', { name: 'Ask for information' }).click()
    await expect
      .poll(
        async () =>
          (
            await recordBy(page.request, url, 'patient_intake_responses', [
              'full_name',
              'Felix Brandt',
            ])
          ).fields['status']
      )
      .toBe('Needs information')
    await page.goto(`${url}/review`)
    await expect(dataGrid(page)).toContainText('Felix Brandt')
  } finally {
    await restoreIntake(page.request, url, felix.id, reviewFields(felix))
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-060 — AUT-09 */
async function expectQueueTracked(page: Page, url: string): Promise<void> {
  const ana = await recordBy(page.request, url, 'patient_intake_responses', [
    'full_name',
    'Ana Costa',
  ])
  const badge = page
    .getByRole('navigation')
    .first()
    .getByRole('link', { name: /^To review/ })
  try {
    await page.goto(`${url}/`)
    await expect(badge).toContainText('4')
    // Once Ana is decided, the queue counts one fewer
    await restoreIntake(page.request, url, ana.id, { status: 'Declined' })
    await page.goto(`${url}/`)
    await expect(badge).toContainText('3')
  } finally {
    await restoreIntake(page.request, url, ana.id, reviewFields(ana))
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-061 — AUT-01 */
async function expectClinicNotified(page: Page, url: string, output: () => string): Promise<void> {
  const email = 'pedro.santos@mailbox.example'
  try {
    await createRecord(
      page.request,
      url,
      'patient_intake_responses',
      intakeFields(email, { full_name: 'Pedro Santos', reason: 'Sports injury' })
    )
    // The clinic is emailed, naming the patient and the reason (other intakes may have mailed
    // the clinic before, so look for his own message among them)
    const toTheClinic = (): readonly string[] =>
      output()
        .split('To: intake@brightwell.example')
        .slice(1)
        .map((message) => message.split('To: ')[0] ?? '')
    await expect
      .poll(() => toTheClinic().find((message) => message.includes('Pedro Santos')), {
        timeout: 30_000,
      })
      .toContain('Sports injury')
  } finally {
    await removeIntakesOf(page.request, url, email)
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-062 — AUT-02 */
async function expectPatientCopy(page: Page, url: string, output: () => string): Promise<void> {
  const email = 'yara.nasser@mailbox.example'
  try {
    await createRecord(
      page.request,
      url,
      'patient_intake_responses',
      intakeFields(email, { full_name: 'Yara Nasser' })
    )
    // The patient gets a copy of her intake as a PDF
    await expect.poll(() => output().includes(`To: ${email}`), { timeout: 30_000 }).toBe(true)
    const log = output()
    const message = log.slice(log.lastIndexOf(`To: ${email}`))
    expect(message).toContain('A copy of your intake')
    expect(message).toContain('.pdf')
  } finally {
    await removeIntakesOf(page.request, url, email)
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-063 — AUT-05 */
async function expectFirstVisitBooked(page: Page, url: string): Promise<void> {
  const felix = await recordBy(page.request, url, 'patient_intake_responses', [
    'full_name',
    'Felix Brandt',
  ])
  try {
    await restoreIntake(page.request, url, felix.id, { status: 'Approved' })
    // An approved intake gets its first visit booked
    await expect
      .poll(
        async () =>
          (await listRecords(page.request, url, 'appointments')).some(
            (a) =>
              linkedId(a.fields['intake']) === String(felix.id) && a.fields['status'] === 'Booked'
          ),
        { timeout: 30_000 }
      )
      .toBe(true)
  } finally {
    for (const a of await listRecords(page.request, url, 'appointments')) {
      if (linkedId(a.fields['intake']) === String(felix.id)) {
        await page.request.delete(`${url}/api/tables/appointments/records/${a.id}`)
      }
    }
    await restoreIntake(page.request, url, felix.id, reviewFields(felix))
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-064 — AUT-06 */
async function expectPreparationTask(page: Page, url: string): Promise<void> {
  const felix = await recordBy(page.request, url, 'patient_intake_responses', [
    'full_name',
    'Felix Brandt',
  ])
  try {
    await restoreIntake(page.request, url, felix.id, { status: 'Approved' })
    // The practitioner is given a task to prepare the first visit
    await expect
      .poll(
        async () =>
          (await listRecords(page.request, url, 'tasks')).some((t) =>
            String(t.fields['title']).includes('Prepare the first visit of Felix Brandt')
          ),
        { timeout: 30_000 }
      )
      .toBe(true)
  } finally {
    await restoreIntake(page.request, url, felix.id, reviewFields(felix))
  }
}

/** The automation that asks the practitioners to decide on an urgent intake. */
const URGENT_DECISION = 'decide-urgent-intakes'

interface ApprovalRow {
  readonly approvalId: string
  readonly runId: string
  readonly automationName: string
  readonly status: string
  readonly message: string | null
  readonly approvers: unknown
  readonly expiresAt: string | null
}

/** The approval request an urgent intake for `patient` raised, as the admin lists it. */
async function urgentRequestFor(page: Page, url: string, patient: string): Promise<ApprovalRow> {
  let found: ApprovalRow | undefined
  await expect
    .poll(
      async () => {
        const read = await page.request.get(`${url}/api/automations/approvals`)
        const rows = ((await read.json()) as { readonly approvals: readonly ApprovalRow[] })
          .approvals
        found = rows.find(
          (row) => row.automationName === URGENT_DECISION && (row.message ?? '').includes(patient)
        )
        return found !== undefined
      },
      { timeout: 30_000 }
    )
    .toBe(true)
  if (found === undefined) throw new Error(`no approval request for ${patient}`)
  return found
}

/** APP-TEMPLATE-CLIENT-INTAKE-065 — AUT-07 */
async function expectDeadlineAndReminders(
  page: Page,
  url: string,
  output: () => string
): Promise<void> {
  const email = 'joao.pereira@mailbox.example'
  try {
    const raisedAt = Date.now()
    await createRecord(
      page.request,
      url,
      'patient_intake_responses',
      intakeFields(email, { full_name: 'Joao Pereira', reason: 'Sports injury', pain_level: 9 })
    )
    // The request is due 48 hours after it is raised
    const request = await urgentRequestFor(page, url, 'Joao Pereira')
    const due = Date.parse(request.expiresAt ?? '')
    expect(due - raisedAt).toBeGreaterThan(47 * 3_600_000)
    expect(due - raisedAt).toBeLessThan(49 * 3_600_000)
    // The practitioners' email states that deadline
    await expect.poll(() => output().includes('Answer by'), { timeout: 30_000 }).toBe(true)
    const log = output()
    expect(log.slice(log.lastIndexOf('Approval requested'))).toContain('Answer by')
    // And the request reminds them every day while it waits, twice at most
    const automation = await scaffoldAutomation(`${URGENT_DECISION}.yaml`)
    expect(automation).toMatch(/reminders:\s*\{?\s*every: 24h/)
    expect(automation).toMatch(/max: 2/)
  } finally {
    await removeIntakesOf(page.request, url, email)
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-104 — AUT-03 */
async function expectSportsDeskMailed(
  page: Page,
  url: string,
  output: () => string
): Promise<void> {
  const injured = 'lucia.romano@mailbox.example'
  const checkUp = 'omar.haddad@mailbox.example'
  try {
    // A sports injury is mailed to the sports desk as well, naming the patient
    await createRecord(
      page.request,
      url,
      'patient_intake_responses',
      intakeFields(injured, { full_name: 'Lucia Romano', reason: 'Sports injury', pain_level: 3 })
    )
    const toTheSportsDesk = (): readonly string[] =>
      output()
        .split('To: sports@brightwell.example')
        .slice(1)
        .map((message) => message.split('To: ')[0] ?? '')
    await expect
      .poll(() => toTheSportsDesk().some((message) => message.includes('Lucia Romano')), {
        timeout: 30_000,
      })
      .toBe(true)
    // A check-up is not
    const sportsMails = (): number => output().split('To: sports@brightwell.example').length - 1
    const sportsMailsBefore = sportsMails()
    await createRecord(
      page.request,
      url,
      'patient_intake_responses',
      // A check-up asks no pain: the scale runs from 1, so the intake holds none
      intakeFields(checkUp, {
        full_name: 'Omar Haddad',
        reason: 'General check-up',
        pain_level: null,
      })
    )
    await expect.poll(() => output().includes('Omar Haddad'), { timeout: 30_000 }).toBe(true)
    expect(sportsMails()).toBe(sportsMailsBefore)
  } finally {
    await removeIntakesOf(page.request, url, injured)
    await removeIntakesOf(page.request, url, checkUp)
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-105 — AUT-04 */
async function expectBothPractitionersDecide(page: Page, browser: Browser, url: string) {
  const email = 'sofia.marin@mailbox.example'
  const contexts = [await browser.newContext(), await browser.newContext()]
  try {
    const added = await createRecord(
      page.request,
      url,
      'patient_intake_responses',
      intakeFields(email, { full_name: 'Sofia Marin', reason: 'Sports injury', pain_level: 8 })
    )
    // The urgent intake raises one request, for the practitioners
    const request = await urgentRequestFor(page, url, 'Sofia Marin')
    expect(request.status).toBe('pending')
    expect(JSON.stringify(request.approvers)).toContain('member')
    const [tomas, amara] = await Promise.all(contexts.map((c) => c.newPage()))
    if (tomas === undefined || amara === undefined) throw new Error('no page')
    await signIn(tomas, url, TOMAS)
    await signIn(amara, url, AMARA)
    const approve = (reader: Page) =>
      reader.request.post(
        `${url}/api/automations/runs/${request.runId}/approvals/${request.approvalId}/approve`
      )
    const intakeStatus = async (): Promise<unknown> =>
      (await listRecords(page.request, url, 'patient_intake_responses')).find(
        (r) => r.id === added.id
      )?.fields['status']
    // One practitioner's approval is not enough: it needs them all, so the intake still waits
    expect((await approve(tomas)).ok()).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 3000))
    expect(await intakeStatus()).toBe('Waiting for review')
    // The second decides it, and the intake is approved
    expect((await approve(amara)).ok()).toBe(true)
    await expect
      .poll(
        async () =>
          (await listRecords(page.request, url, 'patient_intake_responses')).find(
            (r) => r.id === added.id
          )?.fields['status'],
        { timeout: 30_000 }
      )
      .toBe('Approved')
  } finally {
    for (const context of contexts) await context.close()
    await removeIntakesOf(page.request, url, email)
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-106 — AUT-09 */
async function expectManagerToldOfDecisions(
  page: Page,
  url: string,
  output: () => string
): Promise<void> {
  const felix = await recordBy(page.request, url, 'patient_intake_responses', [
    'full_name',
    'Felix Brandt',
  ])
  try {
    // Earlier decisions mailed the manager too: wait for the mail about Felix, after this approval
    const before = output().length
    await restoreIntake(page.request, url, felix.id, { status: 'Approved' })
    // The practice manager is told of each decision, and where the queue stands
    const subject = 'Subject: Intake decided: Felix Brandt'
    await expect
      .poll(() => output().indexOf(subject, before), { timeout: 30_000 })
      .toBeGreaterThanOrEqual(0)
    const log = output()
    const start = log.indexOf(subject, before)
    const next = log.indexOf('To: ', start)
    const message = log.slice(start, next === -1 ? undefined : next)
    expect(
      log.slice(0, start).lastIndexOf('To: manager@brightwell.example')
    ).toBeGreaterThanOrEqual(before)
    expect(message).toContain('Approved')
    expect(message).toMatch(/\d+ intakes? still waiting for review/)
  } finally {
    await restoreIntake(page.request, url, felix.id, reviewFields(felix))
  }
}

/** The day, in milliseconds, and how long the practitioners' calendar is busy from now. */
const DAY = 86_400_000
const BUSY_DAYS = 7

/** An iCal time, `20261117T090000Z`. */
const icalTime = (instant: number): string =>
  new Date(instant)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '')

/** A feed double on an ephemeral port of 127.0.0.1, serving the practitioners' calendar. */
async function startClinicCalendar(): Promise<{
  readonly url: string
  readonly host: string
  readonly busyUntil: number
  readonly hits: () => number
  readonly close: () => Promise<void>
}> {
  const busyFrom = Date.now() - DAY
  const busyUntil = Date.now() + BUSY_DAYS * DAY
  const body = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Brightwell//Practitioners//EN',
    'BEGIN:VEVENT',
    'UID:training-week@brightwell.example',
    `DTSTAMP:${icalTime(busyFrom)}`,
    `DTSTART:${icalTime(busyFrom)}`,
    `DTEND:${icalTime(busyUntil)}`,
    'SUMMARY:Training week',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n')
  let hits = 0
  const server: Server = createServer((request, response) => {
    if ((request.url ?? '').split('?')[0] !== '/practitioners.ics') {
      response.writeHead(404).end()
      return
    }
    hits += 1
    response.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8' }).end(body)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('calendar did not bind')
  return {
    url: `http://127.0.0.1:${String(address.port)}/practitioners.ics`,
    host: `127.0.0.1:${String(address.port)}`,
    busyUntil,
    hits: () => hits,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-066 — AUT-10 */
async function expectVisitBookedAndReminded(
  browser: Browser,
  url: string,
  calendar: Awaited<ReturnType<typeof startClinicCalendar>>
): Promise<void> {
  // A patient opens the booking form and is offered a time to choose
  await asStranger(browser, async (patient) => {
    await patient.goto(`${url}/forms/book-a-visit`)
    await expect(patient.getByRole('heading', { level: 1, name: 'Book a visit' })).toBeVisible()
    await expect(patient.getByText('Choose a time')).toBeVisible()
  })
  // The free times are 45-minute visits in her own zone, none in the week the practitioners are away
  const from = new Date(Date.now()).toISOString().slice(0, 10)
  const to = new Date(Date.now() + 30 * DAY).toISOString().slice(0, 10)
  const read = await fetch(
    `${url}/api/forms/book-a-visit/slots?question=slot&from=${from}&to=${to}&tz=Europe/Lisbon`
  )
  expect(read.status).toBe(200)
  const body = (await read.json()) as {
    readonly timezone: string
    readonly slots: readonly { readonly start: string; readonly end: string }[]
  }
  expect(body.timezone).toBe('Europe/Lisbon')
  expect(body.slots.length).toBeGreaterThan(0)
  for (const slot of body.slots) {
    expect(Date.parse(slot.end) - Date.parse(slot.start)).toBe(45 * 60_000)
    expect(Date.parse(slot.start), slot.start).toBeGreaterThanOrEqual(calendar.busyUntil)
  }
  // The busy times were read from the feed whose address the operator gives
  expect(calendar.hits()).toBeGreaterThan(0)
  expect(await scaffoldFile('.env.example')).toContain('BRIGHTWELL_PRACTITIONER_CALENDAR=')
  // A booking is a visit of the appointments table, and a workflow reminds the patient the day before
  expect(await scaffoldFile('config/forms/book-a-visit.yaml')).toMatch(/kind: appointment/)
  const reminder = await scaffoldAutomation('remind-visit.yaml')
  expect(reminder).toMatch(/table: appointments/)
  expect(reminder).toMatch(/type: delay/)
  expect(reminder).toContain('starts_at')
  expect(reminder).toMatch(/type: email/)
}

/** APP-TEMPLATE-CLIENT-INTAKE-067 — AUT-11 */
async function expectVisitSummaryPdf(page: Page, url: string): Promise<void> {
  const visit = (await listRecords(page.request, url, 'appointments')).find(
    (a) => a.fields['status'] === 'Booked'
  )
  expect(visit).toBeDefined()
  try {
    await page.request.patch(`${url}/api/tables/appointments/records/${visit?.id}`, {
      data: { fields: { status: 'Attended' } },
    })
    // A visit summary, as a PDF, is attached to the attended visit
    await expect
      .poll(
        async () =>
          JSON.stringify(
            (await listRecords(page.request, url, 'appointments')).find((a) => a.id === visit?.id)
              ?.fields['visit_summary'] ?? ''
          ),
        { timeout: 30_000 }
      )
      .toContain('.pdf')
  } finally {
    await page.request.patch(`${url}/api/tables/appointments/records/${visit?.id}`, {
      data: { fields: { status: 'Booked' } },
    })
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-098 — AUT-08 */
async function expectApprovalByEmail(page: Page, url: string, output: () => string): Promise<void> {
  const email = 'rui.alves@mailbox.example'
  try {
    await createRecord(
      page.request,
      url,
      'patient_intake_responses',
      intakeFields(email, { full_name: 'Rui Alves', reason: 'Sports injury', pain_level: 9 })
    )
    // The reviewers are emailed a decision on the urgent intake (earlier urgent intakes mailed
    // theirs too, so look for his own request among them)
    const requests = (): readonly string[] =>
      output()
        .split('Approval requested')
        .slice(1)
        .map((message) => message.split('To: ')[0] ?? '')
    await expect
      .poll(() => requests().find((message) => message.includes('Rui Alves')), {
        timeout: 30_000,
      })
      .toBeDefined()
    const message = requests().find((m) => m.includes('Rui Alves')) ?? ''
    // with an Approve and a Reject link
    expect(message).toContain('Approve:')
    expect(message).toContain('Reject:')
  } finally {
    await removeIntakesOf(page.request, url, email)
  }
}

test.describe('US-TEMPLATE-CLIENT-INTAKE-006: Workflows, approvals and reminders', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), INES)
  })

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-058: AUT-03 · an intake with a pain of 8 or more arrives Urgent, one with a pain of 5 stays Routine',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the urgent-flag automation
      // WHEN: two intakes arrive, a pain of 9 and a pain of 5
      // THEN: the first is Urgent, the second Routine
      await expectUrgentFlagged(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-059: AUT-04 · Ask for information in an intake drawer sends the intake back as Needs information, and it stays in the queue',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Felix Brandt's intake, waiting for review
      // WHEN: Ines presses Ask for information in its drawer
      // THEN: it needs information and is still in the queue
      await expectAskForInformation(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-060: AUT-09 · the To review count in the sidebar tracks where the intakes stand, one fewer once an intake is decided',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: four intakes undecided
      // WHEN: Ana Costa's is declined
      // THEN: To review reads 4, then 3
      await expectQueueTracked(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-061: AUT-01 · the template emails the clinic at intake@brightwell.example on each new intake, naming the patient and the reason',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where each new intake notifies the clinic
      // WHEN: Pedro Santos sends one for a sports injury
      // THEN: an email to intake@brightwell.example naming both
      await expectClinicNotified(page, app.url(), app.output)
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-062: AUT-02 · the template emails the patient a copy of the intake as a PDF once it arrives',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where each new intake answers the patient
      // WHEN: Yara Nasser sends one
      // THEN: an email to her carrying the intake as a PDF
      await expectPatientCopy(page, app.url(), app.output)
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-063: AUT-05 · the template books the first visit of an approved intake in a branch beside the consent request',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the approval workflow, which books the first visit
      // WHEN: Felix Brandt's intake is approved
      // THEN: a Booked appointment for him
      await expectFirstVisitBooked(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-064: AUT-06 · the template gives the practitioner a Prepare the first visit task when an intake is approved',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares tasks and the approval adds one
      // WHEN: Felix Brandt's intake is approved
      // THEN: a task to prepare his first visit
      await expectPreparationTask(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-065: AUT-07 · the template gives the practitioners 48 hours to decide on an urgent intake, states the deadline in their email, and reminds them every day, twice at most',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the urgent decision declares a 48-hour timeout and daily reminders
      // WHEN: Joao Pereira sends an intake with a pain of 9
      // THEN: a request due 48 hours later, Answer by in the practitioners' email, and reminders every 24h, at most 2
      await expectDeadlineAndReminders(page, app.url(), app.output)
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-104: AUT-03 · the template picks the email recipient by the answer: a sports injury intake is also mailed to the sports desk, sports@brightwell.example, and a check-up is not',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, whose new-intake automation branches on the reason
      // WHEN: Lucia Romano sends a sports injury intake, then Omar Haddad a check-up
      // THEN: the sports desk is mailed about Lucia, and no more mail reaches it for Omar
      await expectSportsDeskMailed(page, app.url(), app.output)
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-105: AUT-04 · the template asks both practitioners to decide on an urgent intake and needs them all: one approval leaves it waiting, the second approves the intake',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the template, where an urgent intake raises an approval of the member role requiring all of them
      // WHEN: Sofia Marin sends an intake with a pain of 8, Tomas approves, then Amara approves
      // THEN: the request pending after Tomas, approved after Amara, and the intake Approved
      await expectBothPractitionersDecide(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-106: AUT-09 · the template tells the practice manager of each decision on an intake, naming the patient, the decision and how many intakes still wait for review',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where an automation on a decided intake mails the practice manager
      // WHEN: Felix Brandt's intake is approved
      // THEN: an email to manager@brightwell.example, Intake decided: Felix Brandt, Approved, and the count still waiting
      await expectManagerToldOfDecisions(page, app.url(), app.output)
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-067: AUT-11 · the template makes a visit summary PDF for each attended visit, attached to the appointment',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where an automation renders the visit summary
      // WHEN: a booked visit is marked Attended
      // THEN: a PDF is attached to it
      await expectVisitSummaryPdf(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-098: AUT-08 · the template emails the reviewers Approve and Reject links when an urgent intake needs a decision',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where an urgent intake raises an approval decided by email
      // WHEN: Rui Alves sends an intake with a pain of 9
      // THEN: the reviewers are emailed Approve and Reject links naming him
      await expectApprovalByEmail(page, app.url(), app.output)
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-AUT-REGRESSION: the workflows and the review queue run as the template declares them',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page, browser }) => {
      const url = app.url()

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-058: urgent intakes flagged', async () => {
        await expectUrgentFlagged(page, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-059: ask for information', async () => {
        await expectAskForInformation(page, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-060: the queue tracked', async () => {
        await expectQueueTracked(page, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-061: the clinic notified', async () => {
        await expectClinicNotified(page, url, app.output)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-062: the patient copy', async () => {
        await expectPatientCopy(page, url, app.output)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-063: the first visit booked', async () => {
        await expectFirstVisitBooked(page, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-064: the preparation task', async () => {
        await expectPreparationTask(page, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-065: deadline and reminders', async () => {
        await expectDeadlineAndReminders(page, url, app.output)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-098: approved from the email', async () => {
        await expectApprovalByEmail(page, url, app.output)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-106: the manager told', async () => {
        await expectManagerToldOfDecisions(page, url, app.output)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-067: the visit summary', async () => {
        await expectVisitSummaryPdf(page, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-104: the sports desk mailed', async () => {
        await expectSportsDeskMailed(page, url, app.output)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-105: both practitioners decide', async () => {
        await expectBothPractitionersDecide(page, browser, url)
      })

      // Last, a reboot step: a copy of its own, booted with the practitioners' calendar feed
      await test.step('APP-TEMPLATE-CLIENT-INTAKE-066: visits booked against the calendar', async () => {
        const calendar = await startClinicCalendar()
        try {
          await withSeededCopy(
            {
              BRIGHTWELL_PRACTITIONER_CALENDAR: calendar.url,
              SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: calendar.host,
            },
            (copy) => expectVisitBookedAndReminded(browser, copy.url, calendar)
          )
        } finally {
          await calendar.close()
        }
      })
    }
  )
})

test.describe('US-TEMPLATE-CLIENT-INTAKE-006: Workflows, approvals and reminders, with the practitioners calendar', () => {
  const feed: { calendar: Awaited<ReturnType<typeof startClinicCalendar>> | undefined } = {
    calendar: undefined,
  }

  test.beforeAll(async () => {
    feed.calendar = await startClinicCalendar()
  })

  test.afterAll(async () => {
    await feed.calendar?.close()
  })

  const app = useSeededTemplate(() => ({
    BRIGHTWELL_PRACTITIONER_CALENDAR: feed.calendar?.url ?? '',
    SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: feed.calendar?.host ?? '',
  }))

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-066: AUT-10 · the template lets a patient book a 45-minute visit at /forms/book-a-visit, offered in her own time zone only the times the practitioners calendar in BRIGHTWELL_PRACTITIONER_CALENDAR shows free, the booking a visit of the appointments table and a workflow reminding her the day before',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template booted with BRIGHTWELL_PRACTITIONER_CALENDAR serving a calendar busy for the coming week, where the booking form's appointment question reads it in busyTimes
      // WHEN: a patient opens the booking form, and the free times of the next thirty days are read in a Lisbon patient's zone
      // THEN: Choose a time; 45-minute times in her zone, none in the busy week; the feed read, the variable in .env.example, the question bound to appointments and the reminder workflow waiting until the day before
      if (feed.calendar === undefined) throw new Error('the practitioners calendar did not start')
      await expectVisitBookedAndReminded(browser, app.url(), feed.calendar)
    }
  )
})
