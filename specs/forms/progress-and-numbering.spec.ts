/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Progress and Question Numbers
 *
 * User Story: US-FORMS-PROGRESS-AND-NUMBERING
 *
 * A bakery cooperative surveys its staff each season: a three-step form that
 * says how long it takes, counts the respondent's progress in percent and
 * numbers its questions, renumbering them as a condition shows the kitchen
 * shift question to kitchen staff only.
 */

const staffAnswersTable = {
  id: 1,
  name: 'staff_answers',
  fields: [
    { id: 1, name: 'team', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'years', type: 'integer' as const },
    { id: 3, name: 'kitchen_shift', type: 'single-line-text' as const },
    { id: 4, name: 'workload', type: 'single-line-text' as const },
    { id: 5, name: 'idea', type: 'long-text' as const },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

const bilingual = {
  default: 'en',
  supported: [
    { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
    { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
  ],
} as const

/** The staff survey: three steps, a kitchen shift question shown to kitchen staff only. */
const staffSurveyApp = (display: Readonly<Record<string, unknown>>, extra = {}) =>
  ({
    name: 'bakery-staff-survey',
    languages: bilingual,
    tables: [staffAnswersTable],
    forms: [
      {
        id: 1,
        name: 'staff-survey',
        title: 'Staff survey',
        layout: 'multi-step',
        submitTo: { table: 'staff_answers' },
        display,
        fields: [
          { kind: 'table-field', column: 'team', label: 'Your team', required: true },
          { kind: 'table-field', column: 'years', label: 'Years with us' },
          {
            kind: 'table-field',
            column: 'kitchen_shift',
            label: 'Preferred shift',
            visibleWhen: { field: 'team', operator: 'eq', value: 'kitchen' },
          },
          { kind: 'table-field', column: 'workload', label: 'Your workload' },
          { kind: 'table-field', column: 'idea', label: 'One idea for next season' },
        ],
        steps: [
          { id: 'you', title: 'About you', fields: ['team', 'years'] },
          { id: 'work', title: 'Your work', fields: ['kitchen_shift', 'workload'] },
          { id: 'ideas', title: 'Ideas', fields: ['idea'] },
        ],
        ...extra,
      },
    ],
  }) as const

/** The line a multi-step form writes its progress in. */
const progressLine = (page: Page) => page.locator('[data-form-progress]')

/** PROGRESS-AND-NUMBERING-001: the percentage over three steps and the review page. */
const expectPercentAcrossTheSteps = async (page: Page): Promise<void> => {
  await page.goto('/forms/staff-survey')
  await expect(progressLine(page)).toHaveText('0% done')
  await expect(progressLine(page)).toHaveAttribute('role', 'status')
  await page.getByLabel('Your team').fill('front')
  await page.getByRole('button', { name: 'Next' }).click()
  await expect(progressLine(page)).toHaveText('33% done')
  await page.getByRole('button', { name: 'Next' }).click()
  await expect(progressLine(page)).toHaveText('66% done')
  await page.getByRole('button', { name: 'Review answers' }).click()
  await expect(progressLine(page)).toHaveText('100% done')
}

/** PROGRESS-AND-NUMBERING-003: the duration under the title, in English. */
const expectDurationUnderTheTitle = async (page: Page): Promise<void> => {
  await page.goto('/forms/staff-survey')
  const title = page.getByRole('heading', { level: 1, name: 'Staff survey' })
  await expect(title).toBeVisible()
  await expect(page.getByText('Takes about 6 minutes')).toBeVisible()
}

/** A one-page booking form whose questions are numbered, among a section, a hidden field and a calculation. */
const numberedBookingApp = {
  name: 'bakery-workshop',
  tables: [
    {
      id: 1,
      name: 'workshop_bookings',
      fields: [
        { id: 1, name: 'guest_name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'email', type: 'email' as const, required: true },
        { id: 3, name: 'source', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'bread-workshop',
      title: 'Book the bread workshop',
      submitTo: { table: 'workshop_bookings' },
      display: { questionNumbers: true },
      fields: [
        { kind: 'section', heading: 'About you' },
        { kind: 'table-field', column: 'guest_name', label: 'Your name', required: true },
        { kind: 'table-field', column: 'email', label: 'Email', required: true },
        { kind: 'table-field', column: 'source', hidden: true, defaultValue: 'poster' },
        { kind: 'section', heading: 'Your group' },
        { kind: 'standalone', name: 'adults', inputType: 'number', label: 'Adults' },
        { kind: 'standalone', name: 'children', inputType: 'number', label: 'Children' },
        {
          kind: 'calculation',
          name: 'guests',
          label: 'Guests',
          formula: '{{add adults children}}',
        },
      ],
    },
  ],
} as const

/** PROGRESS-AND-NUMBERING-005: what is numbered, and what is not. */
const expectQuestionsNumbered = async (page: Page): Promise<void> => {
  await page.goto('/forms/bread-workshop')
  await expect(page.getByRole('textbox', { name: '1. Your name' })).toBeVisible()
  await expect(page.getByRole('textbox', { name: '2. Email' })).toBeVisible()
  await expect(page.getByRole('spinbutton', { name: '3. Adults' })).toBeVisible()
  await expect(page.getByRole('spinbutton', { name: '4. Children' })).toBeVisible()
  await expect(page.getByText('About you', { exact: true })).toBeVisible()
  await expect(page.getByText(/^\d+\. About you$/)).toHaveCount(0)
  await expect(page.getByText(/^\d+\. Guests$/)).toHaveCount(0)
}

test.describe('US-FORMS-PROGRESS-AND-NUMBERING: progress, duration and question numbers', () => {
  test(
    'APP-FORMS-PROGRESS-AND-NUMBERING-001: a multi-step form in percent reads 0% done, then 33% done on the second of three steps, 100% on its review page, and 33 % effectué in French',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The staff survey, counting its progress in percent, ending on a review page
      await startServerWithSchema(
        staffSurveyApp({ progress: { format: 'percent' } }, { review: { enabled: true } })
      )

      // WHEN: A respondent goes through its three steps to the review
      // THEN: The line, a status, reads 0%, 33%, 66% and 100% done
      await expectPercentAcrossTheSteps(page)

      // WHEN: A French respondent reaches the second step
      await page.goto('/forms/staff-survey?lang=fr')
      await expect(progressLine(page)).toHaveText('0 % effectué')
      await page.getByLabel('Your team').fill('vente')
      await page.getByRole('button', { name: 'Suivant' }).click()

      // THEN: It reads in French
      await expect(progressLine(page)).toHaveText('33 % effectué')
    }
  )

  test(
    "APP-FORMS-PROGRESS-AND-NUMBERING-002: with a bar, a multi-step form draws a progress bar valued at the percentage and named by the line's words, and a shorter path recomputes it",
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The staff survey with a bar, where the delivery team skips the work step
      await startServerWithSchema(
        staffSurveyApp(
          { progress: { format: 'percent', bar: true } },
          {
            steps: [
              {
                id: 'you',
                title: 'About you',
                fields: ['team', 'years'],
                goToWhen: [
                  { when: { field: 'team', operator: 'eq', value: 'delivery' }, goTo: 'ideas' },
                ],
              },
              { id: 'work', title: 'Your work', fields: ['kitchen_shift', 'workload'] },
              { id: 'ideas', title: 'Ideas', fields: ['idea'] },
            ],
          }
        )
      )

      // WHEN: A front-of-house respondent reaches the second step
      await page.goto('/forms/staff-survey')
      const bar = page.getByRole('progressbar')
      await expect(bar).toHaveAttribute('aria-valuenow', '0')
      await page.getByLabel('Your team').fill('front')
      await page.getByRole('button', { name: 'Next' }).click()

      // THEN: The bar is at 33, its text the line's words
      await expect(bar).toHaveAttribute('aria-valuenow', '33')
      await expect(bar).toHaveAttribute('aria-valuetext', '33% done')

      // WHEN: A delivery driver answers, her path skipping the work step
      await page.goto('/forms/staff-survey')
      await page.getByLabel('Your team').fill('delivery')
      await page.getByRole('button', { name: 'Next' }).click()

      // THEN: She is on the last of two steps: half done
      await expect(page.getByLabel('One idea for next season')).toBeVisible()
      await expect(progressLine(page)).toHaveText('50% done')
      await expect(bar).toHaveAttribute('aria-valuenow', '50')
    }
  )

  test(
    'APP-FORMS-PROGRESS-AND-NUMBERING-003: timeToComplete prints Takes about 6 minutes under the title, on the welcome screen and without JavaScript, and Environ 6 minutes in French',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, browser, startServerWithSchema }) => {
      // GIVEN: The staff survey, estimated at six minutes
      await startServerWithSchema(staffSurveyApp({ timeToComplete: '6m' }))

      // WHEN: A respondent opens it
      // THEN: The duration is under its title
      await expectDurationUnderTheTitle(page)

      // WHEN: She opens it in French
      await page.goto('/forms/staff-survey?lang=fr')

      // THEN: It reads in French
      await expect(page.getByText('Environ 6 minutes')).toBeVisible()

      // WHEN: A respondent without JavaScript opens it
      const noScript = await browser.newContext({
        baseURL: new URL(page.url()).origin,
        javaScriptEnabled: false,
      })
      const still = await noScript.newPage()
      await still.goto('/forms/staff-survey')

      // THEN: The duration is printed too
      await expect(still.getByText('Takes about 6 minutes')).toBeVisible()
      await noScript.close()

      // GIVEN: The same survey opening on a welcome screen
      await startServerWithSchema(
        staffSurveyApp({ timeToComplete: '6m', welcome: { startLabel: 'Begin' } }),
        { freshDatabase: true }
      )

      // WHEN: A respondent opens it
      await page.goto('/forms/staff-survey')

      // THEN: The welcome says how long it takes, before she starts
      await expect(page.getByRole('button', { name: 'Begin' })).toBeVisible()
      await expect(page.getByText('Takes about 6 minutes')).toBeVisible()
    }
  )

  test(
    'APP-FORMS-PROGRESS-AND-NUMBERING-004: progress on a single-page form, a duration beside a time limit, and a duration outside 1 to 120 minutes or not in minutes are refused when the config is read',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Display settings that cannot be honoured
      const singlePage = staffSurveyApp(
        { progress: { format: 'percent' } },
        { layout: 'single-page' }
      )
      const beside = staffSurveyApp(
        { timeToComplete: '6m' },
        { availability: { timeLimit: '20m' } }
      )

      // WHEN: Each is booted
      // THEN: Each is refused, naming the form and the setting
      await expect(startServerWithSchema(singlePage)).rejects.toThrow(/staff-survey[\s\S]*progress/)
      await expect(startServerWithSchema(beside)).rejects.toThrow(
        /staff-survey[\s\S]*timeToComplete[\s\S]*timeLimit/
      )
      await expect(
        startServerWithSchema(staffSurveyApp({ timeToComplete: '121m' }))
      ).rejects.toThrow(/time to complete/)
      await expect(
        startServerWithSchema(staffSurveyApp({ timeToComplete: '6 minutes' }))
      ).rejects.toThrow(/time to complete/)
    }
  )

  test(
    "APP-FORMS-PROGRESS-AND-NUMBERING-005: with questionNumbers each question's label and accessible name begin with its number, sections, hidden fields and calculations are not numbered, and an error names the field by its label alone",
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: The bread workshop booking, its questions numbered
      await startServerWithSchema(numberedBookingApp)

      // WHEN: A guest opens it
      // THEN: The four questions are numbered 1 to 4, the sections and the total are not
      await expectQuestionsNumbered(page)

      // WHEN: She sends an address with no domain, which the server refuses
      await page.getByRole('textbox', { name: '1. Your name' }).fill('Nadia Benali')
      const email = page.getByRole('textbox', { name: '2. Email' })
      await email.fill('nadia@lecomptoir')
      await page.getByRole('button', { name: 'Submit' }).click()

      // THEN: The error names the field by its label, without its number
      await expect(email).toHaveAttribute('aria-invalid', 'true')
      await expect(email).toHaveAccessibleDescription(/Email/)
      await expect(email).not.toHaveAccessibleDescription(/\d+\. Email/)

      // WHEN: She corrects it and sends
      await email.fill('nadia@lecomptoir.example')
      await page.getByRole('button', { name: 'Submit' }).click()

      // THEN: The answer is stored as written, no number in it
      await expect
        .poll(
          async () =>
            (await executeQuery('SELECT COUNT(*)::int AS count FROM workshop_bookings')).count
        )
        .toBe(1)
      const row = await executeQuery('SELECT guest_name, source FROM workshop_bookings')
      expect(row.guest_name).toBe('Nadia Benali')
      expect(row.source).toBe('poster')
    }
  )

  test(
    'APP-FORMS-PROGRESS-AND-NUMBERING-006: numbers run on across the steps, and a question a condition hides takes no number, the questions after it renumbering when it appears',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The staff survey, its questions numbered
      await startServerWithSchema(staffSurveyApp({ questionNumbers: true }))

      // WHEN: A front-of-house respondent answers the first step
      await page.goto('/forms/staff-survey')
      await expect(page.getByRole('textbox', { name: '1. Your team' })).toBeVisible()
      await expect(page.getByRole('spinbutton', { name: '2. Years with us' })).toBeVisible()
      await page.getByRole('textbox', { name: '1. Your team' }).fill('front')
      await page.getByRole('button', { name: 'Next' }).click()

      // THEN: The second step goes on at 3, the hidden shift question taking no number
      await expect(page.getByRole('textbox', { name: '3. Your workload' })).toBeVisible()
      await expect(page.getByLabel(/Preferred shift/)).toBeHidden()

      // WHEN: She goes back and answers kitchen, which shows the shift question
      await page.getByRole('button', { name: 'Previous' }).click()
      await page.getByRole('textbox', { name: '1. Your team' }).fill('kitchen')
      await page.getByRole('button', { name: 'Next' }).click()

      // THEN: The shift question is 3 and the workload moves to 4
      await expect(page.getByRole('textbox', { name: '3. Preferred shift' })).toBeVisible()
      await expect(page.getByRole('textbox', { name: '4. Your workload' })).toBeVisible()

      // WHEN: She moves on to the last step
      await page.getByRole('button', { name: 'Next' }).click()

      // THEN: The idea question is 5
      await expect(page.getByRole('textbox', { name: '5. One idea for next season' })).toBeVisible()
    }
  )

  test(
    'APP-FORMS-PROGRESS-AND-NUMBERING-007: a reset success or a reset action beside oneResponsePer is refused, while a success page and a message offer no way to send another answer',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Forms that allow one answer per browser yet invite another
      const resetSuccess = staffSurveyApp(
        {},
        { availability: { oneResponsePer: 'browser' }, onSuccess: { type: 'reset' } }
      )
      const resetAction = staffSurveyApp(
        {},
        {
          availability: { oneResponsePer: 'browser' },
          onSuccess: {
            type: 'successPage',
            title: 'Thank you',
            actions: [{ label: 'Answer again', action: 'reset' }],
          },
        }
      )

      // WHEN: Each is booted
      // THEN: Each is refused, naming the form and the pair
      await expect(startServerWithSchema(resetSuccess)).rejects.toThrow(
        /staff-survey[\s\S]*reset[\s\S]*oneResponsePer/
      )
      await expect(startServerWithSchema(resetAction)).rejects.toThrow(
        /staff-survey[\s\S]*reset[\s\S]*oneResponsePer/
      )

      // GIVEN: The workshop booking ending on a success page that names no action
      await startServerWithSchema({
        ...numberedBookingApp,
        forms: [
          {
            ...numberedBookingApp.forms[0],
            onSuccess: {
              type: 'successPage',
              title: 'See you at the oven',
              message: 'Bring an apron.',
            },
          },
        ],
      })

      // WHEN: A guest books
      await page.goto('/forms/bread-workshop')
      await page.getByRole('textbox', { name: '1. Your name' }).fill('Odile Perrin')
      await page.getByRole('textbox', { name: '2. Email' }).fill('odile@perrin.example')
      await page.getByRole('button', { name: 'Submit' }).click()

      // THEN: The success page offers no button and no link to send another answer
      await expect(page.getByRole('heading', { name: 'See you at the oven' })).toBeVisible()
      await expect(page.getByRole('button', { name: /another|again/i })).toHaveCount(0)
      await expect(page.getByRole('link', { name: /another|again/i })).toHaveCount(0)
    }
  )

  test(
    'APP-FORMS-PROGRESS-AND-NUMBERING-REGRESSION: a staff survey says how long it takes, counts progress in percent, and a workshop booking numbers its questions',
    { tag: ['@regression', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      await startServerWithSchema(
        staffSurveyApp(
          { progress: { format: 'percent' }, timeToComplete: '6m' },
          { review: { enabled: true } }
        )
      )

      await test.step('APP-FORMS-PROGRESS-AND-NUMBERING-003: the duration is printed under the title', async () => {
        await expectDurationUnderTheTitle(page)
      })

      await test.step('APP-FORMS-PROGRESS-AND-NUMBERING-001: the percentage counts the steps to the review', async () => {
        await expectPercentAcrossTheSteps(page)
      })

      await test.step('APP-FORMS-PROGRESS-AND-NUMBERING-004: progress on a single-page form is refused when the config is read', async () => {
        await expect(
          startServerWithSchema(
            staffSurveyApp({ progress: { format: 'percent' } }, { layout: 'single-page' })
          )
        ).rejects.toThrow(/staff-survey[\s\S]*progress/)
      })

      await test.step('APP-FORMS-PROGRESS-AND-NUMBERING-002: a bar is valued at the percentage of the path', async () => {
        await startServerWithSchema(
          staffSurveyApp({ progress: { format: 'percent', bar: true } }),
          { freshDatabase: true }
        )
        await page.goto('/forms/staff-survey')
        await page.getByLabel('Your team').fill('front')
        await page.getByRole('button', { name: 'Next' }).click()
        const bar = page.getByRole('progressbar')
        await expect(bar).toHaveAttribute('aria-valuenow', '33')
        await expect(bar).toHaveAttribute('aria-valuetext', '33% done')
      })

      await test.step('APP-FORMS-PROGRESS-AND-NUMBERING-005: the booking numbers its questions only', async () => {
        await startServerWithSchema(numberedBookingApp, { freshDatabase: true })
        await expectQuestionsNumbered(page)
      })

      await test.step('APP-FORMS-PROGRESS-AND-NUMBERING-006: numbers run on across the steps, a hidden question taking none', async () => {
        await startServerWithSchema(staffSurveyApp({ questionNumbers: true }), {
          freshDatabase: true,
        })
        await page.goto('/forms/staff-survey')
        await page.getByRole('textbox', { name: '1. Your team' }).fill('front')
        await page.getByRole('button', { name: 'Next' }).click()
        await expect(page.getByRole('textbox', { name: '3. Your workload' })).toBeVisible()
      })

      await test.step('APP-FORMS-PROGRESS-AND-NUMBERING-007: a reset beside one answer per browser is refused', async () => {
        await expect(
          startServerWithSchema(
            staffSurveyApp(
              {},
              { availability: { oneResponsePer: 'browser' }, onSuccess: { type: 'reset' } }
            )
          )
        ).rejects.toThrow(/staff-survey[\s\S]*reset[\s\S]*oneResponsePer/)
      })
    }
  )
})
