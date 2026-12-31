/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { quizWritesRefusal, type QuizWritesForm } from './form-quiz-writes-validation'
import type { FormQuiz } from './quiz'

const graded: FormQuiz = {
  questions: [{ name: 'exit', correct: 'stairs', pointsColumn: 'exit_points' }],
  scoreColumn: 'score',
}

const reviewed: FormQuiz = {
  ...graded,
  release: { when: 'review', releasedColumn: 'released', feedbackColumn: 'note' },
  lockdown: { fullscreen: true, leftColumn: 'left' },
}

const formWith = (extra: Partial<QuizWritesForm> = {}): QuizWritesForm => ({
  name: 'check',
  fields: [{ kind: 'table-field', column: 'exit' }],
  ...extra,
})

/** The form with one standalone question written onto `column` through the mapping. */
const mappedOnto = (column: string): QuizWritesForm =>
  formWith({
    fields: [
      { kind: 'table-field', column: 'exit' },
      { kind: 'standalone', name: 'mine', inputType: 'number' },
    ],
    submitTo: { mapping: { mine: column } },
  })

describe('quizWritesRefusal', () => {
  test('accepts a graded quiz beside the edit link, and a released quiz that stores', () => {
    expect(quizWritesRefusal(formWith({ editAfterSubmit: { window: '24h' } }), graded)).toBe(
      undefined
    )
    expect(quizWritesRefusal(formWith(), reviewed)).toBe(undefined)
  })

  test.each([
    [{ ...graded, release: { when: 'submit' as const } }, /editAfterSubmit[\s\S]*release/],
    [reviewed, /editAfterSubmit[\s\S]*release \(when: review\)/],
    [{ questions: [{ name: 'exit', correct: 'stairs' }], practice: true }, /practice/],
  ])('refuses the edit link beside a release or practice', (quiz, message) => {
    expect(quizWritesRefusal(formWith({ editAfterSubmit: { window: '24h' } }), quiz)).toMatch(
      message
    )
  })

  test('refuses a release on a form that stores no submission', () => {
    expect(
      quizWritesRefusal(formWith({ submitTo: { storeSubmission: false } }), {
        ...graded,
        release: { when: 'submit' },
      })
    ).toMatch(/Form "check"[\s\S]*storeSubmission/)
  })

  test.each(['score', 'exit_points', 'released', 'note', 'left'])(
    'refuses a question mapped onto %s, a column the quiz writes',
    (column) => {
      expect(quizWritesRefusal(mappedOnto(column), reviewed)).toMatch(
        new RegExp(`Form "check": question "mine" writes column "${column}" through submitTo`)
      )
    }
  )

  test('refuses a table field remapped onto the score column', () => {
    expect(
      quizWritesRefusal(formWith({ submitTo: { mapping: { exit: 'score' } } }), graded)
    ).toMatch(/question "exit" writes column "score"/)
  })

  test('refuses an outcome column without outcomes, and keeps it with them', () => {
    expect(quizWritesRefusal(formWith(), { ...graded, outcomeColumn: 'profile' })).toMatch(
      /outcomeColumn "profile" needs quiz.outcomes/
    )
    expect(
      quizWritesRefusal(formWith(), {
        questions: [{ name: 'exit', outcomes: { stairs: 'calm' } }],
        outcomes: [{ name: 'calm' }],
        outcomeColumn: 'profile',
      })
    ).toBe(undefined)
  })
})
