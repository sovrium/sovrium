/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { AiTestHelper } from '@/specs/fixtures/ai'
import { MailpitHelper } from '@/specs/fixtures/email'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  APPLICATION,
  ELISE,
  OFFER,
  REFERENCE,
  activeStep,
  apiAs,
  applicationFields,
  candidateToken,
  choiceTrigger,
  createRecord,
  linkedId,
  listRecords,
  nextTo,
  openApplicationForm,
  pickAvailability,
  pickChoice,
  pressSend,
  recordBy,
  removeApplication,
  removeQuizAnswers,
  removeOfferAnswers,
  sendApplication,
  sendOfferDecline,
  setStage,
  signIn,
  takeBaristaQuiz,
  useSeededTemplate,
  withSeededTemplate,
} from './harbor'
import type { Browser, Page } from '@playwright/test'

/**
 * E2E Tests for the hiring template: questions, steps and rules (area FRM)
 *
 * Source: docs/user-stories/template-apps/hiring/stories.md (US-TEMPLATE-HIRING-004)
 * Rows: docs/user-stories/template-apps/hiring/stories.md, FRM-01 to FRM-63
 *
 * A criterion asserts what the template's three forms do; one marked `test.fixme` asserts what
 * they do not do yet, and the regression replays the others. Every stranger answers in a fresh
 * browser context: no session, no draft.
 */

const WCAG_AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']
const mailpit = new MailpitHelper()
const ai = new AiTestHelper()

/** A WAV file of a quarter second of silence: a voice note, as the browser would upload one. */
const silentWav = (): Buffer => {
  const samples = 2000
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + samples * 2, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(8000, 24)
  header.writeUInt32LE(16_000, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(samples * 2, 40)
  return Buffer.concat([header, Buffer.alloc(samples * 2)])
}

/** A fresh, signed-out browser for a stranger, closed once `run` is done. */
async function asStranger(browser: Browser, run: (page: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext()
  try {
    await run(await context.newPage())
  } finally {
    await context.close()
  }
}

/** Answer the application's first step (and the second when `to` is past it). */
async function reachApplicationStep(
  page: Page,
  url: string,
  to: 'role' | 'experience',
  query = ''
): Promise<void> {
  await openApplicationForm(page, url, query)
  const step = activeStep(page)
  await expect(page.locator('[data-step="you"][data-step-active="true"]')).toBeVisible()
  await step.locator('[name="full_name"]').fill('Ines Marques')
  await step.locator('[name="email"]').fill('ines.marques@mailbox.example')
  await step.locator('input[type="file"][name="cv"]').setInputFiles({
    name: 'cv.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\n% curriculum vitae\n%%EOF\n'),
  })
  await nextTo(page, 'role')
  if (to === 'role') return
  if ((await choiceTrigger(page, 'role').innerText()).trim() === '') {
    await pickChoice(page, 'role', 'Barista')
  }
  await pickAvailability(page, ['Weekends'])
  await nextTo(page, 'experience')
}

/** The id of a seeded candidate, read as the admin. */
async function candidateId(url: string, name: string): Promise<string> {
  const elise = await apiAs(url, ELISE)
  try {
    return String((await recordBy(elise, url, 'candidates', ['full_name', name])).id)
  } finally {
    await elise.dispose()
  }
}

/** The email the server wrote to its log for `to`, or '' while none was written. */
const loggedEmailTo = (output: string, to: string): string => {
  const at = output.lastIndexOf(`To: ${to}`)
  return at < 0 ? '' : output.slice(at, at + 1500)
}

// ── The criteria at level a ───────────────────────────────────────────────────

/** APP-TEMPLATE-HIRING-020 — FRM-01 */
async function expectFormsSharedAndKept(page: Page, browser: Browser, url: string) {
  // Each form answers at its own address, to someone with no account
  await asStranger(browser, async (stranger) => {
    for (const [path, title] of [
      [APPLICATION, 'Apply to Harbor & Co'],
      [REFERENCE, 'A reference for Harbor & Co'],
      [OFFER, 'Your offer from Harbor & Co'],
    ] as const) {
      const response = await stranger.goto(`${url}${path}`)
      expect(response?.status(), path).toBe(200)
      await expect(stranger.getByRole('heading', { level: 1, name: title })).toBeVisible()
    }
  })
  // And every application sent is kept
  expect(await listRecords(page.request, url, 'application_responses')).toHaveLength(8)
}

/** APP-TEMPLATE-HIRING-021 — FRM-02 */
async function expectTextQuestions(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await openApplicationForm(page, url)
    const step = activeStep(page)
    // A name, an email entered as an email, a phone number
    await expect(step.getByLabel(/What is your full name/)).toBeVisible()
    await expect(step.locator('input[name="email"]')).toHaveAttribute('type', 'email')
    await expect(step.locator('input[name="phone"]')).toHaveAttribute('autocomplete', 'tel')
    // And a free-text answer, a few lines long, on the experience step
    await reachApplicationStep(page, url, 'experience', '?role=Barista')
    await expect(activeStep(page).locator('textarea[name="why_us"]')).toBeVisible()
  })
}

/** APP-TEMPLATE-HIRING-022 — FRM-03 */
async function expectChoiceQuestions(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await reachApplicationStep(page, url, 'role')
    // The role is one choice among four
    await choiceTrigger(page, 'role').click()
    for (const role of ['Barista', 'Kitchen porter', 'Shift lead', 'Weekend server']) {
      await expect(page.getByRole('option', { name: role, exact: true })).toBeVisible()
    }
    await page.getByRole('option', { name: 'Barista', exact: true }).click()
    // The times are several choices
    await pickAvailability(page, ['Weekday mornings', 'Weekends'])
    await expect(activeStep(page).locator('input[type="hidden"][name="availability"]')).toHaveCount(
      2
    )
    // The café experience is a checkbox
    await nextTo(page, 'experience')
    await expect(
      activeStep(page).getByRole('checkbox', { name: /worked in a café or a restaurant/ })
    ).toBeVisible()
  })
}

/** APP-TEMPLATE-HIRING-023 — FRM-06 */
async function expectStartDatePicker(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await page.goto(`${url}${OFFER}`)
    await pickChoice(page, 'decision', 'Accept')
    // The start date is a date, picked on a calendar
    await expect(activeStep(page).getByLabel('When can you start?')).toBeVisible()
    await activeStep(page).getByRole('button', { name: 'Pick a date' }).click()
    await expect(page.getByRole('grid').first()).toBeVisible()
  })
}

/** APP-TEMPLATE-HIRING-024 — FRM-11 */
async function expectCvUpload(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await openApplicationForm(page, url)
    const cv = activeStep(page).locator('input[type="file"][name="cv"]')
    // A PDF, a Word file or a photo, up to 10 MB, and the applicant is told so
    await expect(cv).toHaveAttribute('accept', /application\/pdf/)
    await expect(cv).toHaveAttribute('accept', /wordprocessingml/)
    await expect(cv).toHaveAttribute('accept', /image\/jpeg/)
    await expect(cv).toHaveAttribute('data-max-file-size', '10485760')
    await expect(activeStep(page)).toContainText('A PDF, a Word file or a photo, up to 10 MB.')
  })
}

/** APP-TEMPLATE-HIRING-025 — FRM-14 */
async function expectCityQuestion(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await openApplicationForm(page, url)
    // Where the applicant lives is a question of its own, an address in its parts, and optional
    const home = activeStep(page).getByRole('group', { name: 'Where do you live?' })
    await expect(home).toBeVisible()
    await expect(home.getByLabel('City', { exact: true })).toBeVisible()
    await expect(home.locator('input[required]')).toHaveCount(0)
  })
}

