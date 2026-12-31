/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  expect,
  findSubmissionsByFormName,
  getLatestSubmissionByFormName,
  test,
} from '@/specs/fixtures'
import { extractUrlFromEmail } from '@/specs/fixtures/email'
import type { FormField } from '@/domain/models/app/forms'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, APIResponse, Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Form Question Types
 *
 * User Story: US-FORMS-QUESTION-TYPES
 *
 * A numbered scale with labelled ends (and its Net Promoter Score preset), a
 * matrix of statements answered on one shared set of choices, and a ranking
 * that puts a list of options in order. Each is a standalone question with its
 * own `inputType`, or a table field drawing an `integer`, `json` or
 * `multi-select` column, and each answer is checked by the server before it
 * is stored (APP-FORMS-432 to APP-FORMS-448).
 */

// ── The customer pulse survey of a takeaway ─────────────────────────────────

/** The survey's table: the respondent, and one column per bound question. */
const surveyTable = {
  id: 1,
  name: 'survey_responses',
  fields: [
    { id: 1, name: 'email', type: 'email' as const, required: true },
    { id: 2, name: 'ease', type: 'integer' as const },
    { id: 3, name: 'visit_ratings', type: 'json' as const },
    {
      id: 4,
      name: 'priorities',
      type: 'multi-select' as const,
      options: ['Price', 'Quality', 'Delivery', 'Support'],
    },
    { id: 5, name: 'comments', type: 'long-text' as const },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** The survey's table with one answer set per email: a second one is refused as taken. */
const uniqueEmailSurveyTable = {
  ...surveyTable,
  fields: [
    { id: 1, name: 'email', type: 'email' as const, required: true, unique: true },
    ...surveyTable.fields.slice(1),
  ],
}

/** The respondent's email, asked first on every version of the survey. */
const emailField = { kind: 'table-field' as const, column: 'email', label: 'Email', required: true }

/** The survey's languages: English by default, and French. */
const surveyLanguages = {
  default: 'en',
  supported: [
    { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
    { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
  ],
  translations: {
    en: { npsLow: 'I would not recommend you', npsHigh: 'I already have' },
    fr: { npsLow: 'Je ne vous recommanderais pas', npsHigh: "C'est déjà fait" },
  },
}

/**
 * The customer pulse survey, hosted at `/forms/customer-pulse`, asking `fields`
 * after the email. `form` adds keys to the form (an edit window, save and
 * resume, a shuffle), and `table` replaces the survey's table.
 */
const pulseApp = (
  name: string,
  fields: readonly FormField[],
  form: Readonly<Record<string, unknown>> = {},
  table: typeof surveyTable | typeof uniqueEmailSurveyTable = surveyTable
) => ({
  name,
  tables: [table],
  languages: surveyLanguages,
  forms: [
    {
      id: 1,
      name: 'customer-pulse',
      title: 'How did we do?',
      submitTo: { table: 'survey_responses' },
      fields: [emailField, ...fields],
      ...form,
      display: { submitLabel: 'Send my answers', ...(form['display'] as object | undefined) },
    },
  ],
})

/**
 * The survey placed in the takeaway's `/pulse` page with `formRef`: posted
 * without JavaScript and refused, it is the page that is drawn again.
 */
const pulsePageApp = (...args: Parameters<typeof pulseApp>) => ({
  ...pulseApp(...args),
  pages: [
    {
      name: 'pulse',
      path: '/pulse',
      meta: {
        lang: 'en-GB',
        title: 'Tell us about your visit',
        description: 'Two minutes, four questions',
      },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Tell us about your visit' },
        { type: 'form' as const, formRef: 'customer-pulse' },
      ],
    },
  ],
})

/** A 1-to-5 ease scale, asked as a standalone question. */
const easeScaleQuestion = {
  kind: 'standalone' as const,
  name: 'ease_of_ordering',
  label: 'How easy was it to order?',
  inputType: 'scale' as const,
  scale: { min: 1, max: 5, minLabel: 'Very difficult', maxLabel: 'Very easy' },
}

/** The Net Promoter Score question. */
const npsQuestion = {
  kind: 'standalone' as const,
  name: 'recommend',
  label: 'How likely are you to recommend us to a friend?',
  inputType: 'scale' as const,
  scale: { preset: 'nps' as const },
}

/** The statements of the last-visit grid. */
const VISIT_ROWS = [
  { value: 'speed', label: 'Speed of service' },
  { value: 'staff', label: 'Friendliness of staff' },
  { value: 'cleanliness', label: 'Cleanliness' },
]

/** The answers every statement of the grid offers. */
const VISIT_COLUMNS = [
  { value: 'poor', label: 'Poor' },
  { value: 'fair', label: 'Fair' },
  { value: 'good', label: 'Good' },
  { value: 'excellent', label: 'Excellent' },
]

/** The last-visit grid, one answer per statement, asked as a standalone question. */
const lastVisitMatrix = (required = false) => ({
  kind: 'standalone' as const,
  name: 'last_visit',
  label: 'Rate your last visit',
  inputType: 'matrix' as const,
  required,
  matrix: { rows: VISIT_ROWS, columns: VISIT_COLUMNS },
})

/** The ranking of what matters most, asked as a standalone question. */
const prioritiesRanking = {
  kind: 'standalone' as const,
  name: 'what_matters',
  label: 'What matters most to you?',
  inputType: 'ranking' as const,
  options: [
    { value: 'price', label: 'Price' },
    { value: 'quality', label: 'Quality' },
    { value: 'delivery', label: 'Delivery' },
    { value: 'support', label: 'Support' },
  ],
}

/**
 * Record, in the page, what a screen reader is told around a ranking move:
 * each focus landing (`focus`), each focus that left a control for nothing
 * (`focus-lost`, the document's focus falling to the page), and each text the
 * ranking's status region is given (`status`), in the order they happen.
 */
async function recordRankingAnnouncements(page: Page): Promise<void> {
  await page.evaluate(() => {
    const log: Array<[string, string]> = []
    ;(window as unknown as { __rankingLog: Array<[string, string]> }).__rankingLog = log
    document.addEventListener(
      'focusin',
      (event) => {
        log.push(['focus', (event.target as Element).getAttribute('aria-label') ?? ''])
      },
      true
    )
    document.addEventListener(
      'focusout',
      (event) => {
        if (event.relatedTarget === null) {
          log.push(['focus-lost', (event.target as Element).getAttribute('aria-label') ?? ''])
        }
      },
      true
    )
    const region = document.querySelector('[data-ranking-status]')
    if (region === null) throw new Error('the ranking has no status region')
    new MutationObserver(() => {
      log.push(['status', region.textContent ?? ''])
    }).observe(region, { childList: true, characterData: true, subtree: true })
  })
}

/** What the page has recorded since `recordRankingAnnouncements` or the last `clearRankingLog`. */
const rankingLog = (page: Page): Promise<ReadonlyArray<readonly [string, string]>> =>
  page.evaluate(() =>
    (window as unknown as { __rankingLog: Array<[string, string]> }).__rankingLog.slice()
  )

/** Empty the record, keeping the listeners. */
const clearRankingLog = (page: Page): Promise<void> =>
  page.evaluate(() => {
    ;(window as unknown as { __rankingLog: Array<[string, string]> }).__rankingLog.length = 0
  })

/** The answer the customer gives each statement of the last-visit grid. */
const VISIT_ANSWERS = [
  ['Speed of service', 'Good'],
  ['Friendliness of staff', 'Excellent'],
  ['Cleanliness', 'Fair'],
] as const

/** How to be told about each kind of news: several channels per row. */
const channelsMatrix = {
  kind: 'standalone' as const,
  name: 'channels',
  label: 'How should we reach you?',
  inputType: 'matrix' as const,
  matrix: {
    rows: [
      { value: 'orders', label: 'Order updates' },
      { value: 'offers', label: 'Special offers' },
      { value: 'menu', label: 'New menu items' },
    ],
    columns: [
      { value: 'email', label: 'Email' },
      { value: 'sms', label: 'Text message' },
      { value: 'app', label: 'App notification' },
    ],
    multiple: true,
  },
}

/** Six priorities: shuffled, they give 720 orders, so two draws rarely agree by chance. */
const SIX_PRIORITIES = [
  { value: 'price', label: 'Price' },
  { value: 'quality', label: 'Quality' },
  { value: 'delivery', label: 'Delivery' },
  { value: 'support', label: 'Support' },
  { value: 'packaging', label: 'Packaging' },
  { value: 'menu', label: 'Menu choice' },
]

/** The ranking of what matters most, over the six priorities. */
const sixPrioritiesRanking = { ...prioritiesRanking, options: SIX_PRIORITIES }

/** The option labels of a ranking list, top to bottom, without their place numbers. */
const rankedLabels = async (list: Locator): Promise<readonly string[]> =>
  (await list.getByRole('listitem').allInnerTexts()).map((text) =>
    text.replace(/^\s*\d+\s*/, '').trim()
  )

/** Posts one answer set to the survey, as a client without the page would. */
const postPulse = (request: APIRequestContext, data: Record<string, unknown>) =>
  request.post('/api/forms/customer-pulse/submissions', { data })

/** The names of the fields a refused submission is refused on. */
const refusedFields = async (response: APIResponse): Promise<readonly string[]> => {
  expect(response.status()).toBe(400)
  const body = (await response.json()) as {
    readonly error: string
    readonly fieldErrors: ReadonlyArray<{ readonly name: string }>
  }
  expect(body.error).toBe('validation_failed')
  return body.fieldErrors.map((error) => error.name)
}

/** How many submissions the survey's ledger holds. */
const ledgerCount = async (executeQuery: ExecuteQueryFn): Promise<number> => {
  const { rows } = await executeQuery(
    `SELECT COUNT(*)::int AS count FROM system.form_submissions WHERE form_name = 'customer-pulse'`
  )
  return Number(rows[0]?.['count'] ?? 0)
}

/** One column of the record the survey wrote for `email`, parsed when the driver hands back JSON text. */
const storedColumn = async (
  executeQuery: ExecuteQueryFn,
  column: string,
  email: string
): Promise<unknown> => {
  const { rows } = await executeQuery(
    `SELECT "${column}" AS value FROM survey_responses WHERE email = $1`,
    [email]
  )
  const value = rows[0]?.['value']
  return typeof value === 'string' && /^[[{]/.test(value) ? JSON.parse(value) : value
}

/** The stored answer of a standalone question, from the newest ledger row. */
const latestAnswer = async (executeQuery: ExecuteQueryFn, name: string): Promise<unknown> =>
  (await findSubmissionsByFormName(executeQuery, 'customer-pulse'))[0]?.data?.[name]

/** True when `first` comes before `second` in the document. */
const comesBefore = async (first: Locator, second: Locator): Promise<boolean> => {
  const other = await second.elementHandle()
  return first.evaluate(
    (element, later) =>
      later !== null &&
      (element.compareDocumentPosition(later as Node) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
    other
  )
}

/** Fills the email and sends the survey from the page. */
const sendFromPage = async (page: Page, email: string): Promise<void> => {
  // The email box by its role: a matrix column may also be labelled "Email".
  await page.getByRole('textbox', { name: 'Email' }).fill(email)
  await page.getByRole('button', { name: 'Send my answers' }).click()
}

/** The ranking list of a question, by its label. */
const rankingList = (page: Page, label: string): Locator => page.getByRole('list', { name: label })

/** Whether the customer ordered today: the visit questions are asked only then. */
const orderedTodayQuestion = {
  kind: 'standalone' as const,
  name: 'ordered_today',
  label: 'Did you order today?',
  inputType: 'radio' as const,
  options: [
    { value: 'yes', label: 'Yes' },
    { value: 'no', label: 'No' },
  ],
}

/** The condition that reveals the visit questions. */
const whenOrderedToday = { field: 'ordered_today', operator: 'eq' as const, value: 'yes' }

/** The survey asking the visit grid and the ranking only of a customer who ordered today. */
const revealedVisitQuestions = [
  orderedTodayQuestion,
  { ...lastVisitMatrix(), visibleWhen: whenOrderedToday },
  { ...prioritiesRanking, visibleWhen: whenOrderedToday },
]

/** Answers whether the customer ordered today. */
const answerOrderedToday = async (page: Page, answer: 'Yes' | 'No'): Promise<void> => {
  await page
    .getByRole('radiogroup', { name: 'Did you order today?' })
    .getByRole('radio', { name: answer, exact: true })
    .check()
}

/** Every control the visit grid and the ranking post through, hidden inputs included. */
const visitControls = (page: Page): Locator =>
  page.locator(
    'input[name^="last_visit["], input[name="what_matters"], input[name^="what_matters["]'
  )

/** Expects the visit grid and the ranking hidden, and each of their controls disabled. */
const expectVisitQuestionsWithdrawn = async (page: Page): Promise<void> => {
  await expect(page.getByRole('radiogroup', { name: 'Speed of service' })).toBeHidden()
  await expect(rankingList(page, 'What matters most to you?')).toBeHidden()
  const controls = visitControls(page)
  expect(await controls.count()).toBeGreaterThan(0)
  for (const control of await controls.all()) await expect(control).toBeDisabled()
}

/** Expects the visit grid and the ranking shown, and each of their controls enabled. */
const expectVisitQuestionsAsked = async (page: Page): Promise<void> => {
  await expect(page.getByRole('radiogroup', { name: 'Speed of service' })).toBeVisible()
  await expect(rankingList(page, 'What matters most to you?')).toBeVisible()
  for (const control of await visitControls(page).all()) await expect(control).toBeEnabled()
}

/**
 * The status and landing path of a native post of `email` to a refused page's
 * form address, with its return target replaced by `returnTo`.
 */
const nativePostReturningTo = async (
  request: APIRequestContext,
  post: {
    readonly action: string
    readonly email: string
    readonly returnTo: string
    readonly answers?: Readonly<Record<string, string>>
  }
): Promise<{ readonly status: number; readonly landing: URL }> => {
  const { action, email, returnTo, answers = {} } = post
  const origin = new URL((await request.get('/pulse')).url()).origin
  const address = new URL(action, origin)
  address.searchParams.set('returnTo', returnTo)
  const response = await request.post(`${address.pathname}${address.search}`, {
    form: { email, ...answers },
    headers: { origin },
    maxRedirects: 0,
  })
  return {
    status: response.status(),
    landing: new URL(response.headers()['location'] ?? '', origin),
  }
}

test.describe('US-FORMS-QUESTION-TYPES: scales, matrices and rankings as form questions', () => {
  // ==========================================================================
  // Scale
  // ==========================================================================

  test(
    'APP-FORMS-432: a scale question draws one radio per number in a group named by its label, its end labels under its ends, and stores the number chosen',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the survey asking how easy ordering was, from 1 to 5
      await startServerWithSchema(pulseApp('pulse-scale-app', [easeScaleQuestion]))

      // WHEN: a customer opens the survey
      await page.goto('/forms/customer-pulse')

      // THEN: the question is a radio group of five numbers, 1 first and 5 last
      const scale = page.getByRole('radiogroup', { name: 'How easy was it to order?' })
      const numbers = scale.getByRole('radio')
      await expect(numbers).toHaveCount(5)
      await expect(numbers.first()).toHaveAccessibleName(/^1\b/)
      await expect(numbers.last()).toHaveAccessibleName(/^5\b/)

      // THEN: the words of each end are printed, the first one before the last one
      const low = page.getByText('Very difficult', { exact: true })
      const high = page.getByText('Very easy', { exact: true })
      await expect(low).toBeVisible()
      await expect(high).toBeVisible()
      expect(await comesBefore(low, high)).toBe(true)

      // WHEN: the customer chooses 4 and sends the survey
      await scale.getByRole('radio', { name: '4', exact: true }).click()
      await sendFromPage(page, 'nadia.benali@example.org')

      // THEN: the ledger stores the number 4, not the text "4"
      await expect.poll(() => latestAnswer(executeQuery, 'ease_of_ordering')).toBe(4)
    }
  )

  test(
    'APP-FORMS-433: the nps preset draws 0 to 10 with its ends worded in the page language',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the survey asking the Net Promoter Score question
      await startServerWithSchema(pulseApp('pulse-nps-app', [npsQuestion]))

      // WHEN: a customer opens the survey in English
      await page.goto('/forms/customer-pulse')

      // THEN: eleven numbers, from 0 to 10
      const scale = page.getByRole('radiogroup', {
        name: 'How likely are you to recommend us to a friend?',
      })
      await expect(scale.getByRole('radio')).toHaveCount(11)
      await expect(scale.getByRole('radio').first()).toHaveAccessibleName(/^0\b/)
      await expect(scale.getByRole('radio').last()).toHaveAccessibleName(/^10\b/)

      // THEN: the two ends are worded in English
      await expect(page.getByText('Not at all likely', { exact: true })).toBeVisible()
      await expect(page.getByText('Extremely likely', { exact: true })).toBeVisible()

      // WHEN: the survey is opened in French
      await page.goto('/forms/customer-pulse?lang=fr')

      // THEN: the same eleven numbers, the ends worded in French and not in English
      await expect(page.getByRole('radio')).toHaveCount(11)
      await expect(page.getByText('Pas du tout probable', { exact: true })).toBeVisible()
      await expect(page.getByText('Très probable', { exact: true })).toBeVisible()
      await expect(page.getByText('Not at all likely', { exact: true })).toHaveCount(0)
    }
  )

  test(
    'APP-FORMS-434: minLabel and maxLabel reword the ends of the nps preset through $t: keys read in the page language',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the nps question with its ends reworded by translation keys
      await startServerWithSchema(
        pulseApp('pulse-nps-words-app', [
          {
            ...npsQuestion,
            scale: { preset: 'nps' as const, minLabel: '$t:npsLow', maxLabel: '$t:npsHigh' },
          },
        ])
      )

      // WHEN: a customer opens the survey in English
      await page.goto('/forms/customer-pulse')

      // THEN: the scale still runs from 0 to 10, its ends in the survey's own words
      await expect(page.getByRole('radio')).toHaveCount(11)
      await expect(page.getByText('I would not recommend you', { exact: true })).toBeVisible()
      await expect(page.getByText('I already have', { exact: true })).toBeVisible()
      await expect(page.getByText('Not at all likely', { exact: true })).toHaveCount(0)

      // WHEN: the survey is opened in French
      await page.goto('/forms/customer-pulse?lang=fr')

      // THEN: the ends read the French translations
      await expect(page.getByText('Je ne vous recommanderais pas', { exact: true })).toBeVisible()
      await expect(page.getByText("C'est déjà fait", { exact: true })).toBeVisible()
    }
  )

  test(
    'APP-FORMS-435: a submitted scale answer outside the scale, or not a whole number, is refused naming the field, and nothing is stored',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the survey asking the nps question and the 1-to-5 ease question
      await startServerWithSchema(
        pulseApp('pulse-scale-refusal-app', [npsQuestion, easeScaleQuestion])
      )

      // WHEN: a client sends 11 to the nps question
      // THEN: refused, naming the question
      expect(
        await refusedFields(
          await postPulse(request, { email: 'a@example.org', recommend: 11, ease_of_ordering: 3 })
        )
      ).toEqual(['recommend'])

      // WHEN: a client sends 0 to the 1-to-5 question, whose scale starts at 1
      // THEN: refused, naming that question
      expect(
        await refusedFields(
          await postPulse(request, { email: 'b@example.org', recommend: 8, ease_of_ordering: 0 })
        )
      ).toEqual(['ease_of_ordering'])

      // WHEN: a client sends 7.5 to the nps question
      // THEN: refused, naming it
      expect(
        await refusedFields(
          await postPulse(request, { email: 'c@example.org', recommend: 7.5, ease_of_ordering: 2 })
        )
      ).toEqual(['recommend'])

      // THEN: none of the three was stored
      expect(await ledgerCount(executeQuery)).toBe(0)

      // WHEN (control): a client sends 9 and 5, both on their scales
      const accepted = await postPulse(request, {
        email: 'd@example.org',
        recommend: 9,
        ease_of_ordering: 5,
      })

      // THEN: the submission is stored, the answers as numbers
      expect(accepted.status()).toBe(201)
      expect(await ledgerCount(executeQuery)).toBe(1)
      expect(await latestAnswer(executeQuery, 'recommend')).toBe(9)
    }
  )

  test(
    'APP-FORMS-436: a table field bound to an integer column with scale draws the scale and writes the number into the column',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the survey asking ease on its integer column, from 1 to 7
      await startServerWithSchema(
        pulseApp('pulse-bound-scale-app', [
          {
            kind: 'table-field' as const,
            column: 'ease',
            label: 'How easy was it to order?',
            scale: { min: 1, max: 7, minLabel: 'Very hard', maxLabel: 'Effortless' },
          },
        ])
      )

      // WHEN: a customer opens the survey
      await page.goto('/forms/customer-pulse')

      // THEN: the column is drawn as seven numbered buttons between its two end labels
      const scale = page.getByRole('radiogroup', { name: 'How easy was it to order?' })
      await expect(scale.getByRole('radio')).toHaveCount(7)
      await expect(page.getByText('Very hard', { exact: true })).toBeVisible()
      await expect(page.getByText('Effortless', { exact: true })).toBeVisible()

      // WHEN: the customer chooses 6 and sends the survey
      await scale.getByRole('radio', { name: '6', exact: true }).click()
      await sendFromPage(page, 'oskar.lindqvist@example.org')

      // THEN: the record's ease column holds 6
      await expect
        .poll(() => storedColumn(executeQuery, 'ease', 'oskar.lindqvist@example.org'))
        .toBe(6)
    }
  )

  test(
    'APP-FORMS-437: scale on a column that is not integer, or min or max beside the nps preset, is refused when the config is read, naming the field',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a version of the config where a scale drawn on the long-text comments column
      // WHEN: that config is read at startup
      // THEN: the config is refused, naming the field
      await expect(
        startServerWithSchema(
          pulseApp('pulse-scale-on-text-app', [
            { kind: 'table-field' as const, column: 'comments', scale: { min: 1, max: 5 } },
          ])
        )
      ).rejects.toThrow(/comments/)

      // GIVEN: a version of the config where the nps preset with a last number of 5 beside it

      // WHEN: that config is read at startup
      // THEN: refused, naming the question
      await expect(
        startServerWithSchema(
          pulseApp('pulse-nps-range-app', [
            { ...npsQuestion, scale: { preset: 'nps' as const, max: 5 } },
          ])
        )
      ).rejects.toThrow(/recommend/)

      // THEN (control): the preset alone and a scale on the integer column start
      await startServerWithSchema(
        pulseApp('pulse-scale-control-app', [
          npsQuestion,
          { kind: 'table-field' as const, column: 'ease', scale: { min: 1, max: 5 } },
        ])
      )
      expect((await request.get('/forms/customer-pulse')).status()).toBe(200)
    }
  )

  // ==========================================================================
  // Matrix
  // ==========================================================================

  test(
    'APP-FORMS-438: a matrix question draws one radio group per row, named by the row, each offering every column, and stores one object keyed by row',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the survey rating the last visit on three statements
      await startServerWithSchema(pulseApp('pulse-matrix-app', [lastVisitMatrix()]))

      // WHEN: a customer opens the survey
      await page.goto('/forms/customer-pulse')

      // THEN: each statement is its own radio group offering the four answers
      for (const row of VISIT_ROWS) {
        const answers = page.getByRole('radiogroup', { name: row.label })
        await expect(answers.getByRole('radio')).toHaveCount(VISIT_COLUMNS.length)
        for (const column of VISIT_COLUMNS) {
          await expect(
            answers.getByRole('radio', { name: column.label, exact: true })
          ).toBeVisible()
        }
      }

      // WHEN: the customer answers each statement and sends the survey
      await page
        .getByRole('radiogroup', { name: 'Speed of service' })
        .getByRole('radio', { name: 'Good', exact: true })
        .click()
      await page
        .getByRole('radiogroup', { name: 'Friendliness of staff' })
        .getByRole('radio', { name: 'Excellent', exact: true })
        .click()
      await page
        .getByRole('radiogroup', { name: 'Cleanliness' })
        .getByRole('radio', { name: 'Fair', exact: true })
        .click()
      await sendFromPage(page, 'sofia.romero@example.org')

      // THEN: the ledger holds one object keyed by row value, each holding the column value
      await expect
        .poll(() => latestAnswer(executeQuery, 'last_visit'))
        .toEqual({ speed: 'good', staff: 'excellent', cleanliness: 'fair' })
    }
  )

  test(
    'APP-FORMS-439: with matrix.multiple each row offers checkboxes, stores a list per row, and leaves an unanswered row out',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the survey asking how to be told about each kind of news, several channels per kind
      await startServerWithSchema(
        pulseApp('pulse-matrix-multiple-app', [
          {
            kind: 'standalone' as const,
            name: 'channels',
            label: 'How should we reach you?',
            inputType: 'matrix' as const,
            matrix: {
              rows: [
                { value: 'orders', label: 'Order updates' },
                { value: 'offers', label: 'Special offers' },
                { value: 'menu', label: 'New menu items' },
              ],
              columns: [
                { value: 'email', label: 'Email' },
                { value: 'sms', label: 'Text message' },
                { value: 'app', label: 'App notification' },
              ],
              multiple: true,
            },
          },
        ])
      )

      // WHEN: a customer opens the survey
      await page.goto('/forms/customer-pulse')

      // THEN: each kind of news is a group of three checkboxes, with no radio drawn
      const orders = page.getByRole('group', { name: 'Order updates' })
      await expect(orders.getByRole('checkbox')).toHaveCount(3)
      await expect(page.getByRole('radio')).toHaveCount(0)

      // WHEN: the customer picks two channels for orders, one for offers, none for the menu
      await orders.getByRole('checkbox', { name: 'Email', exact: true }).check()
      await orders.getByRole('checkbox', { name: 'Text message', exact: true }).check()
      await page
        .getByRole('group', { name: 'Special offers' })
        .getByRole('checkbox', { name: 'App notification', exact: true })
        .check()
      await sendFromPage(page, 'kwame.mensah@example.org')

      // THEN: a list per answered row, and the unanswered row left out
      await expect
        .poll(() => latestAnswer(executeQuery, 'channels'))
        .toEqual({ orders: ['email', 'sms'], offers: ['app'] })
    }
  )

  test(
    'APP-FORMS-440: a required matrix with a row left unanswered is not sent from the page, and the server refuses it naming the field',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request, executeQuery }) => {
      // GIVEN: the survey whose last-visit grid is required
      await startServerWithSchema(pulseApp('pulse-matrix-required-app', [lastVisitMatrix(true)]))

      // WHEN: a customer answers two statements of three and sends the survey
      await page.goto('/forms/customer-pulse')
      await page
        .getByRole('radiogroup', { name: 'Speed of service' })
        .getByRole('radio', { name: 'Good', exact: true })
        .click()
      await page
        .getByRole('radiogroup', { name: 'Friendliness of staff' })
        .getByRole('radio', { name: 'Fair', exact: true })
        .click()
      await sendFromPage(page, 'lena.vogel@example.org')

      // THEN: the grid shows its error and nothing was sent
      await expect(page.locator('[data-field-error="last_visit"]')).toBeVisible()
      expect(await ledgerCount(executeQuery)).toBe(0)

      // WHEN: the same partial answer is posted to the server directly
      const response = await postPulse(request, {
        email: 'lena.vogel@example.org',
        last_visit: { speed: 'good', staff: 'fair' },
      })

      // THEN: it is refused, naming the grid, and still nothing is stored
      expect(await refusedFields(response)).toEqual(['last_visit'])
      expect(await ledgerCount(executeQuery)).toBe(0)
    }
  )

  test(
    'APP-FORMS-441: a submitted matrix answer naming a row or a column the matrix does not list is refused naming the field, and nothing is stored',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the survey with its last-visit grid
      await startServerWithSchema(pulseApp('pulse-matrix-refusal-app', [lastVisitMatrix()]))

      // WHEN: a client answers a statement the grid does not ask
      // THEN: refused, naming the grid
      expect(
        await refusedFields(
          await postPulse(request, {
            email: 'a@example.org',
            last_visit: { speed: 'good', parking: 'fair' },
          })
        )
      ).toEqual(['last_visit'])

      // WHEN: a client gives a statement an answer the grid does not offer
      // THEN: refused, naming the grid
      expect(
        await refusedFields(
          await postPulse(request, { email: 'b@example.org', last_visit: { speed: 'superb' } })
        )
      ).toEqual(['last_visit'])

      // WHEN: a client sends a list to a grid that takes one answer per row
      // THEN: refused, naming the grid
      expect(
        await refusedFields(
          await postPulse(request, {
            email: 'c@example.org',
            last_visit: { speed: ['good', 'fair'] },
          })
        )
      ).toEqual(['last_visit'])

      // THEN: nothing was stored
      expect(await ledgerCount(executeQuery)).toBe(0)

      // WHEN (control): a client answers every statement with an offered answer
      const accepted = await postPulse(request, {
        email: 'd@example.org',
        last_visit: { speed: 'good', staff: 'fair', cleanliness: 'excellent' },
      })

      // THEN: it is stored
      expect(accepted.status()).toBe(201)
      expect(await ledgerCount(executeQuery)).toBe(1)
    }
  )

  test(
    'APP-FORMS-442: a table field bound to a json column with matrix draws the grid and writes the answer object into the column',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the survey writing the last-visit grid into its json column
      await startServerWithSchema(
        pulseApp('pulse-bound-matrix-app', [
          {
            kind: 'table-field' as const,
            column: 'visit_ratings',
            label: 'Rate your last visit',
            matrix: { rows: VISIT_ROWS, columns: VISIT_COLUMNS },
          },
        ])
      )

      // WHEN: a customer answers the three statements and sends the survey
      await page.goto('/forms/customer-pulse')
      await page
        .getByRole('radiogroup', { name: 'Speed of service' })
        .getByRole('radio', { name: 'Poor', exact: true })
        .click()
      await page
        .getByRole('radiogroup', { name: 'Friendliness of staff' })
        .getByRole('radio', { name: 'Good', exact: true })
        .click()
      await page
        .getByRole('radiogroup', { name: 'Cleanliness' })
        .getByRole('radio', { name: 'Excellent', exact: true })
        .click()
      await sendFromPage(page, 'yuki.tanaka@example.org')

      // THEN: the record's json column holds the answer object
      await expect
        .poll(() => storedColumn(executeQuery, 'visit_ratings', 'yuki.tanaka@example.org'))
        .toEqual({ speed: 'poor', staff: 'good', cleanliness: 'excellent' })
    }
  )

  test(
    'APP-FORMS-443: matrix on a column that is not json, or a matrix listing a row or a column value twice, is refused when the config is read, naming the field',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a version of the config where a grid drawn on the long-text comments column
      // WHEN: that config is read at startup
      // THEN: the config is refused, naming the field
      await expect(
        startServerWithSchema(
          pulseApp('pulse-matrix-on-text-app', [
            {
              kind: 'table-field' as const,
              column: 'comments',
              matrix: { rows: VISIT_ROWS, columns: VISIT_COLUMNS },
            },
          ])
        )
      ).rejects.toThrow(/comments/)

      // GIVEN: a version of the config where a grid asking the speed statement twice

      // WHEN: that config is read at startup
      // THEN: refused, naming the question and the repeated value
      await expect(
        startServerWithSchema(
          pulseApp('pulse-matrix-twice-app', [
            {
              ...lastVisitMatrix(),
              matrix: {
                rows: [...VISIT_ROWS, { value: 'speed', label: 'Speed, again' }],
                columns: VISIT_COLUMNS,
              },
            },
          ])
        )
      ).rejects.toThrow(/last_visit[\s\S]*speed|speed[\s\S]*last_visit/)

      // GIVEN: a version of the config where a grid offering the answer "good" twice

      // WHEN: that config is read at startup
      // THEN: refused, naming the repeated value
      await expect(
        startServerWithSchema(
          pulseApp('pulse-matrix-column-twice-app', [
            {
              ...lastVisitMatrix(),
              matrix: { rows: VISIT_ROWS, columns: [...VISIT_COLUMNS, { value: 'good' }] },
            },
          ])
        )
      ).rejects.toThrow(/good/)

      // THEN (control): the grid on its json column starts
      await startServerWithSchema(
        pulseApp('pulse-matrix-control-app', [
          {
            kind: 'table-field' as const,
            column: 'visit_ratings',
            matrix: { rows: VISIT_ROWS, columns: VISIT_COLUMNS },
          },
        ])
      )
      expect((await request.get('/forms/customer-pulse')).status()).toBe(200)
    }
  )

  // ==========================================================================
  // Ranking
  // ==========================================================================

  test(
    'APP-FORMS-444: a ranking question lists its options with a Move up and a Move down button each, the buttons reorder it, and the order left is stored',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the survey ranking what matters most
      await startServerWithSchema(pulseApp('pulse-ranking-app', [prioritiesRanking]))

      // WHEN: a customer opens the survey
      await page.goto('/forms/customer-pulse')

      // THEN: the four options are listed in the written order
      const list = rankingList(page, 'What matters most to you?')
      await expect(list.getByRole('listitem')).toHaveText([
        /Price/,
        /Quality/,
        /Delivery/,
        /Support/,
      ])

      // WHEN: the customer moves Quality up, then Price down
      await page.getByRole('button', { name: 'Move Quality up' }).click()
      await expect(list.getByRole('listitem')).toHaveText([
        /Quality/,
        /Price/,
        /Delivery/,
        /Support/,
      ])
      await page.getByRole('button', { name: 'Move Price down' }).click()

      // THEN: the list reads Quality, Delivery, Price, Support
      await expect(list.getByRole('listitem')).toHaveText([
        /Quality/,
        /Delivery/,
        /Price/,
        /Support/,
      ])

      // WHEN: the survey is sent
      await sendFromPage(page, 'ines.ferreira@example.org')

      // THEN: the ledger stores every option's value, in that order
      await expect
        .poll(() => latestAnswer(executeQuery, 'what_matters'))
        .toEqual(['quality', 'delivery', 'price', 'support'])
    }
  )

  test(
    'APP-FORMS-445: the ends of a ranking cannot move further, and the focus follows the moved option, onto its other button when the one used is disabled',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the survey ranking what matters most
      await startServerWithSchema(pulseApp('pulse-ranking-focus-app', [prioritiesRanking]))
      await page.goto('/forms/customer-pulse')
      const list = rankingList(page, 'What matters most to you?')

      // THEN: the first option cannot move up and the last cannot move down
      await expect(page.getByRole('button', { name: 'Move Price up' })).toBeDisabled()
      await expect(page.getByRole('button', { name: 'Move Support down' })).toBeDisabled()
      await expect(page.getByRole('button', { name: 'Move Price down' })).toBeEnabled()

      // WHEN: the customer moves Delivery up with the pointer
      await page.getByRole('button', { name: 'Move Delivery up' }).click()

      // THEN: Delivery is second, and the focus is still on its Move up button
      await expect(list.getByRole('listitem')).toHaveText([
        /Price/,
        /Delivery/,
        /Quality/,
        /Support/,
      ])
      await expect(page.getByRole('button', { name: 'Move Delivery up' })).toBeFocused()

      // WHEN: the customer presses Enter on that button
      await page.keyboard.press('Enter')

      // THEN: Delivery is first, its Move up disabled, and the focus on its Move down button
      await expect(list.getByRole('listitem')).toHaveText([
        /Delivery/,
        /Price/,
        /Quality/,
        /Support/,
      ])
      await expect(page.getByRole('button', { name: 'Move Delivery up' })).toBeDisabled()
      await expect(page.getByRole('button', { name: 'Move Delivery down' })).toBeFocused()
      await expect(page.getByRole('button', { name: 'Move Price up' })).toBeEnabled()
    }
  )

  test(
    'APP-FORMS-446: a submitted ranking that leaves an option out, repeats one or names one not listed is refused naming the field, and nothing is stored',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the survey ranking what matters most
      await startServerWithSchema(pulseApp('pulse-ranking-refusal-app', [prioritiesRanking]))

      // WHEN: a client ranks three options of four
      // THEN: refused, naming the ranking
      expect(
        await refusedFields(
          await postPulse(request, {
            email: 'a@example.org',
            what_matters: ['quality', 'price', 'delivery'],
          })
        )
      ).toEqual(['what_matters'])

      // WHEN: a client ranks quality twice
      // THEN: refused, naming the ranking
      expect(
        await refusedFields(
          await postPulse(request, {
            email: 'b@example.org',
            what_matters: ['quality', 'quality', 'price', 'delivery', 'support'],
          })
        )
      ).toEqual(['what_matters'])

      // WHEN: a client ranks an option the question does not list
      // THEN: refused, naming the ranking
      expect(
        await refusedFields(
          await postPulse(request, {
            email: 'c@example.org',
            what_matters: ['quality', 'price', 'delivery', 'parking'],
          })
        )
      ).toEqual(['what_matters'])

      // THEN: nothing was stored
      expect(await ledgerCount(executeQuery)).toBe(0)

      // WHEN (control): a client ranks each of the four options once
      const accepted = await postPulse(request, {
        email: 'd@example.org',
        what_matters: ['support', 'quality', 'price', 'delivery'],
      })

      // THEN: it is stored in that order
      expect(accepted.status()).toBe(201)
      expect(await latestAnswer(executeQuery, 'what_matters')).toEqual([
        'support',
        'quality',
        'price',
        'delivery',
      ])
    }
  )

  test(
    'APP-FORMS-447: a table field bound to a multi-select column with ranking ranks the column options and writes them in the order left',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the survey ranking the priorities column's four options
      await startServerWithSchema(
        pulseApp('pulse-bound-ranking-app', [
          {
            kind: 'table-field' as const,
            column: 'priorities',
            label: 'What matters most to you?',
            ranking: true,
          },
        ])
      )

      // WHEN: a customer moves Support from last to first
      await page.goto('/forms/customer-pulse')
      const list = rankingList(page, 'What matters most to you?')
      await expect(list.getByRole('listitem')).toHaveText([
        /Price/,
        /Quality/,
        /Delivery/,
        /Support/,
      ])
      await page.getByRole('button', { name: 'Move Support up' }).click()
      await page.getByRole('button', { name: 'Move Support up' }).click()
      await page.getByRole('button', { name: 'Move Support up' }).click()
      await expect(list.getByRole('listitem')).toHaveText([
        /Support/,
        /Price/,
        /Quality/,
        /Delivery/,
      ])

      // WHEN: the survey is sent
      await sendFromPage(page, 'marta.kowalska@example.org')

      // THEN: the multi-select column holds every option, in the order left
      await expect
        .poll(() => storedColumn(executeQuery, 'priorities', 'marta.kowalska@example.org'))
        .toEqual(['Support', 'Price', 'Quality', 'Delivery'])
    }
  )

  test(
    'APP-FORMS-448: ranking on a column that is not multi-select, or a standalone ranking with fewer than two options, is refused when the config is read, naming the field',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a version of the config where a ranking drawn on the integer ease column
      // WHEN: that config is read at startup
      // THEN: the config is refused, naming the field
      await expect(
        startServerWithSchema(
          pulseApp('pulse-ranking-on-integer-app', [
            { kind: 'table-field' as const, column: 'ease', ranking: true },
          ])
        )
      ).rejects.toThrow(/ease/)

      // GIVEN: a version of the config where a standalone ranking with a single option

      // WHEN: that config is read at startup
      // THEN: refused, naming the question
      await expect(
        startServerWithSchema(
          pulseApp('pulse-ranking-single-app', [
            { ...prioritiesRanking, options: [{ value: 'price', label: 'Price' }] },
          ])
        )
      ).rejects.toThrow(/what_matters/)

      // THEN (control): the ranking on the multi-select column and the standalone one start
      await startServerWithSchema(
        pulseApp('pulse-ranking-control-app', [
          prioritiesRanking,
          { kind: 'table-field' as const, column: 'priorities', ranking: true },
        ])
      )
      expect((await request.get('/forms/customer-pulse')).status()).toBe(200)
    }
  )

  // ==========================================================================
  // Answers drawn again: an edit, a resumed draft, a page refused without JavaScript
  // ==========================================================================

  test(
    'APP-FORMS-478: an edit link reopens a submission with its matrix answers checked and its ranking in the stored order, and saving it unchanged keeps both answers',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request, executeQuery }) => {
      // GIVEN: the survey with a two-day edit window, asking the last-visit grid and the ranking
      await startServerWithSchema(
        pulseApp('pulse-edit-shapes-app', [lastVisitMatrix(), prioritiesRanking], {
          editAfterSubmit: { window: '48h' },
        })
      )
      const answers = {
        last_visit: { speed: 'good', staff: 'excellent', cleanliness: 'fair' },
        what_matters: ['support', 'delivery', 'quality', 'price'],
      }
      const submitted = await postPulse(request, {
        email: 'amelie.durand@example.org',
        ...answers,
      })
      expect(submitted.status()).toBe(201)
      const { editUrl } = (await submitted.json()) as { readonly editUrl: string }

      // WHEN: the customer opens the edit link
      await page.goto(editUrl)

      // THEN: each statement shows the answer it was given, checked
      for (const [statement, answer] of VISIT_ANSWERS) {
        await expect(
          page
            .getByRole('radiogroup', { name: statement })
            .getByRole('radio', { name: answer, exact: true })
        ).toBeChecked()
      }

      // THEN: the ranking lists the options in the order stored, not the written one
      await expect(rankingList(page, 'What matters most to you?').getByRole('listitem')).toHaveText(
        [/Support/, /Delivery/, /Quality/, /Price/]
      )

      // WHEN: the customer saves the edit without changing anything
      const saved = page.waitForResponse(
        (response) =>
          response.url().includes('/api/forms/customer-pulse/submissions/edit/') &&
          response.request().method() !== 'GET'
      )
      await page.locator('form button[type="submit"]').first().click()
      expect((await saved).ok()).toBe(true)

      // THEN: the submission still holds the grid and the ranking as they were
      expect(
        (await findSubmissionsByFormName(executeQuery, 'customer-pulse'))[0]?.data
      ).toMatchObject(answers)
    }
  )

  test(
    'APP-FORMS-479: a draft saved from the page resumes with the scale, the matrix and the ranking answered as they were left, and submitting it stores the three answers',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery, mailpit }) => {
      // GIVEN: the survey offering save and continue later, asking a scale, the grid and the ranking
      await startServerWithSchema(
        pulseApp(
          'pulse-draft-shapes-app',
          [easeScaleQuestion, lastVisitMatrix(), prioritiesRanking],
          {
            saveAndResume: { enabled: true },
          }
        )
      )

      // WHEN: a customer chooses 4, answers each statement and moves Delivery up
      await page.goto('/forms/customer-pulse')
      await page
        .getByRole('radiogroup', { name: 'How easy was it to order?' })
        .getByRole('radio', { name: '4', exact: true })
        .click()
      for (const [statement, answer] of VISIT_ANSWERS) {
        await page
          .getByRole('radiogroup', { name: statement })
          .getByRole('radio', { name: answer, exact: true })
          .click()
      }
      await page.getByRole('button', { name: 'Move Delivery up' }).click()

      // WHEN: the customer saves the answers for later and opens the mailed link elsewhere
      const address = mailpit.email('rosa.mendes')
      await page.getByRole('button', { name: 'Save and continue later' }).click()
      await page.getByLabel('Your email address').fill(address)
      await page.getByRole('button', { name: 'Send me the link' }).click()
      const mail = await mailpit.waitForEmail((email) => email.To[0]?.Address === address)
      const href = extractUrlFromEmail(mail.HTML, /\/forms\/customer-pulse\?resume=/)
      expect(href).not.toBeNull()
      const link = new URL((href ?? '').replaceAll('&amp;', '&'))
      await page.context().clearCookies()
      await page.goto(`${link.pathname}${link.search}`)

      // THEN: the scale shows 4 chosen
      await expect(
        page
          .getByRole('radiogroup', { name: 'How easy was it to order?' })
          .getByRole('radio', { name: '4', exact: true })
      ).toBeChecked()

      // THEN: each statement shows its answer checked
      for (const [statement, answer] of VISIT_ANSWERS) {
        await expect(
          page
            .getByRole('radiogroup', { name: statement })
            .getByRole('radio', { name: answer, exact: true })
        ).toBeChecked()
      }

      // THEN: the ranking is in the order the customer left it
      await expect(rankingList(page, 'What matters most to you?').getByRole('listitem')).toHaveText(
        [/Price/, /Delivery/, /Quality/, /Support/]
      )

      // WHEN: the customer sends the resumed survey
      await sendFromPage(page, 'rosa.mendes@example.org')

      // THEN: the three answers are stored as they were saved
      await expect
        .poll(
          async () => (await findSubmissionsByFormName(executeQuery, 'customer-pulse'))[0]?.data
        )
        .toMatchObject({
          ease_of_ordering: 4,
          last_visit: { speed: 'good', staff: 'excellent', cleanliness: 'fair' },
          what_matters: ['price', 'delivery', 'quality', 'support'],
        })
    }
  )

  test(
    'APP-FORMS-480: with JavaScript off, a submission refused on its matrix draws its page again with the scale and the statements answered as posted, and the matrix reason shown',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, browser }) => {
      // GIVEN: the takeaway's page placing the survey, asking the ease scale and a required grid of channels, several per row
      await startServerWithSchema(
        pulsePageApp('pulse-nojs-matrix-app', [
          easeScaleQuestion,
          { ...channelsMatrix, required: true },
        ])
      )
      await page.goto('/forms/customer-pulse')
      const noScript = await browser.newContext({
        baseURL: new URL(page.url()).origin,
        javaScriptEnabled: false,
      })
      const still = await noScript.newPage()

      // WHEN: a customer whose browser runs no scripts chooses 4 and answers two rows of three
      await still.goto('/pulse')
      await still.getByRole('textbox', { name: 'Email' }).fill('tomas.novak@example.org')
      await still
        .getByRole('radiogroup', { name: 'How easy was it to order?' })
        .getByRole('radio', { name: '4', exact: true })
        .check()
      const orders = still.getByRole('group', { name: 'Order updates' })
      await orders.getByRole('checkbox', { name: 'Email', exact: true }).check()
      await orders.getByRole('checkbox', { name: 'Text message', exact: true }).check()
      await still
        .getByRole('group', { name: 'Special offers' })
        .getByRole('checkbox', { name: 'App notification', exact: true })
        .check()

      // WHEN: the browser posts the survey itself
      const answer = still.waitForResponse(
        (response) =>
          response.url().includes('/api/forms/customer-pulse/submissions') &&
          response.request().method() === 'POST'
      )
      await still.getByRole('button', { name: 'Send my answers' }).click()

      // THEN: the server refuses it, the menu row being unanswered, and answers with the page
      expect((await answer).status()).toBe(400)
      await expect(still.getByRole('heading', { name: 'Tell us about your visit' })).toBeVisible()

      // THEN: the page drawn again keeps the 4 chosen
      await expect(
        still
          .getByRole('radiogroup', { name: 'How easy was it to order?' })
          .getByRole('radio', { name: '4', exact: true })
      ).toBeChecked()

      // THEN: it keeps every channel ticked, and only those
      const ordersAgain = still.getByRole('group', { name: 'Order updates' })
      await expect(ordersAgain.getByRole('checkbox', { name: 'Email', exact: true })).toBeChecked()
      await expect(
        ordersAgain.getByRole('checkbox', { name: 'Text message', exact: true })
      ).toBeChecked()
      await expect(
        ordersAgain.getByRole('checkbox', { name: 'App notification', exact: true })
      ).not.toBeChecked()
      await expect(
        still
          .getByRole('group', { name: 'Special offers' })
          .getByRole('checkbox', { name: 'App notification', exact: true })
      ).toBeChecked()

      // THEN: the grid shows why it was refused
      await expect(still.locator('[data-field-error="channels"]')).toBeVisible()
      await noScript.close()
    }
  )

  test(
    'APP-FORMS-481: a refused matrix or ranking names its reason on its group or list, and the focus goes to the first statement left unanswered or to the first button of the list that can be pressed',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the survey whose grid and ranking are both required
      await startServerWithSchema(
        pulseApp('pulse-refused-focus-app', [
          lastVisitMatrix(true),
          { ...prioritiesRanking, required: true },
        ])
      )

      // WHEN: a customer answers the first statement only and sends the survey
      await page.goto('/forms/customer-pulse')
      await page
        .getByRole('radiogroup', { name: 'Speed of service' })
        .getByRole('radio', { name: 'Good', exact: true })
        .click()
      await sendFromPage(page, 'chidi.okeke@example.org')

      // THEN: the grid as a whole is described by its reason
      const matrixReason = page.locator('[data-field-error="last_visit"]')
      await expect(matrixReason).toBeVisible()
      const matrixWords = (await matrixReason.innerText()).trim()
      expect(matrixWords).not.toBe('')
      await expect(
        page.getByRole('group', { name: 'Rate your last visit' })
      ).toHaveAccessibleDescription(new RegExp(matrixWords.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))

      // THEN: the focus is on the first answer of the first statement left unanswered
      await expect(
        page.getByRole('radiogroup', { name: 'Friendliness of staff' }).getByRole('radio').first()
      ).toBeFocused()

      // WHEN: the customer answers the two other statements and sends it again, the ranking left as it is
      await page
        .getByRole('radiogroup', { name: 'Friendliness of staff' })
        .getByRole('radio', { name: 'Fair', exact: true })
        .click()
      await page
        .getByRole('radiogroup', { name: 'Cleanliness' })
        .getByRole('radio', { name: 'Good', exact: true })
        .click()
      await page.getByRole('button', { name: 'Send my answers' }).click()

      // THEN: the ranking list as a whole is described by its reason
      const rankingReason = page.locator('[data-field-error="what_matters"]')
      await expect(rankingReason).toBeVisible()
      const rankingWords = (await rankingReason.innerText()).trim()
      await expect(rankingList(page, 'What matters most to you?')).toHaveAccessibleDescription(
        new RegExp(rankingWords.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      )

      // THEN: the focus is on the first button that can move an option: Price's Move down
      await expect(page.getByRole('button', { name: 'Move Price down' })).toBeFocused()
    }
  )

  test(
    'APP-FORMS-482: after a ranking move a polite status region says the option and its new place, in the page language, and says nothing before a move',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the survey ranking what matters most
      await startServerWithSchema(pulseApp('pulse-ranking-announce-app', [prioritiesRanking]))

      // WHEN: a customer opens the survey
      await page.goto('/forms/customer-pulse')

      // THEN: nothing is announced yet
      await expect(page.getByText(/position \d+ of \d+/)).toHaveCount(0)

      // WHEN: the customer moves Quality up
      await page.getByRole('button', { name: 'Move Quality up' }).click()

      // THEN: a status region says where Quality landed
      const announcement = page.getByRole('status').filter({ hasText: /position/ })
      await expect(announcement).toHaveText('Quality, position 1 of 4')

      // WHEN: the customer moves Price down
      await page.getByRole('button', { name: 'Move Price down' }).click()

      // THEN: the same region says where Price landed
      await expect(announcement).toHaveText('Price, position 3 of 4')

      // WHEN: the survey is opened in French and Quality is moved up
      await page.goto('/forms/customer-pulse?lang=fr')
      await page.getByRole('button', { name: 'Monter Quality' }).click()

      // THEN: the place is said in French
      await expect(page.getByRole('status').filter({ hasText: /position/ })).toHaveText(
        'Quality, position 1 sur 4'
      )
    }
  )

  test(
    'APP-FORMS-573: a ranking move keeps the focus on a button of the moved option the whole time, never dropping it to the page, and writes its announcement once, after the focus has settled, so a screen reader hears it',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the survey ranking what matters most, and a log of what assistive technology is told
      await startServerWithSchema(pulseApp('pulse-ranking-focus-app', [prioritiesRanking]))
      await page.goto('/forms/customer-pulse')
      await recordRankingAnnouncements(page)

      // WHEN: the customer moves Price down, from first to second
      await page.getByRole('button', { name: 'Move Price down' }).click()

      // THEN: the focus never left the button she pressed, and the place was written once
      await expect(page.getByRole('button', { name: 'Move Price down' })).toBeFocused()
      await expect.poll(() => rankingLog(page)).toContainEqual(['status', 'Price, position 2 of 4'])
      const quietMove = await rankingLog(page)
      expect(quietMove.filter(([kind]) => kind === 'focus-lost')).toEqual([])
      expect(quietMove.filter(([kind]) => kind === 'status')).toEqual([
        ['status', 'Price, position 2 of 4'],
      ])

      // WHEN: she moves Price back up to the top, where its own Move up button can no longer move it
      await clearRankingLog(page)
      await page.getByRole('button', { name: 'Move Price up' }).click()

      // THEN: the focus went straight to its Move down button, without passing through the page
      await expect(page.getByRole('button', { name: 'Move Price down' })).toBeFocused()
      await expect.poll(() => rankingLog(page)).toContainEqual(['status', 'Price, position 1 of 4'])
      const edgeMove = await rankingLog(page)
      expect(edgeMove.filter(([kind]) => kind === 'focus-lost')).toEqual([])

      // AND: the place was written after the focus landed, not before, so the focus change does not swallow it
      const lastFocus = edgeMove.map(([kind]) => kind).lastIndexOf('focus')
      const announced = edgeMove.findIndex(([kind]) => kind === 'status')
      expect(lastFocus).toBeGreaterThanOrEqual(0)
      expect(announced).toBeGreaterThan(lastFocus)
    }
  )

  // ==========================================================================
  // Scale answers read from the link and from the wire
  // ==========================================================================

  test(
    'APP-FORMS-483: a scale whose defaultValue reads the link, opened with ?score=9 and sent untouched, stores the number 9',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the nps question filled from the score of the link a newsletter sends
      await startServerWithSchema(
        pulseApp('pulse-scale-query-app', [{ ...npsQuestion, defaultValue: '$query.score' }])
      )

      // WHEN: a customer follows the link carrying a score of 9
      await page.goto('/forms/customer-pulse?score=9')

      // THEN: 9 is already chosen
      await expect(
        page
          .getByRole('radiogroup', { name: 'How likely are you to recommend us to a friend?' })
          .getByRole('radio', { name: '9', exact: true })
      ).toBeChecked()

      // WHEN: the customer sends the survey without touching the scale
      await sendFromPage(page, 'mei.lin@example.org')

      // THEN: the ledger stores the number 9, not the text "9"
      await expect.poll(() => latestAnswer(executeQuery, 'recommend')).toBe(9)
    }
  )

  test(
    'APP-FORMS-484: a scale answer posted as text not written in plain digits is refused naming the field, and "5" is stored as the number 5',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the survey asking the nps question and the 1-to-5 ease question
      await startServerWithSchema(
        pulseApp('pulse-scale-digits-app', [npsQuestion, easeScaleQuestion])
      )

      // WHEN: a client sends ten written as "1e1"
      // THEN: refused, naming the nps question
      expect(
        await refusedFields(
          await postPulse(request, {
            email: 'a@example.org',
            recommend: '1e1',
            ease_of_ordering: '3',
          })
        )
      ).toEqual(['recommend'])

      // WHEN: a client sends five with a space before it
      // THEN: refused, naming the ease question
      expect(
        await refusedFields(
          await postPulse(request, {
            email: 'b@example.org',
            recommend: '8',
            ease_of_ordering: ' 5',
          })
        )
      ).toEqual(['ease_of_ordering'])

      // THEN: neither was stored
      expect(await ledgerCount(executeQuery)).toBe(0)

      // WHEN (control): a client sends both as plain digits, as the page posts them
      const accepted = await postPulse(request, {
        email: 'c@example.org',
        recommend: '9',
        ease_of_ordering: '5',
      })

      // THEN: stored, each as a number
      expect(accepted.status()).toBe(201)
      expect(await latestAnswer(executeQuery, 'recommend')).toBe(9)
      expect(await latestAnswer(executeQuery, 'ease_of_ordering')).toBe(5)
    }
  )

  // ==========================================================================
  // A ranking is answered once it is set
  // ==========================================================================

  test(
    'APP-FORMS-485: a ranking neither moved nor confirmed with its Keep this order box is stored as unanswered, a required one is refused, ticking the box stores the order shown, and a move ticks it',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the survey ranking what matters most, the ranking optional
      await startServerWithSchema(pulseApp('pulse-ranking-set-app', [prioritiesRanking]))

      // WHEN: a customer sends the survey without touching the ranking
      await page.goto('/forms/customer-pulse')
      await sendFromPage(page, 'first.skipper@example.org')

      // THEN: the submission is stored with no answer to the ranking
      await expect.poll(() => ledgerCount(executeQuery)).toBe(1)
      expect(
        (await findSubmissionsByFormName(executeQuery, 'customer-pulse'))[0]?.data
      ).not.toHaveProperty('what_matters')

      // WHEN: another customer ticks "Keep this order" and sends the survey
      await page.goto('/forms/customer-pulse')
      await page.getByRole('checkbox', { name: 'Keep this order' }).check()
      await sendFromPage(page, 'happy.with.it@example.org')

      // THEN: the order shown is stored
      await expect.poll(() => ledgerCount(executeQuery)).toBe(2)
      expect(await latestAnswer(executeQuery, 'what_matters')).toEqual([
        'price',
        'quality',
        'delivery',
        'support',
      ])

      // WHEN: a third customer moves Support up
      await page.goto('/forms/customer-pulse')
      await page.getByRole('button', { name: 'Move Support up' }).click()

      // THEN: the box is ticked by the move
      await expect(page.getByRole('checkbox', { name: 'Keep this order' })).toBeChecked()

      // WHEN: that customer sends the survey
      await sendFromPage(page, 'support.first@example.org')

      // THEN: the order left is stored
      await expect.poll(() => ledgerCount(executeQuery)).toBe(3)
      expect(await latestAnswer(executeQuery, 'what_matters')).toEqual([
        'price',
        'quality',
        'support',
        'delivery',
      ])

      // GIVEN: the survey where the ranking is required
      await startServerWithSchema(
        pulseApp('pulse-ranking-required-app', [{ ...prioritiesRanking, required: true }]),
        { freshDatabase: true }
      )

      // WHEN: a customer sends it without setting the ranking
      await page.goto('/forms/customer-pulse')
      await sendFromPage(page, 'in.a.hurry@example.org')

      // THEN: the ranking shows its reason and nothing is stored
      await expect(page.locator('[data-field-error="what_matters"]')).toBeVisible()
      expect(await ledgerCount(executeQuery)).toBe(0)
    }
  )

  test(
    'APP-FORMS-486: with JavaScript off, a refused submission draws its page again with a shuffled ranking in the order posted with its Keep this order box as posted, and the corrected one lands back on the page and stores that order',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, browser, request, executeQuery }) => {
      // GIVEN: the takeaway's page placing the survey, one answer set per email, ranking six priorities in a shuffled order
      await startServerWithSchema(
        pulsePageApp(
          'pulse-nojs-ranking-app',
          [sixPrioritiesRanking],
          {
            display: { shuffle: { options: ['what_matters'] } },
            // A form placed in a page keeps no ledger row unless it says so; the ranking is read there.
            submitTo: { table: 'survey_responses', storeSubmission: true },
          },
          uniqueEmailSurveyTable
        )
      )
      expect((await postPulse(request, { email: 'regular@example.org' })).status()).toBe(201)
      await page.goto('/forms/customer-pulse')
      const noScript = await browser.newContext({
        baseURL: new URL(page.url()).origin,
        javaScriptEnabled: false,
      })
      const still = await noScript.newPage()

      // WHEN: a customer whose browser runs no scripts keeps the order shown, with an email already used
      await still.goto('/pulse')
      const list = rankingList(still, 'What matters most to you?')
      const shown = await rankedLabels(list)
      await still.getByRole('checkbox', { name: 'Keep this order' }).check()
      await still.getByRole('textbox', { name: 'Email' }).fill('regular@example.org')
      const refused = still.waitForResponse(
        (response) =>
          response.url().includes('/api/forms/customer-pulse/submissions') &&
          response.request().method() === 'POST'
      )
      await still.getByRole('button', { name: 'Send my answers' }).click()

      // THEN: the server refuses the email as taken, and answers with the page
      expect((await refused).status()).toBe(400)
      await expect(still.getByRole('heading', { name: 'Tell us about your visit' })).toBeVisible()
      await expect(still.locator('[data-field-error="email"]')).toBeVisible()

      // THEN: the ranking is drawn again in the order the customer saw, not a new one
      expect(await rankedLabels(rankingList(still, 'What matters most to you?'))).toEqual(shown)

      // THEN: the box is still ticked
      await expect(still.getByRole('checkbox', { name: 'Keep this order' })).toBeChecked()

      // WHEN: the customer corrects the email and sends it again
      await still.getByRole('textbox', { name: 'Email' }).fill('first.visit@example.org')
      await still.getByRole('button', { name: 'Send my answers' }).click()

      // THEN: the customer lands back on the page
      await expect(still).toHaveURL(/\/pulse(\?|$)/)

      // THEN: the order the customer saw is stored
      await expect
        .poll(() => latestAnswer(executeQuery, 'what_matters'))
        .toEqual(
          shown.map((label) => SIX_PRIORITIES.find((option) => option.label === label)?.value)
        )
      await noScript.close()
    }
  )

  test(
    'APP-FORMS-502: a matrix and a ranking hidden at first by visibleWhen are shown and enabled when their condition turns true, disabled again when it turns false, and their answers are stored',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the survey asking the visit grid and the ranking only of a customer who ordered today
      await startServerWithSchema(pulseApp('pulse-reveal-app', revealedVisitQuestions))

      // WHEN: a customer opens the survey
      await page.goto('/forms/customer-pulse')

      // THEN: the grid and the ranking are not asked, and none of their controls would post
      await expectVisitQuestionsWithdrawn(page)

      // WHEN: the customer says they ordered today
      await answerOrderedToday(page, 'Yes')

      // THEN: the grid and the ranking are shown, every control enabled
      await expectVisitQuestionsAsked(page)

      // WHEN: the customer changes their mind
      await answerOrderedToday(page, 'No')

      // THEN: the grid and the ranking are withdrawn again, every control disabled
      await expectVisitQuestionsWithdrawn(page)

      // WHEN: the customer says yes after all, rates the visit, moves Quality to the top and sends
      await answerOrderedToday(page, 'Yes')
      await expectVisitQuestionsAsked(page)
      for (const [statement, answer] of VISIT_ANSWERS) {
        await page
          .getByRole('radiogroup', { name: statement })
          .getByRole('radio', { name: answer, exact: true })
          .click()
      }
      await page.getByRole('button', { name: 'Move Quality up' }).click()
      await sendFromPage(page, 'nadia.benali@example.org')

      // THEN: the grid's answers and the order left are stored
      await expect
        .poll(() => latestAnswer(executeQuery, 'last_visit'))
        .toEqual({ speed: 'good', staff: 'excellent', cleanliness: 'fair' })
      expect(await latestAnswer(executeQuery, 'what_matters')).toEqual([
        'quality',
        'price',
        'delivery',
        'support',
      ])
    }
  )

  test(
    'APP-FORMS-503: with JavaScript off, the corrected post of a refused form returns the respondent to the page it was on, and a return target that is not a path on this site sends them to the home page',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, browser, request }) => {
      // GIVEN: the takeaway's page placing the survey, one answer set per email
      await startServerWithSchema(
        pulsePageApp('pulse-nojs-return-app', [], {}, uniqueEmailSurveyTable)
      )
      expect((await postPulse(request, { email: 'regular@example.org' })).status()).toBe(201)
      await page.goto('/forms/customer-pulse')
      const noScript = await browser.newContext({
        baseURL: new URL(page.url()).origin,
        javaScriptEnabled: false,
      })
      const still = await noScript.newPage()

      // WHEN: a customer whose browser runs no scripts sends an email already used
      await still.goto('/pulse')
      await sendFromPage(still, 'regular@example.org')

      // THEN: the page is drawn again with the refusal, and its form names the page to return to
      await expect(still.locator('[data-field-error="email"]')).toBeVisible()
      const action = (await still.locator('form').first().getAttribute('action')) ?? ''
      expect(new URL(action, 'http://page.invalid').searchParams.get('returnTo')).toBe('/pulse')

      // CONTROL: posted to that address as it stands, the form returns to the page
      const asDrawn = await nativePostReturningTo(request, {
        action,
        email: 'on.site@example.org',
        returnTo: '/pulse',
      })
      expect(asDrawn.status).toBe(303)
      expect(asDrawn.landing.pathname).toBe('/pulse')

      // WHEN: the form is posted with a return target on another site, written in full
      const absolute = await nativePostReturningTo(request, {
        action,
        email: 'second.visit@example.org',
        returnTo: 'https://elsewhere.example/thanks',
      })

      // THEN: the respondent is sent to this site's home page
      expect(absolute.status).toBe(303)
      expect(absolute.landing.host).toBe(new URL(page.url()).host)
      expect(absolute.landing.pathname).toBe('/')

      // WHEN: the form is posted with a protocol-relative return target on another site
      const relative = await nativePostReturningTo(request, {
        action,
        email: 'third.visit@example.org',
        returnTo: '//elsewhere.example/thanks',
      })

      // THEN: the respondent is sent to this site's home page too
      expect(relative.status).toBe(303)
      expect(relative.landing.host).toBe(new URL(page.url()).host)
      expect(relative.landing.pathname).toBe('/')

      // WHEN: the customer corrects the email on the page drawn again and sends it
      await sendFromPage(still, 'first.visit@example.org')

      // THEN: the customer lands back on the page the form was on
      await expect(still).toHaveURL(/\/pulse(\?|$)/)
      await noScript.close()
    }
  )

  // ==========================================================================
  // @regression — the file's one regression
  // ==========================================================================

  test(
    'APP-FORMS-QUESTION-TYPES-REGRESSION: a customer answers a survey asking a scale, a matrix and a ranking',
    { tag: ['@regression', '@domain:forms'] },
    async ({ startServerWithSchema, page, request, executeQuery, browser, mailpit }) => {
      await test.step('Setup: boot the survey asking every question shape, standalone and bound', async () => {
        await startServerWithSchema(
          pulseApp('pulse-regression-app', [
            { ...npsQuestion, defaultValue: '$query.score' },
            easeScaleQuestion,
            {
              kind: 'table-field' as const,
              column: 'ease',
              label: 'How easy was it to pay?',
              scale: { min: 1, max: 7, minLabel: 'Very hard', maxLabel: 'Effortless' },
            },
            lastVisitMatrix(),
            {
              kind: 'table-field' as const,
              column: 'visit_ratings',
              label: 'Rate your delivery',
              matrix: {
                rows: [
                  { value: 'timing', label: 'Arrival time' },
                  { value: 'packaging', label: 'Packaging' },
                ],
                columns: VISIT_COLUMNS,
              },
            },
            prioritiesRanking,
            {
              kind: 'table-field' as const,
              column: 'priorities',
              label: 'What should we improve first?',
              ranking: true,
            },
          ])
        )
      })

      await test.step('APP-FORMS-432 / APP-FORMS-433: the scales are numbered radio groups with worded ends', async () => {
        await page.goto('/forms/customer-pulse')
        await expect(
          page
            .getByRole('radiogroup', { name: 'How likely are you to recommend us to a friend?' })
            .getByRole('radio')
        ).toHaveCount(11)
        await expect(page.getByText('Extremely likely', { exact: true })).toBeVisible()
        await expect(
          page.getByRole('radiogroup', { name: 'How easy was it to order?' }).getByRole('radio')
        ).toHaveCount(5)
      })

      await test.step('APP-FORMS-483: a scale read from the link is stored as its number', async () => {
        await page.goto('/forms/customer-pulse?score=9')
        await expect(
          page
            .getByRole('radiogroup', { name: 'How likely are you to recommend us to a friend?' })
            .getByRole('radio', { name: '9', exact: true })
        ).toBeChecked()
        await sendFromPage(page, 'from.the.link@example.org')
        await expect.poll(() => latestAnswer(executeQuery, 'recommend')).toBe(9)
        await page.goto('/forms/customer-pulse')
      })

      await test.step('APP-FORMS-438: the matrix draws one radio group per statement', async () => {
        await expect(
          page.getByRole('radiogroup', { name: 'Speed of service' }).getByRole('radio')
        ).toHaveCount(VISIT_COLUMNS.length)
      })

      await test.step('APP-FORMS-444 / APP-FORMS-445: the ranking reorders and keeps the focus', async () => {
        const list = rankingList(page, 'What matters most to you?')
        await expect(page.getByRole('button', { name: 'Move Price up' }).first()).toBeDisabled()
        await page.getByRole('button', { name: 'Move Quality up' }).first().click()
        await expect(list.getByRole('listitem')).toHaveText([
          /Quality/,
          /Price/,
          /Delivery/,
          /Support/,
        ])
        // Quality is now first: its Move up is disabled, so the focus is on its Move down.
        await expect(page.getByRole('button', { name: 'Move Quality down' }).first()).toBeFocused()
      })

      await test.step('APP-FORMS-482 / APP-FORMS-485: the move is announced and ticks Keep this order', async () => {
        await expect(page.getByRole('status').filter({ hasText: /position/ })).toHaveText(
          'Quality, position 1 of 4'
        )
        await expect(page.getByRole('checkbox', { name: 'Keep this order' }).first()).toBeChecked()
      })

      await test.step('APP-FORMS-573: a move keeps the focus on the moved option and is announced after the focus settles', async () => {
        await recordRankingAnnouncements(page)
        await page.getByRole('button', { name: 'Move Quality down' }).first().click()
        await expect(page.getByRole('button', { name: 'Move Quality down' }).first()).toBeFocused()
        await expect
          .poll(() => rankingLog(page))
          .toContainEqual(['status', 'Quality, position 2 of 4'])
        const quietMove = await rankingLog(page)
        expect(quietMove.filter(([kind]) => kind === 'focus-lost')).toEqual([])
        expect(quietMove.filter(([kind]) => kind === 'status')).toHaveLength(1)
        await clearRankingLog(page)
        await page.getByRole('button', { name: 'Move Quality up' }).first().click()
        await expect(page.getByRole('button', { name: 'Move Quality down' }).first()).toBeFocused()
        await expect
          .poll(() => rankingLog(page))
          .toContainEqual(['status', 'Quality, position 1 of 4'])
        const edgeMove = await rankingLog(page)
        expect(edgeMove.filter(([kind]) => kind === 'focus-lost')).toEqual([])
        const lastFocus = edgeMove.map(([kind]) => kind).lastIndexOf('focus')
        expect(lastFocus).toBeGreaterThanOrEqual(0)
        expect(edgeMove.findIndex(([kind]) => kind === 'status')).toBeGreaterThan(lastFocus)
      })

      await test.step('APP-FORMS-436 / APP-FORMS-442 / APP-FORMS-447: the customer answers and the record holds the bound answers', async () => {
        await page
          .getByRole('radiogroup', { name: 'How likely are you to recommend us to a friend?' })
          .getByRole('radio', { name: '9', exact: true })
          .click()
        await page
          .getByRole('radiogroup', { name: 'How easy was it to order?' })
          .getByRole('radio', { name: '4', exact: true })
          .click()
        await page
          .getByRole('radiogroup', { name: 'How easy was it to pay?' })
          .getByRole('radio', { name: '6', exact: true })
          .click()
        for (const [statement, answer] of [
          ['Speed of service', 'Good'],
          ['Friendliness of staff', 'Excellent'],
          ['Cleanliness', 'Fair'],
          ['Arrival time', 'Good'],
          ['Packaging', 'Poor'],
        ] as const) {
          await page
            .getByRole('radiogroup', { name: statement })
            .getByRole('radio', { name: answer, exact: true })
            .click()
        }
        // The bound ranking is set too, so it is answered whatever an untouched one stores.
        await rankingList(page, 'What should we improve first?')
          .getByRole('button', { name: 'Move Support up' })
          .click()
        await sendFromPage(page, 'regression.pulse@example.org')
        await expect
          .poll(() => storedColumn(executeQuery, 'ease', 'regression.pulse@example.org'))
          .toBe(6)
        expect(
          await storedColumn(executeQuery, 'visit_ratings', 'regression.pulse@example.org')
        ).toEqual({ timing: 'good', packaging: 'poor' })
        expect(
          await storedColumn(executeQuery, 'priorities', 'regression.pulse@example.org')
        ).toEqual(['Price', 'Quality', 'Support', 'Delivery'])
        const ledger = (await getLatestSubmissionByFormName(executeQuery, 'customer-pulse')).data
        expect(ledger).toMatchObject({
          recommend: 9,
          ease_of_ordering: 4,
          last_visit: { speed: 'good', staff: 'excellent', cleanliness: 'fair' },
          what_matters: ['quality', 'price', 'delivery', 'support'],
        })
      })

      await test.step('APP-FORMS-435 / APP-FORMS-441 / APP-FORMS-446: malformed answers are refused, naming the question', async () => {
        const base = { email: 'refused@example.org', recommend: 8, ease_of_ordering: 3 }
        expect(await refusedFields(await postPulse(request, { ...base, recommend: 11 }))).toEqual([
          'recommend',
        ])
        expect(
          await refusedFields(
            await postPulse(request, { ...base, last_visit: { parking: 'fair' } })
          )
        ).toEqual(['last_visit'])
        expect(
          await refusedFields(await postPulse(request, { ...base, what_matters: ['price'] }))
        ).toEqual(['what_matters'])
      })

      await test.step('APP-FORMS-484: a scale answer not written in plain digits is refused', async () => {
        const base = { email: 'digits@example.org', recommend: '8', ease_of_ordering: '3' }
        expect(
          await refusedFields(await postPulse(request, { ...base, recommend: '1e1' }))
        ).toEqual(['recommend'])
        expect(
          await refusedFields(await postPulse(request, { ...base, ease_of_ordering: ' 5' }))
        ).toEqual(['ease_of_ordering'])
      })

      await test.step('APP-FORMS-434: the nps ends reworded through $t: keys', async () => {
        await startServerWithSchema(
          pulseApp('pulse-regression-words-app', [
            {
              ...npsQuestion,
              scale: { preset: 'nps' as const, minLabel: '$t:npsLow', maxLabel: '$t:npsHigh' },
            },
          ]),
          { freshDatabase: true }
        )
        await page.goto('/forms/customer-pulse?lang=fr')
        await expect(page.getByText("C'est déjà fait", { exact: true })).toBeVisible()
      })

      await test.step('APP-FORMS-439: a matrix taking several answers per row', async () => {
        await startServerWithSchema(
          pulseApp('pulse-regression-multiple-app', [
            {
              kind: 'standalone' as const,
              name: 'channels',
              label: 'How should we reach you?',
              inputType: 'matrix' as const,
              matrix: {
                rows: [{ value: 'orders', label: 'Order updates' }],
                columns: [
                  { value: 'email', label: 'Email' },
                  { value: 'sms', label: 'Text message' },
                ],
                multiple: true,
              },
            },
          ]),
          { freshDatabase: true }
        )
        await page.goto('/forms/customer-pulse')
        await expect(
          page.getByRole('group', { name: 'Order updates' }).getByRole('checkbox')
        ).toHaveCount(2)
      })

      await test.step('APP-FORMS-440: a required matrix with a row unanswered is refused', async () => {
        await startServerWithSchema(
          pulseApp('pulse-regression-required-app', [lastVisitMatrix(true)]),
          {
            freshDatabase: true,
          }
        )
        expect(
          await refusedFields(
            await postPulse(request, {
              email: 'partial@example.org',
              last_visit: { speed: 'good' },
            })
          )
        ).toEqual(['last_visit'])
      })

      await test.step('APP-FORMS-481 / APP-FORMS-485: a required grid and ranking are refused on their group and list', async () => {
        await startServerWithSchema(
          pulseApp('pulse-regression-refused-app', [
            lastVisitMatrix(true),
            { ...prioritiesRanking, required: true },
          ]),
          { freshDatabase: true }
        )
        await page.goto('/forms/customer-pulse')
        await page
          .getByRole('radiogroup', { name: 'Speed of service' })
          .getByRole('radio', { name: 'Good', exact: true })
          .click()
        await sendFromPage(page, 'refused.shapes@example.org')
        await expect(page.getByRole('group', { name: 'Rate your last visit' })).toHaveAttribute(
          'aria-invalid',
          'true'
        )
        await expect(
          page.getByRole('radiogroup', { name: 'Friendliness of staff' }).getByRole('radio').first()
        ).toBeFocused()
        for (const [statement, answer] of VISIT_ANSWERS) {
          await page
            .getByRole('radiogroup', { name: statement })
            .getByRole('radio', { name: answer, exact: true })
            .click()
        }
        await page.getByRole('button', { name: 'Send my answers' }).click()
        await expect(page.locator('[data-field-error="what_matters"]')).toBeVisible()
        await expect(page.getByRole('button', { name: 'Move Price down' })).toBeFocused()
        expect(await ledgerCount(executeQuery)).toBe(0)
      })

      await test.step('APP-FORMS-540: a required grid marks its statements required, and each unanswered one invalid', async () => {
        await page.goto('/forms/customer-pulse')
        for (const [statement] of VISIT_ANSWERS) {
          await expect(page.getByRole('radiogroup', { name: statement })).toHaveAttribute(
            'aria-required',
            'true'
          )
        }
        await page
          .getByRole('radiogroup', { name: 'Speed of service' })
          .getByRole('radio', { name: 'Good', exact: true })
          .click()
        await sendFromPage(page, 'grid.rows@example.org')
        await expect(page.getByRole('radiogroup', { name: 'Cleanliness' })).toHaveAttribute(
          'aria-invalid',
          'true'
        )
        await expect(
          page.getByRole('radiogroup', { name: 'Speed of service' })
        ).not.toHaveAttribute('aria-invalid', 'true')
        await expect(
          page.getByRole('group', { name: 'Rate your last visit' })
        ).toHaveAccessibleDescription(GRID_UNANSWERED_EN)
        await expect(page.getByText(GRID_UNANSWERED_EN, { exact: true })).toHaveCount(1)
      })

      await test.step('APP-FORMS-539: a required ranking left as it is is refused in the browser, once, on its list', async () => {
        await page.goto('/forms/customer-pulse')
        for (const [statement, answer] of VISIT_ANSWERS) {
          await page
            .getByRole('radiogroup', { name: statement })
            .getByRole('radio', { name: answer, exact: true })
            .click()
        }
        const posts: string[] = []
        const onRequest = (request: { method: () => string; url: () => string }) => {
          if (request.method() === 'POST' && request.url().includes('/api/forms/customer-pulse'))
            posts.push(request.url())
        }
        page.on('request', onRequest)
        await sendFromPage(page, 'ranking.untouched@example.org')
        const list = rankingList(page, 'What matters most to you?')
        await expect(list).toHaveAttribute('aria-invalid', 'true')
        await expect(list).toHaveAccessibleDescription(RANKING_UNTOUCHED_EN)
        await expect(page.getByText(RANKING_UNTOUCHED_EN, { exact: true })).toHaveCount(1)
        page.off('request', onRequest)
        expect(posts).toEqual([])
      })

      await test.step('APP-FORMS-539: without JavaScript the page drawn again says the same, in French too', async () => {
        await startServerWithSchema(
          pulsePageApp('pulse-regression-untouched-app', [
            { ...prioritiesRanking, required: true },
          ]),
          { freshDatabase: true }
        )
        await page.goto('/forms/customer-pulse?lang=fr')
        await page.getByRole('textbox', { name: 'Email' }).fill('louise.martin@example.org')
        await page.locator('form button[type="submit"]').click()
        await expect(
          page.getByRole('list').filter({ hasText: 'Price' })
        ).toHaveAccessibleDescription(RANKING_UNTOUCHED_FR)
        const noScript = await browser.newContext({
          baseURL: new URL(page.url()).origin,
          javaScriptEnabled: false,
        })
        const still = await noScript.newPage()
        await still.goto('/pulse')
        await still.getByRole('textbox', { name: 'Email' }).fill('tomas.novak@example.org')
        await still.getByRole('button', { name: 'Send my answers' }).click()
        const redrawn = rankingList(still, 'What matters most to you?')
        await expect(redrawn).toHaveAttribute('aria-invalid', 'true')
        await expect(redrawn).toHaveAccessibleDescription(RANKING_UNTOUCHED_EN)
        await noScript.close()
      })

      await test.step('APP-FORMS-541: at 320 px a 0 to 10 scale stays one row of 24 px targets', async () => {
        await startServerWithSchema(
          pulseApp('pulse-regression-narrow-app', [npsQuestion, fiveAnswerVisitMatrix]),
          { freshDatabase: true }
        )
        const viewport = page.viewportSize()
        await page.setViewportSize({ width: 320, height: 800 })
        await page.goto('/forms/customer-pulse')
        const reflow = await page.evaluate(() => ({
          scroll: document.documentElement.scrollWidth,
          client: document.documentElement.clientWidth,
        }))
        expect(reflow.scroll).toBeLessThanOrEqual(reflow.client)
        const scale = page.getByRole('radiogroup', {
          name: 'How likely are you to recommend us to a friend?',
        })
        const targets = await targetBoxes(scale.getByRole('radio'))
        expect(new Set(targets.map((box) => Math.round(box.top))).size).toBe(1)
        for (const box of targets) expect(box.width).toBeGreaterThanOrEqual(24)
        if (viewport !== null) await page.setViewportSize(viewport)
      })

      await test.step('APP-FORMS-478 / APP-FORMS-479: an edit and a resumed draft draw the grid and the ranking as answered', async () => {
        await startServerWithSchema(
          pulseApp('pulse-regression-redrawn-app', [lastVisitMatrix(), prioritiesRanking], {
            editAfterSubmit: { window: '48h' },
            saveAndResume: { enabled: true },
          }),
          { freshDatabase: true }
        )
        const answers = {
          last_visit: { speed: 'good', staff: 'excellent', cleanliness: 'fair' },
          what_matters: ['support', 'delivery', 'quality', 'price'],
        }
        const submitted = await postPulse(request, { email: 'edit.again@example.org', ...answers })
        const { editUrl } = (await submitted.json()) as { readonly editUrl: string }
        await page.goto(editUrl)
        await expect(
          page
            .getByRole('radiogroup', { name: 'Friendliness of staff' })
            .getByRole('radio', { name: 'Excellent', exact: true })
        ).toBeChecked()
        await expect(
          rankingList(page, 'What matters most to you?').getByRole('listitem')
        ).toHaveText([/Support/, /Delivery/, /Quality/, /Price/])
        await page.goto('/forms/customer-pulse')
        await page
          .getByRole('radiogroup', { name: 'Cleanliness' })
          .getByRole('radio', { name: 'Fair', exact: true })
          .click()
        await page.getByRole('button', { name: 'Move Delivery up' }).click()
        const address = mailpit.email('draft.again')
        await page.getByRole('button', { name: 'Save and continue later' }).click()
        await page.getByLabel('Your email address').fill(address)
        await page.getByRole('button', { name: 'Send me the link' }).click()
        const mail = await mailpit.waitForEmail((email) => email.To[0]?.Address === address)
        const link = new URL(
          (extractUrlFromEmail(mail.HTML, /\/forms\/customer-pulse\?resume=/) ?? '').replaceAll(
            '&amp;',
            '&'
          )
        )
        await page.context().clearCookies()
        await page.goto(`${link.pathname}${link.search}`)
        await expect(
          page
            .getByRole('radiogroup', { name: 'Cleanliness' })
            .getByRole('radio', { name: 'Fair', exact: true })
        ).toBeChecked()
        await expect(
          rankingList(page, 'What matters most to you?').getByRole('listitem')
        ).toHaveText([/Price/, /Delivery/, /Quality/, /Support/])
      })

      // -503 posts to the address of the page -480 draws again, on the same boot.
      let refusedAction = ''

      await test.step('APP-FORMS-480 / APP-FORMS-486: without JavaScript a refused page keeps its answers, and the correction lands on the page', async () => {
        await startServerWithSchema(
          pulsePageApp(
            'pulse-regression-nojs-app',
            [easeScaleQuestion, { ...channelsMatrix, required: true }, sixPrioritiesRanking],
            {
              display: { shuffle: { options: ['what_matters'] } },
              submitTo: { table: 'survey_responses', storeSubmission: true },
            }
          ),
          { freshDatabase: true }
        )
        await page.goto('/forms/customer-pulse')
        const noScript = await browser.newContext({
          baseURL: new URL(page.url()).origin,
          javaScriptEnabled: false,
        })
        const still = await noScript.newPage()
        await still.goto('/pulse')
        const shown = await rankedLabels(rankingList(still, 'What matters most to you?'))
        await still.getByRole('textbox', { name: 'Email' }).fill('no.script@example.org')
        await still
          .getByRole('radiogroup', { name: 'How easy was it to order?' })
          .getByRole('radio', { name: '4', exact: true })
          .check()
        await still
          .getByRole('group', { name: 'Order updates' })
          .getByRole('checkbox', { name: 'Email', exact: true })
          .check()
        await still.getByRole('checkbox', { name: 'Keep this order' }).check()
        await still.getByRole('button', { name: 'Send my answers' }).click()
        await expect(still.locator('[data-field-error="channels"]')).toBeVisible()
        await expect(
          still
            .getByRole('radiogroup', { name: 'How easy was it to order?' })
            .getByRole('radio', { name: '4', exact: true })
        ).toBeChecked()
        await expect(
          still
            .getByRole('group', { name: 'Order updates' })
            .getByRole('checkbox', { name: 'Email', exact: true })
        ).toBeChecked()
        expect(await rankedLabels(rankingList(still, 'What matters most to you?'))).toEqual(shown)
        await expect(still.getByRole('checkbox', { name: 'Keep this order' })).toBeChecked()
        for (const row of ['Special offers', 'New menu items']) {
          await still
            .getByRole('group', { name: row })
            .getByRole('checkbox', { name: 'Email', exact: true })
            .check()
        }
        refusedAction = (await still.locator('form').first().getAttribute('action')) ?? ''

        await still.getByRole('button', { name: 'Send my answers' }).click()
        await expect(still).toHaveURL(/\/pulse(\?|$)/)
        await expect
          .poll(() => latestAnswer(executeQuery, 'what_matters'))
          .toEqual(
            shown.map((label) => SIX_PRIORITIES.find((option) => option.label === label)?.value)
          )
        await noScript.close()
      })

      await test.step('APP-FORMS-503: a return target that is not a path on this site sends the respondent home', async () => {
        const answers = {
          'channels[orders]': 'email',
          'channels[offers]': 'email',
          'channels[menu]': 'email',
        }
        const action = refusedAction
        const asDrawn = await nativePostReturningTo(request, {
          action,
          email: 'on.site@example.org',
          returnTo: '/pulse',
          answers,
        })
        expect(asDrawn.landing.pathname).toBe('/pulse')
        for (const [email, returnTo] of [
          ['second.visit@example.org', 'https://elsewhere.example/thanks'],
          ['third.visit@example.org', '//elsewhere.example/thanks'],
        ] as const) {
          const offSite = await nativePostReturningTo(request, { action, email, returnTo, answers })
          expect(offSite.status, returnTo).toBe(303)
          expect(offSite.landing.host, returnTo).toBe(new URL(page.url()).host)
          expect(offSite.landing.pathname, returnTo).toBe('/')
        }
      })

      await test.step('APP-FORMS-502: a matrix and a ranking a condition reveals are asked, withdrawn and stored', async () => {
        await startServerWithSchema(
          pulseApp('pulse-regression-reveal-app', revealedVisitQuestions),
          {
            freshDatabase: true,
          }
        )
        await page.goto('/forms/customer-pulse')
        await expectVisitQuestionsWithdrawn(page)
        await answerOrderedToday(page, 'Yes')
        await expectVisitQuestionsAsked(page)
        await answerOrderedToday(page, 'No')
        await expectVisitQuestionsWithdrawn(page)
        await answerOrderedToday(page, 'Yes')
        for (const [statement, answer] of VISIT_ANSWERS) {
          await page
            .getByRole('radiogroup', { name: statement })
            .getByRole('radio', { name: answer, exact: true })
            .click()
        }
        await page.getByRole('button', { name: 'Move Quality up' }).click()
        await sendFromPage(page, 'nadia.benali@example.org')
        await expect
          .poll(() => latestAnswer(executeQuery, 'last_visit'))
          .toEqual({ speed: 'good', staff: 'excellent', cleanliness: 'fair' })
        expect(await latestAnswer(executeQuery, 'what_matters')).toEqual([
          'quality',
          'price',
          'delivery',
          'support',
        ])
      })

      await test.step('APP-FORMS-437 / APP-FORMS-443 / APP-FORMS-448: a shape on the wrong column is refused at load', async () => {
        await expect(
          startServerWithSchema(
            pulseApp('pulse-regression-wrong-column-app', [
              { kind: 'table-field' as const, column: 'comments', scale: { min: 1, max: 5 } },
            ])
          )
        ).rejects.toThrow(/comments/)
        await expect(
          startServerWithSchema(
            pulseApp('pulse-regression-wrong-matrix-app', [
              {
                kind: 'table-field' as const,
                column: 'comments',
                matrix: { rows: VISIT_ROWS, columns: VISIT_COLUMNS },
              },
            ])
          )
        ).rejects.toThrow(/comments/)
        await expect(
          startServerWithSchema(
            pulseApp('pulse-regression-wrong-ranking-app', [
              { kind: 'table-field' as const, column: 'ease', ranking: true },
            ])
          )
        ).rejects.toThrow(/ease/)
      })

      await test.step('APP-FORMS-534: a radio question with pictures draws a radio group of 4:3 picture cards', async () => {
        await startServerWithSchema(
          pulseApp('pulse-picture-radio-app', [favouriteDishQuestion, againDishesQuestion], {
            editAfterSubmit: { window: '48h' },
          }),
          { freshDatabase: true }
        )
        await page.goto('/forms/customer-pulse')
        const group = page.getByRole('radiogroup', { name: 'Which dish did you like best?' })
        await expect(group.getByRole('radio')).toHaveCount(3)
        const picture = cardPicture(page, 'Lamb tagine').first()
        await expect(picture).toHaveAttribute('alt', '')
        await expect(picture).toHaveAttribute('loading', 'lazy')
        const box = await picture.boundingBox()
        expect((box?.width ?? 0) / (box?.height ?? 1)).toBeCloseTo(4 / 3, 1)
        await group.getByRole('radio', { name: 'Lamb tagine', exact: true }).check()
        await page.keyboard.press('ArrowRight')
        await expect(curryCard(page)).toBeChecked()
      })

      await test.step('APP-FORMS-535: a multi-select question with pictures draws checkbox cards, never the chips', async () => {
        const dishes = page.getByRole('group', { name: 'Which would you order again?' })
        await expect(dishes.getByRole('checkbox')).toHaveCount(3)
        await expect(page.locator('form [data-slot="combobox-chips"]')).toHaveCount(0)
        await dishes.getByRole('checkbox', { name: 'Lamb tagine', exact: true }).check()
        await dishes.getByRole('checkbox', { name: 'Mushroom risotto', exact: true }).check()
        await sendFromPage(page, 'ana.silva@example.org')
        await expect
          .poll(() => latestAnswer(executeQuery, 'order_again'))
          .toEqual(['tagine', 'risotto'])
      })

      await test.step('APP-FORMS-536: an edit link keeps the picture card chosen', async () => {
        const sent = await postPulse(request, {
          email: 'jamal.price@example.org',
          favourite_dish: 'curry',
        })
        expect(sent.status()).toBe(201)
        await page.goto(((await sent.json()) as { readonly editUrl: string }).editUrl)
        await expect(curryCard(page)).toBeChecked()
      })

      await test.step('APP-FORMS-537: pictures on a select list or on some options only are refused', async () => {
        for (const question of [
          { ...favouriteDishQuestion, inputType: 'select' as const },
          {
            ...favouriteDishQuestion,
            options: [
              ...DISH_PICTURES.slice(0, 2),
              { value: 'risotto', label: 'Mushroom risotto' },
            ],
          },
        ]) {
          await expect(
            startServerWithSchema(pulseApp('pulse-picture-refused-app', [question]))
          ).rejects.toThrow(/favourite_dish/)
        }
      })

      // ── Story: an Other choice with a typed answer
      await test.step('APP-FORMS-OTHER-005: other on a select list or beside optionsSource is refused when the config is read', async () => {
        for (const field of [
          { ...comeBackQuestion, inputType: 'select' as const },
          {
            kind: 'standalone' as const,
            name: 'come_back_for',
            label: 'What would bring you back?',
            inputType: 'radio' as const,
            optionsSource: { table: 'survey_responses', displayField: 'email' },
            other: {},
          },
        ]) {
          await expect(
            startServerWithSchema(pulseApp('pulse-misplaced-other-app', [field]))
          ).rejects.toThrow(/customer-pulse[\s\S]*come_back_for[\s\S]*other/)
        }
      })

      await test.step('APP-FORMS-OTHER-008: other on a question mapped onto a single-select column is refused when the config is read', async () => {
        const app = pulseApp('pulse-mapped-other-app', [comeBackQuestion])
        await expect(
          startServerWithSchema({
            ...app,
            tables: [
              {
                ...surveyTable,
                fields: [
                  ...surveyTable.fields,
                  {
                    id: 6,
                    name: 'visit_reason',
                    type: 'single-select' as const,
                    options: ['menu', 'prices'],
                  },
                ],
              },
            ],
            forms: app.forms.map((form) => ({
              ...form,
              submitTo: { table: 'survey_responses', mapping: { come_back_for: 'visit_reason' } },
            })),
          })
        ).rejects.toThrow(/customer-pulse[\s\S]*come_back_for[\s\S]*visit_reason/)
      })

      await test.step('APP-FORMS-OTHER-001: typing picks Other, and the typed text is stored as the answer and as the last item of a list', async () => {
        await startServerWithSchema(
          pulseApp('pulse-other-app', [comeBackQuestion, wishListQuestion]),
          { freshDatabase: true }
        )
        await page.goto('/forms/customer-pulse')
        const reasons = page.getByRole('radiogroup', { name: 'What would bring you back?' })
        const wishes = page.getByRole('group', { name: 'What should we add?' })
        await expect(reasons.getByRole('radio').last()).toHaveAccessibleName('Other')
        await otherBox(page, 'Other, your answer').fill('The terrace in summer')
        await wishes.getByRole('checkbox', { name: 'Desserts' }).check()
        await otherBox(page, 'Something else, your answer').fill('Chai latte')
        await expect(reasons.getByRole('radio', { name: 'Other' })).toBeChecked()
        await sendFromPage(page, 'lea.martin@example.org')
        await expect
          .poll(() => latestAnswer(executeQuery, 'come_back_for'))
          .toBe('The terrace in summer')
        expect(await latestAnswer(executeQuery, 'wish_list')).toEqual(['desserts', 'Chai latte'])
      })

      await test.step('APP-FORMS-OTHER-002: an empty Other box and a text past maxLength are refused; a text equal to an option is that option', async () => {
        const tooLong = await postPulse(request, {
          email: 'lea.martin@example.org',
          wish_list: ['A breakfast menu served until three in the afternoon'],
        })
        expect(await refusedFields(tooLong)).toEqual(['wish_list'])
        const matching = await postPulse(request, {
          email: 'lea.martin@example.org',
          come_back_for: 'the prices',
        })
        expect(matching.status()).toBe(201)
        expect(await latestAnswer(executeQuery, 'come_back_for')).toBe('prices')
        await page.goto('/forms/customer-pulse')
        await page
          .getByRole('radiogroup', { name: 'What would bring you back?' })
          .getByRole('radio', { name: 'Other' })
          .check()
        await sendFromPage(page, 'lea.martin@example.org')
        await expect(page.locator('[data-field-error="come_back_for"]')).toHaveText(
          'Type your answer for Other'
        )
        await expect(otherBox(page, 'Other, your answer')).toBeFocused()
      })

      await test.step('APP-FORMS-OTHER-007: two values no option offers are refused, one beside the offered ones is kept', async () => {
        const twoTyped = await postPulse(request, {
          email: 'lea.martin@example.org',
          wish_list: ['desserts', 'Chai latte', 'Matcha cake'],
        })
        expect(await refusedFields(twoTyped)).toEqual(['wish_list'])
        const oneTyped = await postPulse(request, {
          email: 'lea.martin@example.org',
          wish_list: ['desserts', 'Matcha cake'],
        })
        expect(oneTyped.status()).toBe(201)
        expect(await latestAnswer(executeQuery, 'wish_list')).toEqual(['desserts', 'Matcha cake'])
      })

      await test.step('APP-FORMS-OTHER-003: Other reads « Autre » on a French page', async () => {
        await page.goto('/forms/customer-pulse?lang=fr')
        await expect(
          page
            .getByRole('radiogroup', { name: 'What would bring you back?' })
            .getByRole('radio')
            .last()
        ).toHaveAccessibleName('Autre')
        await expect(otherBox(page, 'Autre, votre réponse')).toBeVisible()
      })

      await test.step('APP-FORMS-OTHER-009: an edit refused for its typed answer is refused in the language the form was served in', async () => {
        await startServerWithSchema(
          pulseApp('pulse-other-edit-app', [comeBackQuestion, wishListQuestion], {
            editAfterSubmit: { window: '48h' },
            submitTo: { table: 'survey_responses', storeSubmission: true },
          }),
          { freshDatabase: true }
        )
        const submitted = await postPulse(request, {
          email: 'hugo.petit@example.org',
          wish_list: ['desserts'],
        })
        const { editUrl } = (await submitted.json()) as { readonly editUrl: string }
        const tooLong = ['A breakfast menu served until three in the afternoon']
        const edited = await request.put(
          `/api/forms/customer-pulse/submissions/edit/${editUrl.split('/').at(-1)}?surface=embed&lang=fr-FR`,
          { data: { email: 'hugo.petit@example.org', wish_list: tooLong } }
        )
        expect(edited.status()).toBe(400)
        expect(
          (
            (await edited.json()) as {
              readonly fieldErrors: ReadonlyArray<{ readonly message: string }>
            }
          ).fieldErrors[0]?.message
        ).toBe('Le champ What should we add? doit contenir au plus 40 caractères')
      })

      await test.step('APP-FORMS-OTHER-004: a typed answer is drawn back from a prefill and on the page a refused native post is answered with', async () => {
        await startServerWithSchema(
          pulsePageApp('pulse-other-roundtrip-app', [
            { ...comeBackQuestion, defaultValue: '$query.reason' },
          ]),
          { freshDatabase: true }
        )
        await page.goto('/forms/customer-pulse?reason=The%20terrace')
        await expect(otherBox(page, 'Other, your answer')).toHaveValue('The terrace')
        await page.goto('/pulse')
        const action = (await page.locator('form').first().getAttribute('action')) ?? ''
        const refused = await request.post(action, {
          form: {
            _hp: '',
            _idempotency: '',
            email: '',
            come_back_for: '__other__',
            'come_back_for.other': 'The terrace in summer',
          },
          headers: { Accept: 'text/html', Referer: page.url() },
        })
        expect(refused.status()).toBe(400)
        await page.setContent(await refused.text())
        await expect(otherBox(page, 'Other, your answer')).toHaveValue('The terrace in summer')
      })

      await test.step('APP-FORMS-OTHER-006: a typed answer recalled in a later label is shown as text', async () => {
        await startServerWithSchema(
          pulseApp(
            'pulse-other-recall-app',
            [
              comeBackQuestion,
              {
                kind: 'standalone',
                name: 'how_often',
                label: 'How often would {{come_back_for}} bring you back?',
                inputType: 'short-text',
              },
            ],
            {
              layout: 'multi-step',
              steps: [
                { id: 'why', title: 'Why', fields: ['email', 'come_back_for'] },
                { id: 'when', title: 'When', fields: ['how_often'] },
              ],
              review: { enabled: true },
            }
          ),
          { freshDatabase: true }
        )
        await page.goto('/forms/customer-pulse')
        await page.getByRole('textbox', { name: 'Email' }).fill('lea.martin@example.org')
        await otherBox(page, 'Other, your answer').fill('<img src=x onerror=alert(1)>Brunch')
        await page.getByRole('button', { name: 'Next' }).click()
        await expect(
          page.getByText('How often would <img src=x onerror=alert(1)>Brunch bring you back?')
        ).toBeVisible()
        await expect(page.locator('img[src="x"]')).toHaveCount(0)
      })

      // ── Story: rating marks
      await test.step('APP-FORMS-RATING-004: rating on a question that is not a rating is refused when the config is read', async () => {
        await expect(
          startServerWithSchema(
            pulseApp('pulse-misplaced-rating-app', [
              { ...heartRatingQuestion, inputType: 'short-text' },
            ])
          )
        ).rejects.toThrow(/customer-pulse[\s\S]*meal_rating[\s\S]*rating/)
      })

      await test.step('APP-FORMS-RATING-001 + APP-FORMS-RATING-002: seven hearts, thumbs-up on a question and on a rating column, and the mark stored whole', async () => {
        await startServerWithSchema(
          {
            ...pulseApp('pulse-marks-app', [
              heartRatingQuestion,
              { kind: 'table-field', column: 'helpfulness', label: 'Was our team helpful?' },
            ]),
            tables: [
              {
                ...surveyTable,
                fields: [
                  ...surveyTable.fields,
                  { id: 6, name: 'helpfulness', type: 'rating' as const, max: 4, style: 'thumbs' },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await page.goto('/forms/customer-pulse')
        const meal = page.getByRole('radiogroup', { name: 'How was your meal?' })
        const team = page.getByRole('radiogroup', { name: 'Was our team helpful?' })
        await expect(meal.getByRole('radio')).toHaveCount(7)
        expect(new Set(await markIcons(meal))).toEqual(new Set(['heart']))
        await expect(team.getByRole('radio')).toHaveCount(4)
        expect(new Set(await markIcons(team))).toEqual(new Set(['thumbs-up']))
        await meal.getByRole('radio', { name: '6 of 7' }).check()
        await sendFromPage(page, 'lea.martin@example.org')
        await expect.poll(() => latestAnswer(executeQuery, 'meal_rating')).toBe(6)
      })

      await test.step('APP-FORMS-RATING-003: each mark is named in French, and the server refuses a mark it cannot take, by label', async () => {
        await page.goto('/forms/customer-pulse?lang=fr')
        await expect(
          page.getByRole('radiogroup', { name: 'How was your meal?' }).getByRole('radio', {
            name: '3 sur 7',
          })
        ).toHaveCount(1)
        const answer = await request.post('/api/forms/customer-pulse/submissions?lang=fr-FR', {
          data: { email: 'lea.martin@example.org', meal_rating: 8 },
        })
        expect(await refusedFields(answer)).toEqual(['meal_rating'])
      })

      await test.step('APP-FORMS-624: a number question answered with text is refused, naming it, and a number is filed', async () => {
        await startServerWithSchema(restockRequestsApp, { freshDatabase: true })
        const refused = await request.post('/api/forms/restock/submissions', {
          data: { sku: 'NB-A5-DOT', quantity: 'twelve' },
        })
        expect(refused.status()).toBe(400)
        expect(await refused.text()).toContain('quantity')
        expect(Number((await executeQuery('SELECT COUNT(*) AS n FROM restocks')).rows[0]?.n)).toBe(
          0
        )
        const accepted = await request.post('/api/forms/restock/submissions', {
          data: { sku: 'NB-A5-DOT', quantity: 12 },
        })
        expect(accepted.status()).toBe(201)
        await expect
          .poll(async () => (await executeQuery('SELECT sku, quantity FROM restocks')).rows)
          .toEqual([{ sku: 'NB-A5-DOT', quantity: 12 }])
      })
    }
  )
})

// ── Picture choice: the dishes of the takeaway, each with its picture ───────

/** The three dishes, each drawn with its picture. */
const DISH_PICTURES = [
  { value: 'tagine', label: 'Lamb tagine', image: '/menu/tagine.avif' },
  { value: 'curry', label: 'Chickpea curry', image: '/menu/curry.avif' },
  { value: 'risotto', label: 'Mushroom risotto', image: '/menu/risotto.avif' },
]

/** Which dish the customer liked best: one picture to choose. */
const favouriteDishQuestion = {
  kind: 'standalone' as const,
  name: 'favourite_dish',
  label: 'Which dish did you like best?',
  inputType: 'radio' as const,
  options: DISH_PICTURES,
}

/** Which dishes the customer would order again: several pictures to choose. */
const againDishesQuestion = {
  kind: 'standalone' as const,
  name: 'order_again',
  label: 'Which would you order again?',
  inputType: 'multi-select' as const,
  options: DISH_PICTURES,
}

/** The picture drawn on the card of the option whose label is `label`. */
const cardPicture = (page: Page, label: string): Locator =>
  page.locator('label', { hasText: label }).locator('img')

/** The curry card of the dish question. */
const curryCard = (scope: Page): Locator =>
  scope
    .getByRole('radiogroup', { name: 'Which dish did you like best?' })
    .getByRole('radio', { name: 'Chickpea curry', exact: true })

test.describe('US-FORMS-QUESTION-TYPES: a choice drawn as pictures', () => {
  test(
    'APP-FORMS-534: a radio question whose options carry pictures draws a radio group of cards, each picture in a lazy 4:3 frame above its label, the label naming it, arrow keys moving between cards, and stores the value chosen',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the survey asking which dish the customer liked best, as pictures
      await startServerWithSchema(pulseApp('pulse-picture-radio-app', [favouriteDishQuestion]))

      // WHEN: a customer opens the survey
      await page.goto('/forms/customer-pulse')

      // THEN: the question is a radio group named by its label, one card per dish named by the dish
      const group = page.getByRole('radiogroup', { name: 'Which dish did you like best?' })
      await expect(group.getByRole('radio')).toHaveCount(3)
      for (const dish of DISH_PICTURES) {
        await expect(group.getByRole('radio', { name: dish.label, exact: true })).toBeVisible()

        // THEN: each card draws its picture above its label, read as nothing, loaded lazily
        const picture = cardPicture(page, dish.label)
        await expect(picture).toHaveAttribute('src', dish.image)
        await expect(picture).toHaveAttribute('alt', '')
        await expect(picture).toHaveAttribute('loading', 'lazy')
        expect(await comesBefore(picture, page.getByText(dish.label, { exact: true }))).toBe(true)

        // THEN: the picture sits in a frame four wide for three tall
        const box = await picture.boundingBox()
        expect((box?.width ?? 0) / (box?.height ?? 1)).toBeCloseTo(4 / 3, 1)
      }

      // WHEN: the customer picks the tagine and moves to the next card with the arrow key
      await group.getByRole('radio', { name: 'Lamb tagine', exact: true }).check()
      await page.keyboard.press('ArrowRight')

      // THEN: the curry is chosen, and only it
      await expect(group.getByRole('radio', { name: 'Chickpea curry', exact: true })).toBeChecked()
      await expect(group.getByRole('radio', { name: 'Lamb tagine', exact: true })).not.toBeChecked()

      // WHEN: the customer sends the survey
      await sendFromPage(page, 'priya.nair@example.org')

      // THEN: the value of the dish chosen is stored
      await expect.poll(() => latestAnswer(executeQuery, 'favourite_dish')).toBe('curry')
    }
  )

  test(
    'APP-FORMS-535: a multi-select question with pictures draws a group of checkbox cards taking several answers, stored as a list, and a table field bound to a multi-select column draws the pictures its options give and writes the column',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the survey asking which dishes the customer would order again, and what matters most as pictures
      await startServerWithSchema(
        pulseApp('pulse-picture-multi-app', [
          againDishesQuestion,
          {
            kind: 'table-field' as const,
            column: 'priorities',
            label: 'What matters most to you?',
            options: [
              { value: 'Price', image: '/icons/price.svg' },
              { value: 'Quality', image: '/icons/quality.svg' },
              { value: 'Delivery', image: '/icons/delivery.svg' },
            ],
          },
        ])
      )

      // WHEN: a customer opens the survey
      await page.goto('/forms/customer-pulse')

      // THEN: the dishes are a group of checkbox cards named by the question, never the chip combobox
      const dishes = page.getByRole('group', { name: 'Which would you order again?' })
      await expect(dishes.getByRole('checkbox')).toHaveCount(3)
      await expect(page.locator('form [data-slot="combobox-chips"]')).toHaveCount(0)
      await expect(cardPicture(page, 'Mushroom risotto')).toHaveAttribute(
        'src',
        '/menu/risotto.avif'
      )

      // THEN: the bound column's options are drawn as pictures too, named by their values
      const priorities = page.getByRole('group', { name: 'What matters most to you?' })
      await expect(priorities.getByRole('checkbox', { name: 'Quality', exact: true })).toBeVisible()
      await expect(cardPicture(page, 'Quality')).toHaveAttribute('src', '/icons/quality.svg')

      // WHEN: the customer picks the tagine and the risotto, and quality and delivery
      await dishes.getByRole('checkbox', { name: 'Lamb tagine', exact: true }).check()
      await dishes.getByRole('checkbox', { name: 'Mushroom risotto', exact: true }).check()
      await priorities.getByRole('checkbox', { name: 'Quality', exact: true }).check()
      await priorities.getByRole('checkbox', { name: 'Delivery', exact: true }).check()
      await sendFromPage(page, 'ana.silva@example.org')

      // THEN: the two dishes are stored as a list, and the column holds the two priorities
      await expect
        .poll(() => latestAnswer(executeQuery, 'order_again'))
        .toEqual(['tagine', 'risotto'])
      await expect
        .poll(() => storedColumn(executeQuery, 'priorities', 'ana.silva@example.org'))
        .toEqual(['Quality', 'Delivery'])
    }
  )

  test(
    'APP-FORMS-536: picture cards keep the answer on an edit link, a resumed draft and a refused post without JavaScript, move on with the choice on a one-question form, and are shuffled with their pictures',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request, browser, mailpit }) => {
      // GIVEN: the survey with an edit window and save and continue later, asking the dish as pictures and a required grid of channels
      await startServerWithSchema(
        pulsePageApp(
          'pulse-picture-return-app',
          [favouriteDishQuestion, { ...channelsMatrix, required: true }],
          { editAfterSubmit: { window: '48h' }, saveAndResume: { enabled: true } }
        )
      )
      // WHEN: an answer set choosing the curry is sent and its edit link opened
      const sent = await postPulse(request, {
        email: 'jamal.price@example.org',
        favourite_dish: 'curry',
        channels: { orders: ['email'], offers: ['sms'], menu: ['app'] },
      })
      expect(sent.status()).toBe(201)
      const { editUrl } = (await sent.json()) as { readonly editUrl: string }
      await page.goto(editUrl)

      // THEN: the curry card is chosen
      await expect(curryCard(page)).toBeChecked()

      // WHEN: another customer picks the curry, saves for later and opens the mailed link
      await page.goto('/forms/customer-pulse')
      await curryCard(page).check()
      const address = mailpit.email('lena.fischer')
      await page.getByRole('button', { name: 'Save and continue later' }).click()
      await page.getByLabel('Your email address').fill(address)
      await page.getByRole('button', { name: 'Send me the link' }).click()
      const mail = await mailpit.waitForEmail((email) => email.To[0]?.Address === address)
      const href = extractUrlFromEmail(mail.HTML, /\/forms\/customer-pulse\?resume=/)
      expect(href).not.toBeNull()
      const link = new URL((href ?? '').replaceAll('&amp;', '&'))
      await page.context().clearCookies()
      await page.goto(`${link.pathname}${link.search}`)

      // THEN: the resumed draft has the curry card chosen
      await expect(curryCard(page)).toBeChecked()

      // WHEN: a customer without scripts picks the curry on the page placing the survey, leaving the channels unanswered
      const noScript = await browser.newContext({
        baseURL: new URL(page.url()).origin,
        javaScriptEnabled: false,
      })
      const still = await noScript.newPage()
      await still.goto('/pulse')
      await still.getByRole('textbox', { name: 'Email' }).fill('omar.haddad@example.org')
      await curryCard(still).check()
      const refused = still.waitForResponse(
        (response) =>
          response.url().includes('/api/forms/customer-pulse/submissions') &&
          response.request().method() === 'POST'
      )
      await still.getByRole('button', { name: 'Send my answers' }).click()

      // THEN: refused, and the page drawn again keeps the curry card chosen
      expect((await refused).status()).toBe(400)
      await expect(curryCard(still)).toBeChecked()
      await noScript.close()

      // GIVEN: the survey asked one question at a time, the dish as pictures first
      await startServerWithSchema(
        pulseApp('pulse-picture-one-question-app', [favouriteDishQuestion, easeScaleQuestion], {
          layout: 'one-question',
        })
      )
      await page.goto('/forms/customer-pulse')
      await page.getByRole('textbox', { name: 'Email' }).fill('yuki.tanaka@example.org')
      await page.getByRole('textbox', { name: 'Email' }).press('Enter')

      // WHEN: the customer picks a dish card
      await curryCard(page).check()

      // THEN: the form moves on to the next question
      await expect(
        page.getByRole('radiogroup', { name: 'How easy was it to order?' })
      ).toBeVisible()

      // GIVEN: the survey shuffling the dish cards, over six dishes
      const sixDishes = [
        ...DISH_PICTURES,
        { value: 'tart', label: 'Pear tart', image: '/menu/tart.avif' },
        { value: 'soup', label: 'Leek soup', image: '/menu/soup.avif' },
        { value: 'salad', label: 'Lentil salad', image: '/menu/salad.avif' },
      ]
      await startServerWithSchema(
        pulseApp('pulse-picture-shuffle-app', [{ ...favouriteDishQuestion, options: sixDishes }], {
          display: { shuffle: { options: ['favourite_dish'] } },
        })
      )
      const orders = new Set<string>()
      for (let visit = 0; visit < 6; visit++) {
        // WHEN: the survey is opened
        await page.goto('/forms/customer-pulse')
        const labels = await page
          .getByRole('radiogroup', { name: 'Which dish did you like best?' })
          .getByRole('radio')
          .evaluateAll((radios) =>
            radios.map((radio) => (radio as HTMLInputElement).labels?.[0]?.innerText.trim() ?? '')
          )
        orders.add(labels.join(','))

        // THEN: each card keeps its own picture wherever it lands
        for (const dish of sixDishes)
          await expect(cardPicture(page, dish.label)).toHaveAttribute('src', dish.image)
      }

      // THEN: the cards are not drawn in the same order at every visit
      expect(orders.size).toBeGreaterThan(1)
    }
  )

  test(
    'APP-FORMS-537: an option picture outside this site and https is refused quoting it, and a picture on a select list, on a ranking or on some options only is refused when the config is read, naming the form and the field',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a version of the config whose dish picture is read from a javascript: address
      // WHEN: it is read at startup
      // THEN: refused, quoting the address
      await expect(
        startServerWithSchema(
          pulseApp('pulse-picture-refused-app', [
            {
              ...favouriteDishQuestion,
              options: [
                { value: 'tagine', label: 'Lamb tagine', image: 'javascript:alert(1)' },
                ...DISH_PICTURES.slice(1),
              ],
            },
          ])
        )
      ).rejects.toThrow(/javascript:alert\(1\)/)

      // GIVEN: versions of the config with pictures on a select list, on a ranking, and on two dishes of three
      // WHEN: each is read at startup
      // THEN: each is refused, naming the form and the field
      for (const question of [
        { ...favouriteDishQuestion, inputType: 'select' as const },
        { ...favouriteDishQuestion, inputType: 'ranking' as const },
        {
          ...favouriteDishQuestion,
          options: [...DISH_PICTURES.slice(0, 2), { value: 'risotto', label: 'Mushroom risotto' }],
        },
      ]) {
        await expect(
          startServerWithSchema(pulseApp('pulse-picture-refused-app', [question]))
        ).rejects.toThrow(/(?=[\s\S]*customer-pulse)(?=[\s\S]*favourite_dish)/)
      }

      // THEN (control): the dish as pictures on a radio starts and serves the survey
      await startServerWithSchema(pulseApp('pulse-picture-accepted-app', [favouriteDishQuestion]))
      expect((await request.get('/forms/customer-pulse')).status()).toBe(200)
    }
  )

  test(
    'APP-FORMS-539: a required ranking left untouched is refused before anything is sent, with one alert, and the list is marked invalid and described by « Put these in your order, or tick Keep this order. », in the page language and without JavaScript too',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, browser, executeQuery }) => {
      // GIVEN: the survey whose ranking of what matters most is required
      await startServerWithSchema(
        pulsePageApp('pulse-ranking-untouched-app', [{ ...prioritiesRanking, required: true }])
      )
      const posts: string[] = []
      page.on('request', (request) => {
        if (request.method() === 'POST' && request.url().includes('/api/forms/customer-pulse'))
          posts.push(request.url())
      })

      // WHEN: a customer gives her email and sends the survey, the ranking left as it is
      await page.goto('/forms/customer-pulse')
      await sendFromPage(page, 'amara.diallo@example.org')

      // THEN: the browser refuses it before sending anything
      const list = rankingList(page, 'What matters most to you?')
      await expect(list).toHaveAttribute('aria-invalid', 'true')
      expect(posts).toEqual([])
      expect(await ledgerCount(executeQuery)).toBe(0)

      // THEN: the list is described by the reason, said once, as one alert
      await expect(list).toHaveAccessibleDescription(RANKING_UNTOUCHED_EN)
      await expect(page.getByRole('alert').filter({ hasText: RANKING_UNTOUCHED_EN })).toHaveCount(1)
      await expect(page.getByText(RANKING_UNTOUCHED_EN, { exact: true })).toHaveCount(1)

      // WHEN: she ticks Keep this order and sends it again
      await page.getByRole('checkbox', { name: 'Keep this order' }).check()
      await page.getByRole('button', { name: 'Send my answers' }).click()

      // THEN: the survey is filed, and the list is no longer marked invalid
      await expect.poll(() => ledgerCount(executeQuery)).toBe(1)

      // WHEN: a French customer sends it with the ranking untouched
      await page.goto('/forms/customer-pulse?lang=fr')
      await page.getByRole('textbox', { name: 'Email' }).fill('louise.martin@example.org')
      await page.locator('form button[type="submit"]').click()

      // THEN: the reason is in French
      await expect(page.getByRole('list').filter({ hasText: 'Price' })).toHaveAccessibleDescription(
        RANKING_UNTOUCHED_FR
      )

      // WHEN: a customer whose browser runs no scripts sends the placed survey untouched
      const noScript = await browser.newContext({
        baseURL: new URL(page.url()).origin,
        javaScriptEnabled: false,
      })
      const still = await noScript.newPage()
      await still.goto('/pulse')
      await still.getByRole('textbox', { name: 'Email' }).fill('tomas.novak@example.org')
      await still.getByRole('button', { name: 'Send my answers' }).click()

      // THEN: the page drawn again marks the list invalid, described by the same reason
      const redrawn = rankingList(still, 'What matters most to you?')
      await expect(redrawn).toHaveAttribute('aria-invalid', 'true')
      await expect(redrawn).toHaveAccessibleDescription(RANKING_UNTOUCHED_EN)
      await expect(still.getByText(RANKING_UNTOUCHED_EN, { exact: true })).toHaveCount(1)
      await noScript.close()
    }
  )

  test(
    'APP-FORMS-540: every statement of a required grid is marked required, and a grid sent with statements unanswered marks each of them invalid and is described by « Answer every row. », said once, in the page language',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the survey whose last-visit grid is required
      await startServerWithSchema(pulseApp('pulse-grid-rows-app', [lastVisitMatrix(true)]))

      // WHEN: a customer opens the survey
      await page.goto('/forms/customer-pulse')

      // THEN: each statement's row says it is required, and none is invalid yet
      for (const [statement] of VISIT_ANSWERS) {
        const row = page.getByRole('radiogroup', { name: statement })
        await expect(row).toHaveAttribute('aria-required', 'true')
        await expect(row).not.toHaveAttribute('aria-invalid', 'true')
      }

      // WHEN: she answers the first statement only and sends the survey
      await page
        .getByRole('radiogroup', { name: 'Speed of service' })
        .getByRole('radio', { name: 'Good', exact: true })
        .click()
      await sendFromPage(page, 'chidi.okeke@example.org')

      // THEN: the two statements left unanswered are marked invalid, and the answered one is not
      await expect(page.getByRole('radiogroup', { name: 'Friendliness of staff' })).toHaveAttribute(
        'aria-invalid',
        'true'
      )
      await expect(page.getByRole('radiogroup', { name: 'Cleanliness' })).toHaveAttribute(
        'aria-invalid',
        'true'
      )
      await expect(page.getByRole('radiogroup', { name: 'Speed of service' })).not.toHaveAttribute(
        'aria-invalid',
        'true'
      )

      // THEN: the grid is described by the reason, said once
      await expect(
        page.getByRole('group', { name: 'Rate your last visit' })
      ).toHaveAccessibleDescription(GRID_UNANSWERED_EN)
      await expect(page.getByText(GRID_UNANSWERED_EN, { exact: true })).toHaveCount(1)

      // WHEN: a French customer sends the grid untouched
      await page.goto('/forms/customer-pulse?lang=fr')
      await page.getByRole('textbox', { name: 'Email' }).fill('louise.martin@example.org')
      await page.locator('form button[type="submit"]').click()

      // THEN: the reason is in French
      await expect(page.getByText(GRID_UNANSWERED_FR, { exact: true })).toHaveCount(1)
    }
  )

  test(
    'APP-FORMS-541: at 375 and 320 pixels wide the 0 to 10 scale stays one row of equal targets of at least 24 pixels with its end words under 0 and 10, and a five-answer grid stacks each statement above its answers, with no horizontal scroll',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the survey asking the Net Promoter Score and a grid of five answers
      await startServerWithSchema(
        pulseApp('pulse-narrow-screens-app', [npsQuestion, fiveAnswerVisitMatrix])
      )

      for (const width of [375, 320]) {
        // WHEN: a customer opens it on a phone this wide
        await page.setViewportSize({ width, height: 800 })
        await page.goto('/forms/customer-pulse')

        // THEN: the page has no horizontal scroll
        const reflow = await page.evaluate(() => ({
          scroll: document.documentElement.scrollWidth,
          client: document.documentElement.clientWidth,
        }))
        expect(reflow.scroll, `no horizontal scroll at ${width} px`).toBeLessThanOrEqual(
          reflow.client
        )

        // THEN: the eleven numbers sit on one row, in targets of one width, each at least 24 pixels
        const scale = page.getByRole('radiogroup', {
          name: 'How likely are you to recommend us to a friend?',
        })
        const targets = await targetBoxes(scale.getByRole('radio'))
        expect(targets).toHaveLength(11)
        expect(
          new Set(targets.map((box) => Math.round(box.top))).size,
          `one row at ${width} px`
        ).toBe(1)
        for (const box of targets) {
          expect(box.width).toBeGreaterThanOrEqual(24)
          expect(box.height).toBeGreaterThanOrEqual(24)
          expect(Math.abs(box.width - targets[0]!.width)).toBeLessThanOrEqual(1)
        }

        // THEN: the end words sit under the lowest and the highest values
        const low = await page.getByText('Not at all likely', { exact: true }).boundingBox()
        const high = await page.getByText('Extremely likely', { exact: true }).boundingBox()
        const first = targets[0]!
        const last = targets[10]!
        expect(low!.y).toBeGreaterThanOrEqual(first.top + first.height - 1)
        expect(high!.y).toBeGreaterThanOrEqual(last.top + last.height - 1)
        expect(Math.abs(low!.x - first.left)).toBeLessThanOrEqual(4)
        expect(Math.abs(high!.x + high!.width - (last.left + last.width))).toBeLessThanOrEqual(4)

        // THEN: each statement of the grid stands above its answers, every answer a whole
        // word in a target of at least 24 pixels
        for (const [statement] of VISIT_ANSWERS) {
          const row = page.getByRole('radiogroup', { name: statement })
          const answers = await targetBoxes(row.getByRole('radio'))
          expect(answers).toHaveLength(5)
          const label = await row.evaluate((element) => {
            const id = element.getAttribute('aria-labelledby')
            const named = id === null ? null : document.getElementById(id)
            const box = (named ?? element).getBoundingClientRect()
            return { bottom: box.bottom }
          })
          expect(label.bottom, `"${statement}" stands above its answers`).toBeLessThanOrEqual(
            Math.min(...answers.map((box) => box.top)) + 1
          )
          for (const box of answers) {
            expect(box.width).toBeGreaterThanOrEqual(24)
            expect(box.height).toBeGreaterThanOrEqual(24)
            expect(box.clipped, `an answer of "${statement}" is cut at ${width} px`).toBe(false)
          }
        }
      }
    }
  )
})

