/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, getLatestSubmissionByFormName, test } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'
import type { FormQuiz } from '@/domain/models/app/forms'
import type { ExecuteQueryFn, ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E Tests for Quizzes
 *
 * User Story: US-FORMS-QUIZZES
 * Source: docs/user-stories/as-developer/forms/quizzes.md
 * Schema: src/domain/models/app/forms/quiz.ts (`quiz`)
 * Decisions: DEC-1475 (grading), DEC-1476 (release, practice), DEC-1477 (lockdown)
 */

test.use({ serverMode: 'inprocess' })

const safetyTable = {
  id: 1,
  name: 'safety_check',
  fields: [
    { id: 1, name: 'full_name', type: 'single-line-text' as const, required: true },
    {
      id: 2,
      name: 'exit_route',
      type: 'single-select' as const,
      options: ['stairs', 'lift', 'window'],
    },
    {
      id: 3,
      name: 'extinguishers',
      type: 'multi-select' as const,
      options: ['water', 'foam', 'co2', 'sand'],
    },
    { id: 4, name: 'assembly_point', type: 'single-line-text' as const },
    { id: 5, name: 'floors', type: 'integer' as const },
    { id: 6, name: 'score', type: 'integer' as const },
    { id: 7, name: 'released', type: 'checkbox' as const },
    { id: 8, name: 'trainer_note', type: 'long-text' as const },
    { id: 9, name: 'exit_points', type: 'integer' as const },
    { id: 10, name: 'times_left', type: 'integer' as const },
    { id: 11, name: 'profile', type: 'single-line-text' as const },
  ],
}

const safetyFields = [
  { kind: 'table-field' as const, column: 'full_name', label: 'Full name' },
  { kind: 'table-field' as const, column: 'exit_route', label: 'How do you leave the building?' },
  {
    kind: 'table-field' as const,
    column: 'extinguishers',
    label: 'Which extinguishers suit an electrical fire?',
  },
  { kind: 'table-field' as const, column: 'assembly_point', label: 'Where is the assembly point?' },
  { kind: 'table-field' as const, column: 'floors', label: 'How many floors must you go down?' },
]

/** A sentinel accepted answer: if it ever reaches a page, the key leaked. */
const SECRET_ANSWER = 'the north car park by gate seven'
const SECRET_FEEDBACK = 'Lifts stop during a fire alarm, take the stairs.'

/** Seven points in all: 2 + 3 + 1 + 1. */
const safetyQuiz: FormQuiz = {
  questions: [
    {
      name: 'exit_route',
      correct: 'stairs',
      points: 2,
      pointsColumn: 'exit_points',
      feedback: { correct: 'Right: the stairs.', incorrect: SECRET_FEEDBACK },
    },
    { name: 'extinguishers', correct: ['co2', 'sand'], points: 3 },
    { name: 'assembly_point', correct: [SECRET_ANSWER, 'car park'], points: 1 },
    { name: 'floors', correct: 4, points: 1 },
  ],
  scoreColumn: 'score',
}

type FormEncoded = NonNullable<AppEncoded['forms']>[number]
type TableEncoded = NonNullable<AppEncoded['tables']>[number]

const safetyApp = (
  quiz: FormQuiz = safetyQuiz,
  extra: Partial<FormEncoded> = {},
  tableExtra: Partial<TableEncoded> = {}
): AppEncoded & { readonly forms: readonly FormEncoded[] } => ({
  name: 'fire-safety-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [{ ...safetyTable, ...tableExtra }],
  forms: [
    {
      id: 1,
      name: 'fire-safety-check',
      title: 'Fire safety check',
      path: '/fire-check',
      submitTo: { table: 'safety_check' },
      fields: safetyFields,
      quiz,
      onSuccess: { type: 'message' as const, message: 'Thank you for taking the check.' },
      ...extra,
    },
  ],
})

/** The check's table with one column changed. */
const withColumn = (name: string, change: Record<string, unknown>) => ({
  fields: safetyTable.fields.map((field) =>
    field.name === name ? { ...field, ...change } : field
  ),
})

/** The check's table with one column readable by these roles only. */
const readableBy = (field: string, read: readonly string[]) => ({
  permissions: {
    read: 'all' as const,
    create: 'all' as const,
    update: ['admin'],
    delete: ['admin'],
    fields: [{ field, read }],
  },
})

/** The check's table with the assembly point masked by data protection. */
const maskedPoint = {
  dataProtection: [
    { detect: 'iban' as const, fields: ['assembly_point'], action: 'mask' as const },
  ],
}

/** Every right answer: seven points. */
const allRight = {
  full_name: 'Amara Okafor',
  exit_route: 'stairs',
  extinguishers: ['co2', 'sand'],
  assembly_point: '  Car Park ',
  floors: 4,
}

const submit = (request: APIRequestContext, data: Record<string, unknown>) =>
  request.post('/api/forms/fire-safety-check/submissions', { data })

const storedScores = async (executeQuery: ExecuteQueryFn) =>
  (await executeQuery('SELECT full_name, score, exit_points FROM safety_check ORDER BY id'))
    .rows as ReadonlyArray<{ full_name: string; score: number | null; exit_points: number | null }>

/**
 * Posts the check as a browser without scripts posts it: the page's own form,
 * its hidden inputs kept, the answers url-encoded (a choice of several sent
 * once per value), the page it posts from named, and no JSON asked for.
 * Answers the response the post gets.
 */
const postWithoutScripts = async (
  page: Page,
  answers: Readonly<Record<string, string | readonly string[]>>
) => {
  await page.goto('/forms/fire-safety-check')
  const { action, hidden } = await page
    .locator('form')
    .first()
    .evaluate((form) => ({
      action: (form as HTMLFormElement).action,
      hidden: Array.from(form.querySelectorAll('input[type="hidden"]')).map((input) => [
        (input as HTMLInputElement).name,
        (input as HTMLInputElement).value,
      ]),
    }))
  const body = new URLSearchParams(hidden.filter(([name]) => name !== ''))
  for (const [name, value] of Object.entries(answers))
    for (const one of typeof value === 'string' ? [value] : value) body.append(name, one)
  return page.request.post(action, {
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      accept: 'text/html',
      // A browser names the page it posts from; the answer draws that page.
      referer: page.url(),
    },
    data: body.toString(),
    maxRedirects: 0,
  })
}

/** Picks one option of a combobox drawn for a choice column. */
const choose = async (page: Page, question: string, option: string): Promise<void> => {
  await page.getByRole('combobox', { name: question }).click()
  await page.getByRole('option', { name: option, exact: true }).click()
  await page.keyboard.press('Escape')
}

/** Answers the whole check in a browser, with the given answers. */
const answerInBrowser = async (
  page: Page,
  answers: {
    readonly name: string
    readonly exit: string
    readonly extinguishers: readonly string[]
    readonly point: string
    readonly floors: string
  },
  submitLabel = 'Submit'
): Promise<void> => {
  await page.getByRole('textbox', { name: 'Full name' }).fill(answers.name)
  await choose(page, 'How do you leave the building?', answers.exit)
  for (const extinguisher of answers.extinguishers)
    await choose(page, 'Which extinguishers suit an electrical fire?', extinguisher)
  await page.getByRole('textbox', { name: 'Where is the assembly point?' }).fill(answers.point)
  await page
    .getByRole('spinbutton', { name: 'How many floors must you go down?' })
    .fill(answers.floors)
  await page.getByRole('button', { name: submitLabel }).click()
}

/** The browser grants the full screen a moment after the click that asked for it. */
const expectFullScreen = (page: Page) =>
  expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true)

const reviewQuiz = {
  ...safetyQuiz,
  release: {
    when: 'review' as const,
    releasedColumn: 'released',
    feedbackColumn: 'trainer_note',
    correctAnswers: true,
  },
}

/** The path of her result page, from a JSON submission's answer. */
const resultPathOf = async (response: Awaited<ReturnType<APIRequestContext['post']>>) => {
  const body = (await response.json()) as { resultUrl?: string }
  expect(body.resultUrl).toMatch(/^\/forms\/fire-safety-check\/result\/[A-Za-z0-9_-]{22,}$/)
  return body.resultUrl!
}

async function expectGradedScoreInBrowser({
  page,
  startServerWithSchema,
  executeQuery,
}: {
  readonly page: Page
  readonly startServerWithSchema: ServerFixtures['startServerWithSchema']
  readonly executeQuery: ExecuteQueryFn
}): Promise<void> {
  await startServerWithSchema(safetyApp(), { freshDatabase: true })
  await page.goto('/forms/fire-safety-check')
  await answerInBrowser(page, {
    name: 'Amara Okafor',
    exit: 'stairs',
    extinguishers: ['co2', 'sand'],
    point: '  Car Park ',
    floors: '4',
  })
  await expect(page.getByText('Thank you for taking the check.')).toBeVisible()
  await page.goto('/forms/fire-safety-check')
  await answerInBrowser(page, {
    name: 'Leo Brandt',
    exit: 'lift',
    extinguishers: ['co2', 'water'],
    point: 'the car park entrance',
    floors: '4',
  })
  await expect(page.getByText('Thank you for taking the check.')).toBeVisible()
  expect(await storedScores(executeQuery)).toEqual([
    { full_name: 'Amara Okafor', score: 7, exit_points: 2 },
    { full_name: 'Leo Brandt', score: 1, exit_points: 0 },
  ])
}

