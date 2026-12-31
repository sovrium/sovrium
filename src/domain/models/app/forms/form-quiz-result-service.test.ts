/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { quizResultViewOf, type QuizResultForm } from './form-quiz-result-service'

const columns = [
  { name: 'exit', type: 'single-select', options: ['stairs', 'lift'] },
  { name: 'kinds', type: 'multi-select', options: ['co2', 'sand', 'water'] },
  { name: 'score', type: 'integer' },
  { name: 'exit_points', type: 'integer' },
  { name: 'released', type: 'checkbox' },
  { name: 'note', type: 'long-text' },
]

const form = (release: QuizResultForm['quiz']['release']): QuizResultForm => ({
  submitTo: {},
  fields: [
    { kind: 'table-field', column: 'exit', label: 'Exit' },
    { kind: 'table-field', column: 'kinds', label: 'Kinds' },
  ],
  quiz: {
    questions: [
      {
        name: 'exit',
        correct: 'stairs',
        points: 2,
        pointsColumn: 'exit_points',
        feedback: { incorrect: 'Lifts stop.' },
      },
      { name: 'kinds', correct: ['co2', 'sand'], points: 3 },
    ],
    scoreColumn: 'score',
    ...(release === undefined ? {} : { release }),
  },
})

const answers = { exit: 'lift', kinds: ['sand', 'co2'] }

describe('quizResultViewOf', () => {
  test('released on submit: each question, right or wrong, its points, feedback and missed answer', () => {
    const view = quizResultViewOf(form({ when: 'submit', correctAnswers: true }), columns, {
      answers,
      record: { score: 3 },
    })
    expect(view).toEqual({
      kind: 'released',
      score: 3,
      maxScore: 5,
      questions: [
        {
          name: 'exit',
          label: 'Exit',
          answer: ['lift'],
          right: false,
          points: 0,
          feedback: 'Lifts stop.',
          correct: ['stairs'],
        },
        { name: 'kinds', label: 'Kinds', answer: ['sand', 'co2'], right: true, points: 3 },
      ],
    })
  })

  test('released after review only once the row is ticked, then with the row’s score, points and note', () => {
    const review = form({ when: 'review', releasedColumn: 'released', feedbackColumn: 'note' })
    expect(quizResultViewOf(review, columns, { answers, record: { released: 0 } })).toEqual({
      kind: 'awaiting',
    })
    const view = quizResultViewOf(review, columns, {
      answers,
      record: { released: 1, score: 5, exit_points: 1, note: 'Close.' },
    })
    expect(view.kind === 'released' && [view.score, view.note, view.questions[0]?.points]).toEqual([
      5,
      'Close.',
      1,
    ])
  })
})

describe('quizResultViewOf: explanations', () => {
  test('shows the kept explanation under its question on a released page, and none awaiting review', () => {
    const stored = { answers: { exit: 'lift' }, record: {} }
    const released = quizResultViewOf(form({ when: 'submit' }), columns, stored, {
      exit: 'Lifts stop in a fire.',
    })
    expect(
      released.kind === 'released' ? released.questions.find((q) => q.name === 'exit') : undefined
    ).toMatchObject({ explanation: 'Lifts stop in a fire.' })
    expect(
      quizResultViewOf(form({ when: 'review', releasedColumn: 'released' }), columns, stored, {
        exit: 'Lifts stop in a fire.',
      })
    ).toEqual({ kind: 'awaiting' })
  })
})
