/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for One-Question-At-A-Time Forms
 *
 * User Story: US-FORMS-ONE-QUESTION
 *
 * Covers layout: one-question Typeform-style rendering: single visible field,
 * Enter-to-advance, auto-advance for radio/select, arrow-key navigation,
 * percent progress bar, and confirm-and-submit summary screen.
 */

const surveyTable = {
  id: 1,
  name: 'survey',
  fields: [
    { id: 1, name: 'email', type: 'email' as const, required: true },
    { id: 2, name: 'role', type: 'single-line-text' as const },
    { id: 3, name: 'satisfaction', type: 'number' as const },
    { id: 4, name: 'comments', type: 'long-text' as const },
  ],
  permissions: {
    read: 'all',
    comment: 'all',
    create: 'all',
    update: 'all',
    delete: 'all',
  } as const,
}

const surveyForm = {
  id: 1,
  name: 'survey',
  title: 'Quick Survey',
  submitTo: { table: 'survey' },
  layout: 'one-question' as const,
  fields: [
    { kind: 'table-field' as const, column: 'email', required: true },
    {
      kind: 'standalone' as const,
      name: 'role',
      inputType: 'radio' as const,
      options: [
        { value: 'engineer', label: 'Engineer' },
        { value: 'designer', label: 'Designer' },
      ],
    },
    {
      kind: 'standalone' as const,
      name: 'satisfaction',
      inputType: 'select' as const,
      options: [
        { value: '1', label: '1' },
        { value: '5', label: '5' },
      ],
    },
    { kind: 'table-field' as const, column: 'comments' },
  ],
}

// ── Every question can be answered with the pointer ──────────────────────────
//
// A respondent on a phone has no Enter key in view, and a tick or a typed
// number gives the runtime nothing to auto-advance on. Each question that does
// not move on by itself carries an OK button; a multi-select column asks for
// several choices, not one.

