/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a quiz respondent's own result page shows (`quiz.release`), from her
 * accepted answers and her row of the form's table as it holds them now.
 *
 * Released at once (`when: submit`), or once a reviewer ticks the row's
 * `releasedColumn` (`when: review`); until then the page shows only that her
 * result awaits review. Released, it lists each graded question with her
 * answer, whether it was right, the points it earned (its `pointsColumn` as a
 * reviewer left it, when it has one), the feedback sentence for a right or a
 * wrong answer and, with `correctAnswers`, the right answer of each one she
 * missed; then the score as her row holds it (`scoreColumn`, else the score
 * computed from her answers) and the reviewer's note (`feedbackColumn`).
 * Each graded question also shows, after its feedback and before its right
 * answer, the explanation a reviewer kept for it (`quiz.explanations`); a
 * page awaiting review shows none.
 */

import { parseJsonText } from '@/domain/kernel/format/json-text'
import {
  answerOf,
  correctValuesOf,
  gradeQuiz,
  quizAnswerNameOf,
  quizKindsOf,
  type QuizColumn,
  type QuizField,
} from './form-quiz-service'
import type { FormQuiz } from './quiz'

/** One graded question as her result page lists it. */
export interface QuizResultQuestion {
  readonly name: string
  readonly label: string
  /** Her answer, each value as text. */
  readonly answer: readonly string[]
  readonly right: boolean
  readonly points: number
  readonly feedback?: string
  /** The right answer, for a question she missed when `correctAnswers` is on. */
  readonly correct?: readonly string[]
  /** The explanation a reviewer kept for this question (`quiz.explanations`), as written. */
  readonly explanation?: string
}

/** What her result page shows. */
export type QuizResultView =
  | { readonly kind: 'awaiting' }
  | {
      readonly kind: 'released'
      readonly score: number
      readonly maxScore: number
      readonly note?: string
      readonly questions: readonly QuizResultQuestion[]
    }

/** A quiz form as her result page reads it. */
export interface QuizResultForm {
  readonly fields: readonly QuizField[]
  readonly submitTo: { readonly mapping?: Readonly<Record<string, string>> | undefined }
  readonly quiz: FormQuiz
}

/** A checkbox value as a database returns it: `true`, `1` or the text `true`. */
const isTicked = (value: unknown): boolean => value === true || value === 1 || value === 'true'

/** A stored number, or `undefined` when the cell holds none. */
const numberOf = (value: unknown): number | undefined => {
  if (value === null || value === undefined || value === '') return undefined
  const read = Number(value)
  return Number.isFinite(read) ? read : undefined
}

/** A stored value as the texts it holds; a list stored as JSON text read as its items. */
const textsOf = (value: unknown): readonly string[] => {
  const parsed =
    typeof value === 'string' && value.startsWith('[') ? safeJsonArray(value) : undefined
  const values = parsed ?? (Array.isArray(value) ? value : [value])
  return values.filter((entry) => entry !== undefined && entry !== null && entry !== '').map(String)
}

const safeJsonArray = (text: string): readonly unknown[] | undefined => {
  const parsed = parseJsonText(text)
  return Array.isArray(parsed) ? parsed : undefined
}

/** A question's points as her row holds them now (its `pointsColumn`), else as graded. */
const pointsShown = (
  question: FormQuiz['questions'][number],
  record: Readonly<Record<string, unknown>>,
  graded: number
): number =>
  (question.pointsColumn === undefined ? undefined : numberOf(record[question.pointsColumn])) ??
  graded

/** The reviewer's note and the score as her row holds them, the score computed when it holds none. */
const rowFacts = (
  quiz: FormQuiz,
  record: Readonly<Record<string, unknown>>,
  computed: number
): { readonly score: number; readonly note?: string } => {
  const note =
    quiz.release?.feedbackColumn === undefined ? undefined : record[quiz.release.feedbackColumn]
  const score = quiz.scoreColumn === undefined ? undefined : numberOf(record[quiz.scoreColumn])
  return { score: score ?? computed, ...(typeof note === 'string' && note !== '' ? { note } : {}) }
}

/** A kept explanation as a field of the question shown, none when nothing is kept. */
const explanationOf = (explanation: string | undefined): { readonly explanation?: string } =>
  explanation === undefined ? {} : { explanation }

/** What her result page shows of one graded question. */
const questionResult = (
  form: Readonly<QuizResultForm>,
  stored: {
    readonly answers: Readonly<Record<string, unknown>>
    readonly record: Readonly<Record<string, unknown>>
  },
  question: FormQuiz['questions'][number],
  graded: {
    readonly right: boolean
    readonly points: number
    readonly explanation: string | undefined
  }
): QuizResultQuestion => {
  const field = form.fields.find((candidate) => quizAnswerNameOf(candidate) === question.name)
  const feedback = graded.right ? question.feedback?.correct : question.feedback?.incorrect
  const showsCorrect = form.quiz.release?.correctAnswers === true && !graded.right
  return {
    name: question.name,
    label: field?.label ?? question.name,
    answer: textsOf(answerOf(stored.answers, question.name, form.submitTo.mapping)),
    right: graded.right,
    points: pointsShown(question, stored.record, graded.points),
    ...(feedback === undefined ? {} : { feedback }),
    ...(showsCorrect ? { correct: correctValuesOf(question) } : {}),
    ...explanationOf(graded.explanation),
  }
}

/** Her result, released or awaiting review. */
export const quizResultViewOf = (
  form: Readonly<QuizResultForm>,
  columns: readonly QuizColumn[],
  stored: {
    readonly answers: Readonly<Record<string, unknown>>
    readonly record: Readonly<Record<string, unknown>>
  },
  /** The explanation kept for each graded question (`quiz.explanations`). */
  explanations: Readonly<Record<string, string>> = {}
): QuizResultView => {
  const { quiz } = form
  const { release } = quiz
  const { record } = stored
  if (release?.when === 'review' && !isTicked(record[release.releasedColumn ?? ''])) {
    return { kind: 'awaiting' }
  }
  const kinds = quizKindsOf(quiz, form.fields, columns)
  const grade = gradeQuiz(quiz, stored.answers, kinds, form.submitTo.mapping)
  const questions = quiz.questions.flatMap((question) => {
    const graded = grade.questions.find((entry) => entry.name === question.name)
    if (graded === undefined) return []
    const explanation = explanations[question.name]
    return [questionResult(form, stored, question, { ...graded, explanation })]
  })
  return {
    kind: 'released',
    ...rowFacts(quiz, record, grade.score),
    maxScore: grade.maxScore,
    questions,
  }
}