// ── Narrow screens and refusals said once (APP-FORMS-539 to APP-FORMS-541) ──

/** The reason a required ranking left as it is gives (APP-FORMS-539). */
const RANKING_UNTOUCHED_EN = 'Put these in your order, or tick Keep this order.'
const RANKING_UNTOUCHED_FR = 'Classez ces choix dans votre ordre, ou cochez Garder cet ordre.'

/** The reason a required grid with statements unanswered gives (APP-FORMS-540). */
const GRID_UNANSWERED_EN = 'Answer every row.'
const GRID_UNANSWERED_FR = 'Répondez à chaque ligne.'

/** The last-visit grid answered on five choices, the widest grid the survey asks. */
const fiveAnswerVisitMatrix = {
  kind: 'standalone' as const,
  name: 'last_visit',
  label: 'Rate your last visit',
  inputType: 'matrix' as const,
  matrix: {
    rows: VISIT_ROWS,
    columns: [
      { value: 'poor', label: 'Poor' },
      { value: 'fair', label: 'Fair' },
      { value: 'average', label: 'Average' },
      { value: 'good', label: 'Good' },
      { value: 'excellent', label: 'Excellent' },
    ],
  },
}

/**
 * The box a person presses for each radio: its label when it has one, else
 * the radio itself; `clipped` when the words inside overflow it.
 */
