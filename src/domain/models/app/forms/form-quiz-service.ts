/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Grading a form as a quiz (`forms[].quiz`), from the answers the server
 * stores. Pure: the same answers always earn the same score.
 *
 * - A single choice is right when its value equals `correct`.
 * - A multiple choice is right only when the chosen set is exactly the listed
 *   set: no partial credit.
 * - A short text is right when, in Unicode NFC and without surrounding spaces
 *   and letter case, it equals one of the accepted answers. Letter case is
 *   folded with the Unicode lower-casing of the JavaScript runtime
 *   (`toLowerCase`, no locale: a Turkish dotted capital I folds as any other
 *   I), here and nowhere else: no database comparison is involved, so both
 *   databases grade alike.
 * - A number is right when it equals the number.
 *
 * A wrong, missing or hidden answer earns 0. An outcome quiz counts one point
 * towards the outcome each chosen option names; the outcome with the most
 * points wins, the first listed on a tie. With no point towards any outcome
 * there is no outcome: a blank quiz is given no label.
 *
 * Bounded: each question reads its own answer once, and a multiple choice
 * compares two sets of at most the options offered. Nothing reads another
 * submission.
 */

import type { FormQuiz, FormQuizQuestion } from './quiz'

/** How a graded question's answer is compared. */
export type QuizQuestionKind = 'single' | 'multi' | 'text' | 'number'

/** The names a quiz adds to the answers an ending or a message reads. */
export const QUIZ_VARIABLES = ['$score', '$maxScore', '$outcome'] as const

/** A field of the form as grading reads it. */
export interface QuizField {
  readonly kind: string
  readonly name?: string
  readonly column?: string
  readonly label?: string
  readonly inputType?: string
  readonly options?: readonly { readonly value: string; readonly label?: string }[]
}

/** A column of the form's table as grading reads it. */
export interface QuizColumn {
  readonly name: string
  readonly type: string
  readonly options?: readonly (string | { readonly value: string; readonly label?: string })[]
}

const INPUT_KINDS: Readonly<Record<string, QuizQuestionKind>> = {
  radio: 'single',
  select: 'single',
  'multi-select': 'multi',
  'short-text': 'text',
  number: 'number',
}

const COLUMN_KINDS: Readonly<Record<string, QuizQuestionKind>> = {
  'single-select': 'single',
  'multi-select': 'multi',
  'single-line-text': 'text',
  integer: 'number',
  decimal: 'number',
  number: 'number',
}

/** The name a field's answer is given under: its column, or its own name. */
export const quizAnswerNameOf = (field: QuizField): string | undefined =>
  field.kind === 'table-field' ? field.column : field.name

/** How a field is graded, or `undefined` for a question that cannot be. */
export const quizKindOf = (
  field: QuizField,
  columns: readonly QuizColumn[]
): QuizQuestionKind | undefined => {
  if (field.kind === 'standalone') return INPUT_KINDS[field.inputType ?? '']
  if (field.kind !== 'table-field') return undefined
  const column = columns.find((candidate) => candidate.name === field.column)
  return column === undefined ? undefined : COLUMN_KINDS[column.type]
}

/** The values a choice question offers: its own options, else its column's. */
export const quizOfferedValues = (
  field: QuizField,
  columns: readonly QuizColumn[]
): readonly string[] => {
  if (field.options !== undefined) return field.options.map((option) => option.value)
  const column = columns.find((candidate) => candidate.name === field.column)
  return (column?.options ?? []).map((option) =>
    typeof option === 'string' ? option : option.value
  )
}

/** The values the answer key lists for one question, as text. */
export const correctValuesOf = (question: Readonly<FormQuizQuestion>): readonly string[] => {
  const { correct } = question
  if (correct === undefined) return []
  return (Array.isArray(correct) ? correct : [correct]).map(String)
}

/** A short text as it is compared: in NFC, no surrounding spaces, letter case folded. */
export const foldQuizText = (text: string): string => text.normalize('NFC').trim().toLowerCase()

/** The values one answer holds, as text; none when unanswered. */
const answerValues = (answer: unknown): readonly string[] =>
  (Array.isArray(answer) ? answer : [answer])
    .filter((value) => value !== undefined && value !== null && value !== '')
    .map(String)

const isRightNumber = (answer: unknown, correct: unknown): boolean => {
  if (answer === undefined || answer === null || answer === '') return false
  const given = Number(answer)
  return Number.isFinite(given) && given === Number(correct)
}

const isRightSet = (answer: unknown, correct: readonly string[]): boolean => {
  const chosen = new Set(answerValues(answer))
  return chosen.size === correct.length && correct.every((value) => chosen.has(value))
}