test.describe('US-FORMS-QUIZZES: grading a form as a quiz', () => {
  test(
    'APP-FORMS-QUIZ-001: a respondent answers a quiz in a browser and the score column holds the points of her right answers, each question type compared by its own rule',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a fire-safety check of four graded questions worth seven points
      // WHEN: one respondent answers all four right (the text with spaces and capitals) and another gets only the number right
      // THEN: the score column holds 7 and 1, and the exit question's points column 2 and 0
      await expectGradedScoreInBrowser({ page, startServerWithSchema, executeQuery })
    }
  )

  test(
    'APP-FORMS-QUIZ-002: a score or points value the client sends is ignored, and the stored score is the one the server computed',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the graded fire-safety check
      await startServerWithSchema(safetyApp(), { freshDatabase: true })

      // WHEN: a JSON client sends wrong answers with a score and points of its own
      const forged = await submit(request, {
        full_name: 'Sam Rivera',
        exit_route: 'window',
        extinguishers: ['water'],
        assembly_point: 'the roof',
        floors: 9,
        score: 7,
        exit_points: 2,
      })

      // THEN: the submission is stored with the score the server computed: nothing right, 0
      expect(forged.status()).toBe(201)
      expect(await storedScores(executeQuery)).toEqual([
        { full_name: 'Sam Rivera', score: 0, exit_points: 0 },
      ])
    }
  )

  test(
    'APP-FORMS-QUIZ-003: an ending testing $score is shown to a respondent who reached it and prints her score out of the maximum; a respondent under it gets the form’s onSuccess',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a check passed at 5 points, its ending printing the score
      await startServerWithSchema(
        safetyApp(safetyQuiz, {
          endings: [
            {
              when: { field: '$score', operator: 'gte', value: 5 },
              onSuccess: {
                type: 'message' as const,
                message: 'Passed: {{$score}} out of {{$maxScore}}.',
              },
            },
          ],
          onSuccess: {
            type: 'message' as const,
            message: 'Not yet: {{$score}} out of {{$maxScore}}.',
          },
        }),
        { freshDatabase: true }
      )

      // WHEN: one respondent answers every question right
      await page.goto('/forms/fire-safety-check')
      await answerInBrowser(page, {
        name: 'Amara Okafor',
        exit: 'stairs',
        extinguishers: ['co2', 'sand'],
        point: 'car park',
        floors: '4',
      })

      // THEN: she reads the ending with her score
      await expect(page.getByText('Passed: 7 out of 7.')).toBeVisible()

      // WHEN: another respondent gets only the exit question right
      await page.goto('/forms/fire-safety-check')
      await answerInBrowser(page, {
        name: 'Leo Brandt',
        exit: 'stairs',
        extinguishers: ['water'],
        point: 'the roof',
        floors: '2',
      })

      // THEN: she reads the form's own message, with her score
      await expect(page.getByText('Not yet: 2 out of 7.')).toBeVisible()
    }
  )

  test(
    'APP-FORMS-QUIZ-004: an outcome quiz writes the outcome with the most points into its column, the first listed on a tie, and the ending testing $outcome prints its label',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a two-question outcome quiz, "calm" listed before "active"
      await startServerWithSchema(
        safetyApp(
          {
            questions: [
              { name: 'exit_route', outcomes: { stairs: 'active', lift: 'calm' } },
              { name: 'extinguishers', outcomes: { foam: 'calm', sand: 'active', water: 'calm' } },
            ],
            outcomes: [
              { name: 'calm', label: 'The steady hand' },
              { name: 'active', label: 'The first responder' },
            ],
            outcomeColumn: 'profile',
          },
          {
            endings: [
              {
                when: { field: '$outcome', operator: 'eq', value: 'active' },
                onSuccess: { type: 'message' as const, message: 'You are {{$outcome}}.' },
              },
            ],
          }
        ),
        { freshDatabase: true }
      )

      // WHEN: one respondent leans active (stairs, sand), another ties one each (stairs, foam)
      const active = await submit(request, {
        full_name: 'Amara Okafor',
        exit_route: 'stairs',
        extinguishers: ['sand'],
      })
      const tie = await submit(request, {
        full_name: 'Leo Brandt',
        exit_route: 'stairs',
        extinguishers: ['foam'],
      })

      // THEN: the first is "active" and reads its label, the tie goes to "calm", listed first
      expect(active.status()).toBe(201)
      expect(JSON.stringify(await active.json())).toContain('You are The first responder.')
      expect(tie.status()).toBe(201)
      expect(
        (await executeQuery('SELECT full_name, profile FROM safety_check ORDER BY id')).rows
      ).toEqual([
        { full_name: 'Amara Okafor', profile: 'active' },
        { full_name: 'Leo Brandt', profile: 'calm' },
      ])
    }
  )

  // No address serves the key, whatever draws the form.
  test(
    'APP-FORMS-QUIZ-005: no address of a quiz carries an accepted answer, a feedback sentence or a points value before submission',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: the check, also placed on a page with formRef, and a multi-step copy of it
      await startServerWithSchema(
        {
          ...safetyApp(safetyQuiz, {
            layout: 'multi-step' as const,
            steps: [
              { id: 'who', title: 'Who', fields: ['full_name', 'exit_route'] },
              {
                id: 'answers',
                title: 'Answers',
                fields: ['extinguishers', 'assembly_point', 'floors'],
              },
            ],
          }),
          pages: [
            {
              name: 'training',
              path: '/training',
              components: [{ type: 'form' as const, formRef: 'fire-safety-check' }],
            },
          ],
        },
        { freshDatabase: true }
      )

      // WHEN: every address that draws the form is read
      const bodies = await Promise.all(
        [
          '/forms/fire-safety-check',
          '/fire-check',
          '/forms/fire-safety-check?embed=true',
          '/training',
        ].map(async (path) => {
          const response = await request.get(path)
          expect(response.status(), path).toBe(200)
          return response.text()
        })
      )

      // THEN: none carries the sentinel accepted answer, the feedback or a points value
      for (const body of bodies) {
        expect(body).toContain('How do you leave the building?')
        expect(body).not.toContain(SECRET_ANSWER)
        expect(body).not.toContain(SECRET_FEEDBACK)
        expect(body).not.toMatch(/"points"|"correct"|data-points|data-correct/)
      }
    }
  )

  test(
    'APP-FORMS-QUIZ-006: a JSON client is graded like the page, an edit through the edit link grades again, and a draft writes no score',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the check, editable for a day and resumable
      await startServerWithSchema(safetyApp(safetyQuiz, { editAfterSubmit: { window: '24h' } }), {
        freshDatabase: true,
      })

      // WHEN: a JSON client sends one wrong answer on the exit question
      const sent = await submit(request, { ...allRight, exit_route: 'lift' })
      const { editUrl } = (await sent.json()) as { editUrl: string }

      // THEN: it scores 5
      expect((await storedScores(executeQuery))[0]?.score).toBe(5)

      // WHEN: she corrects the exit question through her edit link
      const token = editUrl.split('/').pop()
      const edited = await request.put(`/api/forms/fire-safety-check/submissions/edit/${token}`, {
        data: { ...allRight },
      })

      // THEN: the edit is graded again: 7, and the exit question's points are 2
      expect(edited.ok()).toBe(true)
      expect(await storedScores(executeQuery)).toEqual([
        { full_name: 'Amara Okafor', score: 7, exit_points: 2 },
      ])

      // GIVEN: the same check, resumable
      await startServerWithSchema(safetyApp(safetyQuiz, { saveAndResume: { enabled: true } }), {
        freshDatabase: true,
      })

      // WHEN: a respondent saves a draft halfway
      const draft = await request.post('/api/forms/fire-safety-check/drafts', {
        data: {
          email: 'leo.brandt@example.org',
          data: { full_name: 'Leo Brandt', exit_route: 'stairs' },
        },
      })

      // THEN: the draft is kept and no score is written anywhere
      expect(draft.ok()).toBe(true)
      expect(await storedScores(executeQuery)).toEqual([])
    }
  )

  test(
    'APP-FORMS-QUIZ-007: an unknown or repeated question, an ungradable question, a right answer the question does not offer, correct beside outcomes, an undeclared outcome or a score column that is not a number column is refused when the config is read',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the check, with one flaw at a time in its quiz
      const refusals: ReadonlyArray<readonly [FormQuiz, RegExp]> = [
        [
          { questions: [{ name: 'evacuation_time', correct: '3' }] },
          /fire-safety-check[\s\S]*evacuation_time/,
        ],
        [
          {
            questions: [
              { name: 'floors', correct: 4 },
              { name: 'floors', correct: 3 },
            ],
          },
          /fire-safety-check[\s\S]*floors[\s\S]*twice/,
        ],
        [
          { questions: [{ name: 'exit_route', correct: 'parachute' }] },
          /fire-safety-check[\s\S]*exit_route[\s\S]*parachute/,
        ],
        [
          {
            questions: [{ name: 'exit_route', correct: 'stairs', outcomes: { stairs: 'calm' } }],
            outcomes: [{ name: 'calm' }, { name: 'active' }],
          },
          /fire-safety-check[\s\S]*exit_route[\s\S]*correct[\s\S]*outcomes/,
        ],
        [
          {
            questions: [{ name: 'exit_route', outcomes: { stairs: 'brave' } }],
            outcomes: [{ name: 'calm' }, { name: 'active' }],
          },
          /fire-safety-check[\s\S]*brave/,
        ],
        [
          { ...safetyQuiz, scoreColumn: 'trainer_note' },
          /fire-safety-check[\s\S]*scoreColumn[\s\S]*trainer_note/,
        ],
        [
          { ...safetyQuiz, scoreColumn: 'floors' },
          /fire-safety-check[\s\S]*scoreColumn[\s\S]*floors/,
        ],
      ]

      // WHEN: each is read
      // THEN: each is refused, naming the form and the question or column
      for (const [quiz, message] of refusals) {
        await expect(startServerWithSchema(safetyApp(quiz))).rejects.toThrow(message)
      }

      // AND: a rating question named in the quiz is refused as ungradable
      await expect(
        startServerWithSchema({
          ...safetyApp({ questions: [{ name: 'confidence', correct: '5' }] }),
          forms: [
            {
              ...safetyApp().forms[0]!,
              fields: [
                ...safetyFields,
                {
                  kind: 'standalone' as const,
                  name: 'confidence',
                  inputType: 'rating' as const,
                  label: 'Confidence',
                },
              ],
              quiz: { questions: [{ name: 'confidence', correct: '5' }] },
            },
          ],
        })
      ).rejects.toThrow(/fire-safety-check[\s\S]*confidence/)
    }
  )

  test(
    'APP-FORMS-QUIZ-008: an ending or a message naming $score or $outcome on a form without a quiz is refused when the config is read',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the check without its quiz
      const { quiz: _quiz, ...plainForm } = safetyApp().forms[0]!
      const plain = (extra: Record<string, unknown>) => ({
        ...safetyApp(),
        forms: [{ ...plainForm, ...extra }],
      })

      // WHEN: an ending tests $score, or the success message prints $outcome
      // THEN: each is refused, naming the form
      await expect(
        startServerWithSchema(
          plain({
            endings: [
              {
                when: { field: '$score', operator: 'gte', value: 5 },
                onSuccess: { type: 'message' as const, message: 'Passed.' },
              },
            ],
          })
        )
      ).rejects.toThrow(/fire-safety-check[\s\S]*\$score/)
      await expect(
        startServerWithSchema(
          plain({ onSuccess: { type: 'message' as const, message: 'You are {{$outcome}}.' } })
        )
      ).rejects.toThrow(/fire-safety-check[\s\S]*\$outcome/)
    }
  )
})

test.describe('US-FORMS-QUIZZES: releasing each respondent’s result', () => {
  test(
    'APP-FORMS-QUIZ-009: with release on submit, the confirmation says her score and her result page lists each answer, whether it was right, its points, its feedback and the right answer she missed',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the check released on submit, with the right answers shown
      await startServerWithSchema(
        safetyApp({ ...safetyQuiz, release: { when: 'submit', correctAnswers: true } }),
        { freshDatabase: true }
      )

      // WHEN: she answers everything right but the exit question
      await page.goto('/forms/fire-safety-check')
      await answerInBrowser(page, {
        name: 'Amara Okafor',
        exit: 'lift',
        extinguishers: ['co2', 'sand'],
        point: 'car park',
        floors: '4',
      })

      // THEN: the confirmation says her score and links her answers
      await expect(page.getByText('Your score: 5 out of 7')).toBeVisible()
      await page.getByRole('link', { name: 'See your answers' }).click()
      await expect(page).toHaveURL(/\/forms\/fire-safety-check\/result\/[A-Za-z0-9_-]{22,}$/)

      // AND: the exit question shows her answer, wrong, 0 points, its feedback and the right answer
      const exit = page.getByRole('group', { name: 'How do you leave the building?' })
      await expect(exit).toContainText('lift')
      await expect(exit).toContainText('Wrong')
      await expect(exit).toContainText('0 points')
      await expect(exit).toContainText(SECRET_FEEDBACK)
      await expect(exit).toContainText('stairs')

      // AND: the extinguisher question shows right, 3 points
      const extinguishers = page.getByRole('group', {
        name: 'Which extinguishers suit an electrical fire?',
      })
      await expect(extinguishers).toContainText('Right')
      await expect(extinguishers).toContainText('3 points')
    }
  )

  test(
    'APP-FORMS-QUIZ-010: with release after review, her result page waits until a reviewer ticks her row, then shows the score the reviewer set and the reviewer’s note',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the check released after review
      await startServerWithSchema(safetyApp(reviewQuiz), { freshDatabase: true })

      // WHEN: she sends her answers and opens her result page
      const resultPath = await resultPathOf(await submit(request, { ...allRight, floors: 3 }))
      await page.goto(resultPath)

      // THEN: the page says her result awaits review and shows no score
      await expect(
        page.getByText('Your result will appear once your answers are reviewed')
      ).toBeVisible()
      await expect(page.getByText(/out of 7/)).toHaveCount(0)

      // WHEN: a reviewer raises her score, writes a note and ticks the row
      await executeQuery(
        `UPDATE safety_check SET score = 7, trainer_note = 'Four floors from the third storey: counted as right.', released = true WHERE full_name = 'Amara Okafor'`
      )
      await page.reload()

      // THEN: the page shows the reviewer's score and note
      await expect(page.getByText('Your score: 7 out of 7')).toBeVisible()
      await expect(
        page.getByText('Four floors from the third storey: counted as right.')
      ).toBeVisible()
    }
  )

  test(
    'APP-FORMS-QUIZ-011: a reviewer grades by question by editing one points column, and the result page shows that question’s points as edited',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the check released on submit, the exit question writing its points column
      await startServerWithSchema(safetyApp({ ...safetyQuiz, release: { when: 'submit' } }), {
        freshDatabase: true,
      })
      const resultPath = await resultPathOf(
        await submit(request, { ...allRight, exit_route: 'window' })
      )

      // WHEN: a reviewer, grading the exit question down the grid, gives it 1 point
      await executeQuery(`UPDATE safety_check SET exit_points = 1 WHERE full_name = 'Amara Okafor'`)
      await page.goto(resultPath)

      // THEN: the exit question shows 1 point
      await expect(
        page.getByRole('group', { name: 'How do you leave the building?' })
      ).toContainText('1 point')
    }
  )

  test(
    'APP-FORMS-QUIZ-012: a wrong, foreign or erased result token and a visitor the password refuses get what an unknown form returns; an admitted reader is served private, no-store and the per-address limit covers the form’s path',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the check and a second quiz, both released on submit
      const released = { ...safetyQuiz, release: { when: 'submit' as const } }
      const base = safetyApp(released)
      await startServerWithSchema(
        {
          ...base,
          forms: [
            ...base.forms,
            {
              ...base.forms[0]!,
              id: 2,
              name: 'first-aid-check',
              title: 'First aid check',
              path: '/first-aid',
            },
          ],
        },
        { freshDatabase: true }
      )
      const mine = await resultPathOf(await submit(request, allRight))
      const token = mine.split('/').pop()!
      const unknownForm = await request.get('/forms/no-such-form')

      // WHEN: a wrong token, her token under another form, and her token once erased are read
      const wrong = await request.get(`/forms/fire-safety-check/result/${token.slice(0, -2)}xx`)
      const foreign = await request.get(`/forms/first-aid-check/result/${token}`)
      const admitted = await request.get(mine)
      await executeQuery(
        `DELETE FROM system.form_submissions WHERE form_name = 'fire-safety-check'`
      )
      const erased = await request.get(mine)

      // THEN: each answers byte for byte as an unknown form; the admitted read was private
      for (const refused of [wrong, foreign, erased]) {
        expect(refused.status()).toBe(unknownForm.status())
        expect(refused.headers()['content-type']).toBe(unknownForm.headers()['content-type'])
        expect(refused.headers()['cache-control']).toBe(unknownForm.headers()['cache-control'])
        expect(await refused.text()).toBe(await unknownForm.text())
      }
      expect(admitted.status()).toBe(200)
      expect(admitted.headers()['cache-control']).toBe('private, no-store')

      // GIVEN: the check behind a shared password, the per-address limit at 4: the
      // form's own address is counted too, so its read and three result reads pass
      await startServerWithSchema(
        {
          ...safetyApp(released, {
            access: { require: 'all' as const, password: '$env.CHECK_PASSWORD' },
          }),
          env: [{ key: 'CHECK_PASSWORD', description: 'Check password', required: true }],
        },
        {
          env: { CHECK_PASSWORD: 'ember-orchard-42', API_IP_RATE_LIMIT: '4' },
          rateLimitWindowSeconds: 60,
          freshDatabase: true,
        }
      )

      // WHEN: a visitor who never typed the password reads a result address under the form's path
      const form = await request.get('/fire-check')
      const statuses: number[] = []
      const first = await request.get(`/fire-check/result/${token}`)
      statuses.push(first.status())
      for (let reading = 0; reading < 3; reading += 1)
        statuses.push((await request.get(`/fire-check/result/${token}`)).status())

      // THEN: she gets what the form's address gives her, and the fourth reading is limited
      expect(first.status()).toBe(form.status())
      expect(statuses.slice(0, 3)).not.toContain(429)
      expect(statuses[3]).toBe(429)
    }
  )

  test(
    'APP-FORMS-QUIZ-013: a reviewer’s note and an answer holding markup are shown as text on the result page',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the check released after review
      await startServerWithSchema(safetyApp(reviewQuiz), { freshDatabase: true })
      const resultPath = await resultPathOf(
        await submit(request, {
          ...allRight,
          assembly_point: '<img src=x onerror="window.__pwned=1">',
        })
      )

      // WHEN: a reviewer writes a note holding markup and releases the row
      await executeQuery(
        `UPDATE safety_check SET trainer_note = '<b>Good</b><script>window.__pwned=2</script>', released = true`
      )
      await page.goto(resultPath)

      // THEN: both are shown as written and no element of them exists
      await expect(page.getByText('<b>Good</b><script>window.__pwned=2</script>')).toBeVisible()
      await expect(page.getByText('<img src=x onerror="window.__pwned=1">')).toBeVisible()
      expect(await page.evaluate(() => (window as { __pwned?: number }).__pwned)).toBeUndefined()
      await expect(page.locator('main b, main img[src="x"]')).toHaveCount(0)
    }
  )

  test(
    'APP-FORMS-QUIZ-014: a release or graded question reading a write-only, masked or role-restricted column, a review release without a checkbox released column, and a feedback column that is not text are refused when the config is read',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the check released after review, its table changed one flaw at a time
      const refusals: ReadonlyArray<readonly [ReturnType<typeof safetyApp>, RegExp]> = [
        [
          safetyApp(reviewQuiz, {}, withColumn('trainer_note', { writeOnly: true })),
          /fire-safety-check[\s\S]*trainer_note/,
        ],
        [
          safetyApp(reviewQuiz, {}, readableBy('score', ['admin'])),
          /fire-safety-check[\s\S]*score/,
        ],
        [
          safetyApp(reviewQuiz, {}, maskedPoint),
          /fire-safety-check[\s\S]*assembly_point[\s\S]*mask/i,
        ],
        [
          safetyApp({ ...safetyQuiz, release: { when: 'review', feedbackColumn: 'trainer_note' } }),
          /fire-safety-check[\s\S]*releasedColumn/,
        ],
        [
          safetyApp({ ...safetyQuiz, release: { when: 'review', releasedColumn: 'trainer_note' } }),
          /fire-safety-check[\s\S]*releasedColumn[\s\S]*trainer_note/,
        ],
        [
          safetyApp({
            ...safetyQuiz,
            release: { when: 'submit', feedbackColumn: 'times_left' },
          }),
          /fire-safety-check[\s\S]*feedbackColumn[\s\S]*times_left/,
        ],
      ]

      // WHEN: each is read
      // THEN: each is refused, naming the form and the column
      for (const [app, message] of refusals) {
        await expect(startServerWithSchema(app)).rejects.toThrow(message)
      }
    }
  )

  test(
    'APP-FORMS-QUIZ-015: a practice quiz’s Check answer button, pressed with the keyboard, says whether the answer is right and shows the right answer; a practice quiz writing a score or released after review is refused',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the check as a practice quiz, writing no column
      const { scoreColumn: _score, ...practiceBase } = safetyQuiz
      const practiceQuiz = {
        ...practiceBase,
        questions: safetyQuiz.questions.map(({ pointsColumn: _points, ...question }) => question),
        practice: true,
      }
      await startServerWithSchema(safetyApp(practiceQuiz), { freshDatabase: true })

      // WHEN: she picks the lift and presses Check answer from the keyboard
      await page.goto('/forms/fire-safety-check')
      await choose(page, 'How do you leave the building?', 'lift')
      const check = page
        .getByRole('group', { name: 'How do you leave the building?' })
        .getByRole('button', { name: 'Check answer' })
      await check.focus()
      await page.keyboard.press('Enter')

      // THEN: the question says the answer is wrong and shows the right one
      const exit = page.getByRole('group', { name: 'How do you leave the building?' })
      await expect(exit.getByRole('status')).toContainText('Wrong')
      await expect(exit.getByRole('status')).toContainText('stairs')
      const box = await check.boundingBox()
      expect(box!.height).toBeGreaterThanOrEqual(24)

      // WHEN: a practice quiz writes a score, or is released after review
      // THEN: each is refused when the config is read
      await expect(
        startServerWithSchema(safetyApp({ ...practiceQuiz, scoreColumn: 'score' }))
      ).rejects.toThrow(/fire-safety-check[\s\S]*practice[\s\S]*scoreColumn/)
      await expect(
        startServerWithSchema(
          safetyApp({
            ...practiceQuiz,
            release: { when: 'review', releasedColumn: 'released' },
          })
        )
      ).rejects.toThrow(/fire-safety-check[\s\S]*practice[\s\S]*review/)
    }
  )

  test(
    'APP-FORMS-QUIZ-016: a results summary for a list of roles shows the share of right answers of a graded question, and the same summary for everyone is refused',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the check summarised for administrators, the exit question named
      await startServerWithSchema(
        safetyApp(safetyQuiz, {
          results: {
            audience: ['admin'],
            minAnswers: 1,
            questions: [{ name: 'exit_route' }],
          },
        }),
        { freshDatabase: true }
      )

      // WHEN: four respondents answer, one of them right, and an administrator reads the summary
      for (const exit of ['stairs', 'lift', 'window', 'lift'])
        await submit(request, { ...allRight, exit_route: exit })
      await createAuthenticatedAdmin({ email: 'trainer@example.org' })
      await page.goto('/forms/fire-safety-check/results')

      // THEN: the exit question shows a quarter answered right
      await expect(page.getByText('Answered correctly: 25%')).toBeVisible()

      // WHEN: the same summary is offered to everyone
      // THEN: it is refused, naming the form and the question
      await expect(
        startServerWithSchema(
          safetyApp(safetyQuiz, {
            results: { audience: 'all', minAnswers: 1, questions: [{ name: 'exit_route' }] },
          })
        )
      ).rejects.toThrow(/fire-safety-check[\s\S]*exit_route/)
    }
  )

  test(
    'APP-FORMS-QUIZ-017: in French the confirmation and the result page are worded in French, and an app’s rewording of the score sentence replaces the English one',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the check released on submit, in English and French, the score sentence reworded in English
      await startServerWithSchema(
        {
          ...safetyApp({ ...safetyQuiz, release: { when: 'submit' } }),
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
            ],
            translations: {
              en: { 'sovrium.form.quizScore': 'You scored {score} of {max}' },
              fr: {},
            },
          },
        },
        { freshDatabase: true }
      )

      // WHEN: she answers in French, all right but the exit question
      await page.goto('/forms/fire-safety-check?lang=fr')
      await answerInBrowser(
        page,
        {
          name: 'Amara Okafor',
          exit: 'lift',
          extinguishers: ['co2', 'sand'],
          point: 'car park',
          floors: '4',
        },
        'Envoyer'
      )

      // THEN: the confirmation and the result page are in French
      await expect(page.getByText('Votre score : 5 sur 7')).toBeVisible()
      await page.getByRole('link', { name: 'Voir vos réponses' }).click()
      await expect(
        page.getByRole('group', { name: 'How do you leave the building?' })
      ).toContainText('Faux')

      // WHEN: she answers in English
      await page.goto('/forms/fire-safety-check')
      await answerInBrowser(page, {
        name: 'Leo Brandt',
        exit: 'stairs',
        extinguishers: ['co2', 'sand'],
        point: 'car park',
        floors: '4',
      })

      // THEN: the app's rewording is used
      await expect(page.getByText('You scored 7 of 7')).toBeVisible()
    }
  )
})

