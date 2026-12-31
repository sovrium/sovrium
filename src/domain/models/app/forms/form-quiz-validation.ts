/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  correctValuesOf,
  quizAnswerNameOf,
  quizKindOf,
  quizOfferedValues,
  type QuizColumn,
  type QuizField,
} from './form-quiz-service'
import { quizWritesRefusal, type QuizWritesForm } from './form-quiz-writes-validation'
import type { FormQuiz, FormQuizQuestion } from './quiz'

/**
 * What a form's `quiz` must keep, checked when the config is read, each
 * refusal naming the form and the question or column:
 *
 * - each graded question is a question of the form, named once, that can be
 *   graded (a choice, a multiple choice, a short text, a number), with
 *   `correct` or `outcomes` and never both, a `correct` its question offers,
 *   and outcomes the quiz declares;
 * - `scoreColumn` and every `pointsColumn` a number column of the form's
 *   table that is not a question of the form, `outcomeColumn` a text column,
 *   and no column at all on a form without `submitTo.table`;
 * - a `review` release names a checkbox `releasedColumn`, and `feedbackColumn`
 *   is a text column;
 * - a practice quiz, whose key is public, writes no score or points and is
 *   never released after review;
 * - `lockdown.leftColumn` needs `fullscreen` and names a number column, and a
 *   lockdown (`fullscreen` or `secureAssessment`) needs a single-page form,
 *   the only body that draws its controls;
 * - a results summary names a graded question only for a list of roles, since
 *   the share of right answers would give the key away;
 * - `explanations` names a table of the app other than the form's own, a
 *   single-line text `questionColumn`, a text `textColumn` and a checkbox
 *   `keptColumn`, on a quiz that is released or practised, and a table no
 *   earlier form's quiz reads.
 *
 * What sits beside the quiz on the form (the edit link, a stored submission,
 * a question writing a column the quiz writes) is
 * `form-quiz-writes-validation.ts`'s.
 *
 * Whether everyone the form admits may READ those columns is
 * `app-form-quiz-release-validation.ts`'s, which needs the whole app.
 */

interface QuizForm extends QuizWritesForm {
  readonly name: string
  readonly layout?: string | undefined
  readonly fields: readonly QuizField[]
  readonly submitTo?:
    (QuizWritesForm['submitTo'] & { readonly table?: string | undefined }) | undefined
  readonly quiz?: FormQuiz | undefined
  readonly results?:
    | { readonly audience: unknown; readonly questions: readonly { readonly name: string }[] }
    | undefined
}

interface QuizTable {
  readonly name: string
  readonly fields: readonly QuizColumn[]
}

const NUMBER_COLUMNS: ReadonlySet<string> = new Set(['integer', 'decimal', 'number'])
const TEXT_COLUMNS: ReadonlySet<string> = new Set(['single-line-text', 'long-text'])

/** What a refusal needs to know about the form being read. */
interface QuizScope {
  readonly form: QuizForm
  readonly quiz: FormQuiz
  readonly table: QuizTable | undefined
  readonly questions: ReadonlySet<string>
}

const where = (scope: QuizScope) => `Form "${scope.form.name}": quiz`

/** The refusal a column the quiz writes or reads gives, if any. */
const columnRefusal = (
  scope: QuizScope,
  key: string,
  column: string | undefined,
  expected: { readonly types: ReadonlySet<string>; readonly kind: string }
): string | undefined => {
  if (column === undefined) return undefined
  const { table } = scope
  if (table === undefined) {
    return `${where(scope)} ${key} "${column}" needs a table: the form has no submitTo.table to write it into`
  }
  const found = table.fields.find((candidate) => candidate.name === column)
  if (found === undefined || !expected.types.has(found.type)) {
    return `${where(scope)} ${key} "${column}" is not ${expected.kind} column of table "${table.name}"`
  }
  return scope.questions.has(column)
    ? `${where(scope)} ${key} "${column}" is also a question of the form; the server writes it, so a respondent cannot answer it`
    : undefined
}

const NUMBER = { types: NUMBER_COLUMNS, kind: 'a number' }
const TEXT = { types: TEXT_COLUMNS, kind: 'a text' }
const CHECKBOX = { types: new Set(['checkbox']), kind: 'a checkbox' }

