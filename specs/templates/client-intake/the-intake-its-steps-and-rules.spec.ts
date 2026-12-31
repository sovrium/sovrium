/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { MailpitHelper } from '@/specs/fixtures/email'
import { expect, test } from '@/specs/fixtures/hermetic'
import { waitForIslandReady } from '@/specs/fixtures/island'
import {
  BEHIND_ONE_PROXY,
  GP_PASSWORD,
  INES,
  INTAKE,
  TOMAS,
  activeStep,
  answerAboutYou,
  asStranger,
  choiceTrigger,
  closeOptionList,
  createRecord,
  intakeFields,
  linkedId,
  listRecords,
  nextTo,
  pickChoice,
  removeIntakesOf,
  scaffoldFile,
  scaffoldNotes,
  signIn,
  strangerAddress,
  useSeededTemplate,
} from './brightwell'
import type { Browser, Page } from '@playwright/test'

/**
 * E2E Tests for the client-intake template: the intake, its steps and rules (area FRM)
 *
 * Source: docs/user-stories/template-apps/client-intake/stories.md (US-TEMPLATE-CLIENT-INTAKE-005)
 * Rows: docs/user-stories/template-apps/client-intake/stories.md, FRM-01 to FRM-36
 *
 * A criterion asserts what the intake does; one marked `test.fixme` asserts what it does not do
 * yet, and the regression replays the others. Every patient answers in a fresh browser context: no
 * session, no draft, and an address of her own.
 */

/** The shared mail catcher the intake's copy sends its mail to (see the describe below). */
const mailpit = new MailpitHelper()

/** A returning patient on a check-up: the shortest walk through the intake, sent. */
async function sendReturningIntake(
  page: Page,
  url: string,
  patient: { readonly name: string; readonly email: string },
  query = ''
): Promise<void> {
  await answerAboutYou(page, url, patient, query)
  await pickChoice(page, 'reason', 'General check-up')
  await activeStep(page)
    .getByRole('checkbox', { name: /treated at Brightwell before/ })
    .check()
  await nextTo(page, 'before-visit')
  await activeStep(page).getByRole('button', { name: 'Send my intake' }).click()
}

const PATIENT = { name: 'Nadia Benali', email: 'nadia.benali@mailbox.example' } as const

/** Draw a mark on the last step's signature pad, after checking the pad has a real size. */
async function drawSignature(page: Page): Promise<void> {
  await waitForIslandReady(page, '[data-island^="signature-pad"]')
  const pad = activeStep(page).locator('canvas').first()
  // The pad may sit below the fold, where the mouse draws nothing: bring it into view first
  await pad.scrollIntoViewIfNeeded()
  const box = await pad.boundingBox()
  expect(box?.width ?? 0).toBeGreaterThan(100)
  expect(await pad.evaluate((c) => (c as HTMLCanvasElement).width)).toBeGreaterThan(0)
  if (box === null) throw new Error('no signature pad')
  await page.mouse.move(box.x + 20, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2, box.y + 15, { steps: 8 })
  await page.mouse.move(box.x + box.width - 20, box.y + box.height - 15, { steps: 8 })
  await page.mouse.up()
}

// ── The form's questions, steps and answers ───────────────────────────────────

/** APP-TEMPLATE-CLIENT-INTAKE-030 — FRM-01 */
async function expectIntakeSharedAndKept(page: Page, browser: Browser, url: string) {
  await asStranger(browser, async (patient) => {
    const response = await patient.goto(`${url}${INTAKE}`)
    expect(response?.status()).toBe(200)
    await expect(
      patient.getByRole('heading', { level: 1, name: 'New patient intake' })
    ).toBeVisible()
  })
  expect(await listRecords(page.request, url, 'patient_intake_responses')).toHaveLength(6)
}

/** APP-TEMPLATE-CLIENT-INTAKE-031 — FRM-02 */
async function expectBasicElements(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await page.goto(`${url}${INTAKE}`)
    const step = activeStep(page)
    // A full name, a date of birth on a calendar, an email, a phone and an address
    await expect(step.getByLabel(/^Full name/)).toBeVisible()
    await expect(step.getByRole('textbox', { name: 'Date of birth' })).toBeVisible()
    await expect(step.getByRole('button', { name: 'Pick a date' })).toBeVisible()
    await expect(step.locator('input[name="email"]')).toHaveAttribute('type', 'email')
    await expect(step.locator('[name="phone"]')).toBeVisible()
    await expect(step.locator('textarea[name="address"]')).toBeVisible()
    // The reason in a list of five, the symptoms to tick, the pain as a number
    await answerAboutYou(page, url, PATIENT)
    await choiceTrigger(page, 'reason').click()
    await expect(page.getByRole('option')).toHaveCount(5)
    await page.getByRole('option', { name: 'Sports injury', exact: true }).click()
    await expect(activeStep(page).getByText('What are you feeling?')).toBeVisible()
    await expect(activeStep(page).locator('input[name="pain_level"]')).toHaveAttribute(
      'type',
      'number'
    )
  })
}

/** APP-TEMPLATE-CLIENT-INTAKE-032 — FRM-03 */
async function expectEmailChecked(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await page.goto(`${url}${INTAKE}`)
    const step = activeStep(page)
    await step.locator('[name="full_name"]').fill(PATIENT.name)
    await step.getByRole('textbox', { name: 'Date of birth' }).fill('06/02/1988')
    await step.locator('[name="email"]').fill('nadia.benali.mailbox')
    await step.locator('[name="phone"]').fill('+44 20 7946 0177')
    // An address that is not an email keeps the patient on the step, told why
    await step.getByRole('button', { name: 'Next', exact: true }).click()
    await expect(step.getByText('Email must be a valid email address')).toBeVisible()
    await expect(page.locator('[data-step="about-you"][data-step-active="true"]')).toBeVisible()
  })
}

/** APP-TEMPLATE-CLIENT-INTAKE-033 — FRM-04 */
async function expectCardUpload(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await page.goto(`${url}${INTAKE}`)
    const card = activeStep(page).locator('input[type="file"][name="insurance_card"]')
    // A photo or a PDF of the card, dropped on the first step
    await expect(card).toHaveAttribute('accept', /image\/jpeg/)
    await expect(card).toHaveAttribute('accept', /application\/pdf/)
    await expect(activeStep(page)).toContainText('Drop files here or click to browse')
    await expect(activeStep(page)).toContainText(
      'A photo or a PDF of the front of the card, up to 10 MB.'
    )
  })
}

