/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateFormQuizzes } from './form-quiz-validation'
import type { FormQuiz } from './quiz'

const table = {
  name: 'checks',
  fields: [
    { name: 'exit', type: 'single-select', options: ['stairs', 'lift'] },
    { name: 'floors', type: 'integer' },
    { name: 'score', type: 'integer' },
    { name: 'note', type: 'long-text' },
    { name: 'released', type: 'checkbox' },
  ],
}

const appWith = (quiz: FormQuiz, extra: Record<string, unknown> = {}) => ({
  tables: [table],
  forms: [
    {
      name: 'check',
      submitTo: { table: 'checks' },
      fields: [
        { kind: 'table-field', column: 'exit' },
        { kind: 'table-field', column: 'floors' },
        { kind: 'standalone', name: 'confidence', inputType: 'rating' },
      ],
      quiz,
      ...extra,
    },
  ],
})

const refusalOf = (quiz: FormQuiz, extra?: Record<string, unknown>) =>
  validateFormQuizzes(appWith(quiz, extra))[0] ?? ''

describe('validateFormQuizzes', () => {
  test('accepts a quiz whose questions and columns hold', () => {
    expect(
      validateFormQuizzes(
        appWith({ questions: [{ name: 'exit', correct: 'stairs' }], scoreColumn: 'score' })
      )
    ).toEqual([])
  })

  test.each([
    [{ questions: [{ name: 'nope', correct: 'x' }] }, /"nope", which is not a question/],
    [
      {
        questions: [
          { name: 'floors', correct: 3 },
          { name: 'floors', correct: 4 },
        ],
      },
      /"floors" twice/,
    ],
    [{ questions: [{ name: 'confidence', correct: '5' }] }, /"confidence" cannot be graded/],
    [{ questions: [{ name: 'exit', correct: 'window' }] }, /correct "window"/],
    [{ questions: [{ name: 'floors', correct: 'four' }] }, /must be a number/],
    [
      {
        questions: [{ name: 'exit', correct: 'stairs', outcomes: { stairs: 'calm' } }],
        outcomes: [{ name: 'calm' }, { name: 'active' }],
      },
      /both correct and outcomes/,
    ],
    [
      {
        questions: [{ name: 'exit', outcomes: { stairs: 'brave' } }],
        outcomes: [{ name: 'calm' }, { name: 'active' }],
      },
      /outcome "brave"/,
    ],
    [
      { questions: [{ name: 'exit', correct: 'stairs' }], scoreColumn: 'note' },
      /scoreColumn "note" is not a number/,
    ],
    [
      { questions: [{ name: 'exit', correct: 'stairs' }], scoreColumn: 'floors' },
      /also a question/,
    ],
    [
      { questions: [{ name: 'exit', correct: 'stairs' }], outcomeColumn: 'score' },
      /outcomeColumn "score" is not a text/,
    ],
    [
      { questions: [{ name: 'exit', correct: 'stairs' }], release: { when: 'review' } },
      /needs a checkbox releasedColumn/,
    ],
    [
      {
        questions: [{ name: 'exit', correct: 'stairs' }],
        release: { when: 'review', releasedColumn: 'note' },
      },
      /releasedColumn "note" is not a checkbox/,
    ],
    [
      {
        questions: [{ name: 'exit', correct: 'stairs' }],
        release: { when: 'submit', feedbackColumn: 'score' },
      },
      /feedbackColumn "score" is not a text/,
    ],
    [
      { questions: [{ name: 'exit', correct: 'stairs' }], practice: true, scoreColumn: 'score' },
      /practice quiz[\s\S]*scoreColumn/,
    ],
    [
      {
        questions: [{ name: 'exit', correct: 'stairs' }],
        practice: true,
        release: { when: 'review', releasedColumn: 'released' },
      },
      /practice quiz[\s\S]*review/,
    ],
    [
      { questions: [{ name: 'exit', correct: 'stairs' }], lockdown: { leftColumn: 'floors' } },
      /leftColumn "floors" needs lockdown.fullscreen/,
    ],
    [
      {
        questions: [{ name: 'exit', correct: 'stairs' }],
        lockdown: { fullscreen: true, leftColumn: 'note' },
      },
      /leftColumn "note" is not a number/,
    ],
  ] as const)('refuses a flawed quiz, naming the form', (quiz, message) => {
    const refusal = refusalOf(quiz as unknown as FormQuiz)
    expect(refusal).toContain('Form "check"')
    expect(refusal).toMatch(message)
  })

  test.each([
    [{ fullscreen: true }, 'multi-step'],
    [{ secureAssessment: true }, 'multi-step'],
    [{ fullscreen: true }, 'one-question'],
    [{ secureAssessment: true }, 'one-question'],
  ] as const)(
    'refuses a lockdown %o on a %s form, and keeps it on a single page',
    (lockdown, layout) => {
      const quiz = { questions: [{ name: 'exit', correct: 'stairs' }], lockdown } as FormQuiz
      expect(refusalOf(quiz, { layout })).toBe(
        'Form "check" sets `quiz.lockdown`, which only a single-page form offers; remove `lockdown`, or the `multi-step` or `one-question` layout.'
      )
      expect(refusalOf(quiz, { layout: 'single-page' })).toBe('')
      expect(refusalOf(quiz)).toBe('')
    }
  )

  test('refuses a graded question in a summary for everyone, never for a list of roles', () => {
    const quiz: FormQuiz = { questions: [{ name: 'exit', correct: 'stairs' }] }
    expect(
      refusalOf(quiz, { results: { audience: 'all', questions: [{ name: 'exit' }] } })
    ).toMatch(/grades "exit"/)
    expect(
      refusalOf(quiz, { results: { audience: ['admin'], questions: [{ name: 'exit' }] } })
    ).toBe('')
  })

  test('refuses a column on a form with no table', () => {
    const refusals = validateFormQuizzes({
      tables: [],
      forms: [
        {
          name: 'check',
          submitTo: {},
          fields: [
            { kind: 'standalone', name: 'q', inputType: 'radio', options: [{ value: 'a' }] },
          ],
          quiz: { questions: [{ name: 'q', correct: 'a' }], scoreColumn: 'score' },
        },
      ],
    })
    expect(refusals[0]).toMatch(/needs a table/)
  })
})