const targetBoxes = async (radios: Locator) =>
  radios.evaluateAll((elements) =>
    elements.map((element) => {
      const input = element as HTMLInputElement
      const target = (input.labels?.[0] ?? element.closest('label') ?? element) as HTMLElement
      const box = target.getBoundingClientRect()
      return {
        top: box.top,
        left: box.left,
        width: box.width,
        height: box.height,
        clipped: target.scrollWidth > target.clientWidth + 1,
      }
    })
  )

// ── An Other choice whose answer is typed (DEC-1461) ─────────────────────────

/** Why the customer would come back: two written reasons, and her own. */
const comeBackQuestion = {
  kind: 'standalone' as const,
  name: 'come_back_for',
  label: 'What would bring you back?',
  inputType: 'radio' as const,
  options: [
    { value: 'menu', label: 'The menu' },
    { value: 'prices', label: 'The prices' },
  ],
  other: {},
}

/** What the takeaway should add: two written ideas, and her own, at most 40 characters. */
const wishListQuestion = {
  kind: 'standalone' as const,
  name: 'wish_list',
  label: 'What should we add?',
  inputType: 'multi-select' as const,
  options: [
    { value: 'vegan', label: 'Vegan dishes' },
    { value: 'desserts', label: 'Desserts' },
  ],
  other: { label: 'Something else', maxLength: 40 },
}