/** Whether one answer is right, by its question's kind. */
export const isRightAnswer = (
  kind: QuizQuestionKind,
  question: Readonly<FormQuizQuestion>,
  answer: unknown
): boolean => {
  const correct = correctValuesOf(question)
  if (correct.length === 0) return false
  if (kind === 'number') return isRightNumber(answer, question.correct)
  if (kind === 'multi') return isRightSet(answer, correct)
  const [given, ...more] = answerValues(answer)
  if (given === undefined || more.length > 0) return false
  if (kind === 'single') return correct.includes(given)
  const folded = foldQuizText(given)
  return correct.some((accepted) => foldQuizText(accepted) === folded)
}

/** The points a right answer to `question` earns. */
export const pointsOf = (question: Readonly<FormQuizQuestion>): number => question.points ?? 1

/** One graded question's result. */
export interface QuizQuestionGrade {
  readonly name: string
  readonly right: boolean
  readonly points: number
}

/** A submission's grade. */
export interface QuizGrade {
  readonly score: number
  readonly maxScore: number
  /** The outcome's name, on an outcome quiz. */
  readonly outcome?: string
  /** The outcome as shown: its label, else its name. */
  readonly outcomeLabel?: string
  readonly questions: readonly QuizQuestionGrade[]
}

/** The answer a question is given under, `submitTo.mapping` applied when the answers are keyed by column. */
export const answerOf = (
  answers: Readonly<Record<string, unknown>>,
  name: string,
  mapping: Readonly<Record<string, string>> | undefined
): unknown => (Object.hasOwn(answers, name) ? answers[name] : answers[mapping?.[name] ?? name])

/** The outcome with the most points, the first listed on a tie; none without a point. */
const winningOutcome = (
  quiz: Readonly<FormQuiz>,
  answers: Readonly<Record<string, unknown>>,
  mapping: Readonly<Record<string, string>> | undefined
): Pick<QuizGrade, 'outcome' | 'outcomeLabel'> => {
  const outcomes = quiz.outcomes ?? []
  if (outcomes.length === 0) return {}
  const counted = quiz.questions.flatMap((question) => {
    const map = question.outcomes ?? {}
    return answerValues(answerOf(answers, question.name, mapping)).flatMap((value) =>
      Object.hasOwn(map, value) ? [map[value] ?? ''] : []
    )
  })
  const tally = (name: string) => counted.filter((entry) => entry === name).length
  const winner = outcomes.reduce((best, outcome) =>
    tally(outcome.name) > tally(best.name) ? outcome : best
  )
  if (tally(winner.name) === 0) return {}
  return { outcome: winner.name, outcomeLabel: winner.label ?? winner.name }
}

/**
 * The grade of the accepted `answers` (keyed by field name or, once
 * `submitTo.mapping` applied, by column). `kinds` maps each graded question to
 * its kind, as {@link quizKindOf} read it when the config was accepted.
 */
export const gradeQuiz = (
  quiz: Readonly<FormQuiz>,
  answers: Readonly<Record<string, unknown>>,
  kinds: Readonly<Record<string, QuizQuestionKind>>,
  mapping?: Readonly<Record<string, string>>
): QuizGrade => {
  const keyed = quiz.questions.filter((question) => question.correct !== undefined)
  const questions = keyed.map((question): QuizQuestionGrade => {
    const kind = kinds[question.name]
    const right =
      kind !== undefined && isRightAnswer(kind, question, answerOf(answers, question.name, mapping))
    return { name: question.name, right, points: right ? pointsOf(question) : 0 }
  })
  return {
    score: questions.reduce((sum, question) => sum + question.points, 0),
    maxScore: keyed.reduce((sum, question) => sum + pointsOf(question), 0),
    ...winningOutcome(quiz, answers, mapping),
    questions,
  }
}

/** The kind of each graded question of a form, read from its fields and its table's columns. */
export const quizKindsOf = (
  quiz: Readonly<FormQuiz>,
  fields: readonly QuizField[],
  columns: readonly QuizColumn[]
): Readonly<Record<string, QuizQuestionKind>> =>
  Object.fromEntries(
    quiz.questions.flatMap((question) => {
      const field = fields.find((candidate) => quizAnswerNameOf(candidate) === question.name)
      const kind = field === undefined ? undefined : quizKindOf(field, columns)
      return kind === undefined ? [] : [[question.name, kind] as const]
    })
  )

/** The values a grade gives an ending's condition and a message: `$score`, `$maxScore`, `$outcome`. */
export const quizVariablesOf = (grade: Readonly<QuizGrade>): Readonly<Record<string, unknown>> => ({
  $score: grade.score,
  $maxScore: grade.maxScore,
  ...(grade.outcome === undefined ? {} : { $outcome: grade.outcome }),
})

