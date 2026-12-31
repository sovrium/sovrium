/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { scaleBoundsOf, scaleOf, type QuestionField } from './form-question-answers-service'

/**
 * A form's first question as an email draws it (`emailQuestion`): its field,
 * its label, and the answers one click can give, each a value the form stores
 * and the text a link shows. Read from the config alone.
 *
 * The first question is the first field of the first step on a multi-step
 * form, else the first field the form shows (not hidden, not a section or a
 * calculation). One click answers it when it is a radio or a select with at
 * most ten written options, a rating, a scale (an NPS scale gives eleven), or
 * a table field of a single-select column with at most ten options.
 */

/** The most answers a question drawn in an email may offer. */
export const MAX_EMAIL_QUESTION_CHOICES = 10

/** One answer a link gives: the value stored, and the text the link shows. */
export interface EmailQuestionChoice {
  readonly value: string
  readonly label: string
}

/** The first question, as a message draws it. */
export interface EmailQuestion {
  /** The field's submit name: its column, or its own name. */
  readonly field: string
  readonly label: string
  readonly choices: readonly EmailQuestionChoice[]
}

/** The parts of a field this reading needs. */
interface EmailQuestionField extends QuestionField {
  readonly label?: string
  readonly hidden?: boolean
  readonly options?: ReadonlyArray<{ readonly value: string; readonly label?: string }>
  readonly optionsFrom?: unknown
}

/** The parts of a form this reading needs. */
export interface EmailQuestionForm {
  readonly name: string
  readonly layout?: string
  readonly submitTo?: { readonly table?: string }
  readonly steps?: ReadonlyArray<{ readonly id: string; readonly fields: readonly string[] }>
  readonly fields: ReadonlyArray<unknown>
}

/** A column as this reading needs it. */
export interface EmailQuestionColumn {
  readonly name: string
  readonly type: string
  readonly max?: number
  readonly options?: ReadonlyArray<unknown>
}

/** A field's submit name: its column, or its own name. */
const submitNameOf = (field: EmailQuestionField): string | undefined =>
  field.kind === 'table-field' ? field.column : field.name

/** Whether a field is a question a respondent answers (not a section, a calculation or hidden). */
const isQuestion = (field: EmailQuestionField): boolean =>
  (field.kind === 'table-field' || field.kind === 'standalone') && field.hidden !== true

/** The field the form asks first, if any. */
export const firstQuestionOf = (form: EmailQuestionForm): EmailQuestionField | undefined => {
  const fields = form.fields as readonly EmailQuestionField[]
  const firstStepField = form.layout === 'multi-step' ? form.steps?.[0]?.fields[0] : undefined
  if (firstStepField !== undefined) {
    return fields.find((field) => submitNameOf(field) === firstStepField)
  }
  return fields.find(isQuestion)
}

/** The answers of a scale or a rating, from `min` to `max`, each shown as its number. */
const numbered = (min: number, max: number): readonly EmailQuestionChoice[] =>
  Array.from({ length: Math.max(0, max - min + 1) }, (_unused, index) => {
    const value = String(min + index)
    return { value, label: value }
  })

/** A column option, whichever shape (a bare string or `{ value, label? }`) it is written in. */
const columnChoice = (option: unknown): EmailQuestionChoice => {
  if (typeof option === 'string') return { value: option, label: option }
  const { value, label } = option as { readonly value?: unknown; readonly label?: unknown }
  return { value: String(value), label: typeof label === 'string' ? label : String(value) }
}

/** The answers a field's written options offer. */
const writtenChoices = (field: EmailQuestionField): readonly EmailQuestionChoice[] =>
  (field.options ?? []).map((option) => ({
    value: option.value,
    label: option.label ?? option.value,
  }))

