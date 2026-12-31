/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { EMPTY_APP } from '@/domain/models/app/tables/empty-app-fixture'
import { CanonicalFormSchema } from '../canonical-form'
import { planForms } from '../form/mapper-service'
import { adaptMicrosoftFormsGrid, responseTimeOf } from './microsoft-forms-adapter-service'

/** The pinned survey export (`responses.synthetic.csv`), as parsed rows. */
const SURVEY = [
  [
    'ID',
    'Start time',
    'Completion time',
    'Email',
    'Name',
    'Your full name',
    'Which track?',
    'Which workshops interest you?',
    "How would you rate last year's event?",
    'How many guests?',
    'Anything else?',
  ],
  [
    '1',
    '10/15/26 8:28:41',
    '10/15/26 8:30:02',
    'ada@example.com',
    'Ada Example',
    'Ada Example',
    'Beginner',
    'Design;Growth;',
    '4',
    '2',
    'See you there, thanks!',
  ],
  [
    '3',
    '10/18/26 19:42:55',
    '10/18/26 19:44:01',
    'anonymous',
    '',
    'Chloe Demo',
    'Just browsing',
    '',
    '3',
    '1',
    'Line one\nline two',
  ],
]

/** The pinned quiz export (`quiz-responses.synthetic.csv`), header and one row. */
const QUIZ = [
  [
    'ID',
    'Start time',
    'Completion time',
    'Email',
    'Name',
    'Total points',
    'Quiz feedback',
    'Grade posted time',
    'Which keyword declares a constant in JavaScript?',
    'Points - Which keyword declares a constant in JavaScript?',
    'Feedback - Which keyword declares a constant in JavaScript?',
  ],
  [
    '1',
    '10/15/26 8:28:41',
    '10/15/26 8:30:02',
    'ada@example.com',
    'Ada Example',
    '2',
    '',
    '10/15/26 9:00:00',
    'const',
    '2',
    'Correct.',
  ],
]

describe('adaptMicrosoftFormsGrid', () => {
  test('infers one question per column after the response details, and says so', () => {
    const form = adaptMicrosoftFormsGrid('survey', SURVEY)
    expect(Schema.decodeResult(CanonicalFormSchema)(form)._tag).toBe('Success')
    expect(form.definitionInferred).toBe(true)
    expect(form.questions.map((question) => question.sourceType)).toEqual([
      'text',
      'text',
      'choices',
      'integer',
      'integer',
      'multiline-text',
    ])
    expect(form.notExposed?.[0]).toContain('inferred from the response columns: 6 questions')
  })

  test('reads each response, an anonymous one without an email', () => {
    const [ada, chloe] = adaptMicrosoftFormsGrid('survey', SURVEY).responses
    expect(ada?.sourceId).toBe('1')
    expect(ada?.submittedAt).toBe('2026-10-15T08:30:02')
    expect(ada?.answers['column-8']).toEqual(['Design', 'Growth'])
    expect(ada?.variables?.['respondent_email']).toBe('ada@example.com')
    expect(chloe?.variables?.['respondent_email']).toBeUndefined()
  })

  test('keeps the quiz columns as response details, and reports the grading', () => {
    const form = adaptMicrosoftFormsGrid('quiz', QUIZ)
    expect(form.questions).toHaveLength(1)
    expect(form.responses[0]?.variables).toMatchObject({
      total_points: 2,
      'Points - Which keyword declares a constant in JavaScript?': 2,
    })
    expect(form.notExposed?.[1]).toContain('grading')
  })

  test('maps onto a form of plain fields over a table holding the response details', () => {
    const plan = planForms([adaptMicrosoftFormsGrid('survey', SURVEY)], {
      into: EMPTY_APP,
      maxFormId: 0,
    })
    const names = (plan.tables[0]?.entry['fields'] as readonly { readonly name: string }[]).map(
      (field) => field.name
    )
    expect(names).toEqual(expect.arrayContaining(['started_at', 'respondent_email', 'source_id']))
    expect(plan.section.created[0]?.definitionInferred).toBe(true)
  })
})

describe('responseTimeOf', () => {
  test('reads an Excel serial and an English month-first time; keeps anything else', () => {
    expect(responseTimeOf(46_310.5)).toBe('2026-10-15T12:00:00Z')
    expect(responseTimeOf('1/2/2026 9:05')).toBe('2026-01-02T09:05:00')
    expect(responseTimeOf('15.10.2026 08:30')).toBe('15.10.2026 08:30')
  })
})