/** APP-TEMPLATE-HIRING-026 — FRM-21 */
async function expectCandidateRidesHidden(browser: Browser, url: string) {
  const forms = [
    [REFERENCE, 'Grace Mensah', 'reference'],
    [OFFER, 'Tomás Ferreira', 'offer-acceptance'],
  ] as const
  const links = await Promise.all(
    forms.map(async ([path, name, form]) => ({
      path,
      key: await candidateToken(url, name, form),
      id: await candidateId(url, name),
    }))
  )
  await asStranger(browser, async (page) => {
    for (const { path, key, id } of links) {
      // The candidate's key in the link rides as a hidden field, and the candidate is never asked
      await page.goto(`${url}${path}?token=${key}`)
      await expect(activeStep(page).locator('input[type="hidden"][name="link_token"]')).toHaveValue(
        key
      )
      // Even a link with her id typed in beside the key puts no candidate in the form, hidden or not
      await page.goto(`${url}${path}?token=${key}&candidate=${id}`)
      await expect(activeStep(page).locator('input[type="hidden"][name="link_token"]')).toHaveValue(
        key
      )
      await expect(page.locator('input[name="candidate"], select[name="candidate"]')).toHaveCount(0)
    }
  })
}

/** APP-TEMPLATE-HIRING-027 — FRM-22 */
async function expectRoleFromTheLink(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await reachApplicationStep(page, url, 'role', '?role=Weekend%20server')
    // The role arrives already chosen
    await expect(choiceTrigger(page, 'role')).toContainText('Weekend server')
  })
}

/** APP-TEMPLATE-HIRING-028 — FRM-25 */
async function expectOfferQuestionsByAnswer(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await page.goto(`${url}${OFFER}`)
    const step = activeStep(page)
    const start = step.getByText('When can you start?')
    const size = step.getByText('Which uniform size do you take?')
    const reason = step.getByText('Could you tell us why? (optional)')
    // Nothing is asked before the decision
    await expect(start).toBeHidden()
    await expect(reason).toBeHidden()
    // Accepting asks the start date and the uniform size
    await pickChoice(page, 'decision', 'Accept')
    await expect(start).toBeVisible()
    await expect(size).toBeVisible()
    await expect(reason).toBeHidden()
    // Declining asks a reason instead
    await pickChoice(page, 'decision', 'Decline')
    await expect(reason).toBeVisible()
    await expect(start).toBeHidden()
  })
}

/** APP-TEMPLATE-HIRING-029 — FRM-27 */
async function expectRequiredAnswersChecked(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await openApplicationForm(page, url)
    // Next with nothing answered stays on the step and names each missing answer
    await activeStep(page).getByRole('button', { name: 'Next', exact: true }).click()
    await expect(activeStep(page).getByText('This field is required')).toHaveCount(3)
    await expect(page.locator('[data-step="you"][data-step-active="true"]')).toBeVisible()
  })
}

/** APP-TEMPLATE-HIRING-030 — FRM-28 */
async function expectFourSteps(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await openApplicationForm(page, url)
    await expect(page.getByText('Step 1 of 4')).toBeVisible()
    await reachApplicationStep(page, url, 'role')
    // The second of four, with a way back
    await expect(page.getByText('Step 2 of 4')).toBeVisible()
    await activeStep(page).getByRole('button', { name: 'Previous' }).click()
    await expect(page.locator('[data-step="you"][data-step-active="true"]')).toBeVisible()
  })
}

/** APP-TEMPLATE-HIRING-031 — FRM-32 */
async function expectThankYouPage(page: Page, browser: Browser, url: string) {
  try {
    await asStranger(browser, async (stranger) => {
      await sendOfferDecline(stranger, url, 'Lucía Romero')
      // The form ends on its own Thank you page
      await expect(stranger.getByRole('heading', { name: 'Thank you' })).toBeVisible()
      await expect(
        stranger.getByText('The hiring team will be in touch about the next step')
      ).toBeVisible()
    })
  } finally {
    await removeOfferAnswers(page.request, url, 'Lucía Romero')
  }
}

/** APP-TEMPLATE-HIRING-032 — FRM-33 */
async function expectHeadingsAndHelp(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await openApplicationForm(page, url)
    // A heading on each step, a line of help under a question
    await expect(activeStep(page).getByRole('heading', { name: 'About you' })).toBeVisible()
    await expect(activeStep(page)).toContainText('A PDF, a Word file or a photo, up to 10 MB.')
    await reachApplicationStep(page, url, 'role')
    await expect(activeStep(page).getByRole('heading', { name: 'The role' })).toBeVisible()
    await expect(activeStep(page)).toContainText('Pick every time that suits you.')
  })
}

/** APP-TEMPLATE-HIRING-033 — FRM-36 */
async function expectTheme(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await openApplicationForm(page, url)
    // The template's type, Geist
    expect(await page.evaluate(() => getComputedStyle(document.body).fontFamily)).toContain('Geist')
    // And its colours: the Next button wears the theme's primary colour
    const primary = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--primary').trim()
    )
    expect(primary).not.toBe('')
    const next = activeStep(page).getByRole('button', { name: 'Next', exact: true })
    expect(await next.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(primary)
  })
}