/** The answers one click gives to a standalone field, or `undefined` when it is no such question. */
const standaloneChoices = (
  field: EmailQuestionField
): readonly EmailQuestionChoice[] | undefined => {
  if (field.inputType === 'scale') {
    const { min, max } = scaleBoundsOf(scaleOf(field) ?? {})
    return numbered(min, max)
  }
  if (field.inputType === 'rating') return numbered(1, 5)
  if (
    (field.inputType === 'radio' || field.inputType === 'select') &&
    field.optionsFrom === undefined
  ) {
    return field.options === undefined ? undefined : writtenChoices(field)
  }
  return undefined
}

/** The answers one click gives to a table field, or `undefined` when it is no such question. */
const columnChoices = (
  field: EmailQuestionField,
  column: EmailQuestionColumn | undefined
): readonly EmailQuestionChoice[] | undefined => {
  const scale = scaleOf(field)
  if (scale !== undefined) return numbered(scaleBoundsOf(scale).min, scaleBoundsOf(scale).max)
  if (column?.type === 'rating') return numbered(1, column.max ?? 5)
  if (column?.type === 'single-select' && field.optionsFrom === undefined) {
    return field.options !== undefined
      ? writtenChoices(field)
      : (column.options ?? []).map(columnChoice)
  }
  return undefined
}

/** Whether a field's answers are numbers (a scale or a rating), not a list of options. */
const isNumbered = (field: EmailQuestionField, columns: readonly EmailQuestionColumn[]): boolean =>
  scaleOf(field) !== undefined ||
  field.inputType === 'rating' ||
  columns.some((column) => column.name === submitNameOf(field) && column.type === 'rating')

/**
 * The first question of a form as an email draws it, or the reason it cannot
 * be one: no question, a question one click does not answer, or more than
 * {@link MAX_EMAIL_QUESTION_CHOICES} answers.
 */
export const emailQuestionOf = (
  form: EmailQuestionForm,
  columns: readonly EmailQuestionColumn[]
): EmailQuestion | { readonly refusal: string } => {
  const field = firstQuestionOf(form)
  const name = field === undefined ? undefined : submitNameOf(field)
  if (field === undefined || name === undefined) {
    return { refusal: 'it asks no question first' }
  }
  const choices =
    field.kind === 'table-field'
      ? columnChoices(
          field,
          columns.find((column) => column.name === name)
        )
      : standaloneChoices(field)
  if (choices === undefined || choices.length === 0) {
    return {
      refusal: `its first question, "${name}", is not one a single click answers (a radio or a select with written options, a rating, a scale, or a single-select column)`,
    }
  }
  // A scale and a rating are numbered; only a list of options is held to ten.
  if (!isNumbered(field, columns) && choices.length > MAX_EMAIL_QUESTION_CHOICES) {
    return {
      refusal: `its first question, "${name}", offers ${String(choices.length)} answers; an email draws at most ${String(MAX_EMAIL_QUESTION_CHOICES)}`,
    }
  }
  return { field: name, label: field.label ?? name, choices }
}

/** An answer a link from an email gave the first question, as the form opens with it. */
export interface FirstAnswer {
  readonly field: string
  readonly value: string
  readonly label: string
}

/**
 * The answer `?first-answer=` gives a form that opted in with
 * `emailQuestion.enabled`, when the first question offers it; `undefined` for
 * anything else (no value, a form not opted in, a value not offered), which the
 * form then ignores without a word.
 */
export const firstAnswerOf = (
  form: EmailQuestionForm & { readonly emailQuestion?: { readonly enabled?: boolean } },
  columns: readonly EmailQuestionColumn[],
  raw: string | undefined
): FirstAnswer | undefined => {
  if (raw === undefined || form.emailQuestion?.enabled !== true) return undefined
  const question = emailQuestionOf(form, columns)
  if ('refusal' in question) return undefined
  const choice = question.choices.find((candidate) => candidate.value === raw)
  return choice === undefined
    ? undefined
    : { field: question.field, value: choice.value, label: choice.label }
}