/** APP-TEMPLATE-CLIENT-INTAKE-034 — FRM-06 */
async function expectRobotTrap(page: Page, url: string) {
  const before = (await listRecords(page.request, url, 'patient_intake_responses')).length
  const refused = await fetch(`${url}/api/forms/patient-intake/submissions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': strangerAddress() },
    body: JSON.stringify({ ...intakeFields('bot@spam.example'), _hp: 'http://spam.example' }),
  })
  // Refused, and kept nowhere
  expect(refused.status).toBe(400)
  expect(await listRecords(page.request, url, 'patient_intake_responses')).toHaveLength(before)
}

/** APP-TEMPLATE-CLIENT-INTAKE-035 — FRM-07 */
async function expectReferralHidden(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await answerAboutYou(page, url, PATIENT, '?referral=GP-REF-31')
    await pickChoice(page, 'reason', 'General check-up')
    await activeStep(page)
      .getByRole('checkbox', { name: /treated at Brightwell before/ })
      .check()
    await nextTo(page, 'before-visit')
    // The referral from the link rides on the last step, never asked
    await expect(activeStep(page).locator('input[type="hidden"][name="referral"]')).toHaveValue(
      'GP-REF-31'
    )
    await expect(
      activeStep(page).locator('input:not([type="hidden"])[name="referral"]')
    ).toHaveCount(0)
  })
}

/** APP-TEMPLATE-CLIENT-INTAKE-036 — FRM-08 */
async function expectReferralStored(page: Page, browser: Browser, url: string) {
  try {
    await asStranger(browser, (patient) =>
      sendReturningIntake(patient, url, PATIENT, '?referral=GP-REF-88')
    )
    // The intake keeps the referral the link was opened with
    await expect
      .poll(
        async () =>
          (await listRecords(page.request, url, 'patient_intake_responses')).find(
            (r) => r.fields['email'] === PATIENT.email
          )?.fields['referral'],
        { timeout: 20_000 }
      )
      .toBe('GP-REF-88')
  } finally {
    await removeIntakesOf(page.request, url, PATIENT.email)
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-037 — FRM-11 */
async function expectFourPages(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await page.goto(`${url}${INTAKE}`)
    await expect(page.getByText('Step 1 of 4')).toBeVisible()
    await answerAboutYou(page, url, PATIENT)
    await expect(page.getByText('Step 2 of 4')).toBeVisible()
    await activeStep(page).getByRole('button', { name: 'Previous' }).click()
    await expect(page.locator('[data-step="about-you"][data-step-active="true"]')).toBeVisible()
  })
}

/** APP-TEMPLATE-CLIENT-INTAKE-038 — FRM-13 */
async function expectPainScaleRule(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await answerAboutYou(page, url, PATIENT)
    const pain = activeStep(page).getByText('How strong is the pain today?')
    // Not asked for a check-up
    await pickChoice(page, 'reason', 'General check-up')
    await expect(pain).toBeHidden()
    // Asked, and required, for physiotherapy
    await pickChoice(page, 'reason', 'Physiotherapy')
    await expect(pain).toBeVisible()
    await activeStep(page).getByRole('button', { name: 'Next', exact: true }).click()
    // Refused on the field itself, whatever words the app gives the warning (051 rewords them)
    await expect(activeStep(page).locator('[aria-invalid="true"][name="pain_level"]')).toHaveCount(
      1
    )
    await expect(page.locator('[data-step="visit"][data-step-active="true"]')).toBeVisible()
  })
}

/** APP-TEMPLATE-CLIENT-INTAKE-039 — FRM-18 */
async function expectThankYouPage(page: Page, browser: Browser, url: string) {
  try {
    await asStranger(browser, async (patient) => {
      await sendReturningIntake(patient, url, PATIENT)
      await expect(
        patient.getByRole('heading', { name: 'Thank you, your intake is in' })
      ).toBeVisible()
      await expect(patient.getByText('We review every intake within one working day')).toBeVisible()
    })
  } finally {
    await removeIntakesOf(page.request, url, PATIENT.email)
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-040 — FRM-30 */
async function expectTheme(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await page.goto(`${url}${INTAKE}`)
    expect(await page.evaluate(() => getComputedStyle(document.body).fontFamily)).toContain('Geist')
    const primary = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--primary').trim()
    )
    expect(primary).not.toBe('')
    const next = activeStep(page).getByRole('button', { name: 'Next', exact: true })
    expect(await next.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(primary)
  })
}

// ── The form's options and the other forms ────────────────────────────────────

/** APP-TEMPLATE-CLIENT-INTAKE-041 — FRM-05 */
async function expectIntakeSigned(page: Page, browser: Browser, url: string) {
  try {
    await asStranger(browser, async (patient) => {
      await answerAboutYou(patient, url, PATIENT)
      await pickChoice(patient, 'reason', 'General check-up')
      await activeStep(patient)
        .getByRole('checkbox', { name: /treated at Brightwell before/ })
        .check()
      await nextTo(patient, 'before-visit')
      // The last step asks her signature under the clinic's statement, drawn on a pad of real size
      const step = activeStep(patient)
      await expect(
        step.getByText('I confirm these answers are true to the best of my knowledge.')
      ).toBeVisible()
      await drawSignature(patient)
      await step.getByRole('button', { name: 'Send my intake' }).click()
      await expect(patient.getByRole('heading', { name: /Thank you|Welcome back/ })).toBeVisible()
    })
    // The intake keeps her signature, with the statement as written
    const intake = (await listRecords(page.request, url, 'patient_intake_responses')).find(
      (r) => r.fields['email'] === PATIENT.email
    )
    const signature = JSON.stringify(intake?.fields['patient_signature'] ?? '')
    expect(signature).toContain('I confirm these answers are true to the best of my knowledge.')
  } finally {
    await removeIntakesOf(page.request, url, PATIENT.email)
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-042 — FRM-09 */
async function expectNameOnThankYou(page: Page, browser: Browser, url: string) {
  try {
    await asStranger(browser, async (patient) => {
      await sendReturningIntake(patient, url, PATIENT)
      await expect(patient.getByText('Thank you, Nadia Benali')).toBeVisible()
    })
  } finally {
    await removeIntakesOf(page.request, url, PATIENT.email)
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-043 — FRM-10 */
async function expectEmergencyContactsListed(page: Page, browser: Browser, url: string) {
  try {
    await asStranger(browser, async (patient) => {
      await answerAboutYou(patient, url, PATIENT)
      await pickChoice(patient, 'reason', 'General check-up')
      await activeStep(patient)
        .getByRole('checkbox', { name: /treated at Brightwell before/ })
        .check()
      await nextTo(patient, 'before-visit')
      // A list the patient makes as long as she needs: a row per emergency contact. The list may
      // open with one row drawn or with none, so she adds rows until there is a second one
      const add = activeStep(patient).getByRole('button', { name: 'Add a contact', exact: true })
      const first = activeStep(patient).getByRole('group', { name: 'Contact 1' })
      const second = activeStep(patient).getByRole('group', { name: 'Contact 2' })
      for (let added = 0; added < 2 && (await second.count()) === 0; added++) {
        await add.click()
      }
      await expect(second).toBeVisible()
      await expect(activeStep(patient).getByRole('group', { name: 'Contact 3' })).toHaveCount(0)
      await first.getByLabel('Name').fill('Karim Benali')
      await first.getByLabel('Phone').fill('+44 20 7946 0101')
      await second.getByLabel('Name').fill('Sara Benali')
      await second.getByLabel('Phone').fill('+44 20 7946 0102')
      await activeStep(patient).getByRole('button', { name: 'Send my intake' }).click()
      await expect(patient.getByRole('heading', { name: /Thank you|Welcome back/ })).toBeVisible()
    })
    // Each row is kept as a contact linked to the intake
    const intake = (await listRecords(page.request, url, 'patient_intake_responses')).find(
      (r) => r.fields['email'] === PATIENT.email
    )
    expect(intake).toBeDefined()
    const contacts = (await listRecords(page.request, url, 'emergency_contacts')).filter((c) =>
      JSON.stringify(c.fields['intake']).includes(String(intake?.id))
    )
    expect(contacts.map((c) => c.fields['name']).sort()).toEqual(['Karim Benali', 'Sara Benali'])
  } finally {
    for (const contact of await listRecords(page.request, url, 'emergency_contacts')) {
      if (String(contact.fields['name']).endsWith('Benali')) {
        await page.request.delete(`${url}/api/tables/emergency_contacts/records/${contact.id}`)
      }
    }
    await removeIntakesOf(page.request, url, PATIENT.email)
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-044 — FRM-12 */
async function expectOneQuestionAtATime(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    const response = await page.goto(`${url}/forms/quick-intake`)
    expect(response?.status()).toBe(200)
    // One question on the screen at a time: the first is shown, the three others wait hidden
    const shown = page.locator('[data-question-active="true"]')
    await expect(shown).toHaveCount(1)
    await expect(shown.locator('input:visible, textarea:visible')).toHaveCount(1)
    await expect(page.locator('.form-question[data-question-index]')).toHaveCount(4)
  })
}

/** APP-TEMPLATE-CLIENT-INTAKE-045 — FRM-14 */
async function expectPainBand(page: Page, url: string) {
  const email = 'karim.saidi@mailbox.example'
  try {
    const added = await createRecord(
      page.request,
      url,
      'patient_intake_responses',
      intakeFields(email, { full_name: 'Karim Saidi', pain_level: 9 })
    )
    const stored = (await listRecords(page.request, url, 'patient_intake_responses')).find(
      (r) => r.id === added.id
    )
    // A pain of 9 is a Severe band
    expect(stored?.fields['pain_band']).toBe('Severe')
  } finally {
    await removeIntakesOf(page.request, url, email)
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-046 — FRM-17 */
async function expectWelcomeBack(page: Page, browser: Browser, url: string) {
  try {
    await asStranger(browser, async (patient) => {
      await sendReturningIntake(patient, url, PATIENT)
      // A returning patient is thanked as one
      await expect(patient.getByRole('heading', { name: /Welcome back/ })).toBeVisible()
    })
  } finally {
    await removeIntakesOf(page.request, url, PATIENT.email)
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-047 — FRM-19 */
async function expectWinterClinicClosed(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    // Last winter's form closed on its date: its closed page, in the clinic's own words
    const closed = await page.goto(`${url}/forms/winter-sports-2026`)
    expect(closed?.status()).toBe(200)
    await expect(page.getByText('The winter sports clinic is closed')).toBeVisible()
    // It leads the patient on, to the intake that is open
    await expect(page.getByRole('link', { name: 'Start an intake' })).toHaveAttribute(
      'href',
      INTAKE
    )
    // Next summer's form is not open yet, and says so
    const early = await page.goto(`${url}/forms/summer-sports-2027`)
    expect(early?.status()).toBe(200)
    await expect(page.getByText('The summer sports clinic opens on 1 May 2027')).toBeVisible()
  })
  // Posting to the closed form is refused, and keeps nothing
  const posted = await fetch(`${url}/api/forms/winter-sports-2026/submissions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ full_name: 'Lena Fischer', email: 'lena.fischer@mailbox.example' }),
  })
  expect(posted.status).toBe(403)
  expect(((await posted.json()) as { readonly error?: string }).error).toBe('form closed')
  // And the summer form will stop at its 40 places
  expect(await scaffoldFile('config/forms/summer-sports-2027.yaml')).toMatch(/maxSubmissions: 40/)
}