/** APP-TEMPLATE-HIRING-034 — FRM-43 */
async function expectRobotTrap(page: Page, url: string) {
  const before = (await listRecords(page.request, url, 'offer_acceptance_responses')).length
  // An answer that fills the hidden trap is refused
  const refused = await fetch(`${url}/api/forms/offer-acceptance/submissions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      decision: 'Decline',
      signed_name: 'Spam Bot',
      _hp: 'http://spam.example',
    }),
  })
  expect(refused.status).toBe(400)
  // And kept nowhere
  expect(await listRecords(page.request, url, 'offer_acceptance_responses')).toHaveLength(before)
}

/** APP-TEMPLATE-HIRING-035 — FRM-58 */
async function expectAccessibleApplication(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await openApplicationForm(page, url)
    await expect(activeStep(page)).toBeVisible()
    const results = await new AxeBuilder({ page }).withTags(WCAG_AA_TAGS).analyze()
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([])
  })
}

// ── The criteria at level b ───────────────────────────────────────────────────

/** APP-TEMPLATE-HIRING-036 — FRM-07 */
async function expectReliabilityStars(browser: Browser, url: string) {
  const grace = await candidateId(url, 'Grace Mensah')
  await asStranger(browser, async (page) => {
    await page.goto(`${url}${REFERENCE}?candidate=${grace}`)
    await activeStep(page).locator('[name="referee_name"]').fill('Olivier Roux')
    await activeStep(page).locator('[name="referee_email"]').fill('olivier.roux@plagebleue.example')
    await pickChoice(page, 'relationship', 'Manager')
    await nextTo(page, 'candidate')
    // Five stars for how reliable the candidate was
    const stars = activeStep(page).getByRole('radiogroup', { name: /How reliable/ })
    await expect(stars.getByRole('radio')).toHaveCount(5)
    await expect(stars.getByRole('radio', { name: '5 of 5' })).toBeVisible()
  })
}

/** APP-TEMPLATE-HIRING-037 — FRM-08 */
async function expectRecommendScale(browser: Browser, url: string) {
  const grace = await candidateId(url, 'Grace Mensah')
  await asStranger(browser, async (page) => {
    await page.goto(`${url}${REFERENCE}?candidate=${grace}`)
    await activeStep(page).locator('[name="referee_name"]').fill('Olivier Roux')
    await activeStep(page).locator('[name="referee_email"]').fill('olivier.roux@plagebleue.example')
    await pickChoice(page, 'relationship', 'Manager')
    await nextTo(page, 'candidate')
    // A scale from 0 to 10, its two ends named: one radio group, named by its label
    const scale = activeStep(page).getByRole('radiogroup', { name: /recommend them/ })
    await expect(scale.getByRole('radio')).toHaveCount(11)
    await expect(activeStep(page)).toContainText('Not at all likely')
    await expect(activeStep(page)).toContainText('Extremely likely')
  })
}

/** APP-TEMPLATE-HIRING-038 — FRM-12 */
async function expectDrawnSignature(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await page.goto(`${url}${OFFER}`)
    await pickChoice(page, 'decision', 'Decline')
    await nextTo(page, 'confirm')
    // The candidate signs in a signing well rather than typing a name
    await expect(activeStep(page).locator('canvas')).toBeVisible()
    await expect(activeStep(page)).toContainText('I accept the terms of this offer')
  })
}

/** APP-TEMPLATE-HIRING-039 — FRM-15 */
async function expectHourlyRate(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await reachApplicationStep(page, url, 'role', '?role=Barista')
    // An amount in euros
    const rate = activeStep(page).getByLabel(/What hourly rate do you hope for/)
    await expect(rate).toBeVisible()
    await expect(activeStep(page)).toContainText('€')
  })
}

/** APP-TEMPLATE-HIRING-040 — FRM-16 */
async function expectFormattedCoverLetter(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await reachApplicationStep(page, url, 'experience', '?role=Barista')
    // A cover letter in formatted text, with bold and lists
    const letter = activeStep(page).locator('[contenteditable="true"]')
    await expect(letter).toBeVisible()
    await expect(activeStep(page).getByRole('button', { name: 'Bold' })).toBeVisible()
    await expect(activeStep(page).getByRole('button', { name: /list/i }).first()).toBeVisible()
  })
}

/** APP-TEMPLATE-HIRING-041 — FRM-17 */
async function expectVoiceNote(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await reachApplicationStep(page, url, 'experience', '?role=Barista')
    // A voice note, recorded in the browser or picked as an audio file
    const voice = activeStep(page).locator('input[type="file"][name="voice_note"]')
    await expect(voice).toHaveAttribute('accept', /audio\//)
    await expect(activeStep(page).getByRole('button', { name: 'Record audio' })).toBeVisible()
  })
}

/** APP-TEMPLATE-HIRING-041 — FRM-17, the transcript the workflow writes */
async function expectVoiceNoteTranscribed(page: Page, browser: Browser, url: string) {
  const email = 'joana.esteves@mailbox.example'
  await ai.seedTranscription('I made coffee for four years at a beach bar in Faro.')
  try {
    await asStranger(browser, async (stranger) => {
      await openApplicationForm(stranger, url, '?role=Barista')
      const step = activeStep(stranger)
      await step.locator('[name="full_name"]').fill('Joana Esteves')
      await step.locator('[name="email"]').fill(email)
      await step.locator('input[type="file"][name="cv"]').setInputFiles({
        name: 'cv.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4\n% curriculum vitae\n%%EOF\n'),
      })
      await nextTo(stranger, 'role')
      await pickAvailability(stranger, ['Weekends'])
      await nextTo(stranger, 'experience')
      await activeStep(stranger)
        .locator('input[type="file"][name="voice_note"]')
        .setInputFiles({ name: 'voice-note.wav', mimeType: 'audio/wav', buffer: silentWav() })
      await nextTo(stranger, 'reference')
      await activeStep(stranger).locator('[name="referee_name"]').fill('Rui Costa')
      await activeStep(stranger).locator('[name="referee_email"]').fill('rui.costa@praia.example')
      await pressSend(stranger, 'Send my application')
      await expect(stranger.getByRole('heading', { name: 'Thank you' })).toBeVisible()
    })
    // The workflow transcribes the voice note into the application
    await expect
      .poll(
        async () =>
          String(
            (await listRecords(page.request, url, 'application_responses')).find(
              (r) => r.fields['email'] === email
            )?.fields['voice_transcript'] ?? ''
          ),
        { timeout: 30_000 }
      )
      .toContain('a beach bar in Faro')
  } finally {
    await removeApplication(page.request, url, email)
  }
}

/** APP-TEMPLATE-HIRING-042 — FRM-20 */
async function expectCandidatePicked(page: Page, url: string) {
  // A signed-in member of the team refers someone, and may say she is already in the pipeline
  await page.goto(`${url}/forms/staff-referral`)
  const picker = page.locator('form [role="combobox"][data-name="candidate"]')
  await expect(picker).toBeVisible()
  await picker.click()
  // The choices are the candidates she may read, by name
  await expect(page.getByRole('option', { name: 'Grace Mensah' })).toBeVisible()
  await expect(page.getByRole('option', { name: 'Noor Haddad' })).toBeVisible()
}

/** APP-TEMPLATE-HIRING-043 — FRM-23 */
async function expectAvailabilityScored(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await reachApplicationStep(page, url, 'role', '?role=Barista')
    // One point for each time slot the applicant can work, worked out as she answers
    const points = activeStep(page).locator('input[name="availability_points"]')
    await pickAvailability(page, ['Weekends'])
    await expect(points).toHaveValue('1')
    await pickAvailability(page, ['Weekday mornings', 'Weekday evenings'])
    await expect(points).toHaveValue('3')
    // And she cannot type her own
    await expect(points).toHaveAttribute('readonly', /.*/)
  })
}

/** APP-TEMPLATE-HIRING-044 — FRM-24 */
async function expectKitchenPorterSkipsExperience(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await reachApplicationStep(page, url, 'role', '?role=Kitchen%20porter')
    await pickAvailability(page, ['Weekends'])
    // A kitchen porter goes from the role straight to the reference
    await activeStep(page).getByRole('button', { name: 'Next', exact: true }).click()
    await expect(page.locator('[data-step="reference"][data-step-active="true"]')).toBeVisible()
  })
}

/** APP-TEMPLATE-HIRING-045 — FRM-26 */
async function expectNameOnThankYou(page: Page, browser: Browser, url: string) {
  try {
    await asStranger(browser, async (stranger) => {
      await sendOfferDecline(stranger, url, 'Lucía Romero')
      // The Thank you page quotes the name the candidate signed with
      await expect(stranger.getByText('Thank you, Lucía Romero')).toBeVisible()
    })
  } finally {
    await removeOfferAnswers(page.request, url, 'Lucía Romero')
  }
}

/** APP-TEMPLATE-HIRING-046 — FRM-31 */
async function expectStaffReferralGated(page: Page, url: string) {
  // A visitor with no account is sent to sign in
  const anonymous = await fetch(`${url}/forms/staff-referral`, { redirect: 'manual' })
  expect(anonymous.status).toBeGreaterThanOrEqual(300)
  expect(anonymous.status).toBeLessThan(400)
  expect(anonymous.headers.get('location') ?? '').toContain('/sign-in')
  // A member of the team signed in opens it
  await page.goto(`${url}/forms/staff-referral`)
  await expect(
    page.getByRole('heading', { level: 1, name: 'Refer someone you know' })
  ).toBeVisible()
}

/** APP-TEMPLATE-HIRING-047 — FRM-34 */
async function expectWelcomeVideo(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await openApplicationForm(page, url)
    // A short video of the cafés, on the first step
    await expect(activeStep(page).locator('video')).toHaveCount(1)
  })
}

/** APP-TEMPLATE-HIRING-048 — FRM-37 */
async function expectLogoOnForms(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    for (const path of [APPLICATION, REFERENCE, OFFER]) {
      await page.goto(`${url}${path}`)
      // The Harbor & Co logo above the form
      await expect(page.getByRole('img', { name: 'Harbor & Co' }).first(), path).toBeVisible()
    }
  })
}

/** APP-TEMPLATE-HIRING-049 — FRM-39 */
async function expectNoBadgeOnForms(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    for (const path of [APPLICATION, REFERENCE, OFFER]) {
      await page.goto(`${url}${path}`)
      // No Built with Sovrium badge on a public form
      await expect(page.locator('[data-sovrium-badge]'), path).toHaveCount(0)
    }
  })
}

/** APP-TEMPLATE-HIRING-050 — FRM-40 */
async function expectFrenchApplication(browser: Browser, url: string) {
  const context = await browser.newContext({ locale: 'fr-FR' })
  try {
    const page = await context.newPage()
    // A hosted form takes its language from the link, as a shared French link carries it
    await page.goto(`${url}${APPLICATION}?lang=fr`)
    // The application, in French
    await expect(
      page.getByRole('heading', { level: 1, name: 'Postuler chez Harbor & Co' })
    ).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('lang', /^fr/)
  } finally {
    await context.close()
  }
}

/** APP-TEMPLATE-HIRING-051 — FRM-41 */
async function expectLastSummerClosed(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    // Last summer's application still answers, with its closed message
    const response = await page.goto(`${url}/forms/summer-2026`)
    expect(response?.status()).toBe(200)
    await expect(page.getByText('Our summer team is complete')).toBeVisible()
  })
  // And refuses an answer
  const refused = await fetch(`${url}/api/forms/summer-2026/submissions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ full_name: 'Late Applicant' }),
  })
  expect(refused.status).toBe(403)
}