/** The refusal a `correct` its question does not offer, or cannot hold, gives. */
const correctRefusal = (
  scope: QuizScope,
  question: FormQuizQuestion,
  field: QuizField
): string | undefined => {
  const columns = scope.table?.fields ?? []
  const kind = quizKindOf(field, columns)
  const listed = correctValuesOf(question)
  const named = `${where(scope)} question "${question.name}"`
  if (kind === 'number') {
    return typeof question.correct === 'number'
      ? undefined
      : `${named} is a number question: its correct answer must be a number`
  }
  if (kind === 'text') return undefined
  if (kind === 'single' && listed.length !== 1) {
    return `${named} is a single choice: its correct answer names one option`
  }
  const offered = new Set(quizOfferedValues(field, columns))
  const unoffered = listed.find((value) => !offered.has(value))
  return unoffered === undefined
    ? undefined
    : `${named} has correct "${unoffered}", which is not an option it offers`
}

/** The refusal an outcome question gives, if any. */
const outcomesRefusal = (scope: QuizScope, question: FormQuizQuestion): string | undefined => {
  const declared = new Set((scope.quiz.outcomes ?? []).map((outcome) => outcome.name))
  const unknown = Object.values(question.outcomes ?? {}).find((name) => !declared.has(name))
  return unknown === undefined
    ? undefined
    : `${where(scope)} question "${question.name}" counts towards outcome "${unknown}", which quiz.outcomes does not declare`
}

/** Whether a question is graded or sorted, exactly one of the two. */
const keyRefusal = (named: string, question: FormQuizQuestion): string | undefined => {
  if (question.correct !== undefined && question.outcomes !== undefined) {
    return `${named} has both correct and outcomes; a question is graded or sorted, never both`
  }
  return question.correct === undefined && question.outcomes === undefined
    ? `${named} has neither correct nor outcomes`
    : undefined
}

const questionRefusal = (
  scope: QuizScope,
  question: FormQuizQuestion,
  index: number
): string | undefined => {
  const named = `${where(scope)} question "${question.name}"`
  if (scope.quiz.questions.findIndex((other) => other.name === question.name) !== index) {
    return `${where(scope)} names question "${question.name}" twice`
  }
  const field = scope.form.fields.find((candidate) => quizAnswerNameOf(candidate) === question.name)
  if (field === undefined) {
    return `${where(scope)} names "${question.name}", which is not a question of this form`
  }
  if (quizKindOf(field, scope.table?.fields ?? []) === undefined) {
    return `${named} cannot be graded: name a choice, a multiple choice, a short text or a number question`
  }
  return (
    keyRefusal(named, question) ??
    (question.correct === undefined
      ? outcomesRefusal(scope, question)
      : (correctRefusal(scope, question, field) ??
        columnRefusal(scope, 'pointsColumn', question.pointsColumn, NUMBER)))
  )
}

/** A practice quiz's key is public: it writes no score and is never released after review. */
const practiceRefusal = (scope: QuizScope): string | undefined => {
  const { quiz } = scope
  if (quiz.practice !== true) return undefined
  if (quiz.scoreColumn !== undefined || quiz.questions.some((q) => q.pointsColumn !== undefined)) {
    return `${where(scope)} is a practice quiz, whose key is public, so it writes no scoreColumn or pointsColumn`
  }
  return quiz.release?.when === 'review'
    ? `${where(scope)} is a practice quiz, whose key is public, so it is never released after review`
    : undefined
}

/** A lockdown on a layout whose body draws none of its controls: only a single page does. */
const lockdownLayoutRefusal = (scope: QuizScope): string | undefined => {
  const { lockdown } = scope.quiz
  const locked = lockdown?.fullscreen === true || lockdown?.secureAssessment === true
  const { layout } = scope.form
  return locked && (layout === 'multi-step' || layout === 'one-question')
    ? `Form "${scope.form.name}" sets \`quiz.lockdown\`, which only a single-page form offers; remove \`lockdown\`, or the \`multi-step\` or \`one-question\` layout.`
    : undefined
}

/** The refusals of `release`, `practice` and `lockdown`, first one only. */
const settingsRefusal = (scope: QuizScope): string | undefined => {
  const { release, lockdown } = scope.quiz
  const columns = () =>
    columnRefusal(scope, 'release.releasedColumn', release?.releasedColumn, CHECKBOX) ??
    columnRefusal(scope, 'release.feedbackColumn', release?.feedbackColumn, TEXT) ??
    columnRefusal(scope, 'lockdown.leftColumn', lockdown?.leftColumn, NUMBER)
  if (release?.when === 'review' && release.releasedColumn === undefined) {
    return `${where(scope)} release.when is review, which needs a checkbox releasedColumn for a reviewer to tick`
  }
  if (lockdown?.leftColumn !== undefined && lockdown.fullscreen !== true) {
    return `${where(scope)} lockdown.leftColumn "${lockdown.leftColumn}" needs lockdown.fullscreen, which counts each time the quiz is left`
  }
  return columns()
}