/** The Other box of a question, by the name it is given. */
const otherBox = (page: Page, name: string): Locator => page.getByRole('textbox', { name })

test.describe('US-FORMS-QUESTION-TYPES: an Other choice with a typed answer', () => {
  test(
    'APP-FORMS-OTHER-001: an Other choice drawn last with its own box; typing picks it, and the typed text is stored as the answer, and as the last item of a multi-select list',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the survey asking why she would come back, and what to add
      await startServerWithSchema(pulseApp('pulse-other-app', [comeBackQuestion, wishListQuestion]))
      await page.goto('/forms/customer-pulse')

      // THEN: Other is the last choice of the single choice, with its box beside it
      const reasons = page.getByRole('radiogroup', { name: 'What would bring you back?' })
      await expect(reasons.getByRole('radio')).toHaveCount(3)
      await expect(reasons.getByRole('radio').last()).toHaveAccessibleName('Other')
      // AND: the multi-select with Other is drawn as checkboxes, its Other named by its label
      const wishes = page.getByRole('group', { name: 'What should we add?' })
      await expect(wishes.getByRole('checkbox').last()).toHaveAccessibleName('Something else')

      // WHEN: she types her own reason, ticks Desserts and types her own idea
      await otherBox(page, 'Other, your answer').fill('The terrace in summer')
      await wishes.getByRole('checkbox', { name: 'Desserts' }).check()
      await otherBox(page, 'Something else, your answer').fill('Chai latte')

      // THEN: typing picked Other and Something else
      await expect(reasons.getByRole('radio', { name: 'Other' })).toBeChecked()
      await expect(wishes.getByRole('checkbox', { name: 'Something else' })).toBeChecked()

      // WHEN: she sends the survey
      await sendFromPage(page, 'lea.martin@example.org')

      // THEN: her own words are the answers, the typed idea last in the list
      await expect
        .poll(() => latestAnswer(executeQuery, 'come_back_for'))
        .toBe('The terrace in summer')
      expect(await latestAnswer(executeQuery, 'wish_list')).toEqual(['desserts', 'Chai latte'])
    }
  )

  test(
    'APP-FORMS-OTHER-002: Other with its box empty, or a typed text past maxLength, is refused under the field in the page and on the server; a typed text equal to an option is stored as that option; without other an answer no option offers is still refused',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request, executeQuery }) => {
      // GIVEN: the survey with both Other choices
      await startServerWithSchema(
        pulseApp('pulse-other-refusals-app', [comeBackQuestion, wishListQuestion])
      )

      // WHEN: she picks Other in her browser, leaves its box empty and sends
      await page.goto('/forms/customer-pulse')
      await page
        .getByRole('radiogroup', { name: 'What would bring you back?' })
        .getByRole('radio', { name: 'Other' })
        .check()
      await sendFromPage(page, 'lea.martin@example.org')

      // THEN: the page refuses it under the question, once, and puts the focus in the box
      await expect(page.locator('[data-field-error="come_back_for"]')).toHaveText(
        'Type your answer for Other'
      )
      await expect(otherBox(page, 'Other, your answer')).toBeFocused()
      expect(await ledgerCount(executeQuery)).toBe(0)

      // WHEN: a client posts a typed idea longer than 40 characters
      const tooLong = await postPulse(request, {
        email: 'lea.martin@example.org',
        wish_list: ['A breakfast menu served until three in the afternoon'],
      })

      // THEN: the server refuses it on that question
      expect(await refusedFields(tooLong)).toEqual(['wish_list'])

      // WHEN: a client posts a typed reason equal to an option's label, letter case aside
      const matching = await postPulse(request, {
        email: 'lea.martin@example.org',
        come_back_for: 'the prices',
      })

      // THEN: it is stored as that option's value
      expect(matching.status()).toBe(201)
      expect(await latestAnswer(executeQuery, 'come_back_for')).toBe('prices')

      // WHEN: the same free answer is posted to a question without other
      await startServerWithSchema(
        pulseApp('pulse-no-other-app', [{ ...comeBackQuestion, other: undefined }]),
        { freshDatabase: true }
      )
      const refused = await postPulse(request, {
        email: 'lea.martin@example.org',
        come_back_for: 'The terrace in summer',
      })

      // THEN: it is refused as a choice the question does not offer
      expect(await refusedFields(refused)).toEqual(['come_back_for'])
    }
  )

  test(
    'APP-FORMS-OTHER-003: the Other choice stays last when the options are shuffled, whatever the options’ conditions, and reads « Autre » on a French page',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the reasons shuffled, one of them offered only to a returning customer
      await startServerWithSchema(
        pulseApp(
          'pulse-other-shuffle-app',
          [
            {
              ...comeBackQuestion,
              options: [
                { value: 'menu', label: 'The menu' },
                { value: 'prices', label: 'The prices' },
                { value: 'staff', label: 'The staff' },
                {
                  value: 'loyalty',
                  label: 'The loyalty card',
                  visibleWhen: { field: 'email', operator: 'contains', value: '@regulars.example' },
                },
              ],
            },
          ],
          { display: { shuffle: { options: ['come_back_for'] } } }
        )
      )
      const reasons = page.getByRole('radiogroup', { name: 'What would bring you back?' })

      for (let draw = 0; draw < 5; draw += 1) {
        // WHEN: the survey is opened again
        await page.goto('/forms/customer-pulse')

        // THEN: Other is always the last choice
        await expect(reasons.getByRole('radio').last()).toHaveAccessibleName('Other')
      }

      // WHEN: the survey is read in French
      await page.goto('/forms/customer-pulse?lang=fr')

      // THEN: the choice and its box read in French
      await expect(reasons.getByRole('radio').last()).toHaveAccessibleName('Autre')
      await expect(otherBox(page, 'Autre, votre réponse')).toBeVisible()
    }
  )

  test(
    'APP-FORMS-OTHER-004: a typed answer is drawn again in its box with Other picked, from a prefill link, on the edit page and on the page a post refused without JavaScript is answered with, and a native post stores it',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request, executeQuery }) => {
      // GIVEN: the survey placed in the takeaway's page, with an edit window,
      // its reason prefilled from the link
      await startServerWithSchema(
        pulsePageApp(
          'pulse-other-roundtrip-app',
          [{ ...comeBackQuestion, defaultValue: '$query.reason' }],
          {
            editAfterSubmit: { window: '48h' },
            submitTo: { table: 'survey_responses', storeSubmission: true },
          }
        )
      )
      const reasons = page.getByRole('radiogroup', { name: 'What would bring you back?' })

      // WHEN: the survey is opened from a link naming a reason no option offers
      await page.goto('/forms/customer-pulse?reason=The%20terrace')

      // THEN: the box holds it, Other picked
      await expect(otherBox(page, 'Other, your answer')).toHaveValue('The terrace')
      await expect(reasons.getByRole('radio', { name: 'Other' })).toBeChecked()

      // WHEN: the page is posted without JavaScript, the email left empty
      await page.goto('/pulse')
      const action = (await page.locator('form').first().getAttribute('action')) ?? ''
      const refused = await request.post(action, {
        form: {
          _hp: '',
          _idempotency: '',
          email: '',
          come_back_for: '__other__',
          'come_back_for.other': 'The terrace in summer',
        },
        headers: { Accept: 'text/html', Referer: page.url() },
      })

      // THEN: the page it is answered with keeps the typed reason, Other picked
      expect(refused.status()).toBe(400)
      await page.setContent(await refused.text())
      await expect(otherBox(page, 'Other, your answer')).toHaveValue('The terrace in summer')
      await expect(reasons.getByRole('radio', { name: 'Other' })).toBeChecked()

      // WHEN: the corrected page is posted without JavaScript
      const stored = await request.post(action, {
        form: {
          _hp: '',
          _idempotency: '',
          email: 'lea.martin@example.org',
          come_back_for: '__other__',
          'come_back_for.other': 'The terrace in summer',
        },
        headers: { Accept: 'text/html', Referer: '/pulse' },
      })

      // THEN: the typed reason is stored as the answer
      expect(stored.status()).toBeLessThan(400)
      expect(await latestAnswer(executeQuery, 'come_back_for')).toBe('The terrace in summer')

      // WHEN: a client sends a typed reason and opens its edit link
      const submitted = await postPulse(request, {
        email: 'hugo.petit@example.org',
        come_back_for: 'Live music on Fridays',
      })
      const { editUrl } = (await submitted.json()) as { readonly editUrl: string }
      await page.goto(editUrl)

      // THEN: the edit page holds the typed reason, Other picked
      await expect(otherBox(page, 'Other, your answer')).toHaveValue('Live music on Fridays')
      await expect(reasons.getByRole('radio', { name: 'Other' })).toBeChecked()
    }
  )

  test(
    'APP-FORMS-OTHER-005: other on a select list, a ranking, a matrix, a question with option pictures or with optionsSource is refused when the config is read, naming the form and the field',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: each misplaced Other choice is read
      // WHEN: the config is read when the server starts
      // THEN: each is refused, naming the form and the field
      const misplaced: ReadonlyArray<FormField> = [
        { ...comeBackQuestion, inputType: 'select' },
        { ...prioritiesRanking, other: {} },
        { ...lastVisitMatrix(), other: {} },
        {
          ...comeBackQuestion,
          options: [
            { value: 'menu', label: 'The menu', image: '/images/menu.avif' },
            { value: 'prices', label: 'The prices', image: '/images/prices.avif' },
          ],
        },
        {
          kind: 'standalone',
          name: 'come_back_for',
          label: 'What would bring you back?',
          inputType: 'radio',
          optionsSource: { table: 'survey_responses', displayField: 'email' },
          other: {},
        },
      ]
      for (const field of misplaced) {
        await expect(
          startServerWithSchema(pulseApp('pulse-misplaced-other-app', [field]))
        ).rejects.toThrow(
          /customer-pulse[\s\S]*(come_back_for|what_matters|last_visit)[\s\S]*other/
        )
      }

      // GIVEN (control): the Other choice on a radio question
      await startServerWithSchema(pulseApp('pulse-other-control-app', [comeBackQuestion]))

      // THEN: it boots and serves the survey
      expect((await request.get('/forms/customer-pulse')).status()).toBe(200)
    }
  )

  test(
    'APP-FORMS-OTHER-006: a typed answer recalled in a later label, or listed on the review page, is shown as text, markup typed in the box creating no element',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a two-step survey recalling the reason in the next question, with a review page
      await startServerWithSchema(
        pulseApp(
          'pulse-other-recall-app',
          [
            comeBackQuestion,
            {
              kind: 'standalone',
              name: 'how_often',
              label: 'How often would {{come_back_for}} bring you back?',
              inputType: 'short-text',
            },
          ],
          {
            layout: 'multi-step',
            steps: [
              { id: 'why', title: 'Why', fields: ['email', 'come_back_for'] },
              { id: 'when', title: 'When', fields: ['how_often'] },
            ],
            review: { enabled: true },
          }
        )
      )

      // WHEN: she types markup in the Other box and moves on
      await page.goto('/forms/customer-pulse')
      await page.getByRole('textbox', { name: 'Email' }).fill('lea.martin@example.org')
      await otherBox(page, 'Other, your answer').fill('<img src=x onerror=alert(1)>Brunch')
      await page.getByRole('button', { name: 'Next' }).click()

      // THEN: the next label shows her words as text, and no element was created from them
      await expect(
        page.getByText('How often would <img src=x onerror=alert(1)>Brunch bring you back?')
      ).toBeVisible()
      await expect(page.locator('img[src="x"]')).toHaveCount(0)

      // WHEN: she reaches the review page
      await page.getByRole('button', { name: 'Review answers' }).click()

      // THEN: the review lists her typed reason as text
      await expect(page.getByText('<img src=x onerror=alert(1)>Brunch').first()).toBeVisible()
      await expect(page.locator('img[src="x"]')).toHaveCount(0)
    }
  )
})

