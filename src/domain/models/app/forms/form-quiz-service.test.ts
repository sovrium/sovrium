/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  foldQuizText,
  gradedColumnsOf,
  gradeFormAnswers,
  gradeQuiz,
  printQuizTokens,
  quizCorrectShareOf,
  quizLeftColumnsOf,
  quizLeftCountOf,
  quizTokensOf,
  quizVariablesOf,
  type QuizQuestionKind,
} from './form-quiz-service'
import type { FormQuiz } from './quiz'

const quiz: FormQuiz = {
  questions: [
    { name: 'exit', correct: 'stairs', points: 2, pointsColumn: 'exit_points' },
    { name: 'kinds', correct: ['co2', 'sand'], points: 3 },
    { name: 'point', correct: ['car park', 'the north gate'] },
    { name: 'floors', correct: 4 },
  ],
  scoreColumn: 'score',
}
const kinds: Record<string, QuizQuestionKind> = {
  exit: 'single',
  kinds: 'multi',
  point: 'text',
  floors: 'number',
}

describe('gradeQuiz', () => {
  test('sums the points of the right answers, each kind by its own rule', () => {
    const grade = gradeQuiz(
      quiz,
      { exit: 'stairs', kinds: ['sand', 'co2'], point: '  Car PARK ', floors: '4' },
      kinds
    )
    expect(grade.score).toBe(7)
    expect(grade.maxScore).toBe(7)
  })

  test('a multiple choice earns nothing unless exactly the listed set is chosen', () => {
    expect(gradeQuiz(quiz, { kinds: ['co2'] }, kinds).score).toBe(0)
    expect(gradeQuiz(quiz, { kinds: ['co2', 'sand', 'water'] }, kinds).score).toBe(0)
  })

  test('a missing or wrong answer earns 0', () => {
    expect(gradeQuiz(quiz, {}, kinds).score).toBe(0)
    expect(gradeQuiz(quiz, { exit: 'lift', floors: 'four' }, kinds).score).toBe(0)
  })

  test('folds letter case with Unicode lower-casing and trims surrounding spaces', () => {
    expect(foldQuizText('  ÉCOLE ')).toBe('école')
  })

  test('folds a decomposed accent into the composed one, with no locale case rule', () => {
    expect(foldQuizText(' CAFE\u0301 ')).toBe(foldQuizText('Caf\u00e9'))
    expect(foldQuizText('\u0130').normalize('NFD')).toBe('i\u0307')
    expect(foldQuizText('I')).toBe('i')
  })

  test('an outcome quiz picks the outcome with the most points, the first listed on a tie', () => {
    const sorting: FormQuiz = {
      questions: [
        { name: 'exit', outcomes: { stairs: 'active', lift: 'calm' } },
        { name: 'kinds', outcomes: { foam: 'calm', sand: 'active' } },
      ],
      outcomes: [{ name: 'calm', label: 'The steady hand' }, { name: 'active' }],
    }
    const leaning = gradeQuiz(sorting, { exit: 'stairs', kinds: ['sand'] }, kinds)
    expect(leaning.outcome).toBe('active')
    expect(leaning.outcomeLabel).toBe('active')
    expect(gradeQuiz(sorting, { exit: 'stairs', kinds: ['foam'] }, kinds).outcome).toBe('calm')
    const blank = gradeQuiz(sorting, { exit: 'window' }, kinds)
    expect(blank.outcome).toBe(undefined)
    expect(blank.outcomeLabel).toBe(undefined)
  })

  test('reads a standalone answer under the column submitTo.mapping wrote it into', () => {
    const grade = gradeQuiz(
      { questions: [{ name: 'q', correct: 'a' }] },
      { col: 'a' },
      { q: 'single' },
      { q: 'col' }
    )
    expect(grade.score).toBe(1)
  })

  // The largest quiz the schema takes (200 questions, 20 accepted answers per
  // text question) is graded here for its answer. At that bound no cost class
  // is told apart by the clock, so the test checks the grade, not the time.
  test('grades 200 questions of 50 options or 20 long accepted answers, the 100 accepted texts right', () => {
    const options = Array.from({ length: 50 }, (_, index) => `option-${String(index)}`)
    const long = 'x'.repeat(1000)
    const big: FormQuiz = {
      questions: Array.from({ length: 200 }, (_, index) =>
        index % 2 === 0
          ? { name: `q${String(index)}`, correct: options.slice(0, 25) }
          : {
              name: `q${String(index)}`,
              correct: Array.from({ length: 20 }, (_, n) => `${long}${String(n)}`),
            }
      ),
    }
    const bigKinds = Object.fromEntries(
      big.questions.map((question, index) => [question.name, index % 2 === 0 ? 'multi' : 'text'])
    ) as Record<string, QuizQuestionKind>
    const answers = Object.fromEntries(
      big.questions.map((question, index) => [
        question.name,
        index % 2 === 0 ? options : `${long}19`,
      ])
    )
    const grade = gradeQuiz(big, answers, bigKinds)
    expect(grade.score).toBe(100)
    expect(grade.questions.filter((question) => question.right)).toHaveLength(100)
  })
})

describe('quiz writes and words', () => {
  const grade = gradeQuiz(quiz, { exit: 'stairs', floors: 4 }, kinds)

  test('writes the score and each question’s points, nothing the browser sent', () => {
    expect(gradedColumnsOf(quiz, grade)).toEqual({ score: 3, exit_points: 2 })
  })

  test('gives an ending $score and $maxScore', () => {
    expect(quizVariablesOf(grade)).toEqual({ $score: 3, $maxScore: 7 })
  })

  test('prints the quiz tokens of a message and names them', () => {
    expect(quizTokensOf('{{$score}} of {{ $maxScore }}')).toEqual(['$score', '$maxScore'])
    expect(printQuizTokens('Passed: {{$score}} out of {{$maxScore}}.', grade)).toBe(
      'Passed: 3 out of 7.'
    )
  })

  test('keeps a left count only when a whole number from 0 to 1000', () => {
    expect([2, '3', -3, 2.5, 1001, 'x', undefined].map(quizLeftCountOf)).toEqual([
      2,
      3,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ])
  })

  test('grades nothing on a form that is not a quiz', () => {
    expect(gradeFormAnswers({ fields: [], submitTo: {} }, [], {})).toBeUndefined()
  })

  test('gives a reviewer the share of answers that got a question right', () => {
    const form = {
      fields: [{ kind: 'standalone', name: 'exit', inputType: 'radio' }],
      submitTo: {},
      quiz: { questions: [{ name: 'exit', correct: 'stairs' }] },
    }
    const rows = ['stairs', 'lift', 'window', 'lift'].map((exit) => ({ exit }))
    expect(quizCorrectShareOf(form, [], 'exit', rows)).toBe(25)
    expect(quizCorrectShareOf(form, [], 'other', rows)).toBeUndefined()
  })

  test('writes a locked quiz’s left count into its column, and only there', () => {
    const locked: FormQuiz = { ...quiz, lockdown: { fullscreen: true, leftColumn: 'times_left' } }
    expect(quizLeftColumnsOf(locked, 2)).toEqual({ times_left: 2 })
    expect(quizLeftColumnsOf(locked, -3)).toEqual({ times_left: undefined })
    expect(quizLeftColumnsOf(quiz, 2)).toEqual({})
  })
})
