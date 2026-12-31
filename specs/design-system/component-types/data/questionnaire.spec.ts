/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  createTempConfigFile,
  cleanupTempConfigFile,
} from '@/specs/fixtures/cli'
import type { Page } from '@playwright/test'

/**
 * E2E specs for the `questionnaire` component type
 *
 * User Story: US-DESIGN-SYSTEM-COMPONENT-TYPES-DATA-QUESTIONNAIRE
 * Reference: shadcn/ui Questionnaire
 * Source: src/domain/models/app/pages/components/component-types/data/questionnaire.ts
 *
 * One question per screen, answered by choosing, with a count of how many
 * remain. A single choice moves on by itself, a multiple item waits for Next,
 * an optional item offers Skip, and Previous returns with the earlier answer
 * kept. The answers are held in the page and submitted once, at the end,
 * through the form the questionnaire names; a `formRef` naming no form and an
 * item naming no field of it are refused at validation.
 *
 * The write criterion (`-005`) reads the TABLE, not the screen: "nothing is
 * written before the end" is only provable by counting rows between two
 * questions, and "one submission" by counting them after the last.
 */

const answersTable = {
  id: 1,
  name: 'onboarding_answers',
  fields: [
    {
      id: 1,
      name: 'team_size',
      type: 'single-select',
      options: ['1-5', '6-20', '21+'],
    },
    {
      id: 2,
      name: 'tools',
      type: 'multi-select',
      options: ['spreadsheet', 'crm', 'email'],
    },
    { id: 3, name: 'budget_note', type: 'single-line-text' },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
} as const

const onboardingForm = {
  id: 1,
  name: 'onboarding-quiz',
  title: 'Onboarding quiz',
  submitTo: { table: 'onboarding_answers' },
  fields: [
    { kind: 'table-field', column: 'team_size' },
    { kind: 'table-field', column: 'tools' },
    { kind: 'table-field', column: 'budget_note' },
  ],
} as const

const onboardingQuiz = {
  type: 'questionnaire',
  formRef: 'onboarding-quiz',
  submitLabel: 'Finish',
  items: [
    {
      name: 'team_size',
      prompt: 'How many people will use the workspace?',
      choices: [
        { value: '1-5', label: '1 to 5' },
        { value: '6-20', label: '6 to 20' },
        { value: '21+', label: 'More than 20' },
      ],
    },
    {
      name: 'tools',
      prompt: 'Which tools do you use today?',
      multiple: true,
      choices: [
        { value: 'spreadsheet', label: 'Spreadsheets' },
        { value: 'crm', label: 'A CRM' },
        { value: 'email', label: 'Email threads' },
      ],
    },
    {
      name: 'budget_note',
      prompt: 'Anything we should know about your budget?',
      required: false,
      input: { label: 'Budget note', placeholder: 'Optional' },
    },
  ],
}

const buildApp = (questionnaire: unknown = onboardingQuiz) => ({
  name: 'kit-questionnaire-app',
  tables: [answersTable],
  forms: [onboardingForm],
  pages: [
    {
      name: 'Onboarding',
      path: '/onboarding',
      meta: { lang: 'en-US', title: 'Onboarding', description: 'The questionnaire component type' },
      components: [questionnaire],
    },
  ],
})

/** Validate a JSON config through the real CLI, cleaning the temp file up whatever happens. */
const validateConfig = async (config: unknown) => {
  const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    return await captureCliCommand('validate', [configPath])
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/** Answer the first two questions: one team size, then two tools. */
const answerFirstTwo = async (page: Page) => {
  await page.getByRole('radio', { name: '6 to 20' }).click()
  await page.getByRole('checkbox', { name: 'Spreadsheets' }).check()
  await page.getByRole('checkbox', { name: 'A CRM' }).check()
  await page.getByRole('button', { name: 'Next' }).click()
}

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-DATA-QUESTIONNAIRE: questionnaire', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-QUESTIONNAIRE-001: should show one question at a time with the count of questions',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A three-question onboarding quiz
      await startServerWithSchema(buildApp())

      // WHEN: A visitor opens the page
      await page.goto('/onboarding')

      // THEN: The first prompt is shown with its position in the series …
      await expect(page.getByText('How many people will use the workspace?')).toBeVisible()
      await expect(page.getByText('Question 1 of 3')).toBeVisible()

      // … and the later prompts are not on screen yet
      await expect(page.getByText('Which tools do you use today?')).toBeHidden()
      await expect(page.getByText('Anything we should know about your budget?')).toBeHidden()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-QUESTIONNAIRE-002: should move to the next question when a single choice is picked',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The quiz on its first, single-choice question
      await startServerWithSchema(buildApp())
      await page.goto('/onboarding')

      // WHEN: The visitor picks a team size
      await page.getByRole('radio', { name: '6 to 20' }).click()

      // THEN: The second question replaces the first with no Next press
      await expect(page.getByText('Which tools do you use today?')).toBeVisible()
      await expect(page.getByText('Question 2 of 3')).toBeVisible()
      await expect(page.getByText('How many people will use the workspace?')).toBeHidden()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-QUESTIONNAIRE-003: should keep several choices of a multiple item and move on only on Next',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The quiz on its multiple-choice question
      await startServerWithSchema(buildApp())
      await page.goto('/onboarding')
      await page.getByRole('radio', { name: '6 to 20' }).click()

      // WHEN: The visitor ticks two tools
      await page.getByRole('checkbox', { name: 'Spreadsheets' }).check()
      await page.getByRole('checkbox', { name: 'Email threads' }).check()

      // THEN: Both stay checked and the question stays on screen
      await expect(page.getByRole('checkbox', { name: 'Spreadsheets' })).toBeChecked()
      await expect(page.getByRole('checkbox', { name: 'Email threads' })).toBeChecked()
      await expect(page.getByText('Question 2 of 3')).toBeVisible()

      // WHEN: The visitor presses Next
      await page.getByRole('button', { name: 'Next' }).click()

      // THEN: The third question is shown
      await expect(page.getByText('Question 3 of 3')).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-QUESTIONNAIRE-004: should offer Skip on an optional item and not on a required one',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The quiz, whose first item is required by default
      await startServerWithSchema(buildApp())
      await page.goto('/onboarding')

      // THEN: The required first question offers no Skip
      await expect(page.getByRole('button', { name: 'Skip' })).toHaveCount(0)

      // WHEN: The visitor reaches the optional budget question
      await answerFirstTwo(page)

      // THEN: It offers Skip
      await expect(page.getByText('Anything we should know about your budget?')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Skip' })).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-QUESTIONNAIRE-005: should write nothing before the last question and one complete record after it',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: The quiz, with the answers table empty
      await startServerWithSchema(buildApp())
      await page.goto('/onboarding')

      // WHEN: The visitor answers the first two questions
      await answerFirstTwo(page)

      // THEN: Nothing has been written yet — the answers are held in the page
      const midway = await executeQuery('SELECT COUNT(*) AS n FROM onboarding_answers')
      expect(Number(midway.rows[0]?.n)).toBe(0)

      // WHEN: The visitor skips the optional question and finishes
      await page.getByRole('button', { name: 'Skip' }).click()
      await page.getByRole('button', { name: 'Finish' }).click()

      // THEN: Exactly one record holds every answer, the skipped one empty
      await expect
        .poll(async () => {
          const r = await executeQuery('SELECT COUNT(*) AS n FROM onboarding_answers')
          return Number(r.rows[0]?.n)
        })
        .toBe(1)
      const stored = await executeQuery(
        'SELECT team_size, tools, budget_note FROM onboarding_answers'
      )
      const row = stored.rows[0]
      expect(row?.team_size).toBe('6-20')
      expect(JSON.stringify(row?.tools)).toContain('spreadsheet')
      expect(JSON.stringify(row?.tools)).toContain('crm')
      expect(row?.budget_note ?? null).toBeNull()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-QUESTIONNAIRE-006: should return to the earlier question with its answer still chosen',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A visitor who picked a team size and is on the second question
      await startServerWithSchema(buildApp())
      await page.goto('/onboarding')
      await page.getByRole('radio', { name: 'More than 20' }).click()
      await expect(page.getByText('Question 2 of 3')).toBeVisible()

      // WHEN: The visitor presses Previous
      await page.getByRole('button', { name: 'Previous' }).click()

      // THEN: The first question is back, with the earlier choice still selected
      await expect(page.getByText('Question 1 of 3')).toBeVisible()
      await expect(page.getByRole('radio', { name: 'More than 20' })).toBeChecked()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-QUESTIONNAIRE-007: should refuse a formRef naming no form and name the form',
    { tag: ['@spec', '@domain:design-system'] },
    async () => {
      // GIVEN: A questionnaire pointing at a form the app does not declare
      const config = buildApp({ ...onboardingQuiz, formRef: 'onboarding-survey' })

      // WHEN: The config is validated
      const result = await validateConfig(config)

      // THEN: It is refused, quoting the unknown form name back
      expect(result.exitCode).toBe(1)
      expect(result.stdout).not.toContain('Valid configuration')
      expect(result.stderr).toContain('onboarding-survey')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-QUESTIONNAIRE-008: should refuse an item whose name is not a field of the form and name the item',
    { tag: ['@spec', '@domain:design-system'] },
    async () => {
      // GIVEN: A fourth question storing into a field the form does not have
      const config = buildApp({
        ...onboardingQuiz,
        items: [
          ...onboardingQuiz.items,
          {
            name: 'referral_source',
            prompt: 'How did you hear about us?',
            choices: [{ value: 'friend', label: 'A friend' }],
          },
        ],
      })

      // WHEN: The config is validated
      const result = await validateConfig(config)

      // THEN: It is refused, naming the item that has nowhere to be stored
      expect(result.exitCode).toBe(1)
      expect(result.stdout).not.toContain('Valid configuration')
      expect(result.stderr).toContain('referral_source')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-QUESTIONNAIRE-REGRESSION: a new customer answers the onboarding quiz, goes back once, skips the optional question, and one complete record is stored',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      await test.step('Setup: the onboarding quiz over an empty answers table', async () => {
        await startServerWithSchema(buildApp())
        await page.goto('/onboarding')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-QUESTIONNAIRE-001: one question at a time, counted', async () => {
        await expect(page.getByText('Question 1 of 3')).toBeVisible()
        await expect(page.getByText('Which tools do you use today?')).toBeHidden()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-QUESTIONNAIRE-004: a required question offers no Skip', async () => {
        await expect(page.getByRole('button', { name: 'Skip' })).toHaveCount(0)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-QUESTIONNAIRE-002: a single choice moves on', async () => {
        await page.getByRole('radio', { name: 'More than 20' }).click()
        await expect(page.getByText('Question 2 of 3')).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-QUESTIONNAIRE-006: Previous keeps the earlier answer', async () => {
        await page.getByRole('button', { name: 'Previous' }).click()
        await expect(page.getByRole('radio', { name: 'More than 20' })).toBeChecked()
        await page.getByRole('radio', { name: '6 to 20' }).click()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-QUESTIONNAIRE-003: a multiple item keeps several choices', async () => {
        await page.getByRole('checkbox', { name: 'Spreadsheets' }).check()
        await page.getByRole('checkbox', { name: 'A CRM' }).check()
        await expect(page.getByRole('checkbox', { name: 'Spreadsheets' })).toBeChecked()
        await page.getByRole('button', { name: 'Next' }).click()
        await expect(page.getByRole('button', { name: 'Skip' })).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-QUESTIONNAIRE-005: one submission at the end', async () => {
        const midway = await executeQuery('SELECT COUNT(*) AS n FROM onboarding_answers')
        expect(Number(midway.rows[0]?.n)).toBe(0)
        await page.getByRole('button', { name: 'Skip' }).click()
        await page.getByRole('button', { name: 'Finish' }).click()
        await expect
          .poll(async () => {
            const r = await executeQuery('SELECT COUNT(*) AS n FROM onboarding_answers')
            return Number(r.rows[0]?.n)
          })
          .toBe(1)
        const stored = await executeQuery('SELECT team_size FROM onboarding_answers')
        expect(stored.rows[0]?.team_size).toBe('6-20')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-QUESTIONNAIRE-007: an unknown formRef is refused', async () => {
        const result = await validateConfig(
          buildApp({ ...onboardingQuiz, formRef: 'onboarding-survey' })
        )
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('onboarding-survey')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-QUESTIONNAIRE-008: an item outside the form is refused', async () => {
        const result = await validateConfig(
          buildApp({
            ...onboardingQuiz,
            items: [
              ...onboardingQuiz.items,
              {
                name: 'referral_source',
                prompt: 'How did you hear about us?',
                choices: [{ value: 'friend', label: 'A friend' }],
              },
            ],
          })
        )
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('referral_source')
      })
    }
  )
})