/** APP-TEMPLATE-CLIENT-INTAKE-048 — FRM-20 */
async function expectPolicyNumberEncrypted(
  page: Page,
  browser: Browser,
  url: string,
  dataDir: string
): Promise<void> {
  const patient = { name: 'Olga Ivanova', email: 'olga.ivanova@mailbox.example' } as const
  const policy = 'BUPA-77310-2291-OI'
  try {
    // A patient gives her insurance policy number on the first step, and sends the intake
    await asStranger(browser, async (olga) => {
      await olga.goto(`${url}${INTAKE}`)
      const step = activeStep(olga)
      await step.locator('[name="full_name"]').fill(patient.name)
      await step.getByRole('textbox', { name: 'Date of birth' }).fill('06/02/1988')
      await step.locator('[name="email"]').fill(patient.email)
      await step.locator('[name="phone"]').fill('+44 20 7946 0177')
      await step.getByLabel(/^Insurance policy number/).fill(policy)
      await nextTo(olga, 'visit')
      await pickChoice(olga, 'reason', 'General check-up')
      await activeStep(olga)
        .getByRole('checkbox', { name: /treated at Brightwell before/ })
        .check()
      await nextTo(olga, 'before-visit')
      await activeStep(olga).getByRole('button', { name: 'Send my intake' }).click()
      await expect(olga.getByRole('heading', { name: /Thank you|Welcome back/ })).toBeVisible()
    })
    // The intake holds a policy number, which nobody reads back, the admin included
    await expect
      .poll(
        async () =>
          (await listRecords(page.request, url, 'patient_intake_responses')).find(
            (r) => r.fields['email'] === patient.email
          )?.id,
        { timeout: 20_000 }
      )
      .toBeDefined()
    const intake = (await listRecords(page.request, url, 'patient_intake_responses')).find(
      (r) => r.fields['email'] === patient.email
    )
    const read = await page.request.get(
      `${url}/api/tables/patient_intake_responses/records/${intake?.id}`
    )
    expect(read.ok()).toBe(true)
    const answered = (await read.json()) as {
      readonly _writeOnly?: Readonly<Record<string, boolean>>
    }
    expect(answered._writeOnly?.['insurance_policy_number']).toBe(true)
    expect(JSON.stringify(answered)).not.toContain(policy)
    // And the database files on the server's disk never hold it in clear: it is stored encrypted
    const files = (await readdir(dataDir)).filter((name) => name.startsWith('database.db'))
    expect(files.length).toBeGreaterThan(0)
    for (const name of files) {
      const bytes = await readFile(join(dataDir, name))
      expect(bytes.includes(Buffer.from(policy)), name).toBe(false)
    }
  } finally {
    await removeIntakesOf(page.request, url, patient.email)
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-049 — FRM-21 */
async function expectFollowUpInDraft(page: Page, browser: Browser, url: string) {
  // Not yet live: to a visitor the draft does not exist
  const anonymous = await fetch(`${url}/forms/follow-up`, { redirect: 'manual' })
  expect(anonymous.status).toBe(404)
  // Nor to a member of the team
  const member = await browser.newContext()
  try {
    const tomas = await member.newPage()
    await signIn(tomas, url, TOMAS)
    expect((await tomas.goto(`${url}/forms/follow-up`))?.status()).toBe(404)
  } finally {
    await member.close()
  }
  // The admin previews it, told that nothing she sends from it is kept
  await page.goto(`${url}/forms/follow-up`)
  await expect(
    page.getByRole('heading', { level: 1, name: 'How is your recovery going?' })
  ).toBeVisible()
  await expect(page.getByText('Draft: only admins see this form.')).toBeVisible()
}

/** APP-TEMPLATE-CLIENT-INTAKE-050 — FRM-22 */
async function expectFrenchIntake(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    // A hosted form reads its language from its link
    await page.goto(`${url}${INTAKE}?lang=fr`)
    await expect(
      page.getByRole('heading', { level: 1, name: 'Nouveau dossier patient' })
    ).toBeVisible()
  })
}