/** APP-TEMPLATE-HIRING-052 — FRM-42 */
async function expectRepeatApplicationRefused(page: Page, url: string) {
  const email = 'noor.haddad@mailbox.example'
  const seeded = (await listRecords(page.request, url, 'application_responses')).filter(
    (r) => r.fields['email'] === email
  )
  const response = await page.request.post(`${url}/api/tables/application_responses/records`, {
    data: { fields: applicationFields(email, { full_name: 'Noor Haddad' }) },
  })
  try {
    // A second application from an address that already applied is refused
    expect(response.status()).toBeGreaterThanOrEqual(400)
    expect(response.status()).toBeLessThan(500)
  } finally {
    // Put the seed back: only the copy, and the candidate made of it, go
    const copies = (await listRecords(page.request, url, 'application_responses')).filter(
      (row) => row.fields['email'] === email && !seeded.some((s) => s.id === row.id)
    )
    const made = (await listRecords(page.request, url, 'candidates')).filter((c) =>
      copies.some((row) => linkedId(c.fields['application']) === String(row.id))
    )
    for (const c of made) {
      await page.request.delete(`${url}/api/tables/candidates/records/${c.id}`)
    }
    for (const row of copies) {
      await page.request.delete(`${url}/api/tables/application_responses/records/${row.id}`)
    }
  }
}

/** APP-TEMPLATE-HIRING-053 — FRM-44 */
async function expectSaveForLater(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await openApplicationForm(page, url)
    // The applicant may stop and finish later from an emailed link
    await expect(
      page.locator('form').getByRole('button', { name: 'Save and finish later' })
    ).toBeVisible()
  })
}

/** APP-TEMPLATE-HIRING-054 — FRM-45 */
async function expectOfferAnswerChanged(page: Page, browser: Browser, url: string) {
  try {
    await asStranger(browser, async (stranger) => {
      await sendOfferDecline(stranger, url, 'Lucía Romero')
      await expect(stranger.getByRole('heading', { name: 'Thank you' })).toBeVisible()
      // A link on the Thank you page reopens the answer to change it
      await stranger.getByRole('link', { name: 'Change my answer' }).click()
      await expect(stranger).toHaveURL(/\/forms\/offer-acceptance\/edit\//)
    })
  } finally {
    await removeOfferAnswers(page.request, url, 'Lucía Romero')
  }
}

/** APP-TEMPLATE-HIRING-055 — FRM-46 */
async function expectTeamTold(page: Page, browser: Browser, url: string, output: () => string) {
  const applicant = { name: 'Clara Santos', email: 'clara.santos@mailbox.example' }
  try {
    await asStranger(browser, (stranger) => sendApplication(stranger, url, applicant))
    // The hiring team is emailed, the subject naming the applicant and the role
    await expect
      .poll(() => loggedEmailTo(output(), 'hiring@harborandco.example'), { timeout: 30_000 })
      .toContain('Clara Santos')
    expect(loggedEmailTo(output(), 'hiring@harborandco.example')).toContain('Barista')
  } finally {
    await removeApplication(page.request, url, applicant.email)
  }
}

/** APP-TEMPLATE-HIRING-056 — FRM-47 */
async function expectApplicantTold(
  page: Page,
  browser: Browser,
  url: string,
  output: () => string
) {
  const applicant = { name: 'Rafael Nunes', email: 'rafael.nunes@mailbox.example' }
  try {
    await asStranger(browser, (stranger) => sendApplication(stranger, url, applicant))
    // The applicant is told the application arrived
    await expect
      .poll(() => loggedEmailTo(output(), applicant.email), { timeout: 30_000 })
      .toContain('Subject: Your application to Harbor & Co')
  } finally {
    await removeApplication(page.request, url, applicant.email)
  }
}

/** APP-TEMPLATE-HIRING-057 — FRM-48 */
async function expectSenderIsTheTeam(url: string) {
  const elise = await apiAs(url, ELISE)
  const lena = await recordBy(elise, url, 'candidates', ['full_name', 'Lena Vogt'])
  const movedAt = Date.now() - 1000
  try {
    await setStage(elise, url, lena.id, 'Reference check')
    // The reference request leaves from the team's own address, whatever SMTP_FROM says.
    // It goes to Lena's seeded referee, an address outside this test's Mailpit namespace,
    // so it is matched by its recipient, its subject and its time instead
    const email = await mailpit.waitForAnyEmail(
      (e) =>
        e.Subject === 'A reference for Lena Vogt' &&
        e.To.some((to) => to.Address === 'sami.rahal@lecomptoir.example') &&
        Date.parse(e.Created) >= movedAt,
      { timeout: 30_000 }
    )
    expect(email.From.Address).toBe('hiring@harborandco.example')
    expect(email.From.Name).toBe('Harbor & Co hiring')
  } finally {
    await setStage(elise, url, lena.id, 'Screening')
    await elise.dispose()
  }
}

/** APP-TEMPLATE-HIRING-058 — FRM-54 */
async function expectReferenceUpdatedFromItsLink(page: Page, url: string) {
  const grace = await candidateId(url, 'Grace Mensah')
  // What the form posts from Grace's mailed link: her key, never her id
  const answers = {
    link_token: await candidateToken(url, 'Grace Mensah', 'reference'),
    referee_name: 'Olivier Roux',
    referee_email: 'olivier.roux@plagebleu.example',
    relationship: 'Manager',
    reliability: 5,
    would_rehire: 'Yes',
  }
  const before = (await listRecords(page.request, url, 'reference_responses')).length
  try {
    // A referee sends a reference, with a typo in her address
    const sent = await fetch(`${url}/api/forms/reference/submissions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(answers),
    })
    expect(sent.ok).toBe(true)
    const editUrl = String(((await sent.json()) as { editUrl?: string }).editUrl ?? '')
    expect(editUrl).toContain('/forms/reference/edit/')
    // She corrects it from the private link the form gave her
    const token = editUrl.split('/edit/')[1] ?? ''
    const edited = await fetch(`${url}/api/forms/reference/submissions/edit/${token}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...answers, referee_email: 'olivier.roux@plagebleue.example' }),
    })
    expect(edited.ok).toBe(true)
    // The reference already stored is updated, not a second one added
    const references = await listRecords(page.request, url, 'reference_responses')
    expect(references).toHaveLength(before + 1)
    const olivier = references.filter((r) => r.fields['referee_name'] === 'Olivier Roux')
    expect(olivier.map((r) => r.fields['referee_email'])).toEqual([
      'olivier.roux@plagebleue.example',
    ])
    // And the reference, found by its key, is linked to Grace
    await expect
      .poll(
        async () =>
          (await listRecords(page.request, url, 'reference_responses'))
            .filter((r) => r.fields['referee_name'] === 'Olivier Roux')
            .map((r) => linkedId(r.fields['candidate'])),
        { timeout: 20_000 }
      )
      .toEqual([grace])
  } finally {
    for (const reference of await listRecords(page.request, url, 'reference_responses')) {
      if (reference.fields['referee_name'] === 'Olivier Roux') {
        await page.request.delete(`${url}/api/tables/reference_responses/records/${reference.id}`)
      }
    }
  }
}