// ---------------------------------------------------------------------------
// What a respondent may see and write of her own grade (DEC-1486)
// ---------------------------------------------------------------------------

/** The check in English only, with one translated sentence of its own. */
const englishWith = (translations: Readonly<Record<string, string>>) => ({
  default: 'en',
  supported: [{ code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const }],
  translations: { en: translations },
})

/** A standalone question of the check, written to a column through `submitTo.mapping`. */
const mappedOnto = (
  column: string,
  question: { readonly name: string; readonly inputType: 'short-text' | 'checkbox' | 'number' }
): Partial<FormEncoded> => ({
  submitTo: { table: 'safety_check', mapping: { [question.name]: column } },
  fields: [
    ...safetyFields,
    { kind: 'standalone' as const, ...question, label: `Your own ${column}` },
  ],
})

/** The assembly-point question, as a page draws it. */
const assemblyPoint = (on: Page) =>
  on.getByRole('textbox', { name: 'Where is the assembly point?' })

test.describe('US-FORMS-QUIZZES: limits, refusals and releases', () => {
  test(
    'APP-FORMS-QUIZ-021: on a quiz taking one answer per account and released after review, her result page waits for the review, then shows her score once a reviewer ticks her row',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the check for signed-in staff, one answer each, released after review
      await startServerWithSchema(
        safetyApp(reviewQuiz, {
          access: { require: 'authenticated' as const },
          availability: { oneResponsePer: 'account' as const },
        }),
        { freshDatabase: true }
      )
      await createAuthenticatedUser({ email: 'amara@fire-drill.example', name: 'Amara Okafor' })

      // WHEN: she sends her answers, one floor short, and opens her result page
      const resultPath = await resultPathOf(
        await page.request.post('/api/forms/fire-safety-check/submissions', {
          data: { ...allRight, floors: 3 },
        })
      )
      await page.goto(resultPath)

      // THEN: the page says her result awaits review
      await expect(
        page.getByText('Your result will appear once your answers are reviewed')
      ).toBeVisible()

      // WHEN: a reviewer checks her answers, keeps the score and ticks her row
      await executeQuery(
        `UPDATE safety_check SET trainer_note = 'Count the ground floor next time.', released = true WHERE full_name = 'Amara Okafor'`
      )
      await page.reload()

      // THEN: the page shows the score her row holds and the reviewer's note
      await expect(page.getByText('Your score: 6 out of 7')).toBeVisible()
      await expect(page.getByText('Count the ground floor next time.')).toBeVisible()
    }
  )

  test(
    'APP-FORMS-QUIZ-022: on a quiz with a submission cap, the stored submission keeps her score and its maximum, and an edit through the edit link writes the new score into the score column',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the check open to fifty answers, each editable for a day
      await startServerWithSchema(
        safetyApp(safetyQuiz, {
          availability: { maxSubmissions: 50 },
          editAfterSubmit: { window: '24h' },
        }),
        { freshDatabase: true }
      )

      // WHEN: she sends her answers one floor short
      const sent = await submit(request, { ...allRight, floors: 3 })
      expect(sent.status()).toBe(201)
      const { editUrl } = (await sent.json()) as { editUrl: string }

      // THEN: the stored submission holds her score of 6 out of 7
      expect(
        (
          await executeQuery(
            `SELECT data->>'$score' AS score, data->>'$maxScore' AS max FROM system.form_submissions WHERE form_name = 'fire-safety-check'`
          )
        ).rows
      ).toEqual([{ score: '6', max: '7' }])

      // WHEN: she corrects the floors through her edit link
      const token = editUrl.split('/').pop()
      const edited = await request.put(`/api/forms/fire-safety-check/submissions/edit/${token}`, {
        data: allRight,
      })
      expect(edited.status()).toBe(200)

      // THEN: her row now holds 7, regraded by the server
      expect(await storedScores(executeQuery)).toEqual([
        { full_name: 'Amara Okafor', score: 7, exit_points: 2 },
      ])
    }
  )

  test(
    'APP-FORMS-QUIZ-023: editAfterSubmit beside a released or practice quiz is refused when the config is read, and a quiz with neither boots beside it',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the check, editable for a day, released on submit, after review, or as practice
      const editable = { editAfterSubmit: { window: '24h' } }
      const { scoreColumn: _score, ...practiceBase } = safetyQuiz
      const practiceQuiz = {
        ...practiceBase,
        questions: safetyQuiz.questions.map(({ pointsColumn: _points, ...question }) => question),
        practice: true,
      }

      // WHEN: each is read
      // THEN: each is refused, naming the form, the edit link and what it sits beside
      await expect(
        startServerWithSchema(
          safetyApp({ ...safetyQuiz, release: { when: 'submit' as const } }, editable)
        )
      ).rejects.toThrow(/fire-safety-check[\s\S]*editAfterSubmit[\s\S]*release/)
      await expect(startServerWithSchema(safetyApp(reviewQuiz, editable))).rejects.toThrow(
        /fire-safety-check[\s\S]*editAfterSubmit[\s\S]*release/
      )
      await expect(startServerWithSchema(safetyApp(practiceQuiz, editable))).rejects.toThrow(
        /fire-safety-check[\s\S]*editAfterSubmit[\s\S]*practice/
      )

      // AND: the graded check with neither boots beside the edit link
      await startServerWithSchema(safetyApp(safetyQuiz, editable), { freshDatabase: true })
    }
  )

  test(
    'APP-FORMS-QUIZ-024: a question bound or mapped to a column the server or the reviewer writes, and an outcome column on a quiz without outcomes, are refused when the config is read',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the check released after review and locked, with one question of its own
      // written onto a column the server or the reviewer writes, one at a time
      const lockedReview = {
        ...reviewQuiz,
        lockdown: { fullscreen: true, leftColumn: 'times_left' },
      }
      const refusals: ReadonlyArray<readonly [Partial<FormEncoded>, RegExp]> = [
        [
          mappedOnto('released', { name: 'my_release', inputType: 'checkbox' }),
          /fire-safety-check[\s\S]*released/,
        ],
        [
          mappedOnto('trainer_note', { name: 'my_note', inputType: 'short-text' }),
          /fire-safety-check[\s\S]*trainer_note/,
        ],
        [
          mappedOnto('score', { name: 'my_score', inputType: 'number' }),
          /fire-safety-check[\s\S]*score/,
        ],
        [
          mappedOnto('exit_points', { name: 'my_points', inputType: 'number' }),
          /fire-safety-check[\s\S]*exit_points/,
        ],
        [
          mappedOnto('times_left', { name: 'my_exits', inputType: 'number' }),
          /fire-safety-check[\s\S]*times_left/,
        ],
      ]

      // WHEN: each is read
      // THEN: each is refused, naming the form and the column
      for (const [extra, message] of refusals) {
        await expect(startServerWithSchema(safetyApp(lockedReview, extra))).rejects.toThrow(message)
      }

      // AND: a graded quiz naming an outcome column without outcomes is refused too
      await expect(
        startServerWithSchema(safetyApp({ ...safetyQuiz, outcomeColumn: 'profile' }))
      ).rejects.toThrow(/fire-safety-check[\s\S]*outcomeColumn[\s\S]*outcomes/)
    }
  )

  test(
    'APP-FORMS-QUIZ-025: with full screen and scripts running no question shows until Start the quiz is pressed, and without scripts every question shows at once',
    { tag: ['@spec', '@domain:forms'] },
    async ({ browser, page, startServerWithSchema }) => {
      // GIVEN: the check in locked mode
      await startServerWithSchema(safetyApp({ ...safetyQuiz, lockdown: { fullscreen: true } }), {
        freshDatabase: true,
      })

      // WHEN: she opens the quiz with scripts running
      await page.goto('/forms/fire-safety-check')

      // THEN: the start button shows and the questions do not
      await expect(page.getByRole('button', { name: 'Start the quiz' })).toBeVisible()
      await expect(assemblyPoint(page)).toBeHidden()

      // WHEN: she presses Start the quiz
      await page.getByRole('button', { name: 'Start the quiz' }).click()

      // THEN: the full screen is asked for and the questions show
      await expectFullScreen(page)
      await expect(assemblyPoint(page)).toBeVisible()

      // WHEN: a respondent without scripts opens the quiz
      const noScript = await browser.newContext({
        baseURL: new URL(page.url()).origin,
        javaScriptEnabled: false,
      })
      const plain = await noScript.newPage()
      await plain.goto('/forms/fire-safety-check')

      // THEN: every question shows at once
      await expect(assemblyPoint(plain)).toBeVisible()
      await noScript.close()
    }
  )

  test(
    'APP-FORMS-QUIZ-026: beside a release after review a message printing the score and an ending testing it are refused, and on a form without a quiz a translated message printing a quiz token is refused',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the check released after review, telling the score before the review one way at a time
      const tellsEarly: ReadonlyArray<Partial<FormEncoded>> = [
        { onSuccess: { type: 'message' as const, message: 'You scored {{$score}}.' } },
        {
          endings: [
            {
              when: { field: '$score', operator: 'gte', value: 5 },
              onSuccess: { type: 'message' as const, message: 'Well done.' },
            },
          ],
        },
        {
          endings: [
            {
              when: { field: 'full_name', operator: 'notEmpty' },
              onSuccess: { type: 'message' as const, message: 'Out of {{$maxScore}}.' },
            },
          ],
        },
      ]

      // WHEN: each is read
      // THEN: each is refused, naming the form and the review
      for (const extra of tellsEarly) {
        await expect(startServerWithSchema(safetyApp(reviewQuiz, extra))).rejects.toThrow(
          /fire-safety-check[\s\S]*\$(score|maxScore)[\s\S]*review/
        )
      }

      // GIVEN: the check without its quiz, thanking through a translation that prints the score
      const { quiz: _quiz, ...plainForm } = safetyApp().forms[0]!

      // WHEN: it is read
      // THEN: it is refused as the literal message is, naming the form and the token
      await expect(
        startServerWithSchema({
          ...safetyApp(),
          languages: englishWith({ checkThanks: 'Thank you, you scored {{$score}}.' }),
          forms: [
            {
              ...plainForm,
              onSuccess: { type: 'message' as const, message: '$t:checkThanks' },
            },
          ],
        })
      ).rejects.toThrow(/fire-safety-check[\s\S]*\$score/)
    }
  )

  test(
    'APP-FORMS-QUIZ-027: a success message given as a translation key prints her score and its maximum',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the check thanking through a translated sentence printing the score
      await startServerWithSchema(
        {
          ...safetyApp(safetyQuiz, {
            onSuccess: { type: 'message' as const, message: '$t:checkThanks' },
          }),
          languages: englishWith({ checkThanks: 'You scored {{$score}} of {{$maxScore}}.' }),
        },
        { freshDatabase: true }
      )

      // WHEN: she answers in a browser, one floor short
      await page.goto('/forms/fire-safety-check')
      await answerInBrowser(page, {
        name: 'Amara Okafor',
        exit: 'stairs',
        extinguishers: ['co2', 'sand'],
        point: 'car park',
        floors: '3',
      })

      // THEN: the confirmation prints her score, and no token is left in the page
      await expect(page.getByText('You scored 6 of 7.')).toBeVisible()
      await expect(page.getByText('{{$score}}', { exact: false })).toHaveCount(0)
    }
  )

  test(
    'APP-FORMS-QUIZ-044: a success page whose message prints the grade shows her score and its maximum on the screen, with scripts and without',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, browser, startServerWithSchema }) => {
      // GIVEN: the check thanking on a success page, through a translated sentence printing the score
      await startServerWithSchema(
        {
          ...safetyApp(safetyQuiz, {
            onSuccess: {
              type: 'successPage' as const,
              title: 'Thank you',
              message: '$t:checkThanks',
            },
          }),
          languages: englishWith({ checkThanks: 'You scored {{$score}} of {{$maxScore}}.' }),
        },
        { freshDatabase: true }
      )

      // WHEN: she answers in a browser running scripts, one floor short
      await page.goto('/forms/fire-safety-check')
      await answerInBrowser(page, {
        name: 'Amara Okafor',
        exit: 'stairs',
        extinguishers: ['co2', 'sand'],
        point: 'car park',
        floors: '3',
      })

      // THEN: the success page prints her score, and no token is left on the screen
      await expect(page.getByRole('heading', { name: 'Thank you' })).toBeVisible()
      await expect(page.getByText('You scored 6 of 7.')).toBeVisible()
      await expect(page.getByText('{{$score}}', { exact: false })).toHaveCount(0)

      // WHEN: a colleague's browser without scripts posts the same answers
      const noScript = await browser.newContext({
        baseURL: new URL(page.url()).origin,
        javaScriptEnabled: false,
      })
      const plain = await noScript.newPage()
      const posted = await postWithoutScripts(plain, {
        full_name: 'Tomás Herrera',
        exit_route: 'stairs',
        extinguishers: ['co2', 'sand'],
        assembly_point: 'car park',
        floors: '3',
      })

      // THEN: the post is answered with the success page itself, printing his
      // score, kept out of every cache, and no token is left in it
      expect(posted.status()).toBe(200)
      expect(posted.headers()['cache-control']).toContain('no-store')
      const drawn = await posted.text()
      expect(drawn).toContain('Thank you')
      expect(drawn).toContain('You scored 6 of 7.')
      expect(drawn).not.toContain('{$')
      await noScript.close()
    }
  )

  test(
    'APP-FORMS-QUIZ-028: a release on a form that does not store its submissions is refused when the config is read',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the check released on submit, its submissions not stored
      // WHEN: it is read
      // THEN: it is refused, naming the form and storeSubmission
      await expect(
        startServerWithSchema(
          safetyApp(
            { ...safetyQuiz, release: { when: 'submit' as const } },
            { submitTo: { table: 'safety_check', storeSubmission: false } }
          )
        )
      ).rejects.toThrow(/fire-safety-check[\s\S]*storeSubmission/)
    }
  )

  test(
    'APP-FORMS-QUIZ-029: in an app without accounts the per-address limit counts the readings of a result page',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: the check released on submit, in an app with no accounts, the limit at 4
      const { auth: _auth, ...withoutAuth } = safetyApp({
        ...safetyQuiz,
        release: { when: 'submit' as const },
      })
      await startServerWithSchema(withoutAuth, {
        env: { API_IP_RATE_LIMIT: '4' },
        rateLimitWindowSeconds: 60,
        freshDatabase: true,
      })
      const resultPath = await resultPathOf(await submit(request, allRight))

      // WHEN: the same address reads her result page six times in a row
      const statuses: number[] = []
      for (let reading = 0; reading < 6; reading += 1)
        statuses.push((await request.get(resultPath)).status())

      // THEN: the first reading is served, and the readings past the limit answer 429
      expect(statuses[0]).toBe(200)
      expect(statuses.at(-1)).toBe(429)
    }
  )

  test(
    'APP-FORMS-QUIZ-030: a short-text answer typed with a decomposed accent is right against an accepted answer written with the composed one',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the assembly point graded alone, its accepted answer written with a composed é
      await startServerWithSchema(
        safetyApp({
          questions: [{ name: 'assembly_point', correct: ['Café du Port'], points: 1 }],
          scoreColumn: 'score',
        }),
        { freshDatabase: true }
      )

      // WHEN: she answers with an e followed by a combining accent, in capitals
      const sent = await submit(request, {
        full_name: 'Amara Okafor',
        assembly_point: ' CAFÉ DU PORT ',
      })
      expect(sent.status()).toBe(201)

      // THEN: her answer is right and her score is 1
      expect((await executeQuery('SELECT score FROM safety_check')).rows).toEqual([{ score: 1 }])
    }
  )

  test(
    'APP-FORMS-QUIZ-031: an outcome quiz in which no answer counts towards an outcome has no outcome, and the ending testing an outcome is not chosen',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: an outcome quiz on the exit question, the window counting towards no outcome
      await startServerWithSchema(
        safetyApp(
          {
            questions: [{ name: 'exit_route', outcomes: { stairs: 'active', lift: 'calm' } }],
            outcomes: [
              { name: 'calm', label: 'The steady hand' },
              { name: 'active', label: 'The first responder' },
            ],
            outcomeColumn: 'profile',
          },
          {
            endings: [
              {
                when: { field: '$outcome', operator: 'eq', value: 'calm' },
                onSuccess: { type: 'message' as const, message: 'You are {{$outcome}}.' },
              },
            ],
          }
        ),
        { freshDatabase: true }
      )

      // WHEN: she answers that she would leave by the window
      const sent = await submit(request, { full_name: 'Amara Okafor', exit_route: 'window' })

      // THEN: no ending is chosen, nothing names an outcome, and her row holds no outcome
      expect(sent.status()).toBe(201)
      const answer = (await sent.json()) as { ending?: number; message?: string }
      expect(answer.ending).toBeUndefined()
      expect(JSON.stringify(answer)).not.toContain('The steady hand')
      expect((await executeQuery('SELECT profile FROM safety_check')).rows).toEqual([
        { profile: null },
      ])
    }
  )

  test(
    'APP-FORMS-QUIZ-032: beside the edit link a message printing a quiz token, in any language, and an ending testing the score or the outcome are refused when the config is read',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the graded check, editable for a day and released to no one, telling
      // the respondent her grade one way at a time
      const editable = { editAfterSubmit: { window: '24h' } }
      const tellsHerGrade: ReadonlyArray<Partial<FormEncoded>> = [
        { onSuccess: { type: 'message' as const, message: 'You scored {{$score}}.' } },
        {
          endings: [
            {
              when: { field: '$score', operator: 'gte', value: 6 },
              onSuccess: { type: 'message' as const, message: 'Well done, you passed.' },
            },
          ],
        },
        {
          endings: [
            {
              when: { field: 'full_name', operator: 'notEmpty' },
              onSuccess: { type: 'message' as const, message: 'Out of {{$maxScore}}.' },
            },
          ],
        },
      ]

      // WHEN: each is read beside the edit link
      // THEN: each is refused, naming the form, the edit link and the token
      for (const extra of tellsHerGrade) {
        await expect(
          startServerWithSchema(safetyApp(safetyQuiz, { ...editable, ...extra }))
        ).rejects.toThrow(/fire-safety-check[\s\S]*editAfterSubmit[\s\S]*\$(score|maxScore)/)
      }

      // GIVEN: an outcome quiz, editable, whose ending is chosen by the outcome
      const profileQuiz: FormQuiz = {
        questions: [{ name: 'exit_route', outcomes: { stairs: 'active', lift: 'calm' } }],
        outcomes: [
          { name: 'calm', label: 'The steady hand' },
          { name: 'active', label: 'The first responder' },
        ],
        outcomeColumn: 'profile',
      }

      // WHEN: it is read
      // THEN: it is refused, naming the form, the edit link and the outcome
      await expect(
        startServerWithSchema(
          safetyApp(profileQuiz, {
            ...editable,
            endings: [
              {
                when: { field: '$outcome', operator: 'eq', value: 'calm' },
                onSuccess: { type: 'message' as const, message: 'Thank you.' },
              },
            ],
          })
        )
      ).rejects.toThrow(/fire-safety-check[\s\S]*editAfterSubmit[\s\S]*\$outcome/)

      // GIVEN: the graded check, editable, thanking through a key whose French text
      // alone prints the score
      // WHEN: it is read
      // THEN: it is refused as the literal message is
      await expect(
        startServerWithSchema({
          ...safetyApp(safetyQuiz, {
            ...editable,
            onSuccess: { type: 'message' as const, message: '$t:checkThanks' },
          }),
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
            ],
            translations: {
              en: { checkThanks: 'Thank you for taking the check.' },
              fr: { checkThanks: 'Merci, vous avez obtenu {{$score}}.' },
            },
          },
        })
      ).rejects.toThrow(/fire-safety-check[\s\S]*editAfterSubmit[\s\S]*\$score/)

      // AND: the same check, editable, thanking without a token, boots
      await startServerWithSchema(safetyApp(safetyQuiz, editable), { freshDatabase: true })
    }
  )
})