/** APP-TEMPLATE-CLIENT-INTAKE-051 — FRM-23 */
async function expectOwnWarning(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await page.goto(`${url}${INTAKE}`)
    await activeStep(page).getByRole('button', { name: 'Next', exact: true }).click()
    // The clinic's own words for a missing answer, written once for every form of the app
    await expect(activeStep(page).getByText('Please answer this question.').first()).toBeVisible()
  })
}

/** APP-TEMPLATE-CLIENT-INTAKE-052 — FRM-24 */
async function expectReferralBehindPassword(browser: Browser, url: string) {
  // The scaffold names the variable that holds the password shared with the partner doctors
  expect(await scaffoldFile('.env.example')).toContain('BRIGHTWELL_GP_PASSWORD=')
  await asStranger(browser, async (page) => {
    // A visitor sees a password prompt and nothing of the form
    await page.goto(`${url}/forms/gp-referral`)
    const password = page.getByLabel('Password', { exact: true })
    await expect(password).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Refer a patient' })).toHaveCount(0)
    // A wrong password is refused on the field
    await password.fill('not-the-password')
    await password.press('Enter')
    await expect(page.getByLabel('Password', { exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Refer a patient' })).toHaveCount(0)
    // The shared one opens the form
    await page.getByLabel('Password', { exact: true }).fill(GP_PASSWORD)
    await page.getByLabel('Password', { exact: true }).press('Enter')
    await expect(page.getByRole('heading', { level: 1, name: 'Refer a patient' })).toBeVisible()
  })
}

/** APP-TEMPLATE-CLIENT-INTAKE-053 — FRM-25 */
async function expectReporterFromTheAccount(page: Page, url: string) {
  // The incident report asks for a sign-in: a visitor is sent to the sign-in page
  const anonymous = await fetch(`${url}/forms/incident-report`, { redirect: 'manual' })
  expect(anonymous.status).toBeGreaterThanOrEqual(300)
  expect(anonymous.status).toBeLessThan(400)
  expect(anonymous.headers.get('location') ?? '').toContain('/sign-in')
  // Signed in, the reporter's name and email come from the account
  await signIn(page, url, TOMAS)
  await page.goto(`${url}/forms/incident-report`)
  // (a form of one page draws no step: its questions are read from the form itself)
  await expect(page.locator('form [name="reporter_name"]')).toHaveValue('Tomas Berg')
  await expect(page.locator('form [name="reporter_email"]')).toHaveValue(TOMAS)
}

/** APP-TEMPLATE-CLIENT-INTAKE-054 — FRM-26 */
async function expectSaveForLater(page: Page, browser: Browser, url: string) {
  await asStranger(browser, async (patient) => {
    await patient.goto(`${url}${INTAKE}`)
    // A patient who is not signed in saves her answers and is mailed a link to finish: the
    // button sits under the steps, for every step, not inside one of them
    await expect(patient.getByRole('button', { name: 'Save and continue later' })).toBeVisible()
  })
  const email = mailpit.email('ada.okafor')
  const before = (await listRecords(page.request, url, 'patient_intake_responses')).length
  const saved = await fetch(`${url}/api/forms/patient-intake/drafts`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': strangerAddress() },
    body: JSON.stringify({ email, data: { full_name: 'Ada Okafor', email }, step: 'visit' }),
  })
  expect(saved.status).toBe(201)
  // The link to finish is mailed to her, and nothing reaches the intakes yet
  const mail = await mailpit.waitForEmail((e) => e.To[0]?.Address === email)
  expect(mail.Text).toMatch(/\/forms\/patient-intake\?resume=/)
  expect(await listRecords(page.request, url, 'patient_intake_responses')).toHaveLength(before)
}

/** APP-TEMPLATE-CLIENT-INTAKE-055 — FRM-27 */
async function expectRepeatIntakeRefused(page: Page, browser: Browser, url: string) {
  try {
    await asStranger(browser, async (patient) => {
      await sendReturningIntake(patient, url, PATIENT)
      await expect(patient.getByRole('heading', { name: /Thank you|Welcome back/ })).toBeVisible()
      // The same browser opening the intake again is told it has already sent one
      await patient.goto(`${url}${INTAKE}`)
      await expect(
        patient.getByText('You have already answered this form. Thank you.')
      ).toBeVisible()
      await expect(activeStep(patient)).toHaveCount(0)
    })
    // One intake kept, never two
    const sent = (await listRecords(page.request, url, 'patient_intake_responses')).filter(
      (r) => r.fields['email'] === PATIENT.email
    )
    expect(sent).toHaveLength(1)
  } finally {
    await removeIntakesOf(page.request, url, PATIENT.email)
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-102 — FRM-08 */
async function expectReasonFromTheLink(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    // A link from the physiotherapy page opens the intake with its reason already picked
    await answerAboutYou(page, url, PATIENT, '?reason=Physiotherapy')
    await expect(choiceTrigger(page, 'reason')).toContainText('Physiotherapy')
    // And the patient may still change it
    await pickChoice(page, 'reason', 'General check-up')
    await expect(choiceTrigger(page, 'reason')).toContainText('General check-up')
  })
}

/** APP-TEMPLATE-CLIENT-INTAKE-103 — FRM-30 */
async function expectClinicLogo(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await page.goto(`${url}${INTAKE}`)
    // The clinic's logo above the intake's title, a file of the app's own site
    const logo = page.getByRole('img', { name: 'Brightwell Clinic logo' })
    await expect(logo).toBeVisible()
    expect(await logo.getAttribute('src')).toMatch(/^\/[^/]/)
    expect(await logo.evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
    // It stays on every step
    await answerAboutYou(page, url, PATIENT)
    await expect(page.getByRole('img', { name: 'Brightwell Clinic logo' })).toBeVisible()
  })
}

/** APP-TEMPLATE-CLIENT-INTAKE-056 — FRM-28 */
async function expectHiddenPainCleared(page: Page, browser: Browser, url: string) {
  const patient = { name: 'Henrik Dahl', email: 'henrik.dahl@mailbox.example' } as const
  try {
    await asStranger(browser, async (henrik) => {
      await answerAboutYou(henrik, url, patient)
      await pickChoice(henrik, 'reason', 'Physiotherapy')
      await activeStep(henrik).locator('input[name="pain_level"]').fill('6')
      // He changes his mind: a check-up asks no pain, so the pain he typed goes with the question
      await pickChoice(henrik, 'reason', 'General check-up')
      await activeStep(henrik)
        .getByRole('checkbox', { name: /treated at Brightwell before/ })
        .check()
      await nextTo(henrik, 'before-visit')
      await activeStep(henrik).getByRole('button', { name: 'Send my intake' }).click()
      await expect(henrik.getByRole('heading', { name: /Thank you|Welcome back/ })).toBeVisible()
    })
    // The intake keeps no pain level, nor a band worked out from it
    await expect
      .poll(
        async () =>
          (await listRecords(page.request, url, 'patient_intake_responses')).find(
            (r) => r.fields['email'] === patient.email
          )?.fields['reason'],
        { timeout: 20_000 }
      )
      .toBe('General check-up')
    const stored = (await listRecords(page.request, url, 'patient_intake_responses')).find(
      (r) => r.fields['email'] === patient.email
    )
    expect(stored?.fields['pain_level'] ?? null).toBeNull()
    expect(stored?.fields['pain_band'] ?? null).toBeNull()
  } finally {
    await removeIntakesOf(page.request, url, patient.email)
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-057 — FRM-31 */
async function expectNoBadgeOnIntake(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await page.goto(`${url}${INTAKE}`)
    await expect(page.locator('[data-sovrium-badge]')).toHaveCount(0)
  })
}

/** APP-TEMPLATE-CLIENT-INTAKE-096 — FRM-15 */
async function expectAffectedAreaGatedAndPhoneMasked(page: Page, browser: Browser, url: string) {
  const patient = { name: 'Lars Eriksen', email: 'lars.eriksen@mailbox.example' } as const
  try {
    await asStranger(browser, async (lars) => {
      await lars.goto(`${url}${INTAKE}`)
      // The phone is asked in the clinic format, said under the question
      await expect(activeStep(lars).getByText('Format: +44 ## #### ####')).toBeVisible()
      await answerAboutYou(lars, url, patient)
      // The affected part of the body stays off until a reason is picked
      const area = activeStep(lars).getByRole('textbox', {
        name: 'Which part of your body is affected?',
      })
      await expect(area).toBeDisabled()
      // And stays off for a general check-up, which concerns no part of the body
      await pickChoice(lars, 'reason', 'General check-up')
      await expect(area).toBeDisabled()
      // A physiotherapy visit turns it on, and the patient names the part
      await pickChoice(lars, 'reason', 'Physiotherapy')
      await expect(area).toBeEnabled()
      await area.fill('Left knee')
      await activeStep(lars).locator('input[name="pain_level"]').fill('5')
      await nextTo(lars, 'history')
      await nextTo(lars, 'before-visit')
      await activeStep(lars).getByRole('button', { name: 'Send my intake' }).click()
      await expect(
        lars.getByRole('heading', { name: 'Thank you, your intake is in' })
      ).toBeVisible()
    })
    // The intake keeps the part he named
    await expect
      .poll(
        async () =>
          (await listRecords(page.request, url, 'patient_intake_responses')).find(
            (r) => r.fields['email'] === patient.email
          )?.fields['affected_area'],
        { timeout: 20_000 }
      )
      .toBe('Left knee')
  } finally {
    await removeIntakesOf(page.request, url, patient.email)
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-097 — FRM-16 */
async function expectSwellingByReason(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await answerAboutYou(page, url, PATIENT)
    const symptoms = activeStep(page).getByRole('combobox', { name: 'What are you feeling?' })
    const swelling = page.getByRole('option', { name: 'Swelling', exact: true })
    // A check-up never lists Swelling
    await pickChoice(page, 'reason', 'General check-up')
    await symptoms.click()
    await expect(page.getByRole('option', { name: 'Stiffness', exact: true })).toBeVisible()
    await expect(swelling).toHaveCount(0)
    await closeOptionList(page, symptoms)
    // A sports injury lists it
    await pickChoice(page, 'reason', 'Sports injury')
    await symptoms.click()
    await expect(swelling).toBeVisible()
  })
}

/** The scaffold notes tell how the clinic's paper consent form, a fillable PDF, becomes an online form. */
async function expectConsentPdfImportExplained() {
  const notes = await scaffoldNotes()
  // The import line names the consent form's PDF
  expect(notes).toMatch(/sovrium import [^\n]*consent[^\n]*\.pdf/)
  // A scanned form, with no fillable field, is read by an AI provider
  expect(notes).toContain('AI_PROVIDER')
}

/** APP-TEMPLATE-CLIENT-INTAKE-100 — FRM-29 */
async function expectIntakeOwnLook(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await page.goto(`${url}${INTAKE}`)
    // The intake's title is set in capitals, by the intake's own classes
    const title = page.getByRole('heading', { level: 1 })
    expect(await title.evaluate((element) => getComputedStyle(element).textTransform)).toBe(
      'uppercase'
    )
    // And its Next button is a pill, a radius far wider than the button
    const next = activeStep(page).getByRole('button', { name: 'Next', exact: true })
    const radius = await next.evaluate((element) =>
      Number.parseFloat(getComputedStyle(element).borderTopLeftRadius)
    )
    expect(radius).toBeGreaterThan(1000)
  })
}