/** A workshop-feedback table: a name, a headcount, a consent, the topics liked. */
const feedbackTable = {
  id: 1,
  name: 'workshop_feedback',
  fields: [
    { id: 1, name: 'full_name', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'attendees', type: 'integer' as const },
    { id: 3, name: 'may_contact', type: 'checkbox' as const, default: false },
    {
      id: 4,
      name: 'topics',
      type: 'multi-select' as const,
      options: [
        { value: 'glazing', label: 'Glazing' },
        { value: 'wheel', label: 'Throwing on the wheel' },
        { value: 'firing', label: 'Kiln firing' },
      ],
    },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

const feedbackForm = {
  id: 1,
  name: 'workshop-feedback',
  title: 'How was the pottery workshop?',
  submitTo: { table: 'workshop_feedback' },
  layout: 'one-question' as const,
  fields: [
    { kind: 'table-field' as const, column: 'full_name', label: 'Your name', required: true },
    { kind: 'table-field' as const, column: 'attendees', label: 'How many of you came?' },
    { kind: 'table-field' as const, column: 'may_contact', label: 'You may contact me again' },
    { kind: 'table-field' as const, column: 'topics', label: 'Which parts did you enjoy?' },
  ],
}

test.describe('US-FORMS-ONE-QUESTION-AT-A-TIME: One-Question-At-A-Time', () => {
  test(
    'APP-FORMS-045: layout: one-question renders one field at a time',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A survey form with one-question layout
      await startServerWithSchema({
        name: 'oq-app',
        tables: [surveyTable],
        forms: [surveyForm],
      })

      // WHEN: User navigates to the form page
      await page.goto('/forms/survey')

      // THEN: Only one field input is visible at a time
      const emailField = page.getByLabel('Email')
      await expect(emailField).toBeVisible()
      // The next fields are not yet rendered or are hidden
      const roleRadio = page.getByLabel('Engineer')
      await expect(roleRadio).toBeHidden()
    }
  )

  test(
    'APP-FORMS-046: Enter on a valid field advances; invalid blocks with inline error',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      await startServerWithSchema({
        name: 'enter-advance-app',
        tables: [surveyTable],
        forms: [surveyForm],
      })

      await page.goto('/forms/survey')

      // GIVEN: User types a malformed email and presses Enter
      await page.getByLabel('Email').fill('not-an-email')
      await page.keyboard.press('Enter')

      // THEN: Inline error appears, field still focused
      await expect(page.getByText(/valid email/i)).toBeVisible()
      // The role field has NOT appeared
      await expect(page.getByLabel('Engineer')).toBeHidden()

      // WHEN: User fixes the email and presses Enter
      await page.getByLabel('Email').fill('a@x.example')
      await page.keyboard.press('Enter')

      // THEN: The role field becomes visible
      await expect(page.getByLabel('Engineer')).toBeVisible()
    }
  )

  test(
    'APP-FORMS-047: radio/select selection auto-advances within ~250ms',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      await startServerWithSchema({
        name: 'auto-advance-app',
        tables: [surveyTable],
        forms: [surveyForm],
      })

      await page.goto('/forms/survey')

      // Advance past email
      await page.getByLabel('Email').fill('a@x.example')
      await page.keyboard.press('Enter')

      // GIVEN: Role radio is now visible
      await expect(page.getByLabel('Engineer')).toBeVisible()

      // WHEN: User selects a radio option
      const start = Date.now()
      await page.getByLabel('Engineer').click()

      // THEN: Within ~250ms the satisfaction field appears
      await expect(page.getByLabel('1')).toBeVisible({ timeout: 500 })
      const elapsed = Date.now() - start
      expect(elapsed).toBeLessThan(500)
    }
  )

  test(
    'APP-FORMS-048: Up/Down arrow keys move highlight; Enter confirms',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      await startServerWithSchema({
        name: 'arrow-app',
        tables: [surveyTable],
        forms: [surveyForm],
      })

      await page.goto('/forms/survey')
      await page.getByLabel('Email').fill('a@x.example')
      await page.keyboard.press('Enter')

      // GIVEN: Role field visible
      await expect(page.getByLabel('Engineer')).toBeVisible()

      // WHEN: User presses ArrowDown to move highlight to second option, then Enter
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('Enter')

      // THEN: Designer is selected and the next field appears
      await expect(page.getByLabel('1')).toBeVisible()
    }
  )

  test(
    'APP-FORMS-049: Previous button preserves entered values',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      await startServerWithSchema({
        name: 'prev-oq-app',
        tables: [surveyTable],
        forms: [surveyForm],
      })

      await page.goto('/forms/survey')
      await page.getByLabel('Email').fill('a@x.example')
      await page.keyboard.press('Enter')
      await page.getByLabel('Engineer').click()

      // GIVEN: User is on the role field after selecting Engineer
      // WHEN: User clicks Previous
      await page.getByRole('button', { name: /previous/i }).click()

      // THEN: Email value is preserved
      await expect(page.getByLabel('Email')).toHaveValue('a@x.example')
    }
  )

  test(
    'APP-FORMS-050: progress bar shows percent of visible fields completed',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      await startServerWithSchema({
        name: 'progress-app',
        tables: [surveyTable],
        forms: [surveyForm],
      })

      await page.goto('/forms/survey')

      // GIVEN: 4 visible fields. Initially the bar shows 0%
      const progress = page.getByRole('progressbar')
      await expect(progress).toHaveAttribute('aria-valuenow', '0')

      // WHEN: User completes the first field
      await page.getByLabel('Email').fill('a@x.example')
      await page.keyboard.press('Enter')

      // THEN: Progress bar shows 25 (1 of 4)
      await expect(progress).toHaveAttribute('aria-valuenow', '25')
    }
  )

  test(
    'APP-FORMS-051: confirm-and-submit summary screen renders read-only answers',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      await startServerWithSchema({
        name: 'confirm-app',
        tables: [surveyTable],
        forms: [surveyForm],
      })

      await page.goto('/forms/survey')
      // Fill all 4 fields
      await page.getByLabel('Email').fill('z@x.example')
      await page.keyboard.press('Enter')
      await page.getByLabel('Designer').click()
      await page.getByLabel('5').click()
      await page.getByLabel('Comments').fill('Great service')
      await page.keyboard.press('Enter')

      // GIVEN: Confirm screen is visible
      await expect(page.getByText(/Review your answers/i)).toBeVisible()

      // THEN: Each previously entered answer is shown read-only
      await expect(page.getByText('z@x.example')).toBeVisible()
      await expect(page.getByText('Designer')).toBeVisible()
      await expect(page.getByText('Great service')).toBeVisible()

      // WHEN: User clicks Submit
      await page.getByRole('button', { name: /submit/i }).click()

      // THEN: Success state appears
      await expect(page.getByText(/thanks|submitted|received/i)).toBeVisible()

      // THEN: The submission actually wrote to survey (DB-state assertion)
      const surveyRow = await executeQuery('SELECT email, comments FROM survey WHERE email = $1', [
        'z@x.example',
      ])
      expect(surveyRow.rows).toHaveLength(1)
      expect((surveyRow.rows[0] as { email: string; comments: string }).email).toBe('z@x.example')
      expect((surveyRow.rows[0] as { email: string; comments: string }).comments).toBe(
        'Great service'
      )
    }
  )

  test(
    'APP-FORMS-ONE-QUESTION-AT-A-TIME-REGRESSION: full Typeform-style submit',
    { tag: ['@regression', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // The setup step is unnamed by id, since it only boots a server; every criterion
      // below has a step that asserts it. All seven share this one boot; each starts
      // from a fresh page load.
      await test.step('Setup: boot the survey form with one-question layout', async () => {
        await startServerWithSchema({
          name: 'oq-regression',
          tables: [surveyTable],
          forms: [surveyForm],
        })
      })

      await test.step('APP-FORMS-045: only the first question is rendered', async () => {
        await page.goto('/forms/survey')
        await expect(page.getByLabel('Email')).toBeVisible()
        // The second question's control must be absent, not merely below the
        // fold — otherwise "one at a time" is only a scroll position.
        await expect(page.getByLabel('Engineer')).toBeHidden()
      })

      await test.step('APP-FORMS-046: Enter advances on a valid answer and blocks on an invalid one', async () => {
        await page.goto('/forms/survey')
        await page.getByLabel('Email').fill('not-an-email')
        await page.keyboard.press('Enter')
        await expect(page.getByText(/valid email/i)).toBeVisible()
        await expect(page.getByLabel('Engineer')).toBeHidden()

        await page.getByLabel('Email').fill('a@x.example')
        await page.keyboard.press('Enter')
        await expect(page.getByLabel('Engineer')).toBeVisible()
      })

      await test.step('APP-FORMS-047: choosing a radio option auto-advances', async () => {
        await page.goto('/forms/survey')
        await page.getByLabel('Email').fill('a@x.example')
        await page.keyboard.press('Enter')
        await expect(page.getByLabel('Engineer')).toBeVisible()

        const start = Date.now()
        await page.getByLabel('Engineer').click()
        await expect(page.getByLabel('1')).toBeVisible({ timeout: 500 })
        expect(Date.now() - start).toBeLessThan(500)
      })

      await test.step('APP-FORMS-048: arrow keys move the highlight and Enter confirms', async () => {
        await page.goto('/forms/survey')
        await page.getByLabel('Email').fill('a@x.example')
        await page.keyboard.press('Enter')
        await expect(page.getByLabel('Engineer')).toBeVisible()

        await page.keyboard.press('ArrowDown')
        await page.keyboard.press('ArrowDown')
        await page.keyboard.press('Enter')
        await expect(page.getByLabel('1')).toBeVisible()
      })

      await test.step('APP-FORMS-049: Previous preserves the answer already given', async () => {
        await page.goto('/forms/survey')
        await page.getByLabel('Email').fill('a@x.example')
        await page.keyboard.press('Enter')
        await page.getByLabel('Engineer').click()
        await page.getByRole('button', { name: /previous/i }).click()
        await expect(page.getByLabel('Email')).toHaveValue('a@x.example')
      })

      await test.step('APP-FORMS-572: Previous is disabled on the first question and turns on once she moves on', async () => {
        await page.goto('/forms/survey')
        const previous = page.getByRole('button', { name: 'Previous', exact: true })
        await expect(previous).toBeVisible()
        await expect(previous).toBeDisabled()
        await page.getByLabel('Email').fill('a@x.example')
        await page.keyboard.press('Enter')
        await expect(page.getByLabel('Engineer')).toBeVisible()
        await expect(previous).toBeEnabled()
        await previous.click()
        await expect(page.getByLabel('Email')).toHaveValue('a@x.example')
        await expect(previous).toBeDisabled()
      })

      await test.step('APP-FORMS-050: the progress bar reports percent of visible fields completed', async () => {
        await page.goto('/forms/survey')
        const progress = page.getByRole('progressbar')
        // Reading it BEFORE any answer is the control: a bar stuck at 25
        // would otherwise look like a working bar.
        await expect(progress).toHaveAttribute('aria-valuenow', '0')
        await page.getByLabel('Email').fill('a@x.example')
        await page.keyboard.press('Enter')
        await expect(progress).toHaveAttribute('aria-valuenow', '25')
      })

      await test.step('APP-FORMS-543: the bar is visible and valued in words, OK and Previous are the design’s buttons', async () => {
        await page.goto('/forms/survey')
        const progress = page.getByRole('progressbar', { name: 'Progress' })
        expect((await progress.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(4)
        await expect(progress).toHaveAttribute('aria-valuetext', 'Question 1 of 4')
        const ok = page.getByRole('button', { name: 'OK', exact: true })
        await expect(ok).toHaveAttribute('data-slot', 'button')
        expect((await ok.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(24)
        await page.getByLabel('Email').fill('a@x.example')
        await ok.click()
        await expect(progress).toHaveAttribute('aria-valuetext', 'Question 2 of 4')
        const previous = page.getByRole('button', { name: 'Previous', exact: true })
        await expect(previous).toHaveAttribute('data-slot', 'button')
        expect((await previous.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(24)
      })

      await test.step('APP-FORMS-051: the summary screen shows the answers back read-only', async () => {
        await page.goto('/forms/survey')
        await page.getByLabel('Email').fill('z@x.example')
        await page.keyboard.press('Enter')
        await page.getByLabel('Designer').click()
        await page.getByLabel('5').click()
        await page.getByLabel('Comments').fill('Great service')
        await page.keyboard.press('Enter')

        await expect(page.getByText(/Review your answers/i)).toBeVisible()
        await expect(page.getByText('z@x.example')).toBeVisible()
        await expect(page.getByText('Designer')).toBeVisible()
        await expect(page.getByText('Great service')).toBeVisible()
      })

      await test.step('Navigate through all four questions and submit', async () => {
        await page.goto('/forms/survey')
        await page.getByLabel('Email').fill('reg@x.example')
        await page.keyboard.press('Enter')
        await page.getByLabel('Engineer').click()
        await page.getByLabel('5').click()
        await page.getByLabel('Comments').fill('Looks great')
        await page.keyboard.press('Enter')
        await page.getByRole('button', { name: /submit/i }).click()
        await expect(page.getByText(/thanks|submitted|received/i)).toBeVisible()
      })

      await test.step('Survey row landed in the database', async () => {
        const result = await executeQuery('SELECT email, comments FROM survey WHERE email = $1', [
          'reg@x.example',
        ])
        const rows = result.rows as ReadonlyArray<{
          readonly email: string
          readonly comments: string
        }>
        expect(rows[0]?.comments).toBe('Looks great')
      })

      await test.step('APP-FORMS-416: text, number and checkbox questions each move on with OK', async () => {
        await startServerWithSchema(
          { name: 'oq-ok-app', tables: [feedbackTable], forms: [feedbackForm] },
          { freshDatabase: true }
        )
        await page.goto('/forms/workshop-feedback')
        await page.getByLabel('Your name').fill('Maëlle Rivière')
        await page.getByRole('button', { name: 'OK', exact: true }).click()
        await page.getByLabel('How many of you came?').fill('3')
        await page.getByRole('button', { name: 'OK', exact: true }).click()
        await page.getByLabel('You may contact me again').check()
        await expect(page.getByText('Which parts did you enjoy?')).toBeHidden()
        await page.getByRole('button', { name: 'OK', exact: true }).click()
        await expect(page.getByText('Which parts did you enjoy?')).toBeVisible()
      })

      await test.step('APP-FORMS-417: a multi-select column is asked as checkboxes and every choice is filed', async () => {
        await expect(page.getByRole('radio', { name: 'Glazing' })).toHaveCount(0)
        await page.getByRole('checkbox', { name: 'Glazing' }).check()
        await page.getByRole('checkbox', { name: 'Kiln firing' }).check()
        await page.getByRole('button', { name: 'OK', exact: true }).click()
        await expect(page.getByText(/Review your answers/i)).toBeVisible()
        await page.getByRole('button', { name: /submit/i }).click()
        await expect(page.getByText(/thanks|submitted|received/i)).toBeVisible()
        const { rows } = await executeQuery('SELECT topics FROM workshop_feedback')
        const stored = rows[0]?.topics
        const topics = (typeof stored === 'string' ? JSON.parse(stored) : stored) as string[]
        expect(topics.toSorted()).toEqual(['firing', 'glazing'])
      })

      await test.step('APP-FORMS-625: a file picked on a one-question form is filed with the answers', async () => {
        await startServerWithSchema(
          {
            name: 'oq-file-app',
            buckets: [{ name: 'uploads' as const }],
            tables: [applicationsTable],
            forms: [applicationForm],
          },
          { freshDatabase: true }
        )
        await page.goto('/forms/residency')
        await page.getByLabel('Your name').fill('Inès Moreau')
        await page.getByRole('button', { name: 'OK', exact: true }).click()
        await page.locator('input[type="file"][name="portfolio"]').setInputFiles({
          name: 'ines-moreau-portfolio.pdf',
          mimeType: 'application/pdf',
          buffer: Buffer.from('%PDF-1.4 stoneware and porcelain, 2024-2026'),
        })
        await page.getByRole('button', { name: 'OK', exact: true }).click()
        await expect(page.getByText(/Review your answers/i)).toBeVisible()
        await page.getByRole('button', { name: /submit/i }).click()
        await expect(page.getByText(/thanks|submitted|received/i)).toBeVisible()
        const { rows } = await executeQuery(
          'SELECT full_name, portfolio FROM residency_applications'
        )
        expect(rows).toHaveLength(1)
        const stored = rows[0]?.portfolio
        const portfolio = (typeof stored === 'string' ? JSON.parse(stored) : stored) as {
          readonly name: string
          readonly mimeType: string
          readonly url: string
        }
        expect(portfolio.name).toBe('ines-moreau-portfolio.pdf')
        expect(portfolio.mimeType).toBe('application/pdf')
        expect(portfolio.url).toMatch(/uploads\//)
      })

      await test.step('APP-FORMS-626: an answer the server refuses is shown again under its own question, and sends once corrected', async () => {
        await startServerWithSchema(
          { name: 'oq-refused-app', tables: [subscribersTable], forms: [joinForm] },
          { freshDatabase: true }
        )
        await executeQuery(
          "INSERT INTO subscribers (email, first_name) VALUES ('camille@atelier-brume.example', 'Camille')"
        )
        await page.goto('/forms/join')
        await page.getByLabel('Email address').fill('camille@atelier-brume.example')
        await page.getByRole('button', { name: 'OK', exact: true }).click()
        await page.getByLabel('Your first name').fill('Camille')
        await page.getByRole('button', { name: 'OK', exact: true }).click()
        await page.getByRole('button', { name: /submit/i }).click()
        const email = page.getByLabel('Email address')
        await expect(email).toHaveValue('camille@atelier-brume.example')
        await expect(email).toHaveAttribute('aria-invalid', 'true')
        await expect(email).toBeFocused()
        await expect(email).toHaveAccessibleDescription(/This address is already on the list\./)
        await email.fill('camille.roux@atelier-brume.example')
        await page.getByRole('button', { name: 'OK', exact: true }).click()
        await page.getByRole('button', { name: 'OK', exact: true }).click()
        await page.getByRole('button', { name: /submit/i }).click()
        await expect(page.getByText(/thanks|submitted|received/i)).toBeVisible()
        const after = await executeQuery('SELECT email FROM subscribers')
        expect(after.rows.map((row) => String(row.email)).toSorted()).toEqual(
          ['camille.roux@atelier-brume.example', 'camille@atelier-brume.example'].toSorted()
        )
      })
    }
  )
})

test.describe('US-FORMS-ONE-QUESTION-AT-A-TIME: answering with the pointer', () => {
  test(
    'APP-FORMS-416: a text, a number and a checkbox question each carry an OK button that moves on as Enter does',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the workshop feedback form, one question at a time
      await startServerWithSchema({
        name: 'oq-ok-app',
        tables: [feedbackTable],
        forms: [feedbackForm],
      })
      await page.goto('/forms/workshop-feedback')

      // WHEN: the respondent types her name and presses OK
      await page.getByLabel('Your name').fill('Maëlle Rivière')
      await page.getByRole('button', { name: 'OK', exact: true }).click()

      // THEN: the number question shows, with its own OK
      const attendees = page.getByLabel('How many of you came?')
      await expect(attendees).toBeVisible()
      await attendees.fill('3')
      await page.getByRole('button', { name: 'OK', exact: true }).click()

      // THEN: the checkbox question shows; ticking it does not move on, OK does
      const consent = page.getByLabel('You may contact me again')
      await expect(consent).toBeVisible()
      await consent.check()
      await expect(page.getByText('Which parts did you enjoy?')).toBeHidden()
      await page.getByRole('button', { name: 'OK', exact: true }).click()
      await expect(page.getByText('Which parts did you enjoy?')).toBeVisible()

      // AND: an invalid answer is still refused by OK, as by Enter
      await page.goto('/forms/workshop-feedback')
      await page.getByRole('button', { name: 'OK', exact: true }).click()
      await expect(page.getByLabel('How many of you came?')).toBeHidden()
      await expect(page.getByLabel('Your name')).toBeVisible()
    }
  )

  test(
    'APP-FORMS-417: a multi-select column is asked as several choices, and every choice ticked is filed',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the workshop feedback form, walked to its multi-select question
      await startServerWithSchema({
        name: 'oq-multi-app',
        tables: [feedbackTable],
        forms: [feedbackForm],
      })
      await page.goto('/forms/workshop-feedback')
      await page.getByLabel('Your name').fill('Tomás Ferreira')
      await page.keyboard.press('Enter')
      await page.getByLabel('How many of you came?').fill('2')
      await page.keyboard.press('Enter')
      await page.getByLabel('You may contact me again').press('Enter')

      // THEN: each topic is a checkbox, none of them a radio
      await expect(page.getByRole('checkbox', { name: 'Glazing' })).toBeVisible()
      await expect(page.getByRole('checkbox', { name: 'Kiln firing' })).toBeVisible()
      await expect(page.getByRole('radio', { name: 'Glazing' })).toHaveCount(0)

      // WHEN: she ticks two topics, moves on and sends her answers
      await page.getByRole('checkbox', { name: 'Glazing' }).check()
      await page.getByRole('checkbox', { name: 'Kiln firing' }).check()
      await expect(page.getByRole('checkbox', { name: 'Glazing' })).toBeChecked()
      await page.getByRole('button', { name: 'OK', exact: true }).click()
      await expect(page.getByText(/Review your answers/i)).toBeVisible()
      await page.getByRole('button', { name: /submit/i }).click()
      await expect(page.getByText(/thanks|submitted|received/i)).toBeVisible()

      // THEN: the filed answer holds both topics
      const { rows } = await executeQuery('SELECT topics FROM workshop_feedback')
      const stored = rows[0]?.topics
      const topics = (typeof stored === 'string' ? JSON.parse(stored) : stored) as string[]
      expect(topics.toSorted()).toEqual(['firing', 'glazing'])
    }
  )

  test(
    'APP-FORMS-543: the one-question layout draws OK and Previous as the design’s buttons and a progress bar that can be seen, named and valued in the page language',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the workshop feedback form, one question at a time, in English and French
      await startServerWithSchema({
        name: 'oq-chrome-app',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
          ],
        },
        tables: [feedbackTable],
        forms: [feedbackForm],
      })

      // WHEN: a respondent opens it
      await page.goto('/forms/workshop-feedback')

      // THEN: the progress bar is drawn, at least 4 pixels tall, named and valued in words
      const progress = page.getByRole('progressbar', { name: 'Progress' })
      await expect(progress).toBeVisible()
      expect((await progress.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(4)
      await expect(progress).toHaveAttribute('aria-valuetext', 'Question 1 of 4')

      // THEN: OK is a filled button of the design, at least 24 pixels tall
      const ok = page.getByRole('button', { name: 'OK', exact: true })
      await expect(ok).toHaveAttribute('data-slot', 'button')
      const okStyle = await ok.evaluate((element) => {
        const style = getComputedStyle(element)
        return { background: style.backgroundColor, height: element.getBoundingClientRect().height }
      })
      expect(okStyle.background).not.toBe('rgba(0, 0, 0, 0)')
      expect(okStyle.height).toBeGreaterThanOrEqual(24)

      // WHEN: she answers the first question and moves on
      await page.getByLabel('Your name').fill('Maëlle Rivière')
      await ok.click()

      // THEN: the bar's words follow her, and Previous is a button of the design with an edge
      await expect(progress).toHaveAttribute('aria-valuetext', 'Question 2 of 4')
      const previous = page.getByRole('button', { name: 'Previous', exact: true })
      await expect(previous).toBeVisible()
      await expect(previous).toHaveAttribute('data-slot', 'button')
      const previousStyle = await previous.evaluate((element) => {
        const style = getComputedStyle(element)
        return {
          border: parseFloat(style.borderTopWidth),
          background: style.backgroundColor,
          height: element.getBoundingClientRect().height,
        }
      })
      expect(previousStyle.border > 0 || previousStyle.background !== 'rgba(0, 0, 0, 0)').toBe(true)
      expect(previousStyle.height).toBeGreaterThanOrEqual(24)

      // WHEN: a French respondent opens the form and moves on once
      await page.goto('/forms/workshop-feedback?lang=fr')
      const progression = page.getByRole('progressbar', { name: 'Progression' })
      await expect(progression).toHaveAttribute('aria-valuetext', 'Question 1 sur 4')
      await page.getByLabel('Your name').fill('Maëlle Rivière')
      await page.getByRole('button', { name: 'OK', exact: true }).click()

      // THEN: the bar and Previous speak French
      await expect(progression).toHaveAttribute('aria-valuetext', 'Question 2 sur 4')
      await expect(page.getByRole('button', { name: 'Précédent', exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Previous', exact: true })).toHaveCount(0)
    }
  )

  test(
    'APP-FORMS-572: on the first question shown Previous is drawn disabled and announced unavailable, in both languages and at 320 pixels wide, and turns on once the respondent has moved on',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the workshop feedback form, one question at a time, in English and French
      await startServerWithSchema({
        name: 'oq-previous-app',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
          ],
        },
        tables: [feedbackTable],
        forms: [feedbackForm],
      })

      // WHEN: a respondent opens it on a 320 pixel wide phone
      await page.setViewportSize({ width: 320, height: 640 })
      await page.goto('/forms/workshop-feedback')
      await expect(page.getByLabel('Your name')).toBeVisible()

      // THEN: Previous is on screen but disabled, so it is announced unavailable and Tab skips it
      const previous = page.getByRole('button', { name: 'Previous', exact: true })
      await expect(previous).toBeVisible()
      await expect(previous).toBeDisabled()

      // WHEN: she answers and moves on
      await page.getByLabel('Your name').fill('Maëlle Rivière')
      await page.getByRole('button', { name: 'OK', exact: true }).click()
      await expect(page.getByLabel('How many of you came?')).toBeVisible()

      // THEN: Previous turns on, and takes her back to her answer
      await expect(previous).toBeEnabled()
      await previous.click()
      await expect(page.getByLabel('Your name')).toHaveValue('Maëlle Rivière')

      // THEN: back on the first question, Previous is disabled again
      await expect(previous).toBeDisabled()

      // WHEN: a French respondent opens the form
      await page.goto('/forms/workshop-feedback?lang=fr')

      // THEN: « Précédent » is disabled on her first question too
      await expect(page.getByRole('button', { name: 'Précédent', exact: true })).toBeDisabled()
    }
  )
})

// ── Sending the answers ──────────────────────────────────────────────────────
//
// The summary screen sends the form as every other layout does: a file the
// respondent picked travels with the answers, and an answer the server refuses
// is shown again under its own question, never only as a notice above the form.

/** A ceramics residency's applications: a name and a portfolio file. */
const applicationsTable = {
  id: 1,
  name: 'residency_applications',
  fields: [
    { id: 1, name: 'full_name', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'portfolio', type: 'single-attachment' as const, bucket: 'uploads' },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

const applicationForm = {
  id: 1,
  name: 'residency',
  title: 'Apply for the spring residency',
  submitTo: { table: 'residency_applications' },
  layout: 'one-question' as const,
  fields: [
    { kind: 'table-field' as const, column: 'full_name', label: 'Your name', required: true },
    { kind: 'table-field' as const, column: 'portfolio', label: 'Your portfolio' },
  ],
}

/** A studio's newsletter list: one address per subscriber, and a first name. */
const subscribersTable = {
  id: 1,
  name: 'subscribers',
  fields: [
    { id: 1, name: 'email', type: 'email' as const, required: true, unique: true },
    { id: 2, name: 'first_name', type: 'single-line-text' as const },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

const joinForm = {
  id: 1,
  name: 'join',
  title: 'Join the studio letter',
  submitTo: { table: 'subscribers' },
  layout: 'one-question' as const,
  fields: [
    {
      kind: 'table-field' as const,
      column: 'email',
      label: 'Email address',
      required: true,
      takenMessage: 'This address is already on the list.',
    },
    { kind: 'table-field' as const, column: 'first_name', label: 'Your first name' },
  ],
}

test.describe('US-FORMS-ONE-QUESTION-AT-A-TIME: sending the answers', () => {
  test(
    'APP-FORMS-625: a file picked on a one-question form is filed with the answers when the summary is sent',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the residency application, asked one question at a time, its portfolio a file
      await startServerWithSchema({
        name: 'oq-file-app',
        buckets: [{ name: 'uploads' as const }],
        tables: [applicationsTable],
        forms: [applicationForm],
      })
      await page.goto('/forms/residency')
      await page.getByLabel('Your name').fill('Inès Moreau')
      await page.getByRole('button', { name: 'OK', exact: true }).click()

      // WHEN: she picks her portfolio, moves on and sends her answers from the summary
      await page.locator('input[type="file"][name="portfolio"]').setInputFiles({
        name: 'ines-moreau-portfolio.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4 stoneware and porcelain, 2024-2026'),
      })
      await page.getByRole('button', { name: 'OK', exact: true }).click()
      await expect(page.getByText(/Review your answers/i)).toBeVisible()
      await page.getByRole('button', { name: /submit/i }).click()
      await expect(page.getByText(/thanks|submitted|received/i)).toBeVisible()

      // THEN: the application is filed with her name and the file she picked, stored in the bucket
      const { rows } = await executeQuery('SELECT full_name, portfolio FROM residency_applications')
      expect(rows).toHaveLength(1)
      expect(rows[0]?.full_name).toBe('Inès Moreau')
      const stored = rows[0]?.portfolio
      const portfolio = (typeof stored === 'string' ? JSON.parse(stored) : stored) as {
        readonly name: string
        readonly mimeType: string
        readonly size: number
        readonly url: string
      }
      expect(portfolio.name).toBe('ines-moreau-portfolio.pdf')
      expect(portfolio.mimeType).toBe('application/pdf')
      expect(portfolio.size).toBeGreaterThan(0)
      expect(portfolio.url).toMatch(/uploads\//)
    }
  )

  test(
    'APP-FORMS-626: an answer the server refuses on a one-question form is shown again under its own question, kept, marked and focused, and sends once corrected',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the studio letter, asked one question at a time, an address already on the list
      await startServerWithSchema({
        name: 'oq-refused-app',
        tables: [subscribersTable],
        forms: [joinForm],
      })
      await executeQuery(
        "INSERT INTO subscribers (email, first_name) VALUES ('camille@atelier-brume.example', 'Camille')"
      )

      // WHEN: a visitor answers with that same address and sends from the summary
      await page.goto('/forms/join')
      await page.getByLabel('Email address').fill('camille@atelier-brume.example')
      await page.getByRole('button', { name: 'OK', exact: true }).click()
      await page.getByLabel('Your first name').fill('Camille')
      await page.getByRole('button', { name: 'OK', exact: true }).click()
      await expect(page.getByText(/Review your answers/i)).toBeVisible()
      await page.getByRole('button', { name: /submit/i }).click()

      // THEN: the email question is shown again, her answer still in it, marked refused and focused
      const email = page.getByLabel('Email address')
      await expect(email).toBeVisible()
      await expect(email).toHaveValue('camille@atelier-brume.example')
      await expect(email).toHaveAttribute('aria-invalid', 'true')
      await expect(email).toBeFocused()

      // THEN: the reason is drawn under it and announced with it
      await expect(email).toHaveAccessibleDescription(/This address is already on the list\./)
      await expect(page.getByText('This address is already on the list.')).toBeVisible()

      // THEN: nothing new was filed
      const before = await executeQuery('SELECT email FROM subscribers')
      expect(before.rows).toHaveLength(1)

      // WHEN: she corrects her address and sends again
      await email.fill('camille.roux@atelier-brume.example')
      await page.getByRole('button', { name: 'OK', exact: true }).click()
      await page.getByRole('button', { name: 'OK', exact: true }).click()
      await expect(page.getByText(/Review your answers/i)).toBeVisible()
      await page.getByRole('button', { name: /submit/i }).click()
      await expect(page.getByText(/thanks|submitted|received/i)).toBeVisible()

      // THEN: her corrected address is filed beside the first one
      // (compared as a set: each database collates the two addresses in its own order)
      const after = await executeQuery('SELECT email FROM subscribers')
      expect(after.rows.map((row) => String(row.email)).toSorted()).toEqual(
        ['camille.roux@atelier-brume.example', 'camille@atelier-brume.example'].toSorted()
      )
    }
  )
})