/** APP-TEMPLATE-HIRING-059 — FRM-55 */
async function expectReferralFilledFromTeamRecord(page: Page, url: string) {
  // Elise, signed in, opens the staff referral: her café comes from her own row of the team table
  await page.goto(`${url}/forms/staff-referral`)
  await expect(page.locator('form input[name="referrer_cafe"]')).toHaveValue('Lighthouse')
}

/** APP-TEMPLATE-HIRING-060 — FRM-56 */
async function expectSocialSecurityNumberEncrypted(
  page: Page,
  browser: Browser,
  url: string,
  dataDir: string
) {
  // The offer form asks it once the candidate accepts
  await asStranger(browser, async (stranger) => {
    await stranger.goto(`${url}${OFFER}`)
    await pickChoice(stranger, 'decision', 'Accept')
    await expect(activeStep(stranger).getByLabel(/Your social security number/)).toBeVisible()
  })
  const number = '2 94 03 75 120 005 22'
  // A candidate who accepts gives her social security number for her contract
  const answer = await createRecord(page.request, url, 'offer_acceptance_responses', {
    decision: 'Accept',
    start_date: '2026-12-01',
    uniform_size: 'M',
    signed_name: 'Marta Lopes',
    social_security_number: number,
  })
  try {
    // Nobody reads it back through the app, the admin included
    const stored = (await listRecords(page.request, url, 'offer_acceptance_responses')).find(
      (r) => r.id === answer.id
    )
    expect(JSON.stringify(stored?.fields ?? {})).not.toContain(number)
    // And the database files hold it only encrypted, never in clear
    const files = (await readdir(dataDir)).filter((name) => name.startsWith('database.db'))
    const all = Buffer.concat(await Promise.all(files.map((name) => readFile(join(dataDir, name)))))
    expect(all.includes(Buffer.from(number))).toBe(false)
    expect(all.includes(Buffer.from('sovenc:v1:'))).toBe(true)
  } finally {
    await page.request.delete(`${url}/api/tables/offer_acceptance_responses/records/${answer.id}`)
  }
}

/** APP-TEMPLATE-HIRING-061 — FRM-57 */
async function expectBaristaQuiz(page: Page, browser: Browser, url: string) {
  try {
    await asStranger(browser, async (stranger) => {
      // The quiz ends on a button that promises the score
      await takeBaristaQuiz(stranger, url, 'Quiz Taker', 'See my score')
      // The taker reads her own score on the screen the quiz ends on, never its placeholders
      await expect(stranger.getByText('You scored 2 out of 3')).toBeVisible()
      await expect(stranger.locator('body')).not.toContainText('{{')
    })
    // The server graded the answers and keeps the score beside the three answers
    const answer = (await listRecords(page.request, url, 'barista_quiz_responses')).find(
      (r) => r.fields['full_name'] === 'Quiz Taker'
    )
    expect(Number(answer?.fields['score'])).toBe(2)
    expect(answer?.fields['espresso_shots']).toBe('double')
    expect(answer?.fields['milk_for_flat_white']).toBe('whole')
    expect(answer?.fields['grind_for_filter']).toBe('fine')
  } finally {
    await removeQuizAnswers(page, url, 'Quiz Taker')
  }
}

/** APP-TEMPLATE-HIRING-062 — FRM-63 */
async function expectQuizMovesOn(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await page.goto(`${url}/forms/barista-quiz`)
    const start = page.getByRole('button', { name: 'Start', exact: true })
    if (await start.isVisible()) await start.click()
    // The quiz asks one question at a time; the full name first, sent on with OK
    await page.locator('[data-question-active="true"] [name="full_name"]').fill('Quiz Taker')
    await page.locator('[data-question-active="true"] [data-question-ok="true"]').click()
    const shots = page.locator('[data-question-active="true"]')
    await expect(shots.getByRole('radio', { name: 'A double shot', exact: true })).toBeVisible()
    // Picking an answer moves to the next question with nothing more to press
    await shots.getByRole('radio', { name: 'A double shot', exact: true }).check()
    await expect(
      page.locator('[data-question-active="true"]').getByRole('radio', { name: 'Whole milk' })
    ).toBeVisible({ timeout: 5000 })
  })
}

/** The HTML one step of a form serves, as the form loads it. */
async function stepHtml(url: string, form: string, step: string): Promise<string> {
  const response = await fetch(`${url}/api/forms/${form}/steps/${step}`)
  return response.ok ? response.text() : ''
}

/** The four roles of the application, as the table lists them. */
const ROLES = ['Barista', 'Kitchen porter', 'Shift lead', 'Weekend server']

/** APP-TEMPLATE-HIRING-100 — FRM-05 */
async function expectRolesShuffled(url: string) {
  const orders = new Set<string>()
  for (let visit = 0; visit < 10; visit++) {
    const html = await stepHtml(url, 'application', 'role')
    const order = ROLES.filter((role) => html.includes(role)).toSorted(
      (a, b) => html.indexOf(a) - html.indexOf(b)
    )
    // Every visit offers the four roles once
    expect([...order].toSorted()).toEqual([...ROLES].toSorted())
    orders.add(order.join(','))
  }
  // And the order changes from one visit to the next
  expect(orders.size).toBeGreaterThan(1)
}

/** APP-TEMPLATE-HIRING-101 — FRM-09 */
async function expectReferenceGrid(browser: Browser, url: string) {
  const html = await stepHtml(url, 'reference', 'candidate')
  await asStranger(browser, async (page) => {
    await page.setContent(html)
    // One row per quality, each rated Poor, Fair, Good or Excellent
    for (const row of ['Punctuality', 'Teamwork', 'Care for guests']) {
      const answers = page.getByRole('radiogroup', { name: row })
      await expect(answers.getByRole('radio')).toHaveCount(4)
      for (const column of ['Poor', 'Fair', 'Good', 'Excellent']) {
        await expect(answers.getByRole('radio', { name: column, exact: true })).toHaveCount(1)
      }
    }
  })
}

/** APP-TEMPLATE-HIRING-102 — FRM-10 */
async function expectCafesRanked(browser: Browser, url: string) {
  const html = await stepHtml(url, 'application', 'role')
  await asStranger(browser, async (page) => {
    await page.setContent(html)
    // The three cafés are listed to be put in order, the first choice on top
    const cafes = page.getByRole('list', { name: 'Rank our cafés, your first choice on top' })
    await expect(cafes.getByRole('listitem')).toHaveCount(3)
    for (const cafe of ['Old Port', 'Lighthouse', 'Fish Market']) {
      await expect(cafes.getByRole('listitem').filter({ hasText: cafe })).toHaveCount(1)
    }
  })
}

/** APP-TEMPLATE-HIRING-104 — FRM-04 */
async function expectDrinkByPicture(browser: Browser, url: string) {
  const html = await stepHtml(url, 'application', 'role')
  await asStranger(browser, async (page) => {
    await page.setContent(html)
    // Four cards, each a picture above its label, one of them chosen
    const drinks = page.getByRole('radiogroup', { name: 'Which drink do you make best?' })
    await expect(drinks.getByRole('radio')).toHaveCount(4)
    for (const drink of ['Espresso', 'Flat white', 'Cappuccino', 'Filter']) {
      await expect(drinks.getByRole('radio', { name: drink, exact: true })).toHaveCount(1)
    }
    await expect(drinks.locator('img')).toHaveCount(4)
  })
}

