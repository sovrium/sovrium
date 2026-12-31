/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile } from 'node:fs/promises'
import { MailpitHelper } from '@/specs/fixtures/email'
import { expect, test } from '@/specs/fixtures/hermetic'
import { templatePath } from '@/specs/fixtures/templates'
import {
  EQUIPMENT_FORM,
  HUGO,
  INES,
  KOFI,
  ONBOARDING_FORM,
  SEED_DAY,
  TIME_OFF_FORM,
  activeStep,
  apiAs,
  isoDay,
  listRecords,
  nextTo,
  pickChoice,
  question,
  removeWhere,
  scaffoldFile,
  sessionUserId,
  signIn,
  useSeededTemplate,
} from './meridian'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the staff-requests template: forms and questions (area FRM)
 *
 * Source: docs/user-stories/template-apps/staff-requests/stories.md (US-TEMPLATE-STAFF-REQUESTS-004)
 * Rows: docs/user-stories/template-apps/staff-requests/stories.md, FRM-01 to FRM-30
 *
 * Every row in scope with a criterion is wired: each criterion asserts what the
 * template does, and the regression folds them.
 *
 * The app boots with mail pointed at the shared mail catcher.
 */

const mailpit = new MailpitHelper()

const MONITOR_REASON = 'Spec monitor: the second screen for the design reviews.'

/** Hugo files a monitor request through the equipment form, up to its thank-you page. */
async function fileMonitorRequest(page: Page, url: string): Promise<void> {
  await signIn(page, url, HUGO)
  await page.goto(`${url}${EQUIPMENT_FORM}`)
  await pickChoice(page, 'team', 'Engineering')
  await pickChoice(page, 'item', 'Monitor')
  await nextTo(page, 'why')
  await activeStep(page).getByRole('textbox', { name: 'Needed by' }).fill('12/01/2026')
  await question(page, 'justification').fill(MONITOR_REASON)
  await activeStep(page).getByRole('radio', { name: '3 of 5' }).check()
  await activeStep(page).getByRole('button', { name: 'Send the request' }).click()
}

async function removeMonitorRequest(url: string): Promise<void> {
  const ines = await apiAs(url, INES)
  try {
    await removeWhere(ines, url, 'equipment_responses', ['justification', MONITOR_REASON])
  } finally {
    await ines.dispose()
  }
}

/** Every right answer of the onboarding check. */
const RIGHT_ANSWERS = {
  team: 'Operations',
  who_approves: 'Your manager',
  new_laptop: 'The equipment request form',
  old_laptop: 'Hand it back to operations',
  client_files: 'The company drive',
} as const

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-STAFF-REQUESTS-018 — FRM-01 */
async function expectFormStoresEachResponse(page: Page, url: string): Promise<void> {
  // Each form answers at its own link
  for (const [path, title] of [
    [TIME_OFF_FORM, 'Ask for time off'],
    [EQUIPMENT_FORM, 'Ask for equipment'],
    [ONBOARDING_FORM, 'Onboarding check'],
  ] as const) {
    await page.goto(`${url}${path}`)
    await expect(page.getByText(title).first(), path).toBeVisible()
  }
  // And a response sent to it is stored in its table
  const sent = await page.request.post(`${url}/api/forms/time-off/submissions`, {
    data: {
      team: 'Sales',
      leave_type: 'Training day',
      start_date: SEED_DAY,
      end_date: SEED_DAY,
      note: 'FRM-01 response',
    },
  })
  expect(sent.status()).toBe(201)
  try {
    expect(
      (await listRecords(page.request, url, 'time_off_responses')).some(
        (r) => r.fields['note'] === 'FRM-01 response'
      )
    ).toBe(true)
  } finally {
    await removeWhere(page.request, url, 'time_off_responses', ['note', 'FRM-01 response'])
  }
}

/** APP-TEMPLATE-STAFF-REQUESTS-019 — FRM-02 */
async function expectChoiceQuestion(page: Page, url: string): Promise<void> {
  await page.goto(`${url}${TIME_OFF_FORM}`)
  await activeStep(page).locator('[role="combobox"][data-name="leave_type"]').click()
  for (const option of ['Annual leave', 'Sick leave', 'Training day', 'Unpaid leave']) {
    await expect(page.getByRole('option', { name: option, exact: true })).toBeVisible()
  }
  await page.keyboard.press('Escape')
}

/** APP-TEMPLATE-STAFF-REQUESTS-020 — FRM-03 */
async function expectTextQuestions(page: Page, url: string): Promise<void> {
  await page.goto(`${url}${TIME_OFF_FORM}`)
  await pickChoice(page, 'team', 'Design')
  await pickChoice(page, 'leave_type', 'Annual leave')
  // A short answer for who covers
  await expect(question(page, 'cover')).toHaveAttribute('placeholder', "A colleague's name")
  await question(page, 'cover').fill('Sara Lindqvist')
  await activeStep(page).getByRole('textbox', { name: 'First day off' }).fill('12/14/2026')
  await activeStep(page).getByRole('textbox', { name: 'Last day off' }).fill('12/15/2026')
  await nextTo(page, 'details')
  // A long answer for anything the manager should know
  expect(await question(page, 'note').evaluate((el) => el.tagName)).toBe('TEXTAREA')
}

