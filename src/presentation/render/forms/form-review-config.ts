/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { computePartButtonClasses } from '@/presentation/design/button-variant-classes'
import { resolveText } from './form-field-resolver'
import type { ResolvedFormField } from './form-resolved-field'
import type { Form } from '@/domain/models/app/forms'
import type { AnswerListingQuestion } from '@/domain/models/app/forms/form-answer-copy-service'
import type { Languages } from '@/domain/models/app/languages'

/**
 * What a multi-step form's review page (`review.enabled`) is drawn from, in the
 * page language, for the form's runtime: its words, the form's submit label,
 * and each step's questions by label with their choices' labels, so an answer
 * is listed as the respondent read it. The runtime writes every value as text,
 * never as markup. A hidden field is not listed.
 */
export interface FormReviewConfig {
  readonly title: string
  readonly description?: string
  readonly review: string
  readonly change: string
  readonly back: string
  readonly notAnswered: string
  /** A drawn signature, and a typed one (`{name}` filled in). */
  readonly signed: string
  readonly signedAs: string
  /** Why a step could not be reopened: the connection, time up, the form gone. */
  readonly unavailable: string
  readonly timeUp: string
  readonly gone: string
  readonly submit: string
  readonly steps: readonly {
    readonly id: string
    readonly questions: readonly AnswerListingQuestion[]
  }[]
  readonly classes: {
    readonly region: string
    readonly heading: string
    readonly list: string
    readonly row: string
    readonly term: string
    readonly answer: string
    readonly change: string
  }
}

/**
 * The review page's classes: a list of rows, each a question, its answer and its Change button.
 *
 * @cssPart form:review
 */
const REVIEW_CLASSES: FormReviewConfig['classes'] = {
  region: 'form-review flex flex-col gap-4',
  heading: 'text-lg font-semibold outline-none',
  list: 'flex flex-col divide-y divide-border',
  row: 'flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-3',
  term: 'text-sm font-medium',
  answer: 'min-w-0 basis-full text-sm break-words text-muted-foreground',
  change: computePartButtonClasses({ variant: 'outline' }),
}

/** Value → label, for a list of choices. */
const labelsByValue = (
  choices: ReadonlyArray<{ readonly value: string; readonly label: string }>
): Readonly<Record<string, string>> =>
  Object.fromEntries(choices.map((choice) => [choice.value, choice.label]))

/** A repeating group's row questions as the review lists them, by column, label and choices. */
const groupOf = (field: ResolvedFormField): Pick<AnswerListingQuestion, 'group'> =>
  field.repeat === undefined
    ? {}
    : {
        group: field.repeat.fields.map((row) => ({
          name: row.name,
          label: row.label,
          ...(row.options === undefined ? {} : { choices: labelsByValue(row.options) }),
        })),
      }

/** How a duration's or a date range's answer reads, in the page language. */
const dateTimeReadingOf = (
  field: ResolvedFormField
): Pick<AnswerListingQuestion, 'duration' | 'range' | 'place'> => {
  const parts = field.dateParts
  // An address or a location reads its own boxes, on one line.
  if (parts === undefined) return field.place === undefined ? {} : { place: field.place.kind }
  return parts.kind === 'duration' ? { duration: parts.value } : { range: parts.value }
}

/**
 * One question as the review lists it, or none for a hidden, unanswerable or
 * unknown field: its label, its choices' labels (a matrix's columns), a
 * matrix's rows' labels, and whether its answer is a file or a signature. The
 * mailed copy of the answers lists the same questions ({@link listedQuestionsOf}).
 */
/** A question the review lists no row for: hidden, a section, or a password. */
const isUnlisted = (field: ResolvedFormField): boolean =>
  field.hidden || field.inputElement === 'section' || field.htmlInputType === 'password'

const questionOf = (field: ResolvedFormField | undefined): readonly AnswerListingQuestion[] => {
  // A password is listed by no row: no word of the review says whether one was typed.
  if (field === undefined || isUnlisted(field)) return []
  const choices = field.matrix?.columns ?? field.options
  return [
    {
      name: field.name,
      label: field.label,
      ...(choices === undefined ? {} : { choices: labelsByValue(choices) }),
      ...(field.matrix === undefined ? {} : { rows: labelsByValue(field.matrix.rows) }),
      ...(field.inputElement === 'file' ? { file: true } : {}),
      ...(field.inputElement === 'signature' ? { signature: true } : {}),
      ...(field.inputElement === 'rich-text' ? { richText: true } : {}),
      ...dateTimeReadingOf(field),
      ...groupOf(field),
    },
  ]
}

/**
 * Every question the review page lists, in its order: a multi-step form's
 * steps one after another, any other form's fields as written. The one
 * source the mailed copy of the answers lists from, whatever the form's layout.
 */
export const listedQuestionsOf = (
  form: Readonly<Pick<Form, 'fields' | 'steps'>>,
  fields: ReadonlyArray<ResolvedFormField>
): readonly AnswerListingQuestion[] => {
  const byName = new Map(fields.map((field) => [field.name, field]))
  const order =
    form.steps?.flatMap((step) => step.fields) ??
    form.fields.flatMap((field) => {
      const name = field.kind === 'table-field' ? field.column : (field as { name?: unknown }).name
      return typeof name === 'string' ? [name] : []
    })
  return order.flatMap((name) => questionOf(byName.get(name)))
}

/** The review page's config, or `undefined` for a form that does not end on one. */
export const formReviewConfig = (
  form: Readonly<Form>,
  fields: ReadonlyArray<ResolvedFormField>,
  words: {
    readonly lang: string
    readonly activeLang: string | undefined
    readonly languages: Languages | undefined
    readonly submitLabel: string
  }
): FormReviewConfig | undefined => {
  const { review } = form
  if (review?.enabled !== true || form.layout !== 'multi-step') return undefined
  const { lang, activeLang, languages } = words
  const word = (key: string): string => resolveInterpreterString(key, lang, languages)
  const byName = new Map(fields.map((field) => [field.name, field]))
  const description =
    review.description === undefined
      ? undefined
      : resolveText(review.description, languages, '', activeLang)
  return {
    title: resolveText(review.title, languages, word('form.reviewAnswers'), activeLang),
    ...(description === undefined || description === '' ? {} : { description }),
    review: word('form.reviewAnswersButton'),
    change: word('form.change'),
    back: word('form.backToReview'),
    notAnswered: word('form.notAnswered'),
    signed: word('form.signed'),
    signedAs: word('form.signedAs'),
    unavailable: word('form.stepUnavailable'),
    timeUp: word('forms.timeUp'),
    gone: word('form.formGone'),
    submit: words.submitLabel,
    steps: (form.steps ?? []).map((step) => ({
      id: step.id,
      questions: step.fields.flatMap((name) => questionOf(byName.get(name))),
    })),
    classes: REVIEW_CLASSES,
  }
}
