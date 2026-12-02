/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { quizAnswerNameOf, type QuizField } from './form-quiz-service'
import type { FormQuiz } from './quiz'

/**
 * What a quiz needs from the form around it, checked when the config is read,
 * each refusal naming the form and the key to change:
 *
 * - no `editAfterSubmit` beside `quiz.release` (either `when`) or beside
 *   `practice`: a respondent who has seen her grade, or the key, could
 *   correct her answers towards it. A quiz with neither may be edited, and
 *   the edit grades it again;
 * - a released quiz stores its submission (`submitTo.storeSubmission` is not
 *   `false`): the result page reads the stored submission;
 * - no question of the form writes a column the server or a reviewer writes
 *   (`scoreColumn`, a `pointsColumn`, `release.releasedColumn`,
 *   `release.feedbackColumn`, `outcomeColumn`, `lockdown.leftColumn`),
 *   bound to it directly or written to it through `submitTo.mapping`; the
 *   edit link writes only the form's questions, so it is covered too;
 * - `outcomeColumn` only on a quiz that declares `outcomes`.
 */

/** A form as these rules read it. */
export interface QuizWritesForm {
  readonly name: string
  readonly fields: readonly QuizField[]
  readonly submitTo?:
    | {
        readonly mapping?: Readonly<Record<string, string>> | undefined
        readonly storeSubmission?: boolean | undefined
      }
    | undefined
  readonly editAfterSubmit?: unknown
}

/** `editAfterSubmit` beside a released or practice quiz. */
const editRefusal = (form: QuizWritesForm, quiz: Readonly<FormQuiz>): string | undefined => {
  if (form.editAfterSubmit === undefined) return undefined
  const where = `Form "${form.name}": editAfterSubmit cannot sit beside`
  if (quiz.release !== undefined) {
    return `${where} quiz.release (when: ${quiz.release.when}): a respondent who has her grade could correct her answers towards it; remove editAfterSubmit or the release`
  }
  return quiz.practice === true
    ? `${where} quiz.practice: a practice quiz tells its key, and an edit could copy it; remove editAfterSubmit or practice`
    : undefined
}

/** A release on a form that keeps no submission to read the result from. */
const storeRefusal = (form: QuizWritesForm, quiz: Readonly<FormQuiz>): string | undefined =>
  quiz.release !== undefined && form.submitTo?.storeSubmission === false
    ? `Form "${form.name}": quiz.release reads the stored submission, and submitTo.storeSubmission is false; remove storeSubmission: false or the release`
    : undefined

/** The columns the server or a reviewer writes, each with the key naming it. */
const guardedColumnsOf = (quiz: Readonly<FormQuiz>): readonly (readonly [string, string])[] => [
  ...(quiz.scoreColumn === undefined ? [] : [['scoreColumn', quiz.scoreColumn] as const]),
  ...quiz.questions.flatMap((question) =>
    question.pointsColumn === undefined
      ? []
      : [[`question "${question.name}" pointsColumn`, question.pointsColumn] as const]
  ),
  ...(quiz.release?.releasedColumn === undefined
    ? []
    : [['release.releasedColumn', quiz.release.releasedColumn] as const]),
  ...(quiz.release?.feedbackColumn === undefined
    ? []
    : [['release.feedbackColumn', quiz.release.feedbackColumn] as const]),
  ...(quiz.outcomeColumn === undefined ? [] : [['outcomeColumn', quiz.outcomeColumn] as const]),
  ...(quiz.lockdown?.leftColumn === undefined
    ? []
    : [['lockdown.leftColumn', quiz.lockdown.leftColumn] as const]),
]

/**
 * The column a field's answer is written into: its `submitTo.mapping` target,
 * else a table field's own column. A standalone question reaches the table
 * only through the mapping.
 */
const writtenColumnOf = (
  field: QuizField,
  mapping: Readonly<Record<string, string>>
): string | undefined => {
  const name = quizAnswerNameOf(field)
  if (name === undefined) return undefined
  if (Object.hasOwn(mapping, name)) return mapping[name]
  return field.kind === 'table-field' ? name : undefined
}

/** A question writing a column the server or a reviewer writes. */
const guardedWriteRefusal = (
  form: QuizWritesForm,
  quiz: Readonly<FormQuiz>
): string | undefined => {
  const mapping = form.submitTo?.mapping ?? {}
  const guarded = guardedColumnsOf(quiz)
  return form.fields
    .map((field) => {
      const column = writtenColumnOf(field, mapping)
      const owner = guarded.find(([, name]) => name === column)
      if (owner === undefined || column === undefined) return undefined
      const question = quizAnswerNameOf(field) ?? column
      const through = question === column ? '' : ' through submitTo.mapping'
      return `Form "${form.name}": question "${question}" writes column "${column}"${through}, which the quiz's ${owner[0]} names; only the server and a reviewer write it, so write the question to another column`
    })
    .find((refusal) => refusal !== undefined)
}

/** `outcomeColumn` on a quiz with no outcome to write. */
const outcomeColumnRefusal = (
  form: QuizWritesForm,
  quiz: Readonly<FormQuiz>
): string | undefined =>
  quiz.outcomeColumn !== undefined && (quiz.outcomes ?? []).length === 0
    ? `Form "${form.name}": quiz outcomeColumn "${quiz.outcomeColumn}" needs quiz.outcomes to write; declare the outcomes or remove outcomeColumn`
    : undefined

/** The first refusal of what sits beside a form's quiz, if any. */
export const quizWritesRefusal = (
  form: QuizWritesForm,
  quiz: Readonly<FormQuiz>
): string | undefined =>
  outcomeColumnRefusal(form, quiz) ??
  guardedWriteRefusal(form, quiz) ??
  editRefusal(form, quiz) ??
  storeRefusal(form, quiz)