/** APP-TEMPLATE-STAFF-REQUESTS-021 — FRM-04 */
async function expectRatingQuestion(page: Page, url: string): Promise<void> {
  await page.goto(`${url}${EQUIPMENT_FORM}`)
  await pickChoice(page, 'team', 'Finance')
  await pickChoice(page, 'item', 'Phone')
  await nextTo(page, 'why')
  // Urgency is a rating from one to five
  for (const rating of ['1 of 5', '3 of 5', '5 of 5']) {
    await expect(activeStep(page).getByRole('radio', { name: rating })).toBeVisible()
  }
}

/** APP-TEMPLATE-STAFF-REQUESTS-022 — FRM-05 */
async function expectDateQuestions(page: Page, url: string): Promise<void> {
  await page.goto(`${url}${TIME_OFF_FORM}`)
  for (const label of ['First day off', 'Last day off']) {
    await expect(activeStep(page).getByRole('textbox', { name: label })).toHaveAttribute(
      'data-component-type',
      'date-picker'
    )
  }
}

/** APP-TEMPLATE-STAFF-REQUESTS-023 — FRM-08 */
async function expectFileQuestion(page: Page, url: string): Promise<void> {
  await page.goto(`${url}${TIME_OFF_FORM}`)
  await pickChoice(page, 'leave_type', 'Sick leave')
  // The doctor's note is a file to upload
  await expect(activeStep(page).locator('input[type="file"]')).toHaveCount(1)
}

/** APP-TEMPLATE-STAFF-REQUESTS-024 — FRM-10 */
async function expectTwoSteps(page: Page, url: string): Promise<void> {
  await page.goto(`${url}${EQUIPMENT_FORM}`)
  await expect(page.locator('[data-step="what"][data-step-active="true"]')).toBeVisible()
  await expect(page.locator('[data-step="why"][data-step-active="true"]')).toHaveCount(0)
  await pickChoice(page, 'team', 'Sales')
  await pickChoice(page, 'item', 'Desk or chair')
  await nextTo(page, 'why')
  await expect(question(page, 'justification')).toBeVisible()
}

/** APP-TEMPLATE-STAFF-REQUESTS-025 — FRM-11 */
async function expectNextQuestionByAnswer(page: Page, url: string): Promise<void> {
  await page.goto(`${url}${EQUIPMENT_FORM}`)
  await pickChoice(page, 'item', 'Software licence')
  await expect(question(page, 'software_name')).toBeVisible()
  await expect(question(page, 'quote')).toBeHidden()
  await pickChoice(page, 'item', 'Laptop')
  await expect(question(page, 'quote')).toBeVisible()
  await expect(question(page, 'software_name')).toBeHidden()
}

/** APP-TEMPLATE-STAFF-REQUESTS-026 — FRM-14 */
async function expectFormInTheDeskDesign(page: Page, url: string): Promise<void> {
  // The form is drawn in the desk's own design, its roomier density, under the form's own title
  await page.goto(`${url}${TIME_OFF_FORM}`)
  const rowY = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--sv-density-row-y').trim()
  )
  expect(rowY).toBe('8px')
  await expect(page).toHaveTitle('Ask for time off')
}

/** APP-TEMPLATE-STAFF-REQUESTS-027 — FRM-15 */
async function expectStaffOnly(url: string): Promise<void> {
  for (const path of [TIME_OFF_FORM, EQUIPMENT_FORM, ONBOARDING_FORM]) {
    const response = await fetch(`${url}${path}`, { redirect: 'manual' })
    expect(response.status, path).toBe(302)
    expect(response.headers.get('location') ?? '', path).toContain('/sign-in')
  }
}

/** APP-TEMPLATE-STAFF-REQUESTS-028 — FRM-16 */
async function expectFiledByRecorded(url: string): Promise<void> {
  // Hugo sends a request without naming himself; it is recorded as filed by him
  const hugo = await apiAs(url, HUGO)
  try {
    const sent = await hugo.post('/api/forms/time-off/submissions', {
      data: {
        team: 'Engineering',
        leave_type: 'Training day',
        start_date: SEED_DAY,
        end_date: SEED_DAY,
        note: 'FRM-16 response',
      },
    })
    expect(sent.status()).toBe(201)
    const hugoId = await sessionUserId(hugo, url)
    const stored = (await listRecords(hugo, url, 'time_off_responses')).find(
      (r) => r.fields['note'] === 'FRM-16 response'
    )
    expect(JSON.stringify(stored?.fields['submitted_by'] ?? null)).toContain(hugoId)
  } finally {
    await hugo.dispose()
    const ines = await apiAs(url, INES)
    await removeWhere(ines, url, 'time_off_responses', ['note', 'FRM-16 response'])
    await ines.dispose()
  }
}

/** APP-TEMPLATE-STAFF-REQUESTS-029 — FRM-21 */
async function expectThankYouPage(page: Page, url: string): Promise<void> {
  try {
    await fileMonitorRequest(page, url)
    await expect(page.getByRole('heading', { name: 'Your request is sent' })).toBeVisible()
    await expect(page.getByText('Follow it under My requests.')).toBeVisible()
  } finally {
    await removeMonitorRequest(url)
  }
}