// ── Answer explanations kept by a reviewer (DEC-1546 points 1 to 4) ─────────

/** The trainer's explanations: one row per explained question, kept by a tick. */
const explanationsTable = {
  id: 2,
  name: 'quiz_explanations',
  fields: [
    { id: 1, name: 'question', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'explanation', type: 'long-text' as const },
    { id: 3, name: 'kept', type: 'checkbox' as const },
  ],
}

const explanationsOf = {
  table: 'quiz_explanations',
  questionColumn: 'question',
  textColumn: 'explanation',
  keptColumn: 'kept',
}

/** A kept explanation, and a draft no respondent may see. */
const KEPT_EXIT = 'Lifts are switched off by the fire alarm; the stairs stay lit and ventilated.'
const DRAFT_EXTINGUISHERS = 'Water conducts electricity, so only the gas and powder kinds are safe.'

/** The check released on submit with the right answers, its explanations read from the table. */
const explainedQuiz: FormQuiz = {
  ...safetyQuiz,
  release: { when: 'submit', correctAnswers: true },
  explanations: explanationsOf,
}

/** The check beside its explanations table. */
const explainedApp = (quiz: FormQuiz = explainedQuiz, extra: Partial<FormEncoded> = {}) => {
  const app = safetyApp(quiz, extra)
  return { ...app, tables: [...(app.tables ?? []), explanationsTable] }
}

/** Writes the trainer's rows: the exit explanation kept, the extinguisher one a draft. */
const writeExplanations = (executeQuery: ExecuteQueryFn) =>
  executeQuery([
    `INSERT INTO quiz_explanations (question, explanation, kept) VALUES ('exit_route', '${KEPT_EXIT}', true)`,
    `INSERT INTO quiz_explanations (question, explanation, kept) VALUES ('extinguishers', '${DRAFT_EXTINGUISHERS}', false)`,
  ])