/** A `{{$score}}`, `{{$maxScore}}` or `{{$outcome}}` token in a message. */
const QUIZ_TOKEN = /\{\{\s*\$(score|maxScore|outcome)\s*\}\}/g

/** The quiz names a text prints, each once. */
export const quizTokensOf = (text: string): readonly string[] => [
  ...new Set(Array.from(text.matchAll(QUIZ_TOKEN), (match) => `$${match[1] ?? ''}`)),
]

/** A message with its quiz tokens printed: the score, the maximum, the outcome's label. */
export const printQuizTokens = (text: string, grade: Readonly<QuizGrade>): string =>
  text.replace(QUIZ_TOKEN, (_token, name: string) => {
    if (name === 'score') return String(grade.score)
    if (name === 'maxScore') return String(grade.maxScore)
    return grade.outcomeLabel ?? ''
  })

/**
 * The columns the server writes from a grade: the score, each question's
 * points, the outcome. A value the browser sent for any of them is replaced.
 */
export const gradedColumnsOf = (
  quiz: Readonly<FormQuiz>,
  grade: Readonly<QuizGrade>
): Readonly<Record<string, unknown>> => ({
  ...(quiz.scoreColumn === undefined ? {} : { [quiz.scoreColumn]: grade.score }),
  ...(quiz.outcomeColumn === undefined || grade.outcome === undefined
    ? {}
    : { [quiz.outcomeColumn]: grade.outcome }),
  ...Object.fromEntries(
    quiz.questions.flatMap((question) => {
      if (question.pointsColumn === undefined) return []
      const earned = grade.questions.find((entry) => entry.name === question.name)?.points ?? 0
      return [[question.pointsColumn, earned] as const]
    })
  ),
})

/** The left-the-quiz count her browser sent, kept when a whole number from 0 to 1000. */
export const quizLeftCountOf = (sent: unknown): number | undefined => {
  const count = typeof sent === 'string' && sent.trim() !== '' ? Number(sent) : sent
  return typeof count === 'number' && Number.isInteger(count) && count >= 0 && count <= 1000
    ? count
    : undefined
}

/** A form as grading reads it. */
export interface GradedForm {
  readonly fields: readonly QuizField[]
  readonly submitTo: {
    readonly table?: string | undefined
    readonly mapping?: Readonly<Record<string, string>> | undefined
  }
  readonly quiz?: FormQuiz | undefined
}

/** The grade of a quiz form's accepted answers; `undefined` for a form that is not a quiz. */
export const gradeFormAnswers = (
  form: Readonly<GradedForm>,
  tables: readonly { readonly name: string; readonly fields: readonly QuizColumn[] }[] | undefined,
  answers: Readonly<Record<string, unknown>>
): QuizGrade | undefined => {
  const { quiz } = form
  if (quiz === undefined) return undefined
  const columns = tables?.find((table) => table.name === form.submitTo.table)?.fields ?? []
  return gradeQuiz(quiz, answers, quizKindsOf(quiz, form.fields, columns), form.submitTo.mapping)
}

/**
 * The share (0 to 100, rounded) of the stored answers that got a graded
 * question right, for a reviewer's results summary; `undefined` for a question
 * the quiz does not grade with a `correct`. One pass over the rows.
 */
export const quizCorrectShareOf = (
  form: Readonly<GradedForm>,
  columns: readonly QuizColumn[],
  name: string,
  rows: readonly Readonly<Record<string, unknown>>[]
): number | undefined => {
  const question = form.quiz?.questions.find((candidate) => candidate.name === name)
  if (form.quiz === undefined || question?.correct === undefined) return undefined
  const kind = quizKindsOf(form.quiz, form.fields, columns)[name]
  if (kind === undefined) return undefined
  const answered = rows.filter((row) => {
    const value = row[name]
    return value !== undefined && value !== null && value !== ''
  })
  if (answered.length === 0) return 0
  const right = answered.filter((row) => isRightAnswer(kind, question, row[name])).length
  return Math.round((right * 100) / answered.length)
}

/**
 * The count of times she left a locked quiz (`lockdown.leftColumn`), as her
 * browser sent it in `$quizLeft`: a whole number from 0 to 1000, else empty.
 * It flags; it never refuses a submission.
 */
export const quizLeftColumnsOf = (
  quiz: Readonly<FormQuiz> | undefined,
  sent: unknown
): Readonly<Record<string, unknown>> => {
  const column = quiz?.lockdown?.fullscreen === true ? quiz.lockdown.leftColumn : undefined
  return column === undefined ? {} : { [column]: quizLeftCountOf(sent) }
}