/** APP-TEMPLATE-STAFF-REQUESTS-030 — FRM-27 */
async function expectCheckScored(url: string): Promise<void> {
  const kofi = await apiAs(url, KOFI)
  try {
    const sent = await kofi.post('/api/forms/onboarding-check/submissions', {
      data: RIGHT_ANSWERS,
    })
    expect(sent.status()).toBe(201)
    const stored = (await listRecords(kofi, url, 'onboarding_check_responses')).find(
      (r) => r.fields['team'] === 'Operations' && Number(r.fields['score']) === 4
    )
    expect(stored?.fields['result']).toBe('Passed')
  } finally {
    await kofi.dispose()
    // Only the check just sent goes: Kofi's seeded check (To go over)
    // stays for the feedback criterion (039)
    const ines = await apiAs(url, INES)
    for (const row of await listRecords(ines, url, 'onboarding_check_responses')) {
      if (row.fields['team'] === 'Operations' && Number(row.fields['score']) === 4)
        await ines.delete(`${url}/api/tables/onboarding_check_responses/records/${row.id}`)
    }
    await ines.dispose()
  }
}

/** APP-TEMPLATE-STAFF-REQUESTS-031 — FRM-09 */
async function expectRecommendScale(page: Page, url: string): Promise<void> {
  await signIn(page, url, KOFI)
  await page.goto(`${url}${ONBOARDING_FORM}`)
  // How likely to recommend Meridian as a place to work, from 0 to 10
  await expect(page.getByText(/How likely are you to recommend/).first()).toBeVisible()
  for (const score of ['0', '10']) {
    await expect(activeStep(page).getByRole('radio', { name: score, exact: true })).toBeVisible()
  }
}

/** APP-TEMPLATE-STAFF-REQUESTS-032 — FRM-12 */
async function expectVideoOnTheForm(page: Page, url: string): Promise<void> {
  await page.goto(`${url}${EQUIPMENT_FORM}`)
  await expect(page.locator('video, iframe[src*="video"]').first()).toBeVisible()
}

/** The one-question lunch poll, which takes one answer per account. Only one criterion answers it. */
const TEAM_LUNCH = '/forms/team-lunch'

interface Refusal {
  readonly error?: string
}

/** APP-TEMPLATE-STAFF-REQUESTS-033 — FRM-17 */
async function expectOneLunchAnswerPerPerson(page: Page, url: string): Promise<void> {
  const kofi = await apiAs(url, KOFI)
  try {
    // Kofi sends his answer. Run a second time on the same app (the regression step after
    // its @spec), he has answered already, and the first send is refused like the next
    const first = await kofi.post(`/api/forms/team-lunch/submissions`, { data: { day: 'Friday' } })
    if (first.status() !== 201) {
      expect(first.status()).toBe(403)
      expect(((await first.json()) as Refusal).error).toBe('already answered')
    }
    // A second answer from his account is refused
    const again = await kofi.post(`/api/forms/team-lunch/submissions`, { data: { day: 'Monday' } })
    expect(again.status()).toBe(403)
    expect(((await again.json()) as Refusal).error).toBe('already answered')
    // Nor can his vote reach the votes table around the form
    const direct = await kofi.post(`/api/tables/team_lunch_responses/records`, {
      data: { fields: { day: 'Tuesday' } },
    })
    expect([403, 404]).toContain(direct.status())
  } finally {
    await kofi.dispose()
  }
  // And the poll shows him the already-answered notice in place of the question
  await signIn(page, url, KOFI)
  await page.goto(`${url}${TEAM_LUNCH}`)
  await expect(page.getByText(/already answered/i).first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Send my answer' })).toHaveCount(0)
}

/** The staff survey the template keeps for October 2026, closed since. */
const STAFF_SURVEY = '/forms/staff-survey'

/** APP-TEMPLATE-STAFF-REQUESTS-034 — FRM-18 */
async function expectSurveyClosedWithItsMessage(page: Page, url: string): Promise<void> {
  // Hugo opens the survey after its end date: the closed page and its own message
  await signIn(page, url, HUGO)
  await page.goto(`${url}${STAFF_SURVEY}`)
  await expect(
    page.getByRole('heading', { name: 'The 2026 staff survey has closed' })
  ).toBeVisible()
  await expect(page.getByText('Thank you to everyone who answered in October.')).toBeVisible()
  // A late answer is refused, naming the date it closed, and nothing is kept
  const hugo = await apiAs(url, HUGO)
  try {
    const late = await hugo.post(`/api/forms/staff-survey/submissions`, {
      data: { team: 'Engineering' },
    })
    expect(late.status()).toBe(403)
    const body = (await late.json()) as { readonly error?: string; readonly closedAt?: string }
    expect(body.error).toBe('form closed')
    expect(body.closedAt ?? '').toMatch(/^2026-10-31/)
    // Nor can an answer reach the survey's table around the closed form
    const direct = await hugo.post(`/api/tables/staff_survey_responses/records`, {
      data: { fields: { team: 'Engineering' } },
    })
    expect([403, 404]).toContain(direct.status())
  } finally {
    await hugo.dispose()
  }
}

interface MailpitPart {
  readonly FileName: string
  readonly ContentType: string
}

/** APP-TEMPLATE-STAFF-REQUESTS-035 — FRM-22 */
async function expectAnswersAsPdf(page: Page, url: string): Promise<void> {
  try {
    const sentAt = Date.now() - 1000
    await fileMonitorRequest(page, url)
    await expect(page.getByRole('heading', { name: 'Your request is sent' })).toBeVisible()
    // Hugo is mailed a receipt of his answers, a PDF made by the template's automation. He
    // is a seeded address, not one the mail catcher scopes to this test, so the mail is
    // the one sent to him after this request
    const mail = await mailpit.waitForAnyEmail(
      (e) =>
        e.To.some((t) => t.Address === HUGO) &&
        e.Subject.includes('equipment request') &&
        new Date(e.Created).getTime() >= sentAt,
      { timeout: 30_000 }
    )
    const full = (await mailpit.getEmailById(mail.ID)) as typeof mail & {
      readonly Attachments?: readonly MailpitPart[]
    }
    const receipts = (full.Attachments ?? []).filter((part) => part.FileName.endsWith('.pdf'))
    expect(receipts).toHaveLength(1)
    expect(receipts[0]?.ContentType).toBe('application/pdf')
  } finally {
    await removeMonitorRequest(url)
  }
}

/** APP-TEMPLATE-STAFF-REQUESTS-036 — FRM-23 */
async function expectManagerEmailed(url: string): Promise<void> {
  // A day in 2031, which no other criterion asks for: the mail found is this request's,
  // not an earlier time-off mail from Hugo in the shared mail catcher
  const day = isoDay(new Date(2031, 0, 1 + (Date.now() % 300)))
  const sentAt = Date.now() - 1000
  const hugo = await apiAs(url, HUGO)
  try {
    const sent = await hugo.post('/api/forms/time-off/submissions', {
      data: {
        team: 'Engineering',
        leave_type: 'Training day',
        start_date: day,
        end_date: day,
        note: 'FRM-23 response',
      },
    })
    expect(sent.status()).toBe(201)
    // The mail names the request: its body carries the dates asked for, in words as the
    // desk writes them ("2 Feb 2031"). Other criteria mail Ines about Hugo's requests at
    // the same moment, so the mail read is the one whose body names THIS request's dates
    const inWords = new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    })
    const expected = `from ${inWords} to ${inWords}`
    await expect
      .poll(
        async () => {
          const candidates = (await mailpit.searchMessages(`to:${INES}`)).filter(
            (e) =>
              e.Subject.includes('time off') &&
              e.Subject.includes('Hugo Brandt') &&
              new Date(e.Created).getTime() >= sentAt
          )
          const bodies = await Promise.all(
            candidates.map(async (e) => {
              const full = await mailpit.getEmailById(e.ID)
              return `${full.Text}\n${full.HTML}`
            })
          )
          return bodies.some((body) => body.includes(expected))
            ? expected
            : `no mail to ${INES} naming "${expected}" among ${candidates.length}`
        },
        { timeout: 30_000 }
      )
      .toBe(expected)
  } finally {
    await hugo.dispose()
    const ines = await apiAs(url, INES)
    await removeWhere(ines, url, 'time_off_responses', ['note', 'FRM-23 response'])
    await ines.dispose()
  }
}