/** A results summary naming a graded question for anyone but a list of roles. */
const resultsRefusal = (scope: QuizScope): string | undefined => {
  const { results } = scope.form
  if (results === undefined || Array.isArray(results.audience)) return undefined
  const graded = new Set(scope.quiz.questions.map((question) => question.name))
  const named = results.questions.find((question) => graded.has(question.name))
  return named === undefined
    ? undefined
    : `${where(scope)} grades "${named.name}", which results names for audience "${String(results.audience)}": the share of right answers would give the key away; name a list of roles`
}

/** What each explanations column must be, as its refusal words it. */
const EXPLANATION_COLUMNS = [
  ['questionColumn', new Set(['single-line-text']), 'a single-line text column'],
  ['textColumn', TEXT_COLUMNS, 'a single-line or long text column'],
  ['keptColumn', new Set(['checkbox']), 'a checkbox column'],
] as const

/**
 * The refusal of `quiz.explanations`' shape: a table of the app other than the
 * form's own, its three columns of the right types, and a release or a
 * practice to show them in. Who may read them is
 * `app-form-quiz-release-validation.ts`'s.
 */
const explanationsRefusal = (
  form: QuizForm,
  quiz: FormQuiz,
  tables: readonly QuizTable[]
): string | undefined => {
  const { explanations } = quiz
  if (explanations === undefined) return undefined
  const where = `Form '${form.name}': quiz.explanations`
  const table = tables.find((candidate) => candidate.name === explanations.table)
  if (table === undefined) {
    return `${where}.table '${explanations.table}' is not a table of the app`
  }
  if (explanations.table === form.submitTo?.table) {
    return `${where}.table '${explanations.table}' is the form's own table; keep the explanations in a table of their own`
  }
  const columnRefusals = EXPLANATION_COLUMNS.map(([key, types, expected]) => {
    const column = explanations[key]
    const found = table.fields.find((candidate) => candidate.name === column)
    if (found === undefined) {
      return `${where}.${key} '${column}' is not a column of table '${table.name}'`
    }
    return types.has(found.type)
      ? undefined
      : `${where}.${key} '${column}' must be ${expected}; it is ${found.type}`
  })
  const refused = columnRefusals.find((refusal) => refusal !== undefined)
  if (refused !== undefined) return refused
  return quiz.release === undefined && quiz.practice !== true
    ? `${where} needs quiz.release or quiz.practice; no respondent would read them`
    : undefined
}

const formRefusal = (form: QuizForm, tables: readonly QuizTable[]): string | undefined => {
  const { quiz } = form
  if (quiz === undefined) return undefined
  const table = tables.find((candidate) => candidate.name === form.submitTo?.table)
  const questions = new Set(form.fields.flatMap((field) => quizAnswerNameOf(field) ?? []))
  const scope: QuizScope = { form, quiz, table, questions }
  return (
    quiz.questions
      .map((question, index) => questionRefusal(scope, question, index))
      .find((refusal) => refusal !== undefined) ??
    columnRefusal(scope, 'scoreColumn', quiz.scoreColumn, NUMBER) ??
    columnRefusal(scope, 'outcomeColumn', quiz.outcomeColumn, TEXT) ??
    practiceRefusal(scope) ??
    settingsRefusal(scope) ??
    lockdownLayoutRefusal(scope) ??
    resultsRefusal(scope) ??
    explanationsRefusal(form, quiz, tables) ??
    quizWritesRefusal(form, quiz)
  )
}

/** Every refusal of the forms' quizzes, one per form at most, in form order. */
export const validateFormQuizzes = (app: {
  readonly forms?: readonly QuizForm[] | undefined
  readonly tables?: readonly QuizTable[] | undefined
}): readonly string[] =>
  (app.forms ?? []).flatMap((form, index, forms) => {
    const refusal =
      formRefusal(form, app.tables ?? []) ?? sharedTableRefusal(form, forms.slice(0, index))
    return refusal === undefined ? [] : [refusal]
  })

/** Explanations table an earlier form's quiz already reads: one table per quiz. */
const sharedTableRefusal = (form: QuizForm, earlier: readonly QuizForm[]): string | undefined => {
  const table = form.quiz?.explanations?.table
  if (table === undefined) return undefined
  const other = earlier.find((candidate) => candidate.quiz?.explanations?.table === table)
  return other === undefined
    ? undefined
    : `Form '${form.name}': quiz.explanations.table '${table}' is already read by form '${other.name}'; give each form a table of its own`
}