// ── Rating marks: stars, hearts or thumbs-up (DEC-1462) ──────────────────────

/** How the customer rates her meal, on seven hearts. */
const heartRatingQuestion = {
  kind: 'standalone' as const,
  name: 'meal_rating',
  label: 'How was your meal?',
  inputType: 'rating' as const,
  rating: { max: 7, style: 'hearts' as const },
}

/** The icon each mark of a rating group draws, read off its lucide class. */
const markIcons = async (group: Locator): Promise<readonly string[]> =>
  group
    .locator('[data-rating-glyph] svg')
    .evaluateAll((icons) =>
      icons.map((icon) => /lucide-([a-z-]+)/.exec(icon.getAttribute('class') ?? '')?.[1] ?? '')
    )

test.describe('US-FORMS-QUESTION-TYPES: rating marks', () => {
  test(
    'APP-FORMS-RATING-001: a standalone rating is drawn as marks, five stars without rating, and with seven hearts draws seven heart radios and stores the mark chosen',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the survey asking the meal on seven hearts, and the service on the default marks
      await startServerWithSchema(
        pulseApp('pulse-hearts-app', [
          heartRatingQuestion,
          {
            kind: 'standalone',
            name: 'service_rating',
            label: 'How was the service?',
            inputType: 'rating',
          },
        ])
      )
      await page.goto('/forms/customer-pulse')
      const meal = page.getByRole('radiogroup', { name: 'How was your meal?' })
      const service = page.getByRole('radiogroup', { name: 'How was the service?' })

      // THEN: the meal draws seven hearts, the service five stars
      await expect(meal.getByRole('radio')).toHaveCount(7)
      expect(new Set(await markIcons(meal))).toEqual(new Set(['heart']))
      await expect(service.getByRole('radio')).toHaveCount(5)
      expect(new Set(await markIcons(service))).toEqual(new Set(['star']))

      // WHEN: she gives the meal six hearts and sends
      await meal.getByRole('radio', { name: '6 of 7' }).check()
      await sendFromPage(page, 'lea.martin@example.org')

      // THEN: six is stored, as a whole number
      await expect.poll(() => latestAnswer(executeQuery, 'meal_rating')).toBe(6)
    }
  )

  test(
    'APP-FORMS-RATING-002: style thumbs draws each mark as a thumbs-up, on a standalone rating and on a table field whose rating column’s style is thumbs',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a thumbs-up rating asked standalone, and a rating column drawn with thumbs
      await startServerWithSchema({
        ...pulseApp('pulse-thumbs-app', [
          { ...heartRatingQuestion, rating: { max: 3, style: 'thumbs' } },
          { kind: 'table-field', column: 'helpfulness', label: 'Was our team helpful?' },
        ]),
        tables: [
          {
            ...surveyTable,
            fields: [
              ...surveyTable.fields,
              { id: 6, name: 'helpfulness', type: 'rating' as const, max: 4, style: 'thumbs' },
            ],
          },
        ],
      })

      // WHEN: the survey is opened
      await page.goto('/forms/customer-pulse')

      // THEN: both draw thumbs-up marks, three and four of them
      const meal = page.getByRole('radiogroup', { name: 'How was your meal?' })
      const team = page.getByRole('radiogroup', { name: 'Was our team helpful?' })
      await expect(meal.getByRole('radio')).toHaveCount(3)
      expect(new Set(await markIcons(meal))).toEqual(new Set(['thumbs-up']))
      await expect(team.getByRole('radio')).toHaveCount(4)
      expect(new Set(await markIcons(team))).toEqual(new Set(['thumbs-up']))
    }
  )

  test(
    'APP-FORMS-RATING-003: each mark is named in the page language with targets of at least 24 pixels at 320 pixels wide, and the server refuses 0, a mark above max and one not whole, by label, in the served language',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request }) => {
      // GIVEN: the seven-heart meal rating
      await startServerWithSchema(pulseApp('pulse-hearts-names-app', [heartRatingQuestion]))

      // WHEN: the survey is read in French on a 320 pixel screen
      await page.setViewportSize({ width: 320, height: 640 })
      await page.goto('/forms/customer-pulse?lang=fr')

      // THEN: each mark is named in French, and each target is at least 24 by 24 pixels
      const meal = page.getByRole('radiogroup', { name: 'How was your meal?' })
      await expect(meal.getByRole('radio', { name: '3 sur 7' })).toHaveCount(1)
      for (const box of await meal
        .locator('[data-rating-glyph]')
        .evaluateAll((marks) => marks.map((mark) => mark.getBoundingClientRect().toJSON()))) {
        expect(box.width).toBeGreaterThanOrEqual(24)
        expect(box.height).toBeGreaterThanOrEqual(24)
      }

      for (const mark of [0, 8, 4.5]) {
        // WHEN: a client posts a mark the rating cannot take, to the French form
        const answer = await request.post('/api/forms/customer-pulse/submissions?lang=fr-FR', {
          data: { email: 'lea.martin@example.org', meal_rating: mark },
        })

        // THEN: it is refused on the rating, in French, naming the question
        expect(await refusedFields(answer), String(mark)).toEqual(['meal_rating'])
        const body = (await answer.json()) as {
          readonly fieldErrors: ReadonlyArray<{ readonly message: string }>
        }
        expect(body.fieldErrors[0]?.message, String(mark)).toContain('How was your meal?')
        expect(body.fieldErrors[0]?.message, String(mark)).not.toMatch(/\b(is|must|invalid)\b/)
      }
    }
  )

  test(
    'APP-FORMS-RATING-004: rating with fewer than 3 or more than 10 marks, or on a question that is not a rating, is refused when the config is read, naming the form and the field',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a rating on a short-text question is read
      // WHEN: the config is read when the server starts
      // THEN: it is refused, naming the form and the field
      await expect(
        startServerWithSchema(
          pulseApp('pulse-misplaced-rating-app', [
            { ...heartRatingQuestion, inputType: 'short-text' },
          ])
        )
      ).rejects.toThrow(/customer-pulse[\s\S]*meal_rating[\s\S]*rating/)

      // GIVEN: two marks, then eleven marks, are read
      // WHEN: the config is read when the server starts
      // THEN: each is refused
      for (const max of [2, 11]) {
        await expect(
          startServerWithSchema(
            pulseApp('pulse-bad-rating-app', [
              { ...heartRatingQuestion, rating: { max, style: 'hearts' as const } },
            ])
          ),
          String(max)
        ).rejects.toThrow(/rating|max/)
      }

      // GIVEN (control): the seven-heart rating
      await startServerWithSchema(pulseApp('pulse-rating-control-app', [heartRatingQuestion]))

      // THEN: it boots and serves the survey
      expect((await request.get('/forms/customer-pulse')).status()).toBe(200)
    }
  )
})