/** APP-TEMPLATE-STAFF-REQUESTS-037 — FRM-24 */
async function expectFormQrCode(page: Page, url: string): Promise<void> {
  await signIn(page, url, HUGO)
  await page.goto(`${url}/my-requests`)
  await expect(page.getByRole('img', { name: /QR code.*time off/i })).toBeVisible()
}

/** APP-TEMPLATE-STAFF-REQUESTS-038 — FRM-25 */
async function expectFrenchForms(page: Page, url: string): Promise<void> {
  // The language is set in the form's link
  await page.goto(`${url}${TIME_OFF_FORM}?lang=fr`)
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
  await expect(page.getByText('Demander un congé').first()).toBeVisible()
}

/** APP-TEMPLATE-STAFF-REQUESTS-039 — FRM-29 */
async function expectFeedbackOnTheCheck(page: Page, url: string): Promise<void> {
  // Kofi's own seeded check, the one To go over with a score of 2
  const kofi = await apiAs(url, KOFI)
  const kofiId = await sessionUserId(kofi, url)
  await kofi.dispose()
  const check = (await listRecords(page.request, url, 'onboarding_check_responses')).find(
    (r) =>
      JSON.stringify(r.fields['requester'] ?? null).includes(kofiId) &&
      r.fields['result'] === 'To go over'
  )
  if (check === undefined) throw new Error("no check of Kofi's to go over")
  const record = `${url}/api/tables/onboarding_check_responses/records/${check.id}`
  try {
    // Ines, the manager, writes her feedback on it
    const written = await page.request.patch(record, {
      data: {
        fields: {
          feedback: 'Your manager approves time off: ask me first, before the finance team.',
        },
      },
    })
    expect(written.status()).toBe(200)
    // Kofi reads it under My requests, in the section of his onboarding check
    await signIn(page, url, KOFI)
    await page.goto(`${url}/my-requests`)
    await expect(page.getByRole('region', { name: 'Onboarding check' })).toContainText(
      'ask me first, before the finance team'
    )
  } finally {
    const ines = await apiAs(url, INES)
    await ines.patch(record, { data: { fields: { feedback: check.fields['feedback'] ?? null } } })
    await ines.dispose()
  }
}

/** APP-TEMPLATE-STAFF-REQUESTS-053 — FRM-06 */
async function expectSessionsRanked(page: Page, url: string): Promise<void> {
  await signIn(page, url, KOFI)
  await page.goto(`${url}${ONBOARDING_FORM}`)
  // The four first-week sessions are listed to be put in order, the most useful on top
  const sessions = activeStep(page).getByRole('list', {
    name: 'Rank your first-week sessions, the most useful on top',
  })
  await expect(sessions.getByRole('listitem')).toHaveCount(4)
  for (const session of ['IT setup', 'Meet the team', 'Security training', 'Office tour']) {
    await expect(sessions.getByRole('listitem').filter({ hasText: session })).toHaveCount(1)
  }
}