/** APP-TEMPLATE-CLIENT-INTAKE-112 */
async function expectEveryIntakeAnswerKept(page: Page, browser: Browser, url: string) {
  const patient = { name: 'Farah Siddiqui', email: 'farah.siddiqui@mailbox.example' } as const
  try {
    await asStranger(browser, async (farah) => {
      // A new patient opens the intake from a physiotherapy link carrying her doctor's referral
      await farah.goto(`${url}${INTAKE}?reason=Physiotherapy&referral=GP-REF-52`)
      const about = activeStep(farah)
      await about.locator('[name="full_name"]').fill(patient.name)
      await about.getByRole('textbox', { name: 'Date of birth' }).fill('09/21/1979')
      await about.locator('[name="email"]').fill(patient.email)
      await about.locator('[name="phone"]').fill('+44 20 7946 0163')
      await about.locator('textarea[name="address"]').fill('27 Custard Lantern Street, Bristol')
      await nextTo(farah, 'visit')
      // The reason came with the link; she ticks two symptoms and gives her pain
      await expect(choiceTrigger(farah, 'reason')).toContainText('Physiotherapy')
      await activeStep(farah)
        .getByRole('textbox', { name: 'Which part of your body is affected?' })
        .fill('Lower back')
      const symptoms = activeStep(farah).getByRole('combobox', { name: 'What are you feeling?' })
      await symptoms.click()
      await farah.getByRole('option', { name: 'Pain', exact: true }).click()
      await farah.getByRole('option', { name: 'Stiffness', exact: true }).click()
      await closeOptionList(farah, symptoms)
      await activeStep(farah).locator('input[name="pain_level"]').fill('6')
      // Her health, as a new patient
      await nextTo(farah, 'history')
      await activeStep(farah).locator('[name="medications"]').fill('Naproxen 250 mg twice a day')
      await activeStep(farah).locator('[name="allergies"]').fill('Penicillin')
      // Her goals, one emergency contact and her signature on the last step
      await nextTo(farah, 'before-visit')
      const last = activeStep(farah)
      await last.locator('[name="goals"]').fill('Lifting my daughter without pain')
      const contact = last.getByRole('group', { name: 'Contact 1' })
      if ((await contact.count()) === 0) {
        await last.getByRole('button', { name: 'Add a contact', exact: true }).click()
      }
      await contact.getByLabel('Name').fill('Imran Siddiqui')
      await contact.getByLabel('Phone').fill('+44 20 7946 0164')
      await drawSignature(farah)
      await last.getByRole('button', { name: 'Send my intake' }).click()
      await expect(
        farah.getByRole('heading', { name: 'Thank you, your intake is in' })
      ).toBeVisible()
    })
    // The admin reads every answer on the intake she sent
    await expect
      .poll(
        async () =>
          (await listRecords(page.request, url, 'patient_intake_responses')).some(
            (r) => r.fields['email'] === patient.email
          ),
        { timeout: 20_000 }
      )
      .toBe(true)
    const intake = (await listRecords(page.request, url, 'patient_intake_responses')).find(
      (r) => r.fields['email'] === patient.email
    )
    const stored = intake?.fields ?? {}
    expect(stored['full_name']).toBe(patient.name)
    expect(String(stored['date_of_birth'])).toContain('1979-09-21')
    expect(String(stored['phone']).replace(/\D/g, '')).toBe('442079460163')
    expect(stored['address']).toBe('27 Custard Lantern Street, Bristol')
    expect(stored['reason']).toBe('Physiotherapy')
    expect(stored['affected_area']).toBe('Lower back')
    expect(stored['symptoms']).toEqual(expect.arrayContaining(['Pain', 'Stiffness']))
    expect(Number(stored['pain_level'])).toBe(6)
    expect(stored['pain_band']).toBe('Moderate')
    expect(stored['returning_patient'] === true).toBe(false)
    expect(stored['medications']).toBe('Naproxen 250 mg twice a day')
    expect(stored['allergies']).toBe('Penicillin')
    expect(stored['goals']).toBe('Lifting my daughter without pain')
    expect(stored['referral']).toBe('GP-REF-52')
    expect(stored['status']).toBe('Waiting for review')
    expect(JSON.stringify(stored['patient_signature'] ?? '')).toContain(
      'I confirm these answers are true to the best of my knowledge.'
    )
    // And her emergency contact, linked to the intake
    const contacts = (await listRecords(page.request, url, 'emergency_contacts')).filter(
      (c) => linkedId(c.fields['intake']) === String(intake?.id)
    )
    expect(
      contacts.map((c) => [c.fields['name'], String(c.fields['phone']).replace(/\D/g, '')])
    ).toEqual([['Imran Siddiqui', '442079460164']])
  } finally {
    for (const contact of await listRecords(page.request, url, 'emergency_contacts')) {
      if (contact.fields['name'] === 'Imran Siddiqui') {
        await page.request.delete(`${url}/api/tables/emergency_contacts/records/${contact.id}`)
      }
    }
    await removeIntakesOf(page.request, url, patient.email)
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-113 */
async function expectCallBackAndBookingKept(page: Page, url: string) {
  const name = 'Joseph Adeyemi'
  const email = 'joseph.adeyemi@mailbox.example'
  try {
    // A visitor asks to be called back, with every question of the quick intake answered
    const asked = await fetch(`${url}/api/forms/quick-intake/submissions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        full_name: name,
        phone: '+44 20 7946 0188',
        reason: 'Sports injury',
        best_time: 'Early evening',
      }),
    })
    expect(asked.ok, String(asked.status)).toBe(true)
    // The front desk's list holds it, every answer kept, not called yet
    const request = (await listRecords(page.request, url, 'quick_intake_responses')).find(
      (r) => r.fields['full_name'] === name
    )
    expect(String(request?.fields['phone']).replace(/\D/g, '')).toBe('442079460188')
    expect(request?.fields['reason']).toBe('Sports injury')
    expect(request?.fields['best_time']).toBe('Early evening')
    expect(request?.fields['called'] === true).toBe(false)
    // He books a visit at the first free time he is offered
    const from = new Date(Date.now()).toISOString().slice(0, 10)
    const to = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
    const offered = await fetch(
      `${url}/api/forms/book-a-visit/slots?question=slot&from=${from}&to=${to}&tz=Europe/London`
    )
    expect(offered.status).toBe(200)
    const { slots } = (await offered.json()) as {
      readonly slots: readonly { readonly start: string; readonly end: string }[]
    }
    const slot = slots[0]
    expect(slot).toBeDefined()
    const booked = await fetch(`${url}/api/forms/book-a-visit/submissions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ patient_name: name, email, slot: { start: slot?.start } }),
    })
    expect(booked.ok, String(booked.status)).toBe(true)
    // The visit is kept with his name, his email and the time he chose, 45 minutes long
    const visit = (await listRecords(page.request, url, 'appointments')).find(
      (a) => a.fields['email'] === email
    )
    expect(visit?.fields['patient_name']).toBe(name)
    expect(Date.parse(String(visit?.fields['starts_at']))).toBe(Date.parse(slot?.start ?? ''))
    expect(
      Date.parse(String(visit?.fields['ends_at'])) - Date.parse(String(visit?.fields['starts_at']))
    ).toBe(45 * 60_000)
  } finally {
    for (const request of await listRecords(page.request, url, 'quick_intake_responses')) {
      if (request.fields['full_name'] === name) {
        await page.request.delete(`${url}/api/tables/quick_intake_responses/records/${request.id}`)
      }
    }
    for (const visit of await listRecords(page.request, url, 'appointments')) {
      if (visit.fields['email'] === email) {
        await page.request.delete(
          `${url}/api/tables/appointments/records/${visit.id}?permanent=true`
        )
      }
    }
  }
}