/** APP-TEMPLATE-HIRING-105 — FRM-29 */
async function expectWelcomeScreen(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await page.goto(`${url}${APPLICATION}`)
    // The welcome comes first: its Start button, and no step yet
    const start = page.getByRole('button', { name: 'Start', exact: true })
    await expect(start).toBeVisible()
    await expect(activeStep(page)).toBeHidden()
    // Start leads to the first question
    await start.click()
    await expect(page.locator('[data-step="you"][data-step-active="true"]')).toBeVisible()
    await expect(activeStep(page).locator('[name="full_name"]')).toBeFocused()
  })
}

/** APP-TEMPLATE-HIRING-106 — FRM-30 */
async function expectReviewPage(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    await page.goto(`${url}${APPLICATION}?role=Barista`)
    const start = page.getByRole('button', { name: 'Start', exact: true })
    if (await start.isVisible()) await start.click()
    const step = activeStep(page)
    await step.locator('[name="full_name"]').fill('Noor Haddad')
    await step.locator('[name="email"]').fill('noor.haddad@mailbox.example')
    await step.locator('input[type="file"][name="cv"]').setInputFiles({
      name: 'cv.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n% curriculum vitae\n%%EOF\n'),
    })
    await nextTo(page, 'role')
    await pickAvailability(page, ['Weekends'])
    await nextTo(page, 'experience')
    await nextTo(page, 'reference')
    await activeStep(page).locator('[name="referee_name"]').fill('Paulo Reis')
    await activeStep(page).locator('[name="referee_email"]').fill('paulo.reis@barnorte.example')
    // The last step leads to the review, not to sending
    await activeStep(page).getByRole('button', { name: 'Review answers' }).click()
    const review = page.getByRole('region', { name: 'Review your answers' })
    await expect(review).toBeVisible()
    // Every answer is listed, each with its Change button
    await expect(review.getByText('Noor Haddad')).toBeVisible()
    await expect(review.getByText('Barista')).toBeVisible()
    await expect(review.getByText('Paulo Reis')).toBeVisible()
    await expect(review.getByRole('button', { name: /^Change/ }).first()).toBeVisible()
    // Nothing is sent before the press
    await expect(page.getByRole('heading', { name: 'Thank you' })).toBeHidden()
  })
}