/** APP-TEMPLATE-STAFF-REQUESTS-054 — FRM-07 */
async function expectFirstWeekGrid(page: Page, url: string): Promise<void> {
  await signIn(page, url, KOFI)
  await page.goto(`${url}${ONBOARDING_FORM}`)
  // One row per statement, each answered Disagree, Neutral or Agree
  for (const statement of [
    'My laptop was ready on my first day',
    'I know who to ask for help',
    'I know where client files go',
  ]) {
    const answers = activeStep(page).getByRole('radiogroup', { name: statement })
    await expect(answers.getByRole('radio')).toHaveCount(3)
    for (const column of ['Disagree', 'Neutral', 'Agree']) {
      await expect(answers.getByRole('radio', { name: column, exact: true })).toBeVisible()
    }
  }
}

/** The four questions of the onboarding check, as the form writes them. */
const CHECK_QUESTIONS = [
  'Who approves your time off?',
  'Where do you ask for a new laptop?',
  'What do you do with a laptop you no longer use?',
  'Where may client files be stored?',
]

/** APP-TEMPLATE-STAFF-REQUESTS-055 — FRM-20 */
async function expectCheckShuffled(page: Page, url: string): Promise<void> {
  await signIn(page, url, KOFI)
  const orders = new Set<string>()
  for (let visit = 0; visit < 10; visit++) {
    const step = await page.request.get(`${url}/api/forms/onboarding-check/steps/questions`)
    const html = await step.text()
    const order = CHECK_QUESTIONS.filter((label) => html.includes(label)).toSorted(
      (a, b) => html.indexOf(a) - html.indexOf(b)
    )
    // Every visit asks the four questions once
    expect([...order].toSorted()).toEqual([...CHECK_QUESTIONS].toSorted())
    orders.add(order.join(','))
  }
  // And the order changes from one visit to the next
  expect(orders.size).toBeGreaterThan(1)
}

/** The graded security refresher, timed, released on submit. */
const REFRESHER = '/forms/security-refresher'

/**
 * A member no other criterion of this file times: a signed-in respondent keeps one clock
 * per timed form, so the refresher's timer is read on an account whose clock only this
 * criterion starts: Kofi's (Hugo's is the one FRM-28 sends).
 */

/** APP-TEMPLATE-STAFF-REQUESTS-056 — FRM-19 */
async function expectRefresherTimed(page: Page, url: string): Promise<void> {
  await signIn(page, url, KOFI)
  await page.goto(`${url}${REFRESHER}`)
  // The time allowed is said under the title, and a timer counts it down. Opened again on
  // the same app (the regression step after its @spec), the same clock goes on
  await expect(page.getByText('You have 20 minutes to answer.')).toBeVisible()
  const timer = page.getByRole('timer', { name: 'Time left' })
  await expect(timer).toHaveText(/^(20:00|1\d:\d{2})$/)
  await expect(timer).not.toBeFocused()
}

/** The practice copy of the security refresher, whose Check answer button shows the right answer. */
const PRACTICE = '/forms/security-practice'

/** The explanation the refresher gives under the client-files question. */
const CLIENT_FILES_EXPLANATION = 'Client files stay on the company drive, which is backed up.'

/** APP-TEMPLATE-STAFF-REQUESTS-058 — FRM-28 */
async function expectRefresherResultAndPractice(page: Page, url: string): Promise<void> {
  // The attempts already kept, so that only the one sent here is removed after
  const ines = await apiAs(url, INES)
  const keptBefore = new Set(
    (await listRecords(ines, url, 'security_refresher_responses')).map((r) => String(r.id))
  )
  await ines.dispose()
  // The refresher is timed, so it is sent from its page, whose script carries the signed
  // start the server asks for: Hugo answers three questions right and client files wrong
  await signIn(page, url, HUGO)
  await page.goto(`${url}${REFRESHER}`)
  const answers: readonly (readonly [string, string])[] = [
    ['Who approves your time off?', 'Your manager'],
    ['Where do you ask for a new laptop?', 'The equipment request form'],
    ['What do you do with a laptop you no longer use?', 'Hand it back to operations'],
    ['Where may client files be stored?', 'A USB key'],
  ]
  try {
    // Its lockdown start screen keeps the questions behind Start the quiz
    await page.getByRole('button', { name: 'Start the quiz' }).click()
    for (const [label, answer] of answers) {
      await page
        .getByRole('radiogroup', { name: label })
        .getByRole('radio', { name: answer })
        .check()
    }
    await page.getByRole('button', { name: 'Send my answers' }).click()
    // The confirmation gives his score at once, in words with no raw token, and links his
    // own result page
    await expect(page.getByText(/\b3 out of 4\b/).first()).toBeVisible()
    await expect(
      page.getByText('Your result lists each answer, right or wrong, with what to remember.')
    ).toBeVisible()
    await expect(page.locator('body')).not.toContainText('{{')
    const resultLink = page.locator('a[href*="/forms/security-refresher/result/"]').first()
    const resultUrl = String(await resultLink.getAttribute('href'))
    expect(new URL(resultUrl, url).pathname).toMatch(
      /^\/forms\/security-refresher\/result\/[A-Za-z0-9_-]{22,}$/
    )
    // His result: each answer right or wrong, and under the one he missed its feedback
    // sentence and the right answer
    await page.goto(new URL(resultUrl, url).toString())
    const result = page.locator('body')
    await expect(result).toContainText('Right')
    await expect(result).toContainText('Wrong')
    await expect(result).toContainText(CLIENT_FILES_EXPLANATION)
    await expect(result).toContainText('The company drive')
  } finally {
    const admin = await apiAs(url, INES)
    for (const row of await listRecords(admin, url, 'security_refresher_responses')) {
      if (!keptBefore.has(String(row.id)))
        await admin.delete(`${url}/api/tables/security_refresher_responses/records/${row.id}`)
    }
    await admin.dispose()
  }
  // The attempts table holds no answer and names nobody, so it gives no one the key: a
  // member reads anonymous scores and comments alone, and cannot write a score of his own
  const hugo = await apiAs(url, HUGO)
  try {
    const attempts = await listRecords(hugo, url, 'security_refresher_responses')
    expect(attempts.length).toBeGreaterThan(0)
    for (const attempt of attempts) {
      for (const column of [
        'who_approves',
        'new_laptop',
        'old_laptop',
        'client_files',
        'submitted_by',
        'requester',
      ])
        expect(attempt.fields, column).not.toHaveProperty(column)
    }
    const forged = await hugo.post(`${url}/api/tables/security_refresher_responses/records`, {
      data: { fields: { score: 4 } },
    })
    expect([403, 404]).toContain(forged.status())
  } finally {
    await hugo.dispose()
  }
  // The practice copy checks an answer before anything is sent
  await page.goto(`${url}${PRACTICE}`)
  const clientFiles = page.getByRole('group', { name: 'Where may client files be stored?' })
  await clientFiles.getByRole('radio', { name: 'A USB key' }).check()
  await clientFiles.getByRole('button', { name: 'Check answer' }).click()
  await expect(clientFiles.getByRole('status')).toContainText('Wrong')
  await expect(clientFiles.getByRole('status')).toContainText('The company drive')
}

