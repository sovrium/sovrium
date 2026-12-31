/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FormQuizSchema } from './quiz'

const decode = Schema.decodeUnknownSync(FormQuizSchema)

describe('FormQuizSchema', () => {
  test('accepts an answer key with points, a score column and a release on review', () => {
    const quiz = decode({
      questions: [
        { name: 'capital_of_portugal', correct: 'lisbon', points: 2 },
        {
          name: 'prime_numbers',
          correct: ['2', '3', '5'],
          points: 3,
          pointsColumn: 'primes_points',
        },
        {
          name: 'year_of_revolution',
          correct: 1789,
          feedback: { incorrect: 'The Bastille fell in 1789.' },
        },
      ],
      scoreColumn: 'score',
      release: { when: 'review', releasedColumn: 'released', feedbackColumn: 'teacher_note' },
    })
    expect(quiz.questions).toHaveLength(3)
    expect(quiz.release?.when).toBe('review')
  })

  test('accepts an outcome quiz with two outcomes', () => {
    const quiz = decode({
      questions: [{ name: 'weekend', outcomes: { hiking: 'active', reading: 'calm' } }],
      outcomes: [{ name: 'active', label: 'The explorer' }, { name: 'calm' }],
      outcomeColumn: 'profile',
    })
    expect(quiz.outcomes).toHaveLength(2)
  })

  test('accepts a locked mode with full screen, a left count and a secure-assessment link', () => {
    const quiz = decode({
      questions: [{ name: 'q1', correct: 'a' }],
      lockdown: { fullscreen: true, leftColumn: 'times_left', secureAssessment: true },
    })
    expect(quiz.lockdown?.secureAssessment).toBe(true)
  })

  test('refuses an empty question list, a single outcome and points outside 0 to 1000', () => {
    expect(() => decode({ questions: [] })).toThrow()
    expect(() =>
      decode({ questions: [{ name: 'q', outcomes: { a: 'x' } }], outcomes: [{ name: 'x' }] })
    ).toThrow()
    expect(() => decode({ questions: [{ name: 'q', correct: 'a', points: 1001 }] })).toThrow()
    expect(() => decode({ questions: [{ name: 'q', correct: 'a', points: 1.5 }] })).toThrow()
  })

  test('accepts explanations read from a table, and refuses one with an empty column', () => {
    const explanations = {
      table: 'quiz_explanations',
      questionColumn: 'question',
      textColumn: 'explanation',
      keptColumn: 'kept',
    }
    const quiz = decode({
      questions: [{ name: 'q', correct: 'a' }],
      release: { when: 'submit' },
      explanations,
    })
    expect(quiz.explanations).toEqual(explanations)
    expect(() =>
      decode({
        questions: [{ name: 'q', correct: 'a' }],
        explanations: { ...explanations, keptColumn: '' },
      })
    ).toThrow()
  })

  test('refuses a release moment other than submit or review', () => {
    expect(() =>
      decode({ questions: [{ name: 'q', correct: 'a' }], release: { when: 'later' } })
    ).toThrow()
  })
})