test.describe('US-TEMPLATE-HIRING-004: Questions, steps and rules', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), ELISE)
  })

  test(
    'APP-TEMPLATE-HIRING-020: FRM-01 · the three forms answer at their own address with no account, and every application sent is kept',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the seeded template
      // WHEN: a stranger opens each form, and Elise lists the applications
      // THEN: the three forms answer, and the eight applications are kept
      await expectFormsSharedAndKept(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-021: FRM-02 · the application asks a name, an email entered as an email, a phone number and a reason in a few lines',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the application, opened by a stranger
      // WHEN: she reads its first and its third step
      // THEN: an email field, a phone field and a several-line answer
      await expectTextQuestions(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-022: FRM-03 · the application asks the role as one choice, the times as several and the café experience as a checkbox',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the application, opened by a stranger
      // WHEN: she reaches the role and the experience steps
      // THEN: four roles to choose one from, two times picked, a checkbox
      await expectChoiceQuestions(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-023: FRM-06 · the offer answer asks the start date on a calendar once the offer is accepted',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the offer form, opened by a stranger
      // WHEN: she accepts and opens the date picker
      // THEN: a calendar to pick the start date from
      await expectStartDatePicker(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-024: FRM-11 · the application takes the CV as a file, a PDF, a Word file or a photo up to 10 MB, and says so',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the application, opened by a stranger
      // WHEN: she reads its CV question
      // THEN: three kinds of file, a 10 MB limit, and the help text saying so
      await expectCvUpload(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-025: FRM-14 · the application asks where the applicant lives as a question of its own, an address, and an optional one',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the application, opened by a stranger
      // WHEN: she reads its first step
      // THEN: Where do you live?, an address with a City box, none of its boxes required
      await expectCityQuestion(browser, app.url())
    }
  )

  test(
    "APP-TEMPLATE-HIRING-026: FRM-21 · the candidate's key in the link rides as a hidden field on the reference and the offer forms; the candidate is never asked, and neither form carries one",
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the reference link of Grace Mensah and the offer link of Tomás Ferreira, each carrying her or his key
      // WHEN: a stranger opens each
      // THEN: the key is held in a hidden field, and no field of the form names a candidate
      await expectCandidateRidesHidden(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-027: FRM-22 · the application opened with ?role=Weekend server has that role already chosen',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the application link of the Weekend server opening
      // WHEN: a stranger reaches the role step
      // THEN: Weekend server is chosen
      await expectRoleFromTheLink(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-028: FRM-25 · the offer answer asks the start date and the uniform size only when accepted, and a reason only when declined',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the offer form, opened by a stranger
      // WHEN: she picks Accept, then Decline
      // THEN: the questions shown follow the decision
      await expectOfferQuestionsByAnswer(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-029: FRM-27 · the application does not move on while a required answer is missing, and names each one',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the application, opened by a stranger
      // WHEN: she presses Next with nothing answered
      // THEN: three required answers named, and the form stays on its first step
      await expectRequiredAnswersChecked(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-030: FRM-28 · the application runs in four steps, Step 1 of 4 above the first, with Previous and Next',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the application, opened by a stranger
      // WHEN: she moves on to the second step and back
      // THEN: Step 1 of 4, Step 2 of 4, and Previous brings her back
      await expectFourSteps(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-031: FRM-32 · a sent form ends on its own Thank you page and message',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the offer form, opened by a stranger with no candidate in the link
      // WHEN: she declines and sends it
      // THEN: Thank you, and the form's own message
      await expectThankYouPage(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-032: FRM-33 · the application heads each step and explains a question in a line of help under it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the application, opened by a stranger
      // WHEN: she reads its first two steps
      // THEN: About you and The role as headings, and the help under the CV and the times
      await expectHeadingsAndHelp(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-033: FRM-36 · the forms wear the template theme, its Geist type and its primary colour on the buttons',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the application, opened by a stranger
      // WHEN: its type and the colour of its Next button are read
      // THEN: Geist, and the theme's primary colour
      await expectTheme(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-034: FRM-43 · the forms set a trap for robots, an answer filling the hidden trap field is refused and kept nowhere',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the offer form
      // WHEN: a robot posts an answer that fills the trap field
      // THEN: 400, and no offer answer is added
      await expectRobotTrap(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-035: FRM-58 · the application passes the WCAG 2.1 AA checks',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the application, opened by a stranger
      // WHEN: the accessibility checks run on it
      // THEN: no violation
      await expectAccessibleApplication(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-036: FRM-07 · the reference form asks the referee how reliable the candidate was, from one to five stars',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the reference form for Grace Mensah, its first step answered
      // WHEN: the referee reaches the step about the candidate
      // THEN: five stars for how reliable she was
      await expectReliabilityStars(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-037: FRM-08 · the template asks the referee how likely they would recommend the candidate, on a scale from 0 to 10 with its ends named',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the reference form, whose second step holds the scale
      // WHEN: a referee reaches it
      // THEN: eleven points, from Not at all likely to Extremely likely
      await expectRecommendScale(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-038: FRM-12 · the template has the candidate sign the offer answer with a drawn signature',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the offer form, whose confirm step holds a signature field
      // WHEN: a candidate reaches it
      // THEN: a signing well under the statement of the offer
      await expectDrawnSignature(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-039: FRM-15 · the template asks on the role step the hourly rate the applicant hopes for, in euros',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the application, whose role step asks a currency amount
      // WHEN: a stranger reaches the role step
      // THEN: the hourly rate question, in euros
      await expectHourlyRate(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-040: FRM-16 · the template asks for a cover letter in formatted text, with bold and lists, on the experience step',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the application, whose experience step asks a rich text answer
      // WHEN: a stranger reaches that step
      // THEN: an editor with a Bold and a list button
      await expectFormattedCoverLetter(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-042: FRM-20 · the template lets a member of the team, on its staff referral form, pick from a list the candidate already in the pipeline the referral is about',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the staff referral form, which asks which candidate the referral is about
      // WHEN: Elise, signed in, opens it
      // THEN: a choice of the candidates she may read, Grace Mensah and Noor Haddad among them
      await expectCandidatePicked(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-043: FRM-23 · the template shows on the role step the availability points of an applicant, one for each time slot she can work, worked out as she answers',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the application, whose role step holds a calculation chosen by the answers
      // WHEN: a stranger picks one time slot, then three
      // THEN: the points read 1, then 3, in a box she cannot type into
      await expectAvailabilityScored(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-044: FRM-24 · the template sends a Kitchen porter applicant from the role step straight to the reference step',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the application, whose steps go by the role
      // WHEN: a kitchen porter presses Next on the role step
      // THEN: the reference step, the experience skipped
      await expectKitchenPorterSkipsExperience(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-045: FRM-26 · the template quotes the name signed on the offer answer on its Thank you page',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the offer form, whose Thank you page quotes the signed name
      // WHEN: Lucía Romero sends it
      // THEN: Thank you, Lucía Romero
      await expectNameOnThankYou(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-046: FRM-31 · the template adds a staff referral form at /forms/staff-referral that only a signed-in member of the team opens',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares the staff referral form behind a sign-in
      // WHEN: a visitor with no account, then Elise, open it
      // THEN: the visitor is sent to sign in, Elise reads the form
      await expectStaffReferralGated(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-047: FRM-34 · the template shows a short video of the cafés on the first step of the application',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the application, whose first step holds a video
      // WHEN: a stranger opens it
      // THEN: one video on the step
      await expectWelcomeVideo(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-048: FRM-37 · the template shows the Harbor & Co logo at the top of each form',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the three forms, where each shows the logo
      // WHEN: a stranger opens each
      // THEN: an image named Harbor & Co above the form
      await expectLogoOnForms(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-049: FRM-39 · the template leaves the Built with Sovrium badge off its public forms',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the three forms, where the badge is turned off on them
      // WHEN: a stranger opens each
      // THEN: no badge
      await expectNoBadgeOnForms(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-050: FRM-40 · the template offers its application in French, opened from a link asking for French',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, which declares French among its languages
      // WHEN: a stranger opens the application from a link carrying ?lang=fr
      // THEN: Postuler chez Harbor & Co, in a French document
      await expectFrenchApplication(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-051: FRM-41 · the template keeps last summer application at /forms/summer-2026, closed since 30 September 2026 with the message Our summer team is complete',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, which declares a summer form closed at the end of September 2026
      // WHEN: a stranger opens it and a robot posts to it
      // THEN: the closed message, and 403 to the post
      await expectLastSummerClosed(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-052: FRM-42 · the template refuses a second application from an email address that already applied',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the applications, whose email is unique
      // WHEN: a second application arrives from Noor Haddad's address
      // THEN: it is refused
      await expectRepeatApplicationRefused(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-054: FRM-45 · the template lets a candidate change the offer answer after sending it, from a link on the Thank you page',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the offer form, where a sent answer can be edited
      // WHEN: a candidate sends it and follows Change my answer
      // THEN: the answer reopens at its edit address
      await expectOfferAnswerChanged(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-055: FRM-46 · the template emails the hiring team on each new application, its subject naming the applicant and the role',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the application, which notifies hiring@harborandco.example
      // WHEN: Clara Santos applies as a barista
      // THEN: an email to the team naming her and the role
      await expectTeamTold(page, browser, app.url(), app.output)
    }
  )

  test(
    'APP-TEMPLATE-HIRING-056: FRM-47 · the template emails the applicant that the application arrived',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the application, which confirms to the applicant
      // WHEN: Rafael Nunes applies
      // THEN: an email to him, Your application to Harbor & Co
      await expectApplicantTold(page, browser, app.url(), app.output)
    }
  )

  test(
    'APP-TEMPLATE-HIRING-058: FRM-54 · the template lets a referee correct the reference she sent from the private link the form gives her, and the reference already stored is updated rather than a second one added',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the reference form, which gives an edit link after each submission
      // WHEN: Olivier Roux, not signed in, sends a reference from Grace's mailed link (her key, no id) with a typo in his address, then corrects it from the edit link
      // THEN: one reference from him, holding the corrected address, linked to Grace
      await expectReferenceUpdatedFromItsLink(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-059: FRM-55 · the template fills the café of a signed-in member on its staff referral form from her own row of the team table',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the staff referral form, which fetches the respondent's row of the team table
      // WHEN: Elise, signed in, opens it
      // THEN: her café, Lighthouse, is already filled
      await expectReferralFilledFromTeamRecord(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-060: FRM-56 · the template asks a candidate who accepts her social security number and keeps it encrypted in the database, read back by nobody',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the offer answers, where the social security number is an encrypted write-only field
      // WHEN: a candidate picks Accept, and Marta Lopes accepts with her number
      // THEN: the question is asked, no reader gets it back, and the database files hold it only as an encrypted envelope
      await expectSocialSecurityNumberEncrypted(page, browser, app.url(), app.dataDir())
    }
  )

  // RED: the template's thank-you sentence does not quote the score, and its send button does not
  // read See my score. The engine prints `{{$score}}` and `{{$maxScore}}` on a form's success page.
  test.fixme(
    'APP-TEMPLATE-HIRING-061: FRM-57 · the template adds a barista quiz at /forms/barista-quiz that grades the answers on the server and shows the taker her score on the screen it ends on',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the template, which declares the quiz, its answer key and a thank-you message quoting the score
      // WHEN: a stranger takes it in the browser with two right answers out of three
      // THEN: You scored 2 out of 3 on her screen, and a score of 2 kept with her three answers
      await expectBaristaQuiz(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-062: FRM-63 · the template asks its barista quiz one question at a time and moves on as soon as an answer is picked',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the barista quiz, which is asked one question at a time
      // WHEN: a stranger gives her name, then picks A double shot
      // THEN: the next question, on the milk, is on screen with no OK pressed
      await expectQuizMovesOn(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-100: FRM-05 · the template lists the four roles of the application in a new order at each visit, so no role is always offered first',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where the application shuffles the options of role
      // WHEN: the role step is drawn ten times
      // THEN: each draw offers the four roles, and the order changes
      await expectRolesShuffled(app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-101: FRM-09 · the template asks a referee to rate the candidate on punctuality, teamwork and care for guests as one grid, from Poor to Excellent',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, where the reference form asks a matrix on its candidate step
      // WHEN: that step is drawn
      // THEN: one radio group per quality, each offering the four ratings
      await expectReferenceGrid(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-102: FRM-10 · the template asks a candidate to rank the three cafés, Old Port, Lighthouse and Fish Market, from first choice to last',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, where the application asks a ranking on its role step
      // WHEN: that step is drawn
      // THEN: the three cafés are listed to be put in order
      await expectCafesRanked(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-104: FRM-04 · the template asks every applicant the drink they make best as a choice of four pictures, Espresso, Flat white, Cappuccino and Filter, on the role step',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, where the role step asks a picture choice
      // WHEN: that step is drawn
      // THEN: four picture cards, one per drink
      await expectDrinkByPicture(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-105: FRM-29 · the template opens the application on a welcome screen, its Start button leading to the first question',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, where the application declares a welcome screen
      // WHEN: a stranger opens the application
      // THEN: the welcome and its Start button come first, and Start opens the first question
      await expectWelcomeScreen(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-106: FRM-30 · the template ends the application on a page reviewing every answer, each with a Change button, before it is sent',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, where the application ends on a review page
      // WHEN: Noor answers the four steps and leaves the last one
      // THEN: a review lists her answers, each with a Change button, and nothing is sent yet
      await expectReviewPage(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-FRM-REGRESSION: the three forms ask, check and end as the template declares them',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page, browser }) => {
      test.setTimeout(1_200_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-HIRING-037: a 0 to 10 scale', async () => {
        await expectRecommendScale(browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-038: a drawn signature', async () => {
        await expectDrawnSignature(browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-039: an hourly rate in euros', async () => {
        await expectHourlyRate(browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-040: a formatted cover letter', async () => {
        await expectFormattedCoverLetter(browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-041: a voice note, transcribed', async () => {
        await withSeededTemplate(ai.getSpeechEnv(), async (speech) => {
          await signIn(page, speech.url, ELISE)
          await expectVoiceNote(browser, speech.url)
          await expectVoiceNoteTranscribed(page, browser, speech.url)
        })
        // A cookie is kept per host, not per port: sign Elise back in to this copy
        await signIn(page, url, ELISE)
      })

      await test.step('APP-TEMPLATE-HIRING-042: a candidate picked from a list', async () => {
        await expectCandidatePicked(page, url)
      })

      await test.step('APP-TEMPLATE-HIRING-043: availability points worked out', async () => {
        await expectAvailabilityScored(browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-044: a kitchen porter skips a step', async () => {
        await expectKitchenPorterSkipsExperience(browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-045: the name on the Thank you page', async () => {
        await expectNameOnThankYou(page, browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-046: the staff referral behind a sign-in', async () => {
        await expectStaffReferralGated(page, url)
      })

      await test.step('APP-TEMPLATE-HIRING-047: a video on the first step', async () => {
        await expectWelcomeVideo(browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-048: the logo on each form', async () => {
        await expectLogoOnForms(browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-049: no badge on the forms', async () => {
        await expectNoBadgeOnForms(browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-050: the application in French', async () => {
        await expectFrenchApplication(browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-051: last summer closed', async () => {
        await expectLastSummerClosed(browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-052: one application per address', async () => {
        await expectRepeatApplicationRefused(page, url)
      })

      await test.step('APP-TEMPLATE-HIRING-054: the offer answer changed', async () => {
        await expectOfferAnswerChanged(page, browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-055: the team emailed', async () => {
        await expectTeamTold(page, browser, url, app.output)
      })

      await test.step('APP-TEMPLATE-HIRING-056: the applicant emailed', async () => {
        await expectApplicantTold(page, browser, url, app.output)
      })

      await test.step('APP-TEMPLATE-HIRING-058: a reference corrected from its link', async () => {
        await expectReferenceUpdatedFromItsLink(page, url)
      })

      // Both need a mail server: a form is saved for later only when its link can leave
      await withSeededTemplate(mailpit.getSmtpEnv('noreply@sovrium.example'), async (mail) => {
        await test.step('APP-TEMPLATE-HIRING-053: save and finish later', async () => {
          await expectSaveForLater(browser, mail.url)
        })

        await test.step('APP-TEMPLATE-HIRING-057: the team as sender', async () => {
          await expectSenderIsTheTeam(mail.url)
        })
      })

      await test.step('APP-TEMPLATE-HIRING-059: the café from the team record', async () => {
        await expectReferralFilledFromTeamRecord(page, url)
      })

      await test.step('APP-TEMPLATE-HIRING-060: an encrypted social security number', async () => {
        await expectSocialSecurityNumberEncrypted(page, browser, url, app.dataDir())
      })

      await test.step('APP-TEMPLATE-HIRING-062: the quiz moves on by itself', async () => {
        await expectQuizMovesOn(browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-100: the roles shuffled', async () => {
        await expectRolesShuffled(url)
      })

      await test.step('APP-TEMPLATE-HIRING-101: a grid of qualities', async () => {
        await expectReferenceGrid(browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-102: the cafés ranked', async () => {
        await expectCafesRanked(browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-104: the drink by picture', async () => {
        await expectDrinkByPicture(browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-105: the welcome screen', async () => {
        await expectWelcomeScreen(browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-106: the review page', async () => {
        await expectReviewPage(browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-020: shared by link, kept', async () => {
        await expectFormsSharedAndKept(page, browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-021: text questions', async () => {
        await expectTextQuestions(browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-022: choice questions', async () => {
        await expectChoiceQuestions(browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-023: a date picker', async () => {
        await expectStartDatePicker(browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-024: the CV upload', async () => {
        await expectCvUpload(browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-025: where she lives', async () => {
        await expectCityQuestion(browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-026: hidden link parameters', async () => {
        await expectCandidateRidesHidden(browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-027: a prefilled role', async () => {
        await expectRoleFromTheLink(browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-028: questions by the answer', async () => {
        await expectOfferQuestionsByAnswer(browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-029: required answers', async () => {
        await expectRequiredAnswersChecked(browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-030: four steps', async () => {
        await expectFourSteps(browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-031: the Thank you page', async () => {
        await expectThankYouPage(page, browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-032: headings and help', async () => {
        await expectHeadingsAndHelp(browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-033: the theme', async () => {
        await expectTheme(browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-034: the robot trap', async () => {
        await expectRobotTrap(page, url)
      })

      await test.step('APP-TEMPLATE-HIRING-035: accessible', async () => {
        await expectAccessibleApplication(browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-036: a star rating', async () => {
        await expectReliabilityStars(browser, url)
      })

      // Not replayed here, `test.fixme` above: APP-TEMPLATE-HIRING-061
    }
  )
})

test.describe('US-TEMPLATE-HIRING-004: Questions, steps and rules, sent through a mail server', () => {
  const app = useSeededTemplate(() => mailpit.getSmtpEnv('noreply@sovrium.example'))

  test(
    'APP-TEMPLATE-HIRING-053: FRM-44 · the template lets an applicant save the application and finish it later from a link sent by email',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the application, which keeps drafts, on an app that has a mail server
      // WHEN: a stranger opens it
      // THEN: a Save and finish later button on the step
      await expectSaveForLater(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-057: FRM-48 · the template sends its emails from the team address, Harbor & Co hiring at hiring@harborandco.example',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the reference request, whose email action names the team as sender
      // WHEN: Lena Vogt reaches Reference check, the server's own sender being another address
      // THEN: the email leaves from Harbor & Co hiring <hiring@harborandco.example>
      await expectSenderIsTheTeam(app.url())
    }
  )
})

test.describe('US-TEMPLATE-HIRING-004: Questions, steps and rules, with a speech endpoint', () => {
  const app = useSeededTemplate(() => ai.getSpeechEnv())

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), ELISE)
  })

  test(
    'APP-TEMPLATE-HIRING-041: FRM-17 · the template takes a voice note on the experience step, recorded in the browser or picked as an audio file, and a workflow writes its transcript into the application',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the application, whose experience step takes a voice note and a workflow transcribes it
      // WHEN: a stranger reaches that step, then Joana Esteves applies with a voice note
      // THEN: a Record audio button and an audio-only file question, and her transcript on her application
      await expectVoiceNote(browser, app.url())
      await expectVoiceNoteTranscribed(page, browser, app.url())
    }
  )
})