test.describe('US-FORMS-QUIZZES: answer explanations kept by a reviewer', () => {
  test(
    'APP-FORMS-QUIZ-036: her released result page shows under a graded question the explanation a reviewer kept for it, as written, and nothing for a question whose explanation is a draft or missing',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the check released on submit, its explanations read from the
      // trainer's table: the exit question's kept, the extinguishers' a draft,
      // the assembly point's never written
      await startServerWithSchema(explainedApp(), { freshDatabase: true })
      await writeExplanations(executeQuery)

      // WHEN: she answers and opens her result page
      await page.goto('/forms/fire-safety-check')
      await answerInBrowser(page, {
        name: 'Amara Okafor',
        exit: 'lift',
        extinguishers: ['co2', 'water'],
        point: 'car park',
        floors: '4',
      })
      await page.getByRole('link', { name: 'See your answers' }).click()

      // THEN: the exit question shows the kept explanation
      const exit = page.getByRole('group', { name: 'How do you leave the building?' })
      await expect(exit).toContainText(`Explanation: ${KEPT_EXIT}`)

      // AND: the draft is nowhere on the page, and the extinguisher and assembly
      // questions show no explanation
      await expect(page.locator('body')).not.toContainText(DRAFT_EXTINGUISHERS)
      const extinguishers = page.getByRole('group', {
        name: 'Which extinguishers suit an electrical fire?',
      })
      await expect(extinguishers).not.toContainText('Explanation:')
      await expect(
        page.getByRole('group', { name: 'Where is the assembly point?' })
      ).not.toContainText('Explanation:')

      // AND (control): the extinguisher question still shows her wrong answer
      await expect(extinguishers).toContainText('Wrong')
    }
  )

  test(
    'APP-FORMS-QUIZ-037: an automation whose ai step drafts the text of a new explanation row and whose record step writes it leaves the row unkept, so her result page shows it only once a reviewer ticks the row',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      ai,
    }) => {
      // GIVEN: the check, and an automation drafting an explanation with the AI
      // whenever the trainer adds a row naming a question
      const AI_DRAFT =
        'The assembly point is the car park, far enough from the building for the fire service.'
      await ai.seedResponse('Explain the right answer', AI_DRAFT)
      await startServerWithSchema(
        {
          ...explainedApp(),
          env: [{ key: 'MODEL_API_KEY', default: 'model-account-key' }],
          connections: [
            { name: 'trainer-ai', type: 'bearer' as const, props: { token: '$env.MODEL_API_KEY' } },
          ],
          automations: [
            {
              name: 'draft-explanation',
              trigger: {
                type: 'record' as const,
                table: 'quiz_explanations',
                events: ['create' as const],
              },
              actions: [
                {
                  name: 'draft',
                  type: 'ai' as const,
                  operator: 'generate' as const,
                  props: {
                    connection: 'trainer-ai',
                    prompt:
                      'Explain the right answer to the fire safety question {{trigger.data.record.question}} in one sentence.',
                  },
                },
                {
                  name: 'write',
                  type: 'record' as const,
                  operator: 'update' as const,
                  props: {
                    table: 'quiz_explanations',
                    filter: {
                      conditions: [
                        {
                          field: 'id',
                          operator: 'equals' as const,
                          value: '{{trigger.data.record.id}}',
                        },
                      ],
                    },
                    data: { explanation: '{{steps.draft.text}}' },
                  },
                },
              ],
            },
          ],
        },
        { freshDatabase: true }
      )

      // WHEN: the trainer adds a row for the assembly question
      await createAuthenticatedAdmin({ email: 'trainer@example.org' })
      const added = await request.post('/api/tables/quiz_explanations/records', {
        data: { fields: { question: 'assembly_point' } },
      })
      expect(added.status(), await added.text()).toBe(201)

      // THEN: the AI's draft is written into the row, which stays unkept
      await expect
        .poll(
          async () =>
            (
              await executeQuery(
                `SELECT explanation, COALESCE(kept, false) AS kept FROM quiz_explanations WHERE question = 'assembly_point'`
              )
            ).rows
        )
        .toEqual([{ explanation: AI_DRAFT, kept: false }])

      // WHEN: a respondent answers and opens her result page
      const resultPath = await resultPathOf(
        await submit(request, { ...allRight, assembly_point: 'the lobby' })
      )
      await page.goto(resultPath)

      // THEN: the draft is not shown
      const assembly = page.getByRole('group', { name: 'Where is the assembly point?' })
      await expect(assembly).toContainText('Wrong')
      await expect(page.locator('body')).not.toContainText(AI_DRAFT)

      // WHEN: the trainer ticks the row
      await executeQuery(
        `UPDATE quiz_explanations SET kept = true WHERE question = 'assembly_point'`
      )
      await page.reload()

      // THEN: her page shows it, as the AI wrote it
      await expect(assembly).toContainText(`Explanation: ${AI_DRAFT}`)
    }
  )

  test(
    'APP-FORMS-QUIZ-038: a practice quiz’s check answers the explanation a reviewer kept for the question, and never a draft',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the check as a practice quiz, its explanations read from the table
      const { scoreColumn: _score, ...practiceBase } = safetyQuiz
      await startServerWithSchema(
        explainedApp({
          ...practiceBase,
          questions: safetyQuiz.questions.map(({ pointsColumn: _points, ...q }) => q),
          practice: true,
          explanations: explanationsOf,
        }),
        { freshDatabase: true }
      )
      await writeExplanations(executeQuery)

      // WHEN: a client checks the exit question
      const exit = await request.post('/api/forms/fire-safety-check/check', {
        data: { question: 'exit_route', answer: 'lift' },
      })

      // THEN: the answer carries the kept explanation
      expect(exit.status()).toBe(200)
      expect(((await exit.json()) as { explanation?: string }).explanation).toBe(KEPT_EXIT)

      // WHEN: it checks the extinguisher question, whose explanation is a draft
      const extinguishers = await request.post('/api/forms/fire-safety-check/check', {
        data: { question: 'extinguishers', answer: ['co2'] },
      })

      // THEN: the answer carries no explanation and nothing of the draft
      expect(extinguishers.status()).toBe(200)
      const body = await extinguishers.text()
      expect(body).not.toContain(DRAFT_EXTINGUISHERS)
      expect((JSON.parse(body) as { explanation?: string }).explanation).toBeUndefined()

      // WHEN: a learner checks the exit question in the browser
      await page.goto('/forms/fire-safety-check')
      await choose(page, 'How do you leave the building?', 'lift')
      const exitGroup = page.getByRole('group', { name: 'How do you leave the building?' })
      await exitGroup.getByRole('button', { name: 'Check answer' }).press('Enter')

      // THEN: the check says it is wrong and shows the explanation
      await expect(exitGroup.getByRole('status')).toContainText('Wrong')
      await expect(exitGroup.getByRole('status')).toContainText(KEPT_EXIT)
    }
  )

  test(
    'APP-FORMS-QUIZ-039: no address of the quiz carries a kept explanation before her submission, and on a quiz released after review her result page shows none until her row is released',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the check released after review, its explanations read from the
      // table, and placed on the training page
      await startServerWithSchema(
        {
          ...explainedApp({ ...reviewQuiz, explanations: explanationsOf }),
          pages: [
            {
              name: 'training',
              path: '/training',
              components: [{ type: 'form' as const, formRef: 'fire-safety-check' }],
            },
          ],
        },
        { freshDatabase: true }
      )
      await writeExplanations(executeQuery)

      // WHEN: the form is read at each of its addresses before any answer
      // THEN: none carries the kept explanation
      for (const address of [
        '/forms/fire-safety-check',
        '/fire-check',
        '/forms/fire-safety-check?embed=true',
        '/training',
      ]) {
        const served = await request.get(address)
        expect(served.status(), address).toBe(200)
        const html = await served.text()
        expect(html, address).not.toContain(KEPT_EXIT)
        // (control) the question it explains is on the page
        expect(html, address).toContain('How do you leave the building?')
      }

      // WHEN: she sends her answers and opens her result page before the review
      const resultPath = await resultPathOf(
        await submit(request, { ...allRight, exit_route: 'lift' })
      )
      await page.goto(resultPath)

      // THEN: the page awaits the review and shows no explanation
      await expect(
        page.getByText('Your result will appear once your answers are reviewed')
      ).toBeVisible()
      await expect(page.locator('body')).not.toContainText(KEPT_EXIT)

      // WHEN: a reviewer releases her row
      await executeQuery(`UPDATE safety_check SET released = true WHERE full_name = 'Amara Okafor'`)
      await page.reload()

      // THEN: the exit question shows the kept explanation
      await expect(
        page.getByRole('group', { name: 'How do you leave the building?' })
      ).toContainText(`Explanation: ${KEPT_EXIT}`)
    }
  )

  test(
    'APP-FORMS-QUIZ-040: a kept explanation holding markup is shown as text on her result page, and no element of it is created or run',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the check released on submit, and a kept explanation an AI step
      // wrote with markup in it
      await startServerWithSchema(explainedApp(), { freshDatabase: true })
      const marked =
        'Take the <b id="loud">stairs</b><img id="beacon" src="/x.png" onerror="window.__explained = 1">.'
      await executeQuery(
        `INSERT INTO quiz_explanations (question, explanation, kept) VALUES ('exit_route', '${marked}', true)`
      )

      // WHEN: she answers and opens her result page
      await page.goto('/forms/fire-safety-check')
      await answerInBrowser(page, {
        name: 'Amara Okafor',
        exit: 'lift',
        extinguishers: ['co2', 'sand'],
        point: 'car park',
        floors: '4',
      })
      await page.getByRole('link', { name: 'See your answers' }).click()

      // THEN: the explanation reads as typed, tags included
      const exit = page.getByRole('group', { name: 'How do you leave the building?' })
      await expect(exit).toContainText('Take the <b id="loud">stairs</b>')

      // AND: no element of it was created, and nothing of it ran
      await expect(page.locator('#loud')).toHaveCount(0)
      await expect(page.locator('#beacon')).toHaveCount(0)
      expect(await page.evaluate(() => (window as { __explained?: number }).__explained)).toBe(
        undefined
      )
    }
  )

  test(
    'APP-FORMS-QUIZ-041: explanations naming a missing table, the form’s own table, a missing column or one of the wrong type, or a write-only column, and explanations on a quiz neither released nor practised, are refused when the config is read, naming the form and the table or column',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: explanations pointing each a different wrong way
      const wrong: ReadonlyArray<readonly [FormQuiz, Partial<TableEncoded>, RegExp]> = [
        [
          { ...explainedQuiz, explanations: { ...explanationsOf, table: 'trainer_notes' } },
          {},
          /fire-safety-check[\s\S]*trainer_notes/,
        ],
        [
          { ...explainedQuiz, explanations: { ...explanationsOf, table: 'safety_check' } },
          {},
          /fire-safety-check[\s\S]*safety_check/,
        ],
        [
          { ...explainedQuiz, explanations: { ...explanationsOf, textColumn: 'why' } },
          {},
          /fire-safety-check[\s\S]*why/,
        ],
        [
          { ...explainedQuiz, explanations: { ...explanationsOf, keptColumn: 'explanation' } },
          {},
          /fire-safety-check[\s\S]*explanation/,
        ],
        [
          explainedQuiz,
          {
            fields: explanationsTable.fields.map((field) =>
              field.name === 'explanation' ? { ...field, writeOnly: true } : field
            ),
          },
          /fire-safety-check[\s\S]*explanation/,
        ],
        [
          { ...safetyQuiz, explanations: explanationsOf },
          {},
          /fire-safety-check[\s\S]*explanations[\s\S]*release/,
        ],
      ]

      // WHEN: each is read
      // THEN: each is refused, naming the form and what is wrong
      for (const [quiz, tableChange, message] of wrong) {
        const app = safetyApp(quiz)
        await expect(
          startServerWithSchema({
            ...app,
            tables: [...(app.tables ?? []), { ...explanationsTable, ...tableChange }],
          })
        ).rejects.toThrow(message)
      }

      // AND (control): the explanations as the trainer declared them boot
      await startServerWithSchema(explainedApp(), { freshDatabase: true })
    }
  )

  test(
    'APP-FORMS-QUIZ-042: ticking a row’s kept column publishes its text to the quiz’s respondents, so explanations kept in a table only the trainer may read are shown on her released result page while the table’s drafts stay closed to her',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the check released on submit, its explanations kept in a table
      // only an administrator may read through the records API
      const app = safetyApp(explainedQuiz)
      await startServerWithSchema(
        {
          ...app,
          tables: [
            ...(app.tables ?? []),
            {
              ...explanationsTable,
              permissions: {
                read: ['admin'],
                create: ['admin'],
                update: ['admin'],
                delete: ['admin'],
              },
            },
          ],
        },
        { freshDatabase: true }
      )
      await writeExplanations(executeQuery)

      // WHEN: a visitor who is not signed in reads the explanations table
      const listed = await request.get('/api/tables/quiz_explanations/records')

      // THEN: the table is closed to her, the trainer's draft included
      expect(listed.status()).not.toBe(200)
      expect(await listed.text()).not.toContain(DRAFT_EXTINGUISHERS)

      // WHEN: she answers the check and opens her result page
      await page.goto('/forms/fire-safety-check')
      await answerInBrowser(page, {
        name: 'Amara Okafor',
        exit: 'lift',
        extinguishers: ['co2', 'water'],
        point: 'car park',
        floors: '4',
      })
      await page.getByRole('link', { name: 'See your answers' }).click()

      // THEN: the kept explanation is shown under the exit question
      await expect(
        page.getByRole('group', { name: 'How do you leave the building?' })
      ).toContainText(`Explanation: ${KEPT_EXIT}`)

      // AND (control): the draft is nowhere on her page
      await expect(page.locator('body')).not.toContainText(DRAFT_EXTINGUISHERS)
    }
  )

  test(
    'APP-FORMS-QUIZ-043: two quizzes reading their explanations from one table are refused when the config is read, naming both forms and the table, and two quizzes each with a table of its own boot',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the check, and a yearly refresher of it reading the same explanations table
      const app = explainedApp()
      const [check] = app.forms
      const refresher = {
        ...check!,
        id: 2,
        name: 'fire-safety-refresher',
        title: 'Fire safety refresher',
        path: '/fire-refresher',
      }

      // WHEN: the app is read
      // THEN: it is refused, naming the refresher, the table and the check
      await expect(startServerWithSchema({ ...app, forms: [check!, refresher] })).rejects.toThrow(
        /fire-safety-refresher[\s\S]*quiz_explanations[\s\S]*fire-safety-check/
      )

      // AND (control): the refresher reading a table of its own boots
      await startServerWithSchema(
        {
          ...app,
          tables: [
            ...(app.tables ?? []),
            { ...explanationsTable, id: 3, name: 'refresher_explanations' },
          ],
          forms: [
            check!,
            {
              ...refresher,
              quiz: {
                ...explainedQuiz,
                explanations: { ...explanationsOf, table: 'refresher_explanations' },
              },
            },
          ],
        },
        { freshDatabase: true }
      )
    }
  )
})