describe('validateFormQuizzes: explanations', () => {
  const notes = {
    name: 'notes',
    fields: [
      { name: 'question', type: 'single-line-text' },
      { name: 'text', type: 'long-text' },
      { name: 'kept', type: 'checkbox' },
    ],
  }
  const explanations = {
    table: 'notes',
    questionColumn: 'question',
    textColumn: 'text',
    keptColumn: 'kept',
  }
  const released: FormQuiz = {
    questions: [{ name: 'exit', correct: 'stairs' }],
    release: { when: 'submit' },
    explanations,
  }
  const refusalWith = (quiz: FormQuiz) =>
    validateFormQuizzes({ ...appWith(quiz), tables: [table, notes] })[0]

  test('accepts explanations on a quiz released on submit, and on a practice quiz', () => {
    expect(refusalWith(released)).toBeUndefined()
    expect(
      refusalWith({
        questions: [{ name: 'exit', correct: 'stairs' }],
        practice: true,
        explanations,
      })
    ).toBeUndefined()
  })

  test.each([
    [
      { ...explanations, table: 'trainer_notes' },
      "Form 'check': quiz.explanations.table 'trainer_notes' is not a table of the app",
    ],
    [
      { ...explanations, table: 'checks' },
      "Form 'check': quiz.explanations.table 'checks' is the form's own table; keep the explanations in a table of their own",
    ],
    [
      { ...explanations, textColumn: 'why' },
      "Form 'check': quiz.explanations.textColumn 'why' is not a column of table 'notes'",
    ],
    [
      { ...explanations, questionColumn: 'text' },
      "Form 'check': quiz.explanations.questionColumn 'text' must be a single-line text column; it is long-text",
    ],
    [
      { ...explanations, textColumn: 'kept' },
      "Form 'check': quiz.explanations.textColumn 'kept' must be a single-line or long text column; it is checkbox",
    ],
    [
      { ...explanations, keptColumn: 'text' },
      "Form 'check': quiz.explanations.keptColumn 'text' must be a checkbox column; it is long-text",
    ],
  ])('refuses explanations %#', (wrong, sentence) => {
    expect(refusalWith({ ...released, explanations: wrong })).toBe(sentence)
  })

  test('refuses explanations on a quiz neither released nor practised', () => {
    expect(refusalWith({ questions: [{ name: 'exit', correct: 'stairs' }], explanations })).toBe(
      "Form 'check': quiz.explanations needs quiz.release or quiz.practice; no respondent would read them"
    )
  })
})

describe('validateFormQuizzes: one explanations table per quiz', () => {
  test('refuses a second form whose quiz reads the same explanations table', () => {
    const notes = {
      name: 'notes',
      fields: [
        { name: 'question', type: 'single-line-text' },
        { name: 'text', type: 'long-text' },
        { name: 'kept', type: 'checkbox' },
      ],
    }
    const quiz: FormQuiz = {
      questions: [{ name: 'exit', correct: 'stairs' }],
      release: { when: 'submit' },
      explanations: {
        table: 'notes',
        questionColumn: 'question',
        textColumn: 'text',
        keptColumn: 'kept',
      },
    }
    const first = appWith(quiz).forms[0]!
    expect(
      validateFormQuizzes({ tables: [table, notes], forms: [first, { ...first, name: 'recheck' }] })
    ).toEqual([
      "Form 'recheck': quiz.explanations.table 'notes' is already read by form 'check'; give each form a table of its own",
    ])
  })
})