// ── An Other choice holds one typed answer
// ───────────────────────────────────────────────

test.describe('US-FORMS-QUESTION-TYPES: an Other choice holds one typed answer', () => {
  test(
    'APP-FORMS-OTHER-007: a multi-select answer from a client carrying two values no option offers is refused on that question, while one typed value beside the offered ones is stored',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the survey asking what to add, with its Other choice
      await startServerWithSchema(pulseApp('pulse-two-others-app', [wishListQuestion]))

      // WHEN: a client posts two ideas of her own beside Desserts
      const twoTyped = await postPulse(request, {
        email: 'lea.martin@example.org',
        wish_list: ['desserts', 'Chai latte', 'Matcha cake'],
      })

      // THEN: the server refuses it on that question, and nothing is stored
      expect(await refusedFields(twoTyped)).toEqual(['wish_list'])
      expect(await ledgerCount(executeQuery)).toBe(0)

      // WHEN (control): she posts one idea of her own beside Desserts
      const oneTyped = await postPulse(request, {
        email: 'lea.martin@example.org',
        wish_list: ['desserts', 'Chai latte'],
      })

      // THEN: it is stored, the typed idea last
      expect(oneTyped.status()).toBe(201)
      expect(await latestAnswer(executeQuery, 'wish_list')).toEqual(['desserts', 'Chai latte'])
    }
  )

  test(
    'APP-FORMS-OTHER-008: other on a question the form maps onto a single-select or multi-select column is refused when the config is read, naming the form, the question and the column',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the survey's table with a column of reasons offering two choices
      const withReasonColumn = {
        ...surveyTable,
        fields: [
          ...surveyTable.fields,
          {
            id: 6,
            name: 'visit_reason',
            type: 'single-select' as const,
            options: ['menu', 'prices'],
          },
        ],
      }
      const mapped = (question: FormField) => {
        const app = pulseApp('pulse-mapped-other-app', [question])
        return {
          ...app,
          tables: [withReasonColumn],
          forms: app.forms.map((form) => ({
            ...form,
            submitTo: { table: 'survey_responses', mapping: { come_back_for: 'visit_reason' } },
          })),
        }
      }

      // WHEN: the reason question with Other is mapped onto that column, and the config is read
      // THEN: it is refused, naming the form, the question and the column
      await expect(startServerWithSchema(mapped(comeBackQuestion))).rejects.toThrow(
        /customer-pulse[\s\S]*come_back_for[\s\S]*visit_reason/
      )

      // GIVEN (control): the same question without Other, mapped onto the same column
      await startServerWithSchema(mapped({ ...comeBackQuestion, other: undefined }))

      // THEN: it boots
      expect((await request.get('/forms/customer-pulse')).status()).toBe(200)
    }
  )

  test(
    'APP-FORMS-OTHER-009: an edit refused for its typed answer is refused in the language the form was served in, with the words a new submission is refused with',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the survey with an edit window, answered once
      await startServerWithSchema(
        pulseApp('pulse-other-edit-app', [comeBackQuestion, wishListQuestion], {
          editAfterSubmit: { window: '48h' },
          submitTo: { table: 'survey_responses', storeSubmission: true },
        })
      )
      const submitted = await postPulse(request, {
        email: 'hugo.petit@example.org',
        wish_list: ['desserts'],
      })
      const { editUrl } = (await submitted.json()) as { readonly editUrl: string }
      const token = editUrl.split('/').at(-1)
      const tooLong = ['A breakfast menu served until three in the afternoon']

      // GIVEN: the words a French submission is refused with for the same typed idea
      const french = await request.post(
        '/api/forms/customer-pulse/submissions?surface=embed&lang=fr-FR',
        { data: { email: 'hugo.petit@example.org', wish_list: tooLong } }
      )
      const frenchMessage = (
        (await french.json()) as {
          readonly fieldErrors: ReadonlyArray<{ readonly message: string }>
        }
      ).fieldErrors[0]?.message
      const english = await postPulse(request, {
        email: 'hugo.petit@example.org',
        wish_list: tooLong,
      })
      const englishMessage = (
        (await english.json()) as {
          readonly fieldErrors: ReadonlyArray<{ readonly message: string }>
        }
      ).fieldErrors[0]?.message
      expect(frenchMessage).not.toBe(englishMessage)

      // WHEN: the edit sends the same typed idea from the French page
      const edited = await request.put(
        `/api/forms/customer-pulse/submissions/edit/${token}?surface=embed&lang=fr-FR`,
        { data: { email: 'hugo.petit@example.org', wish_list: tooLong } }
      )

      // THEN: it is refused with the French words
      expect(edited.status()).toBe(400)
      const body = (await edited.json()) as {
        readonly fieldErrors: ReadonlyArray<{ readonly name: string; readonly message: string }>
      }
      expect(body.fieldErrors).toEqual([{ name: 'wish_list', message: frenchMessage }])
    }
  )
})