test.describe('US-FORMS-QUIZZES: a locked mode', () => {
  const lockedQuiz = {
    ...safetyQuiz,
    lockdown: { fullscreen: true, leftColumn: 'times_left', secureAssessment: true },
  }

  test(
    'APP-FORMS-QUIZ-018: with full screen, Start the quiz asks for the full screen, leaving it twice says so and the left column holds 2; a count that is not a whole number up to 1000 is stored empty',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the check in locked mode
      await startServerWithSchema(safetyApp(lockedQuiz), { freshDatabase: true })

      // WHEN: she starts the quiz
      await page.goto('/forms/fire-safety-check')
      await page.getByRole('button', { name: 'Start the quiz' }).click()

      // THEN: the page is in full screen
      await expectFullScreen(page)

      // WHEN: she leaves the full screen, returns, and leaves it again
      await page.evaluate(() => document.exitFullscreen())
      await page.getByRole('button', { name: 'Return to full screen' }).click()
      await expectFullScreen(page)
      await page.evaluate(() => document.exitFullscreen())

      // THEN: the page says she left twice, and her answers carry the count
      await expect(page.getByRole('status')).toContainText('You left the quiz 2 times')
      await page.getByRole('button', { name: 'Return to full screen' }).click()
      await answerInBrowser(page, {
        name: 'Amara Okafor',
        exit: 'stairs',
        extinguishers: ['co2', 'sand'],
        point: 'car park',
        floors: '4',
      })
      await expect(page.getByText('Thank you for taking the check.')).toBeVisible()
      expect((await executeQuery('SELECT times_left FROM safety_check')).rows[0]).toEqual({
        times_left: 2,
      })

      // WHEN: a client sends a count of -3 and one of 2.5
      for (const left of [-3, 2.5])
        await request.post('/api/forms/fire-safety-check/submissions', {
          data: { ...allRight, full_name: `Count ${left}`, $quizLeft: left },
        })

      // THEN: both are stored, with the count empty
      expect(
        (
          await executeQuery(
            `SELECT times_left FROM safety_check WHERE full_name LIKE 'Count%' ORDER BY id`
          )
        ).rows
      ).toEqual([{ times_left: null }, { times_left: null }])
    }
  )

  test(
    'APP-FORMS-QUIZ-019: the Take a Test link is built on BASE_URL whatever Host the request names, and is not drawn without BASE_URL',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: the check in locked mode, the site's address configured
      await startServerWithSchema(safetyApp(lockedQuiz), {
        env: { BASE_URL: 'https://training.example.org' },
        freshDatabase: true,
      })

      // WHEN: the form is read with a forged Host
      const page = await (
        await request.get('/forms/fire-safety-check', { headers: { Host: 'evil.example' } })
      ).text()

      // THEN: the link opens the form's own path on the configured address in Take a Test
      expect(page).toContain(
        'href="ms-edu-secureassessment:https://training.example.org/fire-check#enforceLockdown"'
      )
      expect(page).toContain('Open in Take a Test')
      expect(page).not.toContain('evil.example')

      // GIVEN: the same check with no site address
      await startServerWithSchema(safetyApp(lockedQuiz), {
        env: { BASE_URL: '' },
        freshDatabase: true,
      })

      // THEN: no link is drawn
      const bare = await (await request.get('/forms/fire-safety-check')).text()
      expect(bare).toContain('Start the quiz')
      expect(bare).not.toContain('ms-edu-secureassessment:')
    }
  )

  test(
    'APP-FORMS-QUIZ-020: a left column without full screen, or naming a column that is not a number column, is refused when the config is read',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the check, its locked mode wrong one way at a time
      // WHEN: each is read
      // THEN: each is refused, naming the form and the column
      await expect(
        startServerWithSchema(safetyApp({ ...safetyQuiz, lockdown: { leftColumn: 'times_left' } }))
      ).rejects.toThrow(/fire-safety-check[\s\S]*leftColumn[\s\S]*fullscreen/)
      await expect(
        startServerWithSchema(
          safetyApp({ ...safetyQuiz, lockdown: { fullscreen: true, leftColumn: 'trainer_note' } })
        )
      ).rejects.toThrow(/fire-safety-check[\s\S]*leftColumn[\s\S]*trainer_note/)
    }
  )

  test(
    'APP-FORMS-QUIZ-033: with full screen and no scripts, neither Start the quiz nor Return to full screen is shown, every question is, and the quiz is sent',
    { tag: ['@spec', '@domain:forms'] },
    async ({ browser, page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the check in locked mode
      await startServerWithSchema(safetyApp({ ...safetyQuiz, lockdown: { fullscreen: true } }), {
        freshDatabase: true,
      })
      await page.goto('/forms/fire-safety-check')
      await expect(page.getByRole('button', { name: 'Start the quiz' })).toBeVisible()

      // WHEN: a respondent without scripts opens it
      const noScript = await browser.newContext({
        baseURL: new URL(page.url()).origin,
        javaScriptEnabled: false,
      })
      const plain = await noScript.newPage()
      await plain.goto('/forms/fire-safety-check')

      // THEN: no control that needs scripts is shown, and every question is
      await expect(plain.getByRole('button', { name: 'Start the quiz' })).toHaveCount(0)
      await expect(plain.getByRole('button', { name: 'Return to full screen' })).toHaveCount(0)
      await expect(assemblyPoint(plain)).toBeVisible()

      // WHEN: she answers and sends
      await plain.getByRole('textbox', { name: 'Full name' }).fill('Leo Brandt')
      await assemblyPoint(plain).fill('car park')
      await plain.getByRole('button', { name: 'Submit' }).click()

      // THEN: her answers are stored
      await expect
        .poll(
          async () =>
            (
              await executeQuery(
                `SELECT assembly_point FROM safety_check WHERE full_name = 'Leo Brandt'`
              )
            ).rows
        )
        .toEqual([{ assembly_point: 'car park' }])
      await noScript.close()
    }
  )

  test(
    'APP-FORMS-QUIZ-034: with full screen and scripts running, the send button is hidden with the questions until Start the quiz is pressed',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the check in locked mode
      await startServerWithSchema(safetyApp({ ...safetyQuiz, lockdown: { fullscreen: true } }), {
        freshDatabase: true,
      })

      // WHEN: she opens it with scripts running
      await page.goto('/forms/fire-safety-check')

      // THEN: neither the questions nor the send button are shown before the start
      await expect(page.getByRole('button', { name: 'Start the quiz' })).toBeVisible()
      await expect(assemblyPoint(page)).toBeHidden()
      await expect(page.getByRole('button', { name: 'Submit' })).toBeHidden()

      // WHEN: she presses Start the quiz
      await page.getByRole('button', { name: 'Start the quiz' }).click()

      // THEN: the questions and the send button are shown
      await expectFullScreen(page)
      await expect(assemblyPoint(page)).toBeVisible()
      await expect(page.getByRole('button', { name: 'Submit' })).toBeVisible()
    }
  )

  test(
    'APP-FORMS-QUIZ-035: a locked quiz on a multi-step or one-question form is refused when the config is read',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the check locked to the full screen, then offering Take a Test,
      // laid out in two steps or one question at a time
      const layouts: ReadonlyArray<readonly [Partial<FormEncoded>, RegExp]> = [
        [
          {
            layout: 'multi-step' as const,
            steps: [
              { id: 'who', fields: ['full_name'] },
              { id: 'drill', fields: ['exit_route', 'extinguishers', 'assembly_point', 'floors'] },
            ],
          },
          /fire-safety-check[\s\S]*lockdown[\s\S]*multi-step/,
        ],
        [
          { layout: 'one-question' as const },
          /fire-safety-check[\s\S]*lockdown[\s\S]*one-question/,
        ],
      ]
      const lockdowns = [{ fullscreen: true }, { secureAssessment: true }]

      // WHEN: each is read
      // THEN: each is refused, naming the form, the lockdown and the layout
      for (const [layout, message] of layouts)
        for (const lockdown of lockdowns)
          await expect(
            startServerWithSchema(safetyApp({ ...safetyQuiz, lockdown }, layout))
          ).rejects.toThrow(message)

      // AND: the same locked check on a single page boots
      await startServerWithSchema(safetyApp({ ...safetyQuiz, lockdown: { fullscreen: true } }), {
        freshDatabase: true,
      })
    }
  )

  test(
    'APP-FORMS-QUIZZES-REGRESSION: a fire-safety check grades its answers, ends by score, releases each result after review and counts each time the screen was left',
    { tag: ['@regression', '@domain:forms'] },
    async ({
      page,
      browser,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      ai,
    }) => {
      await test.step('APP-FORMS-QUIZ-007, APP-FORMS-QUIZ-008, APP-FORMS-QUIZ-014, APP-FORMS-QUIZ-020: a flawed quiz is refused when the config is read', async () => {
        await expect(
          startServerWithSchema(
            safetyApp({ questions: [{ name: 'evacuation_time', correct: '3' }] })
          )
        ).rejects.toThrow(/fire-safety-check[\s\S]*evacuation_time/)
        const { quiz: _quiz, ...plainForm } = safetyApp().forms[0]!
        await expect(
          startServerWithSchema({
            ...safetyApp(),
            forms: [
              { ...plainForm, onSuccess: { type: 'message' as const, message: '{{$outcome}}' } },
            ],
          })
        ).rejects.toThrow(/fire-safety-check[\s\S]*\$outcome/)
        await expect(
          startServerWithSchema(
            safetyApp(reviewQuiz, {}, withColumn('trainer_note', { writeOnly: true }))
          )
        ).rejects.toThrow(/fire-safety-check[\s\S]*trainer_note/)
        await expect(
          startServerWithSchema(
            safetyApp({ ...safetyQuiz, lockdown: { leftColumn: 'times_left' } })
          )
        ).rejects.toThrow(/fire-safety-check[\s\S]*leftColumn[\s\S]*fullscreen/)
      })

      await test.step('APP-FORMS-QUIZ-023, APP-FORMS-QUIZ-024, APP-FORMS-QUIZ-026, APP-FORMS-QUIZ-028, APP-FORMS-QUIZ-032, APP-FORMS-QUIZ-035: what would let a respondent see or write her grade, and a lockdown a layout cannot draw, are refused when the config is read', async () => {
        await expect(
          startServerWithSchema(
            safetyApp(
              { ...safetyQuiz, lockdown: { secureAssessment: true } },
              {
                layout: 'one-question' as const,
              }
            )
          )
        ).rejects.toThrow(/fire-safety-check[\s\S]*lockdown[\s\S]*one-question/)
        await expect(
          startServerWithSchema(safetyApp(reviewQuiz, { editAfterSubmit: { window: '24h' } }))
        ).rejects.toThrow(/fire-safety-check[\s\S]*editAfterSubmit[\s\S]*release/)
        await expect(
          startServerWithSchema(
            safetyApp(safetyQuiz, {
              editAfterSubmit: { window: '24h' },
              endings: [
                {
                  when: { field: '$score', operator: 'gte', value: 6 },
                  onSuccess: { type: 'message' as const, message: 'Well done, you passed.' },
                },
              ],
            })
          )
        ).rejects.toThrow(/fire-safety-check[\s\S]*editAfterSubmit[\s\S]*\$score/)
        await expect(
          startServerWithSchema(
            safetyApp(
              reviewQuiz,
              mappedOnto('released', { name: 'my_release', inputType: 'checkbox' })
            )
          )
        ).rejects.toThrow(/fire-safety-check[\s\S]*released/)
        await expect(
          startServerWithSchema(
            safetyApp(reviewQuiz, {
              onSuccess: { type: 'message' as const, message: 'You scored {{$score}}.' },
            })
          )
        ).rejects.toThrow(/fire-safety-check[\s\S]*\$score[\s\S]*review/)
        await expect(
          startServerWithSchema(
            safetyApp(
              { ...safetyQuiz, release: { when: 'submit' as const } },
              { submitTo: { table: 'safety_check', storeSubmission: false } }
            )
          )
        ).rejects.toThrow(/fire-safety-check[\s\S]*storeSubmission/)
      })

      await test.step('APP-FORMS-QUIZ-041: explanations read from a write-only column are refused', async () => {
        const quiz = safetyApp(explainedQuiz)
        await expect(
          startServerWithSchema({
            ...quiz,
            tables: [
              ...(quiz.tables ?? []),
              {
                ...explanationsTable,
                fields: explanationsTable.fields.map((field) =>
                  field.name === 'explanation' ? { ...field, writeOnly: true } : field
                ),
              },
            ],
          })
        ).rejects.toThrow(/fire-safety-check[\s\S]*explanation/)
      })

      await test.step('APP-FORMS-QUIZ-043: two quizzes reading one explanations table are refused', async () => {
        const app = explainedApp()
        const [check] = app.forms
        await expect(
          startServerWithSchema({
            ...app,
            forms: [
              check!,
              { ...check!, id: 2, name: 'fire-safety-refresher', path: '/fire-refresher' },
            ],
          })
        ).rejects.toThrow(/fire-safety-refresher[\s\S]*quiz_explanations[\s\S]*fire-safety-check/)
      })

      await test.step('APP-FORMS-QUIZ-001: the score column holds the points of the right answers', async () => {
        await expectGradedScoreInBrowser({ page, startServerWithSchema, executeQuery })
      })

      // One boot serves the rest of the storyline: released after review, so no score is told before it
      await startServerWithSchema(
        safetyApp({ ...reviewQuiz, lockdown: { fullscreen: true, leftColumn: 'times_left' } }),
        { freshDatabase: true }
      )
      const story = { resultPath: '' }

      await test.step('APP-FORMS-QUIZ-002: a score the client sends is ignored', async () => {
        const forged = await submit(request, { ...allRight, exit_route: 'lift', score: 7 })
        story.resultPath = await resultPathOf(forged)
        expect((await storedScores(executeQuery))[0]?.score).toBe(5)
      })

      await test.step('APP-FORMS-QUIZ-005: the page carries no part of the key', async () => {
        const body = await (await request.get('/forms/fire-safety-check')).text()
        expect(body).not.toContain(SECRET_ANSWER)
        expect(body).not.toContain(SECRET_FEEDBACK)
      })

      await test.step('APP-FORMS-QUIZ-010: the result waits for review, then shows the reviewer’s score and note', async () => {
        await page.goto(story.resultPath)
        await expect(
          page.getByText('Your result will appear once your answers are reviewed')
        ).toBeVisible()
        await executeQuery(
          `UPDATE safety_check SET score = 6, trainer_note = 'Close: the stairs, always.', released = true WHERE full_name = 'Amara Okafor'`
        )
        await page.reload()
        await expect(page.getByText('Your score: 6 out of 7')).toBeVisible()
        await expect(page.getByText('Close: the stairs, always.')).toBeVisible()
      })

      await test.step('APP-FORMS-QUIZ-012: a wrong token answers as an unknown form', async () => {
        const wrong = await request.get('/forms/fire-safety-check/result/not-a-token-at-all-0000')
        const unknown = await request.get('/forms/no-such-form')
        expect(wrong.status()).toBe(unknown.status())
        expect(await wrong.text()).toBe(await unknown.text())
      })

      await test.step('APP-FORMS-QUIZ-018 + APP-FORMS-QUIZ-025 + APP-FORMS-QUIZ-033 + APP-FORMS-QUIZ-034: the questions and the send button show once the quiz starts, without scripts at once and with no start control, and leaving the full screen is counted and stored', async () => {
        const noScript = await browser.newContext({
          baseURL: new URL(page.url()).origin,
          javaScriptEnabled: false,
        })
        const plain = await noScript.newPage()
        await plain.goto('/forms/fire-safety-check')
        await expect(assemblyPoint(plain)).toBeVisible()
        await expect(plain.getByRole('button', { name: 'Start the quiz' })).toHaveCount(0)
        await expect(plain.getByRole('button', { name: 'Return to full screen' })).toHaveCount(0)
        await expect(plain.getByRole('button', { name: 'Submit' })).toBeVisible()
        await noScript.close()
        await page.goto('/forms/fire-safety-check')
        await expect(page.getByRole('button', { name: 'Start the quiz' })).toBeVisible()
        await expect(assemblyPoint(page)).toBeHidden()
        await expect(page.getByRole('button', { name: 'Submit' })).toBeHidden()
        await page.getByRole('button', { name: 'Start the quiz' }).click()
        await expectFullScreen(page)
        await expect(assemblyPoint(page)).toBeVisible()
        await expect(page.getByRole('button', { name: 'Submit' })).toBeVisible()
        await page.evaluate(() => document.exitFullscreen())
        await expect(page.getByRole('status')).toContainText('You left the quiz 1 time')
        await page.getByRole('button', { name: 'Return to full screen' }).click()
        await answerInBrowser(page, {
          name: 'Noah Fischer',
          exit: 'stairs',
          extinguishers: ['co2', 'sand'],
          point: 'car park',
          floors: '4',
        })
        await expect(page.getByText('Thank you for taking the check.')).toBeVisible()
        const row = await getLatestSubmissionByFormName(executeQuery, 'fire-safety-check')
        expect(row.data?.['full_name']).toBe('Noah Fischer')
        expect(
          (
            await executeQuery(
              `SELECT times_left FROM safety_check WHERE full_name = 'Noah Fischer'`
            )
          ).rows[0]
        ).toEqual({ times_left: 1 })
      })

      await test.step('APP-FORMS-QUIZ-013: a reviewer’s note and an answer holding markup are shown as text', async () => {
        const markup = await submit(request, {
          ...allRight,
          full_name: 'Mia Larsen',
          assembly_point: '<img src=x onerror="window.__pwned=1">',
        })
        const markupPath = await resultPathOf(markup)
        await executeQuery(
          `UPDATE safety_check SET trainer_note = '<b>Good</b>', released = true WHERE full_name = 'Mia Larsen'`
        )
        await page.goto(markupPath)
        await expect(page.getByText('<b>Good</b>')).toBeVisible()
        await expect(page.locator('main b, main img[src="x"]')).toHaveCount(0)
      })

      await test.step('APP-FORMS-QUIZ-004: an outcome quiz writes the leading outcome and prints its label', async () => {
        await startServerWithSchema(
          safetyApp(
            {
              questions: [
                { name: 'exit_route', outcomes: { stairs: 'active', lift: 'calm' } },
                { name: 'extinguishers', outcomes: { foam: 'calm', sand: 'active' } },
              ],
              outcomes: [
                { name: 'calm', label: 'The steady hand' },
                { name: 'active', label: 'The first responder' },
              ],
              outcomeColumn: 'profile',
            },
            {
              onSuccess: { type: 'message' as const, message: 'You are {{$outcome}}.' },
              endings: [
                {
                  when: { field: '$outcome', operator: 'eq', value: 'calm' },
                  onSuccess: { type: 'message' as const, message: 'Steady: {{$outcome}}.' },
                },
              ],
            }
          ),
          { freshDatabase: true }
        )
        const sorted = await submit(request, {
          full_name: 'Amara Okafor',
          exit_route: 'stairs',
          extinguishers: ['sand'],
        })
        expect(JSON.stringify(await sorted.json())).toContain('You are The first responder.')
        expect((await executeQuery('SELECT profile FROM safety_check')).rows).toEqual([
          { profile: 'active' },
        ])
      })

      await test.step('APP-FORMS-QUIZ-031: no point towards any outcome gives no outcome', async () => {
        const blank = await submit(request, { full_name: 'Leo Brandt', exit_route: 'window' })
        const answer = (await blank.json()) as { ending?: number }
        expect(answer.ending).toBeUndefined()
        expect(JSON.stringify(answer)).not.toContain('Steady')
        expect(
          (await executeQuery(`SELECT profile FROM safety_check WHERE full_name = 'Leo Brandt'`))
            .rows
        ).toEqual([{ profile: null }])
      })

      await test.step('APP-FORMS-QUIZ-006 + APP-FORMS-QUIZ-022: an edit through the edit link grades again, and a capped quiz keeps her score on the stored submission', async () => {
        await startServerWithSchema(
          safetyApp(safetyQuiz, {
            editAfterSubmit: { window: '24h' },
            availability: { maxSubmissions: 50 },
          }),
          { freshDatabase: true }
        )
        const sent = await submit(request, { ...allRight, exit_route: 'lift' })
        const { editUrl } = (await sent.json()) as { editUrl: string }
        expect((await storedScores(executeQuery))[0]?.score).toBe(5)
        expect(
          (
            await executeQuery(
              `SELECT data->>'$score' AS score, data->>'$maxScore' AS max FROM system.form_submissions WHERE form_name = 'fire-safety-check'`
            )
          ).rows
        ).toEqual([{ score: '5', max: '7' }])
        await request.put(
          `/api/forms/fire-safety-check/submissions/edit/${editUrl.split('/').pop()}`,
          { data: { ...allRight } }
        )
        expect((await storedScores(executeQuery))[0]?.score).toBe(7)
      })

      await test.step('APP-FORMS-QUIZ-003: the ending by score prints the score', async () => {
        await startServerWithSchema(
          safetyApp(safetyQuiz, {
            endings: [
              {
                when: { field: '$score', operator: 'gte', value: 6 },
                onSuccess: {
                  type: 'message' as const,
                  message: 'Passed: {{$score}} out of {{$maxScore}}.',
                },
              },
            ],
          }),
          { freshDatabase: true }
        )
        const passed = await submit(request, { ...allRight, full_name: 'Leo Brandt' })
        expect(JSON.stringify(await passed.json())).toContain('Passed: 7 out of 7.')
      })

      await test.step('APP-FORMS-QUIZ-021: one answer per account, released after review, shows her score once ticked', async () => {
        await startServerWithSchema(
          safetyApp(reviewQuiz, {
            access: { require: 'authenticated' as const },
            availability: { oneResponsePer: 'account' as const },
          }),
          { freshDatabase: true }
        )
        await createAuthenticatedUser({ email: 'amara@fire-drill.example', name: 'Amara Okafor' })
        const resultPath = await resultPathOf(
          await page.request.post('/api/forms/fire-safety-check/submissions', {
            data: { ...allRight, floors: 3 },
          })
        )
        await page.goto(resultPath)
        await expect(
          page.getByText('Your result will appear once your answers are reviewed')
        ).toBeVisible()
        await executeQuery(
          `UPDATE safety_check SET trainer_note = 'Count the ground floor next time.', released = true WHERE full_name = 'Amara Okafor'`
        )
        await page.reload()
        await expect(page.getByText('Your score: 6 out of 7')).toBeVisible()
      })

      await test.step('APP-FORMS-QUIZ-009, APP-FORMS-QUIZ-011: released on submit, the confirmation says the score and the page the points as edited', async () => {
        // The boot carries the trainer's explanations table, which only an
        // administrator reads through the records API; the next steps read it.
        const app = safetyApp(explainedQuiz)
        await startServerWithSchema(
          {
            ...app,
            tables: [
              ...(app.tables ?? []),
              {
                ...explanationsTable,
                permissions: {
                  read: ['admin'],
                  create: ['admin'],
                  update: ['admin'],
                  delete: ['admin'],
                },
              },
            ],
          },
          { freshDatabase: true }
        )
        await writeExplanations(executeQuery)
        await page.goto('/forms/fire-safety-check')
        await answerInBrowser(page, {
          name: 'Amara Okafor',
          exit: 'lift',
          extinguishers: ['co2', 'sand'],
          point: 'car park',
          floors: '4',
        })
        await expect(page.getByText('Your score: 5 out of 7')).toBeVisible()
        await executeQuery(`UPDATE safety_check SET exit_points = 1`)
        await page.getByRole('link', { name: 'See your answers' }).click()
        const exit = page.getByRole('group', { name: 'How do you leave the building?' })
        await expect(exit).toContainText('Wrong')
        await expect(exit).toContainText('1 point')
        await expect(exit).toContainText('stairs')
      })

      await test.step('APP-FORMS-QUIZ-042: a table only the trainer reads stays closed, its kept row published on her page', async () => {
        const listed = await request.get('/api/tables/quiz_explanations/records')
        expect(listed.status()).not.toBe(200)
        expect(await listed.text()).not.toContain(DRAFT_EXTINGUISHERS)
      })

      await test.step('APP-FORMS-QUIZ-036: her released page shows the kept explanation, never the draft', async () => {
        const exit = page.getByRole('group', { name: 'How do you leave the building?' })
        await expect(exit).toContainText(`Explanation: ${KEPT_EXIT}`)
        await expect(page.locator('body')).not.toContainText(DRAFT_EXTINGUISHERS)
      })

      await test.step('APP-FORMS-QUIZ-040: a kept explanation holding markup is shown as text', async () => {
        await executeQuery(
          `UPDATE quiz_explanations SET explanation = 'Take the <b id="loud">stairs</b>.' WHERE question = 'exit_route'`
        )
        await page.reload()
        const exit = page.getByRole('group', { name: 'How do you leave the building?' })
        await expect(exit).toContainText('Take the <b id="loud">stairs</b>.')
        await expect(page.locator('#loud')).toHaveCount(0)
      })

      await test.step('APP-FORMS-QUIZ-015: a practice quiz checks one answer', async () => {
        const { scoreColumn: _score, ...practiceBase } = safetyQuiz
        await startServerWithSchema(
          safetyApp({
            ...practiceBase,
            questions: safetyQuiz.questions.map(({ pointsColumn: _points, ...q }) => q),
            practice: true,
          }),
          { freshDatabase: true }
        )
        await page.goto('/forms/fire-safety-check')
        await choose(page, 'How do you leave the building?', 'stairs')
        const exit = page.getByRole('group', { name: 'How do you leave the building?' })
        await exit.getByRole('button', { name: 'Check answer' }).press('Enter')
        await expect(exit.getByRole('status')).toContainText('Right')
      })

      await test.step('APP-FORMS-QUIZ-038: a practice check answers the kept explanation, never a draft', async () => {
        const { scoreColumn: _score, ...practiceBase } = safetyQuiz
        await startServerWithSchema(
          explainedApp({
            ...practiceBase,
            questions: safetyQuiz.questions.map(({ pointsColumn: _points, ...q }) => q),
            practice: true,
            explanations: explanationsOf,
          }),
          { freshDatabase: true }
        )
        await writeExplanations(executeQuery)
        const kept = await request.post('/api/forms/fire-safety-check/check', {
          data: { question: 'exit_route', answer: 'lift' },
        })
        expect(((await kept.json()) as { explanation?: string }).explanation).toBe(KEPT_EXIT)
        const draft = await request.post('/api/forms/fire-safety-check/check', {
          data: { question: 'extinguishers', answer: ['co2'] },
        })
        expect(await draft.text()).not.toContain(DRAFT_EXTINGUISHERS)
        await page.goto('/forms/fire-safety-check')
        await choose(page, 'How do you leave the building?', 'lift')
        const exit = page.getByRole('group', { name: 'How do you leave the building?' })
        await exit.getByRole('button', { name: 'Check answer' }).press('Enter')
        await expect(exit.getByRole('status')).toContainText(KEPT_EXIT)
      })

      await test.step('APP-FORMS-QUIZ-039: released after review, no address carries an explanation before her row is released', async () => {
        await startServerWithSchema(explainedApp({ ...reviewQuiz, explanations: explanationsOf }), {
          freshDatabase: true,
        })
        await writeExplanations(executeQuery)
        const before = await request.get('/forms/fire-safety-check')
        expect(await before.text()).not.toContain(KEPT_EXIT)
        const resultPath = await resultPathOf(
          await submit(request, { ...allRight, exit_route: 'lift' })
        )
        await page.goto(resultPath)
        await expect(page.locator('body')).not.toContainText(KEPT_EXIT)
        await executeQuery(
          `UPDATE safety_check SET released = true WHERE full_name = 'Amara Okafor'`
        )
        await page.reload()
        await expect(
          page.getByRole('group', { name: 'How do you leave the building?' })
        ).toContainText(`Explanation: ${KEPT_EXIT}`)
      })

      await test.step('APP-FORMS-QUIZ-037: an AI step drafts an explanation, which stays unshown until a reviewer keeps it', async () => {
        const AI_DRAFT = 'The assembly point is the car park, far from the building.'
        await ai.seedResponse('Explain the right answer', AI_DRAFT)
        await startServerWithSchema(
          {
            ...explainedApp(),
            env: [{ key: 'MODEL_API_KEY', default: 'model-account-key' }],
            connections: [
              {
                name: 'trainer-ai',
                type: 'bearer' as const,
                props: { token: '$env.MODEL_API_KEY' },
              },
            ],
            automations: [
              {
                name: 'draft-explanation',
                trigger: {
                  type: 'record' as const,
                  table: 'quiz_explanations',
                  events: ['create' as const],
                },
                actions: [
                  {
                    name: 'draft',
                    type: 'ai' as const,
                    operator: 'generate' as const,
                    props: {
                      connection: 'trainer-ai',
                      prompt:
                        'Explain the right answer to the fire safety question {{trigger.data.record.question}} in one sentence.',
                    },
                  },
                  {
                    name: 'write',
                    type: 'record' as const,
                    operator: 'update' as const,
                    props: {
                      table: 'quiz_explanations',
                      filter: {
                        conditions: [
                          {
                            field: 'id',
                            operator: 'equals' as const,
                            value: '{{trigger.data.record.id}}',
                          },
                        ],
                      },
                      data: { explanation: '{{steps.draft.text}}' },
                    },
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin({ email: 'trainer@example.org' })
        const added = await request.post('/api/tables/quiz_explanations/records', {
          data: { fields: { question: 'assembly_point' } },
        })
        expect(added.status()).toBe(201)
        await expect
          .poll(
            async () =>
              (
                await executeQuery(
                  `SELECT explanation FROM quiz_explanations WHERE question = 'assembly_point'`
                )
              ).rows
          )
          .toEqual([{ explanation: AI_DRAFT }])
        const resultPath = await resultPathOf(
          await submit(request, { ...allRight, assembly_point: 'the lobby' })
        )
        await page.goto(resultPath)
        await expect(page.locator('body')).not.toContainText(AI_DRAFT)
        await executeQuery(
          `UPDATE quiz_explanations SET kept = true WHERE question = 'assembly_point'`
        )
        await page.reload()
        await expect(
          page.getByRole('group', { name: 'Where is the assembly point?' })
        ).toContainText(`Explanation: ${AI_DRAFT}`)
      })

      await test.step('APP-FORMS-QUIZ-016: a reviewer’s summary shows the share of right answers', async () => {
        await startServerWithSchema(
          safetyApp(safetyQuiz, {
            results: { audience: ['admin'], minAnswers: 1, questions: [{ name: 'exit_route' }] },
          }),
          { freshDatabase: true }
        )
        for (const exit of ['stairs', 'lift'])
          await submit(request, { ...allRight, exit_route: exit })
        await createAuthenticatedAdmin({ email: 'trainer@example.org' })
        await page.goto('/forms/fire-safety-check/results')
        await expect(page.getByText('Answered correctly: 50%')).toBeVisible()
      })

      await test.step('APP-FORMS-QUIZ-017: in French the confirmation says the score in French', async () => {
        await startServerWithSchema(
          {
            ...safetyApp(
              { ...safetyQuiz, release: { when: 'submit' } },
              { onSuccess: { type: 'message' as const, message: '$t:checkThanks' } }
            ),
            languages: {
              default: 'en',
              supported: [
                { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
                { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
              ],
              translations: {
                en: { checkThanks: 'You scored {{$score}} of {{$maxScore}}.' },
                fr: { checkThanks: 'Vous avez {{$score}} sur {{$maxScore}}.' },
              },
            },
          },
          { freshDatabase: true }
        )
        await page.goto('/forms/fire-safety-check?lang=fr')
        await answerInBrowser(
          page,
          {
            name: 'Amara Okafor',
            exit: 'lift',
            extinguishers: ['co2', 'sand'],
            point: 'car park',
            floors: '4',
          },
          'Envoyer'
        )
        await expect(page.getByText('Votre score : 5 sur 7')).toBeVisible()
      })

      await test.step('APP-FORMS-QUIZ-027: a message given as a translation key prints her score', async () => {
        const sent = await submit(request, { ...allRight, full_name: 'Leo Brandt' })
        expect(JSON.stringify(await sent.json())).toContain('You scored 7 of 7.')
      })

      await test.step('APP-FORMS-QUIZ-044: a success page printing the grade shows her score, with scripts and without', async () => {
        await startServerWithSchema(
          {
            ...safetyApp(safetyQuiz, {
              onSuccess: {
                type: 'successPage' as const,
                title: 'Thank you',
                message: '$t:checkThanks',
              },
            }),
            languages: englishWith({ checkThanks: 'You scored {{$score}} of {{$maxScore}}.' }),
          },
          { freshDatabase: true }
        )
        const sixOfSeven = {
          exit: 'stairs',
          extinguishers: ['co2', 'sand'],
          point: 'car park',
          floors: '3',
        }
        await page.goto('/forms/fire-safety-check')
        await answerInBrowser(page, { name: 'Amara Okafor', ...sixOfSeven })
        await expect(page.getByRole('heading', { name: 'Thank you' })).toBeVisible()
        await expect(page.getByText('You scored 6 of 7.')).toBeVisible()
        await expect(page.getByText('{{$score}}', { exact: false })).toHaveCount(0)
        const noScript = await browser.newContext({
          baseURL: new URL(page.url()).origin,
          javaScriptEnabled: false,
        })
        const plain = await noScript.newPage()
        const posted = await postWithoutScripts(plain, {
          full_name: 'Tomás Herrera',
          exit_route: 'stairs',
          extinguishers: ['co2', 'sand'],
          assembly_point: 'car park',
          floors: '3',
        })
        expect(posted.status()).toBe(200)
        expect(posted.headers()['cache-control']).toContain('no-store')
        const drawn = await posted.text()
        expect(drawn).toContain('You scored 6 of 7.')
        expect(drawn).not.toContain('{$')
        await noScript.close()
      })

      await test.step('APP-FORMS-QUIZ-045, APP-FORMS-QUIZ-048: a one-question quiz sends with its declared label and prints her grade on its success page', async () => {
        await startServerWithSchema(exitCheckApp({ layout: 'one-question' as const }), {
          freshDatabase: true,
        })
        await page.goto('/forms/fire-safety-check')
        await page.getByRole('textbox', { name: 'Full name' }).fill('Amara Okafor')
        await page.keyboard.press('Enter')
        await page.getByRole('radio', { name: 'stairs' }).click()
        await expect(page.getByRole('button', { name: /^Submit$/ })).toHaveCount(0)
        await page.getByRole('button', { name: 'Hand in the check' }).click()
        await expectGradePrinted(page)
      })

      await test.step('APP-FORMS-QUIZ-046: a multi-step quiz prints her grade on its success page', async () => {
        await startServerWithSchema(
          exitCheckApp({
            layout: 'multi-step' as const,
            steps: [
              { id: 'who', title: 'You', fields: ['full_name'] },
              { id: 'drill', title: 'The drill', fields: ['exit_route'] },
            ],
          }),
          { freshDatabase: true }
        )
        await page.goto('/forms/fire-safety-check')
        await page.getByRole('textbox', { name: 'Full name' }).fill('Amara Okafor')
        await page.getByRole('button', { name: 'Next' }).click()
        await choose(page, 'How do you leave the building?', 'stairs')
        await page.getByRole('button', { name: 'Hand in the check' }).click()
        await expectGradePrinted(page)
      })

      await test.step('APP-FORMS-QUIZ-047: a quiz placed in a page prints her grade on its success page', async () => {
        await startServerWithSchema(
          {
            ...exitCheckApp(),
            pages: [
              {
                name: 'training',
                path: '/training',
                meta: { lang: 'en-GB', title: 'Training', description: 'Fire safety training' },
                components: [{ type: 'form' as const, formRef: 'fire-safety-check' }],
              },
            ],
          },
          { freshDatabase: true }
        )
        await page.goto('/training')
        await page.getByRole('textbox', { name: 'Full name' }).fill('Amara Okafor')
        await choose(page, 'How do you leave the building?', 'stairs')
        await page.getByRole('button', { name: 'Hand in the check' }).click()
        await expectGradePrinted(page)
      })

      await test.step('APP-FORMS-QUIZ-019: the Take a Test link is built on BASE_URL', async () => {
        await startServerWithSchema(
          safetyApp({ ...safetyQuiz, lockdown: { fullscreen: true, secureAssessment: true } }),
          { env: { BASE_URL: 'https://training.example.org' }, freshDatabase: true }
        )
        const html = await (
          await request.get('/forms/fire-safety-check', { headers: { Host: 'evil.example' } })
        ).text()
        expect(html).toContain(
          'href="ms-edu-secureassessment:https://training.example.org/fire-check#enforceLockdown"'
        )
      })

      await test.step('APP-FORMS-QUIZ-030: a decomposed accent is graded as the composed one', async () => {
        const { auth: _auth, ...withoutAuth } = safetyApp({
          questions: [{ name: 'assembly_point', correct: ['Café du Port'], points: 1 }],
          scoreColumn: 'score',
          release: { when: 'submit' as const },
        })
        await startServerWithSchema(withoutAuth, {
          env: { API_IP_RATE_LIMIT: '4' },
          rateLimitWindowSeconds: 60,
          freshDatabase: true,
        })
        story.resultPath = await resultPathOf(
          await submit(request, {
            full_name: 'Amara Okafor',
            assembly_point: ' CAFE\u0301 DU PORT ',
          })
        )
        expect((await executeQuery('SELECT score FROM safety_check')).rows).toEqual([{ score: 1 }])
      })

      await test.step('APP-FORMS-QUIZ-029: without accounts, the readings of a result page are counted', async () => {
        const statuses: number[] = []
        for (let reading = 0; reading < 5; reading += 1)
          statuses.push((await request.get(story.resultPath)).status())
        expect(statuses[0]).toBe(200)
        expect(statuses.at(-1)).toBe(429)
      })
    }
  )
})

/**
 * The exit-route check alone, two points, thanking on a success page whose
 * translated sentence prints the grade, in the layout `extra` names.
 */
const exitCheckApp = (extra: Partial<FormEncoded> = {}) => ({
  ...safetyApp(
    { questions: [{ name: 'exit_route', correct: 'stairs', points: 2 }], scoreColumn: 'score' },
    {
      fields: [
        { kind: 'table-field' as const, column: 'full_name', label: 'Full name' },
        {
          kind: 'table-field' as const,
          column: 'exit_route',
          label: 'How do you leave the building?',
        },
      ],
      display: { submitLabel: 'Hand in the check' },
      onSuccess: { type: 'successPage' as const, title: 'Thank you', message: '$t:checkThanks' },
      ...extra,
    }
  ),
  languages: englishWith({ checkThanks: 'You scored {{$score}} of {{$maxScore}}.' }),
})

/** The success page reads the printed grade, and no token is left on the screen. */
async function expectGradePrinted(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { name: 'Thank you' })).toBeVisible()
  await expect(page.getByText('You scored 2 of 2.')).toBeVisible()
  await expect(page.getByText('{{$', { exact: false })).toHaveCount(0)
}

test.describe('US-FORMS-QUIZZES: the grade on the success page, whatever draws the form', () => {
  test(
    'APP-FORMS-QUIZ-045: a one-question quiz prints her grade on its success page',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the exit check asked one question at a time
      await startServerWithSchema(exitCheckApp({ layout: 'one-question' as const }), {
        freshDatabase: true,
      })

      // WHEN: she opens it and answers the one question
      await page.goto('/forms/fire-safety-check')
      await page.getByRole('textbox', { name: 'Full name' }).fill('Amara Okafor')
      await page.keyboard.press('Enter')
      await page.getByRole('radio', { name: 'stairs' }).click()

      // WHEN: she sends it from the last screen
      await page.getByRole('button', { name: /^(Hand in the check|Submit)$/ }).click()

      // THEN: the success page prints her grade
      await expectGradePrinted(page)
    }
  )

  test(
    'APP-FORMS-QUIZ-046: a multi-step quiz prints her grade on its success page',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the check on two steps, her name first and the exit route second
      await startServerWithSchema(
        exitCheckApp({
          layout: 'multi-step' as const,
          fields: [
            { kind: 'table-field' as const, column: 'full_name', label: 'Full name' },
            {
              kind: 'table-field' as const,
              column: 'exit_route',
              label: 'How do you leave the building?',
            },
          ],
          steps: [
            { id: 'who', title: 'You', fields: ['full_name'] },
            { id: 'drill', title: 'The drill', fields: ['exit_route'] },
          ],
        }),
        { freshDatabase: true }
      )

      // WHEN: she walks both steps and sends the check
      await page.goto('/forms/fire-safety-check')
      await page.getByRole('textbox', { name: 'Full name' }).fill('Amara Okafor')
      await page.getByRole('button', { name: 'Next' }).click()
      await choose(page, 'How do you leave the building?', 'stairs')
      await page.getByRole('button', { name: 'Hand in the check' }).click()

      // THEN: the success page prints her grade
      await expectGradePrinted(page)
    }
  )

  test(
    'APP-FORMS-QUIZ-047: a quiz placed in a page prints her grade on its success page',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the check placed on the training page of the app
      await startServerWithSchema(
        {
          ...exitCheckApp(),
          pages: [
            {
              name: 'training',
              path: '/training',
              meta: { lang: 'en-GB', title: 'Training', description: 'Fire safety training' },
              components: [{ type: 'form' as const, formRef: 'fire-safety-check' }],
            },
          ],
        },
        { freshDatabase: true }
      )

      // WHEN: she answers it on the training page and sends it
      await page.goto('/training')
      await page.getByRole('textbox', { name: 'Full name' }).fill('Amara Okafor')
      await choose(page, 'How do you leave the building?', 'stairs')
      await page.getByRole('button', { name: 'Hand in the check' }).click()

      // THEN: the success page prints her grade
      await expectGradePrinted(page)
    }
  )

  test(
    'APP-FORMS-QUIZ-048: the last screen of a one-question form sends with the label the form declares, never the default Submit',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the exit check asked one question at a time, its button labelled Hand in the check
      await startServerWithSchema(exitCheckApp({ layout: 'one-question' as const }), {
        freshDatabase: true,
      })

      // WHEN: she answers the one question and reaches the last screen
      await page.goto('/forms/fire-safety-check')
      await page.getByRole('textbox', { name: 'Full name' }).fill('Amara Okafor')
      await page.keyboard.press('Enter')
      await page.getByRole('radio', { name: 'stairs' }).click()

      // THEN: the button that sends it reads the declared label, and no Submit is drawn
      await expect(page.getByRole('button', { name: 'Hand in the check' })).toBeVisible()
      await expect(page.getByRole('button', { name: /^Submit$/ })).toHaveCount(0)
    }
  )
})