test.describe('US-TEMPLATE-CLIENT-INTAKE-005: The intake, its steps and rules', () => {
  // More patients than the ten a form takes per address a minute answer the intake
  // here, so each arrives from her own address behind one proxy; a server behind a
  // proxy writes no mail into its log, so the mail goes to the shared mail catcher
  const app = useSeededTemplate(() => ({
    ...BEHIND_ONE_PROXY,
    ...mailpit.getSmtpEnv('intake@brightwell.example', { fromName: 'Brightwell Clinic' }),
  }))

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), INES)
  })

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-030: FRM-01 · the intake answers at /forms/patient-intake with no account, and every intake sent is kept',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the seeded template
      // WHEN: a patient opens the intake, and Ines lists the intakes
      // THEN: the form answers, and the six intakes are kept
      await expectIntakeSharedAndKept(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-031: FRM-02 · the intake asks a name, a date of birth on a calendar, an email, a phone, an address, a reason in a list, the symptoms and the pain as a number',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the intake, opened by a patient
      // WHEN: she reads its first two steps
      // THEN: each element of the intake, of its kind
      await expectBasicElements(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-032: FRM-03 · the intake keeps the patient on the first step while the email is not an email, and says so',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the intake, opened by a patient
      // WHEN: she types an address with no @ and presses Next
      // THEN: Email must be a valid email address, and she stays on the step
      await expectEmailChecked(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-033: FRM-04 · the intake takes the insurance card as a photo or a PDF up to 10 MB, dropped on the first step',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the intake, opened by a patient
      // WHEN: she reads the card question
      // THEN: a photo or a PDF, a drop zone, and the limit told
      await expectCardUpload(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-034: FRM-06 · the intake refuses an answer that fills its hidden trap field, and keeps it nowhere',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the intake
      // WHEN: a robot posts an answer that fills the trap
      // THEN: 400, and no intake added
      await expectRobotTrap(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-035: FRM-07 · the referral in the link rides as a hidden field on the last step, never asked',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the intake opened with ?referral=GP-REF-31
      // WHEN: a returning patient reaches the last step
      // THEN: the referral held in a hidden field, no question for it
      await expectReferralHidden(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-036: FRM-08 · an intake sent from a referral link is stored with that referral already filled in',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the intake opened with ?referral=GP-REF-88
      // WHEN: a returning patient sends it
      // THEN: the intake holds GP-REF-88
      await expectReferralStored(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-037: FRM-11 · the intake runs in four pages, Step 1 of 4 above the first, with Previous and Next',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the intake, opened by a patient
      // WHEN: she moves to the second step and back
      // THEN: Step 1 of 4, Step 2 of 4, and Previous brings her back
      await expectFourPages(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-038: FRM-13 · the pain scale is asked for physiotherapy and a sports injury only, and Next is refused while it is empty',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the visit step of the intake
      // WHEN: the patient picks a check-up, then physiotherapy, and presses Next
      // THEN: no pain scale, then one that must be answered
      await expectPainScaleRule(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-039: FRM-18 · a sent intake ends on its thank-you page, Thank you, your intake is in',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the intake, answered by a returning patient
      // WHEN: she sends it
      // THEN: the thank-you heading and message
      await expectThankYouPage(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-040: FRM-30 · the intake wears the clinic theme, its Geist type and its primary colour on the buttons',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the intake, opened by a patient
      // WHEN: its type and the colour of its Next button are read
      // THEN: Geist, and the theme's primary colour
      await expectTheme(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-041: FRM-05 · the template asks the patient to sign the intake on its last step, an optional signature under the statement I confirm these answers are true to the best of my knowledge., kept with the intake',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the intake, whose last step declares an optional signature question, behind no condition, bound to a patient_signature column, its statement written as plain text
      // WHEN: a patient reaches the last step, draws her signature and sends the intake
      // THEN: the statement and a pad of real size; the intake keeps the signature with that statement
      await expectIntakeSigned(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-042: FRM-09 · the template quotes the patient name on the thank-you page',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the intake, whose thank-you page quotes the name
      // WHEN: Nadia Benali sends it
      // THEN: Thank you, Nadia Benali
      await expectNameOnThankYou(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-043: FRM-10 · the template asks the emergency contacts as a list the patient makes as long as she needs, a name and a phone per row, each row kept as a contact linked to the intake',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the intake, whose last step declares an optional repeating group of emergency contacts written to an emergency_contacts table
      // WHEN: a patient adds two contacts and sends the intake
      // THEN: two rows, Contact 1 and Contact 2, then two contacts linked to her intake
      await expectEmergencyContactsListed(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-044: FRM-12 · the template adds a one-question-at-a-time intake at /forms/quick-intake',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, which declares the quick intake
      // WHEN: a patient opens it
      // THEN: one question on the screen
      await expectOneQuestionAtATime(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-045: FRM-14 · the template works out a pain band, Mild, Moderate or Severe, from the pain level, in a column of the intakes',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the intakes, which carry a pain band formula
      // WHEN: an intake arrives with a pain of 9
      // THEN: its band is Severe
      await expectPainBand(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-046: FRM-17 · the template thanks a returning patient with a thank-you of their own, Welcome back',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the intake, whose thank-you follows the returning answer
      // WHEN: a returning patient sends it
      // THEN: Welcome back
      await expectWelcomeBack(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-047: FRM-19 · the template keeps last winter sports clinic intake at /forms/winter-sports-2026 closed since 31 March 2026 with its closed message, and a summer sports clinic intake at /forms/summer-sports-2027 that opens on 1 May 2027 and stops at 40 places',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, which declares the winter form closed at the end of March 2026 and a summer form opening on 1 May 2027 with 40 places
      // WHEN: a patient opens each, and an answer is posted to the winter form
      // THEN: both pages say so in their own words, the winter one leading to the intake; the post is refused 403 form closed; the summer form declares its cap
      await expectWinterClinicClosed(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-048: FRM-20 · the template asks the patient for her insurance policy number on the first step of the intake and keeps it encrypted: the database files on disk never hold it in clear, and no reader, the admin included, is answered it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the intake, whose first step asks an optional Insurance policy number written to a long-text column declared writeOnly and encrypted
      // WHEN: Olga Ivanova sends the intake with her policy number, and Ines reads her intake through the records API
      // THEN: the intake marks the number as stored and never carries it; no database file in the data directory holds it in clear
      await expectPolicyNumberEncrypted(page, browser, app.url(), app.dataDir())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-049: FRM-21 · the template keeps a follow-up questionnaire at /forms/follow-up as a draft, unknown to a visitor and to a member, which the admin previews',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the template, which declares the follow-up form as a draft
      // WHEN: a visitor, Tomas, then Ines open it
      // THEN: 404 to the visitor and to Tomas; Ines previews it under the draft notice
      await expectFollowUpInDraft(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-050: FRM-22 · the template offers the intake in French, opened from its French link, /forms/patient-intake?lang=fr',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, which declares French
      // WHEN: a patient opens the intake from its French link
      // THEN: Nouveau dossier patient
      await expectFrenchIntake(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-051: FRM-23 · the template rewords the required-answer warning of its forms, the intake included, Please answer this question.',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, which rewords the engine's required-answer sentence for the whole app
      // WHEN: a patient presses Next with nothing answered
      // THEN: the clinic's own words
      await expectOwnWarning(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-052: FRM-24 · the template puts a referral form for partner doctors at /forms/gp-referral behind a shared password, read from BRIGHTWELL_GP_PASSWORD and named in its .env.example',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template booted with BRIGHTWELL_GP_PASSWORD set, where the referral form declares access.password from it
      // WHEN: the scaffold's .env.example is read, and a visitor opens the referral form, types a wrong password, then the shared one
      // THEN: the variable named; a prompt and nothing of the form, the wrong password refused, the form opened by the right one
      await expectReferralBehindPassword(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-053: FRM-25 · the template adds a staff incident report at /forms/incident-report that asks for a sign-in, and fills it with the name and email of the staff member signed in',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares the incident report behind a sign-in, prefilled from the account
      // WHEN: a visitor with no account opens it, then Tomas does
      // THEN: the visitor is sent to the sign-in page; Tomas finds his name, read from his row of the staff directory, and his email, read from his account, already in the form
      await expectReporterFromTheAccount(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-054: FRM-26 · the template lets a patient save the intake with Save and continue later and finish it from a link sent by email, nothing kept as an intake until she sends it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the intake, which declares saveAndResume
      // WHEN: a patient opens it, and a draft is saved for Ada Okafor at the visit step
      // THEN: Save and continue later; the draft accepted (201), a link to the intake mailed to Ada, no new intake
      await expectSaveForLater(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-055: FRM-27 · the template takes one intake per browser: a browser that sent the intake is told so when it opens it again, and one intake is kept',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the intake, which declares oneResponsePer browser
      // WHEN: a patient sends it, then opens it again in the same browser
      // THEN: You have already answered this form. Thank you., no step drawn, one intake kept
      await expectRepeatIntakeRefused(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-102: FRM-08 · the template prefills the visible reason question from the link, so /forms/patient-intake?reason=Physiotherapy opens with Physiotherapy picked, and the patient may change it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the intake, which declares a prefill of the reason from the query string
      // WHEN: a patient opens the link with reason=Physiotherapy and reaches the visit step
      // THEN: Physiotherapy already picked, then General check-up once she picks it
      await expectReasonFromTheLink(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-103: FRM-30 · the template puts the clinic logo above the intake title, a file of its own site, on every step',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the intake, which declares a logo from the template's public folder
      // WHEN: a patient opens it, then moves to the second step
      // THEN: the Brightwell Clinic logo, loaded from the app's own site, on both steps
      await expectClinicLogo(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-056: FRM-28 · the template drops the pain level a patient typed when the reason changes to one that does not ask it, so the intake keeps no pain',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the intake, whose pain question is asked only for physiotherapy and a sports injury
      // WHEN: a patient types a pain of 6 for physiotherapy, switches to a check-up and sends; Ines reads the intake
      // THEN: the intake holds no pain level and no pain band
      await expectHiddenPainCleared(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-057: FRM-31 · the template leaves the Built with Sovrium badge off its intake',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the intake, where the badge is turned off on it
      // WHEN: a patient opens it
      // THEN: no badge
      await expectNoBadgeOnIntake(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-096: FRM-15 · the template keeps the question Which part of your body is affected? off until a reason is picked and for a general check-up, keeps the part a physiotherapy patient names on the intake, and asks the phone in the clinic format, +44 ## #### ####, told under it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the template, where an affected_area text question on the visit step opens only for a reason other than General check-up, and the phone has a mask
      // WHEN: a patient opens the intake, reaches the visit step, picks General check-up then Physiotherapy, names Left knee and sends; Ines reads the intake
      // THEN: the phone format is said; the question off before a reason and for a check-up, on for physiotherapy; the intake holds Left knee
      await expectAffectedAreaGatedAndPhoneMasked(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-097: FRM-16 · the template offers the symptom Swelling only for a sports injury or after surgery, so a general check-up never lists it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, where the Swelling option carries a condition on the reason
      // WHEN: a patient picks a check-up, then a sports injury
      // THEN: Swelling is offered for the sports injury only
      await expectSwellingByReason(browser, app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-CLIENT-INTAKE-099: FRM-35 · the template tells, in the scaffold notes, how to turn the clinic paper consent form, a fillable PDF, into an online form with sovrium import, and that a scanned one needs an AI provider',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the PDF import note
      // WHEN: its notes are read
      // THEN: the import line for the consent form's PDF, and the AI provider a scanned one needs
      await expectConsentPdfImportExplained()
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-100: FRM-29 · the template gives the intake a look of its own through its classes, its title in capitals and its Next button a pill',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, where the intake carries classes of its own
      // WHEN: a patient opens the intake
      // THEN: its title is in capitals and its Next button is a pill
      await expectIntakeOwnLook(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-112: a new patient who opens the intake from a physiotherapy link with a referral and answers every question, two symptoms, her pain, her health, her goals, one emergency contact and a drawn signature, has every answer kept on her intake and her contact kept linked to it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the intake, which takes the reason from its link, asks the emergency contacts as a repeating group and a signature on its last step
      // WHEN: Farah Siddiqui opens /forms/patient-intake?reason=Physiotherapy&referral=GP-REF-52, answers every question of the four steps and sends, then Ines reads the intakes and the emergency contacts through the records API
      // THEN: Thank you, your intake is in; the intake holds each answer, the reason and the referral of the link, a Moderate pain band and the signed statement; one contact, Imran Siddiqui, linked to it
      await expectEveryIntakeAnswerKept(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-113: a call-back request sent from the quick intake and a visit booked from the booking form keep every answer, read back by the admin',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares the quick intake writing to quick_intake_responses and the booking form writing to appointments
      // WHEN: Joseph Adeyemi posts a call-back request with every answer, then books the first free time offered, and Ines reads both tables through the records API
      // THEN: a call-back request with his name, phone, reason and best time, not called yet; a 45-minute visit under his name and email at the time he chose
      await expectCallBackAndBookingKept(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-FRM-REGRESSION: the intake asks, checks and ends as the template declares it',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page, browser }) => {
      test.setTimeout(300_000)
      const url = app.url()

      // First: a draft is refused once the address has sent many answers in a short time
      await test.step('APP-TEMPLATE-CLIENT-INTAKE-054: save and continue later', async () => {
        await expectSaveForLater(page, browser, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-030: shared by link, kept', async () => {
        await expectIntakeSharedAndKept(page, browser, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-031: the basic elements', async () => {
        await expectBasicElements(browser, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-032: the email checked', async () => {
        await expectEmailChecked(browser, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-033: the card upload', async () => {
        await expectCardUpload(browser, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-034: the robot trap', async () => {
        await expectRobotTrap(page, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-035: the hidden referral', async () => {
        await expectReferralHidden(browser, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-036: the referral stored', async () => {
        await expectReferralStored(page, browser, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-037: four pages', async () => {
        await expectFourPages(browser, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-038: the pain scale rule', async () => {
        await expectPainScaleRule(browser, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-039: the thank-you page', async () => {
        await expectThankYouPage(page, browser, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-040: the theme', async () => {
        await expectTheme(browser, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-041: signed', async () => {
        await expectIntakeSigned(page, browser, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-042: the name on the thank-you', async () => {
        await expectNameOnThankYou(page, browser, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-043: the emergency contacts', async () => {
        await expectEmergencyContactsListed(page, browser, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-044: one question at a time', async () => {
        await expectOneQuestionAtATime(browser, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-045: the pain band', async () => {
        await expectPainBand(page, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-046: welcome back', async () => {
        await expectWelcomeBack(page, browser, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-047: closed and opening forms', async () => {
        await expectWinterClinicClosed(browser, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-048: the encrypted policy number', async () => {
        await expectPolicyNumberEncrypted(page, browser, url, app.dataDir())
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-049: the draft follow-up', async () => {
        await expectFollowUpInDraft(page, browser, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-050: in French', async () => {
        await expectFrenchIntake(browser, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-051: the clinic warning', async () => {
        await expectOwnWarning(browser, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-096: the affected area gated', async () => {
        await expectAffectedAreaGatedAndPhoneMasked(page, browser, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-097: Swelling by reason', async () => {
        await expectSwellingByReason(browser, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-112: every answer kept', async () => {
        await expectEveryIntakeAnswerKept(page, browser, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-113: the call-back and the booking kept', async () => {
        await expectCallBackAndBookingKept(page, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-055: one intake per browser', async () => {
        await expectRepeatIntakeRefused(page, browser, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-057: no badge', async () => {
        await expectNoBadgeOnIntake(browser, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-100: a look of its own', async () => {
        await expectIntakeOwnLook(browser, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-102: the reason from the link', async () => {
        await expectReasonFromTheLink(browser, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-103: the clinic logo', async () => {
        await expectClinicLogo(browser, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-052: the referral behind a password', async () => {
        await expectReferralBehindPassword(browser, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-056: the hidden pain dropped', async () => {
        await expectHiddenPainCleared(page, browser, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-053: the reporter from the account', async () => {
        await expectReporterFromTheAccount(page, url)
      })
      // Not replayed here, `test.fixme` above: APP-TEMPLATE-CLIENT-INTAKE-099
    }
  )
})