/** APP-TEMPLATE-STAFF-REQUESTS-059 — FRM-30 */
async function expectRefresherInTakeATest(): Promise<void> {
  // The refresher offers the Take a Test link, built on the site's address the notes ask for
  const form = await readFile(
    templatePath('staff-requests', 'config', 'forms', 'security-refresher.yaml'),
    'utf8'
  )
  expect(form).toMatch(/secureAssessment:\s*true/)
  expect(await scaffoldFile('.env.example')).toMatch(/^#?\s*BASE_URL=/m)
}

/** A label the form numbered: "1. Your team". */
const NUMBERED_LABEL = /^\s*\d+\.\s+\S/

/** APP-TEMPLATE-STAFF-REQUESTS-063 — FRM-21 */
async function expectNumbersAndNoSecondAnswerWhereSet(page: Page, url: string): Promise<void> {
  await signIn(page, url, HUGO)
  // The onboarding check, the one form that asks for numbers, numbers its questions
  await page.goto(`${url}${ONBOARDING_FORM}`)
  await expect(
    activeStep(page)
      .getByText(/^\s*1\.\s+\S/)
      .first()
  ).toBeVisible()
  await expect(
    activeStep(page)
      .getByText(/^\s*2\.\s+\S/)
      .first()
  ).toBeVisible()
  // The time-off form, which does not, shows its labels bare
  await page.goto(`${url}${TIME_OFF_FORM}`)
  await expect(activeStep(page).getByText('What kind of leave?').first()).toBeVisible()
  await expect(activeStep(page).getByText(NUMBERED_LABEL)).toHaveCount(0)
  // And once a request is sent, its thank-you page offers no second answer
  try {
    await pickChoice(page, 'team', 'Engineering')
    await pickChoice(page, 'leave_type', 'Training day')
    await activeStep(page).getByRole('textbox', { name: 'First day off' }).fill('12/07/2026')
    await activeStep(page).getByRole('textbox', { name: 'Last day off' }).fill('12/07/2026')
    await nextTo(page, 'details')
    await expect(activeStep(page).getByText(NUMBERED_LABEL)).toHaveCount(0)
    await question(page, 'note').fill('FRM-21 response')
    await activeStep(page).getByRole('button', { name: 'Send the request' }).click()
    await expect(page.getByRole('heading', { name: 'Your request is sent' })).toBeVisible()
    await expect(page.getByRole('button', { name: /submit another/i })).toHaveCount(0)
    await expect(page.getByRole('link', { name: /submit another/i })).toHaveCount(0)
  } finally {
    const ines = await apiAs(url, INES)
    await removeWhere(ines, url, 'time_off_responses', ['note', 'FRM-21 response'])
    await ines.dispose()
  }
}

test.describe('US-TEMPLATE-STAFF-REQUESTS-004: Forms and questions', () => {
  const app = useSeededTemplate(() =>
    mailpit.getSmtpEnv('desk@meridian.example', { fromName: 'Meridian Desk' })
  )

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), INES)
  })

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-018: FRM-01 · each form answers at its own link, and a response sent to it is stored in its table',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the three forms of the desk
      // WHEN: Ines opens each, then sends a time-off response
      // THEN: each form is there, and the response is in the time-off table
      await expectFormStoresEachResponse(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-019: FRM-02 · the kind of leave is a choice from four answers in a drop-down',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the time-off form
      // WHEN: Ines opens the kind of leave
      // THEN: four answers are offered
      await expectChoiceQuestion(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-020: FRM-03 · the time-off form asks for who covers in a short answer and for a note in a long one',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the time-off form, annual leave picked
      // WHEN: Ines answers the first step and moves on
      // THEN: a one-line answer for who covers, a text area for the note
      await expectTextQuestions(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-021: FRM-04 · the equipment form asks how urgent the request is, from one to five',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the equipment form, on its second step
      // WHEN: Ines reads the urgency question
      // THEN: ratings from one to five are offered
      await expectRatingQuestion(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-022: FRM-05 · the time-off form asks for the first and the last day off with date pickers',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the time-off form
      // WHEN: Ines reads its first step
      // THEN: both days are date pickers
      await expectDateQuestions(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-023: FRM-08 · a sick leave asks for the doctor note as a file to upload',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the time-off form
      // WHEN: Ines picks sick leave
      // THEN: a file upload is offered
      await expectFileQuestion(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-024: FRM-10 · the equipment form is in two steps, Next bringing the second',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the equipment form
      // WHEN: Ines answers the first step and presses Next
      // THEN: the second step asks why
      await expectTwoSteps(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-025: FRM-11 · a software licence asks which software and a laptop asks for a quote, each in place of the other',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the equipment form
      // WHEN: Ines picks a software licence, then a laptop
      // THEN: the software question, then the quote, each alone
      await expectNextQuestionByAnswer(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-026: FRM-14 · the forms are drawn in the design of the desk, at its roomier density, under their own title',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the time-off form
      // WHEN: Ines opens it
      // THEN: it takes the desk's density and is titled Ask for time off
      await expectFormInTheDeskDesign(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-027: FRM-15 · only signed-in staff answer the forms, a stranger sent to sign in',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a stranger without a session
      // WHEN: they open each form
      // THEN: each sends them to sign in
      await expectStaffOnly(app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-028: FRM-16 · a request records who filed it without asking their name',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Hugo, signed in
      // WHEN: he sends a time-off request that does not name him
      // THEN: it is stored as filed by him
      await expectFiledByRecorded(app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-029: FRM-21 · once sent, a request shows a thank-you page saying where to follow it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Hugo on the equipment form
      // WHEN: he asks for a monitor
      // THEN: Your request is sent, and where to follow it
      await expectThankYouPage(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-030: FRM-27 · the onboarding check scores the answers out of four and says Passed or To go over',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Kofi, signed in
      // WHEN: he sends the check with every answer right
      // THEN: it scores 4 and reads Passed
      await expectCheckScored(app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-031: FRM-09 · the template adds to the onboarding check how likely the person is to recommend the company, from 0 to 10',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the check asks a 0 to 10 question
      // WHEN: Kofi opens it
      // THEN: the question and its two ends are there
      await expectRecommendScale(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-032: FRM-12 · the template shows a short video on the equipment form, between its questions',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the equipment form places a video
      // WHEN: Ines opens it
      // THEN: the video is shown
      await expectVideoOnTheForm(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-033: FRM-17 · the template takes one answer per person to the team lunch poll at /forms/team-lunch, refusing a second as already answered, showing the person the notice in place of the question, and refusing a vote written straight into its table',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the team lunch poll declares availability.oneResponsePer account
      // WHEN: Kofi sends his answer, then another, then opens the poll
      // THEN: the second is refused 403 already answered, and the poll shows him the already-answered notice
      await expectOneLunchAnswerPerPerson(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-034: FRM-18 · the template keeps the 2026 staff survey at /forms/staff-survey, open in October 2026 only, so a person now finds its closed page with its own message and a late answer is refused, through the form or straight into its table',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the staff survey declares opensAt 1 October 2026, closesAt 31 October 2026 and a closedPage
      // WHEN: Hugo opens the survey, then sends an answer to it
      // THEN: the closed page with its title and message, and the answer refused as form closed on 31 October
      await expectSurveyClosedWithItsMessage(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-035: FRM-22 · the template mails each person who sends an equipment request a receipt of the answers as a PDF',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where an automation on the equipment form makes a PDF of the answers and mails it
      // WHEN: Hugo sends a monitor request
      // THEN: an email to Hugo about his equipment request, with one PDF attached
      await expectAnswersAsPdf(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-036: FRM-23 · the template emails the manager each time-off request, naming who asked',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where an automation on time-off responses emails the admin
      // WHEN: Hugo sends a request
      // THEN: Ines receives an email naming Hugo Brandt
      await expectManagerEmailed(app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-037: FRM-24 · the template shows a QR code of the time-off form on My requests, for a poster in the office',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where My requests shows the form's QR code
      // WHEN: Hugo opens My requests
      // THEN: the QR code is shown
      await expectFormQrCode(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-038: FRM-25 · the template offers the forms in French, the language set in the form link with ?lang=fr',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares French and translates its forms
      // WHEN: Ines opens /forms/time-off?lang=fr
      // THEN: the page is in French
      await expectFrenchForms(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-039: FRM-29 · the template lets the manager write feedback on an onboarding check, shown to the person under My requests in its Onboarding check section',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where checks carry a feedback column only an admin writes, shown on My requests
      // WHEN: Ines writes feedback on Kofi's seeded check, the one to go over
      // THEN: Kofi reads it in the Onboarding check section of My requests
      await expectFeedbackOnTheCheck(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-053: FRM-06 · the template asks a new joiner to rank four first-week sessions, IT setup, Meet the team, Security training and Office tour, the most useful on top',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the onboarding check asks a ranking on its first step
      // WHEN: Kofi opens the check
      // THEN: the four sessions are listed to be put in order
      await expectSessionsRanked(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-054: FRM-07 · the template asks a new joiner to rate three statements about the first week as one grid, each answered Disagree, Neutral or Agree',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the onboarding check asks a matrix on its first step
      // WHEN: Kofi opens the check
      // THEN: one radio group per statement, each offering the three answers
      await expectFirstWeekGrid(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-055: FRM-20 · the template asks the four questions of the onboarding check in a new order at each visit',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the onboarding check shuffles its questions
      // WHEN: Kofi loads the questions step ten times
      // THEN: each load asks the four questions, and the order changes
      await expectCheckShuffled(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-056: FRM-19 · the template gives the security refresher twenty minutes, said under its title, with a timer named Time left',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the security refresher declares availability.timeLimit 20m
      // WHEN: Kofi opens the refresher
      // THEN: it says he has twenty minutes, and a timer named Time left counts them down
      await expectRefresherTimed(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-058: FRM-28 · the template adds a security refresher that shows each answer right or wrong with its explanation as soon as it is sent, keeps no answer in a table a respondent reads, and a practice copy whose Check answer button shows the right answer',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where a one-page timed refresher is graded and released on submit with its right answers, with a practice copy
      // WHEN: Hugo sends the refresher from its page with client files wrong, follows the result link, then checks the same answer on the practice copy
      // THEN: a score of 3 out of 4, a result listing right and wrong with the feedback sentence and the right answer, and the practice check says Wrong and shows the right answer
      await expectRefresherResultAndPractice(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-059: FRM-30 · the template offers the security refresher in Take a Test, the Windows locked-down mode, on the address its notes ask to set as BASE_URL',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template's security refresher and its scaffold
      // WHEN: the form's file and the scaffold's environment example are read
      // THEN: the form declares the secure-assessment link, and the example lists BASE_URL
      await expectRefresherInTakeATest()
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-063: FRM-21 · the template numbers the questions of the onboarding check only, and the time-off thank-you page offers no second answer',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the onboarding check alone declares display.questionNumbers true
      // WHEN: Hugo opens the onboarding check, then sends a time-off request
      // THEN: the check's questions read 1. and 2., the time-off labels carry no number, and its thank-you page has no Submit another response
      await expectNumbersAndNoSecondAnswerWhereSet(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-FRM-REGRESSION: the forms ask, branch, store and thank as the template wires them',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(900_000)
      const url = app.url()

      // First: Kofi's refresher clock started in the @spec run goes on, and the step reads
      // it while it still shows more than ten minutes
      await test.step('APP-TEMPLATE-STAFF-REQUESTS-056: the refresher timed', async () => {
        await expectRefresherTimed(page, url)
      })

      // The steps below read and write as Ines, the manager
      await signIn(page, url, INES)

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-018: each form stores its responses', async () => {
        await expectFormStoresEachResponse(page, url)
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-019: a choice question', async () => {
        await expectChoiceQuestion(page, url)
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-020: text questions', async () => {
        await expectTextQuestions(page, url)
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-021: a rating question', async () => {
        await expectRatingQuestion(page, url)
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-022: date questions', async () => {
        await expectDateQuestions(page, url)
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-023: a file question', async () => {
        await expectFileQuestion(page, url)
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-024: two steps', async () => {
        await expectTwoSteps(page, url)
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-025: the next question by answer', async () => {
        await expectNextQuestionByAnswer(page, url)
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-026: the desk theme', async () => {
        await expectFormInTheDeskDesign(page, url)
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-027: staff only', async () => {
        await expectStaffOnly(url)
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-028: who filed it', async () => {
        await expectFiledByRecorded(url)
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-030: a scored check', async () => {
        await expectCheckScored(url)
      })

      // Ines writes her feedback on Kofi's check, then it signs Kofi in on this page
      await test.step('APP-TEMPLATE-STAFF-REQUESTS-039: feedback on a check', async () => {
        await expectFeedbackOnTheCheck(page, url)
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-032: a video on the form', async () => {
        await expectVideoOnTheForm(page, url)
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-038: the forms in French', async () => {
        await expectFrenchForms(page, url)
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-059: Take a Test', async () => {
        await expectRefresherInTakeATest()
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-036: the manager emailed', async () => {
        await expectManagerEmailed(url)
      })

      // Kofi has answered the lunch poll in the @spec run: the helper takes that first
      // answer being refused as well as accepted
      await test.step('APP-TEMPLATE-STAFF-REQUESTS-033: one lunch answer per person', async () => {
        await expectOneLunchAnswerPerPerson(page, url)
      })

      // The steps below sign Hugo in on this page
      await test.step('APP-TEMPLATE-STAFF-REQUESTS-034: the staff survey closed', async () => {
        await expectSurveyClosedWithItsMessage(page, url)
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-035: a PDF receipt', async () => {
        await expectAnswersAsPdf(page, url)
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-037: the QR code', async () => {
        await expectFormQrCode(page, url)
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-063: question numbers where set', async () => {
        await expectNumbersAndNoSecondAnswerWhereSet(page, url)
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-029: the thank-you page', async () => {
        await expectThankYouPage(page, url)
      })

      // Last: the steps below sign Kofi, then Hugo, in on this page
      await test.step('APP-TEMPLATE-STAFF-REQUESTS-031: how likely to recommend', async () => {
        await expectRecommendScale(page, url)
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-053: sessions ranked', async () => {
        await expectSessionsRanked(page, url)
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-054: the first-week grid', async () => {
        await expectFirstWeekGrid(page, url)
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-055: the check shuffled', async () => {
        await expectCheckShuffled(page, url)
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-058: the refresher result and its practice copy', async () => {
        await expectRefresherResultAndPractice(page, url)
      })
    }
  )
})