/** A restock request form whose quantity is a number question, filed by an automation (APP-FORMS-624). */
const restockRequestsApp = {
  name: 'restock-requests',
  tables: [
    {
      id: 1,
      name: 'restocks',
      fields: [
        { id: 1, name: 'sku', type: 'single-line-text' as const },
        { id: 2, name: 'quantity', type: 'integer' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  automations: [
    {
      name: 'file-restock',
      trigger: { type: 'form' as const, form: 'restock' },
      actions: [
        {
          name: 'fileIt',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'restocks',
            data: { sku: '{{trigger.data.sku}}', quantity: '{{trigger.data.quantity}}' },
          },
        },
      ],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'restock',
      title: 'Restock request',
      submitTo: { automation: 'file-restock' },
      fields: [
        {
          kind: 'standalone' as const,
          name: 'sku',
          inputType: 'short-text' as const,
          label: 'SKU',
        },
        {
          kind: 'standalone' as const,
          name: 'quantity',
          inputType: 'number' as const,
          label: 'Quantity',
        },
      ],
    },
  ],
}

test.describe('US-FORMS-QUESTION-TYPES: an answer is checked against its question type', () => {
  test(
    'APP-FORMS-624: a number question answered with text is refused to the person who sent it, naming the question, and nothing is stored or run',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a restock request whose quantity is a number question, sent to an
      // automation that files it in the stock table
      await startServerWithSchema(restockRequestsApp)

      // WHEN: a request is sent with the quantity written in words
      const refused = await request.post('/api/forms/restock/submissions', {
        data: { sku: 'NB-A5-DOT', quantity: 'twelve' },
      })

      // THEN: it is refused, naming the quantity, and no record is filed
      expect(refused.status()).toBe(400)
      expect(await refused.text()).toContain('quantity')
      expect(Number((await executeQuery('SELECT COUNT(*) AS n FROM restocks')).rows[0]?.n)).toBe(0)

      // WHEN: the same request is sent with a number
      const accepted = await request.post('/api/forms/restock/submissions', {
        data: { sku: 'NB-A5-DOT', quantity: 12 },
      })

      // THEN: it is accepted and filed (positive control)
      expect(accepted.status()).toBe(201)
      await expect
        .poll(async () => (await executeQuery('SELECT sku, quantity FROM restocks')).rows)
        .toEqual([{ sku: 'NB-A5-DOT', quantity: 12 }])
    }
  )
})
