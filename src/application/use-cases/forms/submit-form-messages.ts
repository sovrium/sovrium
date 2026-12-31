/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The words a refused submission is answered with, in the language the form
 * was served in.
 *
 * A submission names its language with `?lang=` (the page writes it into the
 * form's `action`); without one, the app's default language is read, and an
 * app that declares no languages reads English. A field is named by its label
 * resolved for that language, never by its column, and the sentence around it
 * is the engine's own catalog entry, which an author may override under
 * `sovrium.<key>`.
 */

import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import {
  recallAnswerText,
  recalledNames,
  recallPlainText,
} from '@/domain/models/app/forms/form-answer-recall-service'
import { findUnfilledMask } from '@/domain/models/app/forms/form-mask-service'
import { requestedRecordLanguage } from '@/domain/models/app/languages/localized-value-service'
import {
  resolveInterpreterString,
  resolveTranslationPattern,
} from '@/domain/models/app/languages/translation-resolver'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

/** Who reads a refusal: the app's languages and the one the submission was made in. */
export interface SubmissionReader {
  readonly app: Readonly<App>
  /** The submission's `?lang=`, as posted. */
  readonly lang: string | undefined
  /**
   * The starting values the server itself offered this respondent (her
   * prefetched record, the submission an edit link opens), against which an
   * answer kept untouched is accepted; none when absent.
   */
  readonly starting?: Readonly<Record<string, unknown>>
}

/** The declared language a submission is answered in, or `undefined` for an app with none. */
const readerLanguage = (reader: SubmissionReader): string | undefined =>
  requestedRecordLanguage(reader.app.languages, reader.lang, undefined)

/** A `$t:` text resolved for the reader; a plain text is returned as written. */
export const translatedForReader = (reader: SubmissionReader, text: string): string =>
  resolveTranslationPattern(text, readerLanguage(reader) ?? '', reader.app.languages)

/**
 * The label of the form field that writes `column` — the column itself, or
 * the field whose mapping targets it — resolved for the reader. The column
 * name only when the field has no label.
 */
export const fieldLabelForReader = (
  reader: SubmissionReader,
  form: Readonly<Form>,
  column: string
): string => {
  const mapping = form.submitTo?.mapping ?? {}
  const field = form.fields.find(
    (candidate) =>
      candidate.kind === 'table-field' &&
      (candidate.column === column || mapping[candidate.column] === column)
  )
  const label = field?.kind === 'table-field' ? field.label : undefined
  return label === undefined || label === '' ? column : translatedForReader(reader, label)
}

/**
 * The label of the field whose answer is posted under `name` (a column, a
 * question or a calculation), resolved for the reader; the name itself when
 * the field has no label.
 */
export const answerLabelForReader = (
  reader: SubmissionReader,
  form: Readonly<Form>,
  name: string
): string => {
  const field = (form.fields as ReadonlyArray<RecallableField>).find(
    (candidate) => (candidate.kind === 'table-field' ? candidate.column : candidate.name) === name
  )
  const label = field?.label
  return label === undefined || label === '' ? name : translatedForReader(reader, label)
}

/** The engine sentence `key` for the reader, its `{label}` filled with `label`. */
export const engineMessageForReader = (
  reader: SubmissionReader,
  key: string,
  label: string
): string =>
  resolveInterpreterString(key, readerLanguage(reader), reader.app.languages)
    .split('{label}')
    .join(label)

/**
 * The engine sentence `key` for the reader, every placeholder it names filled
 * in one pass from `values`, so a label holding `{max}` is never filled again.
 */
export const engineSentenceForReader = (
  reader: SubmissionReader,
  key: string,
  values: Readonly<Record<string, string | number>>
): string =>
  fillPlaceholders(
    resolveInterpreterString(key, readerLanguage(reader), reader.app.languages),
    values
  )

/** The engine sentence `key` naming the field that writes `column` by its label, for the reader. */
export const columnSentenceForReader = (
  reader: SubmissionReader,
  form: Readonly<Form>,
  sentence: {
    readonly key: string
    readonly column: string
    readonly values?: Readonly<Record<string, string | number>>
  }
): string =>
  engineSentenceForReader(reader, sentence.key, {
    ...sentence.values,
    label: fieldLabelForReader(reader, form, sentence.column),
  })

/** A form field as a recall reads it: the name its answer is posted under, and its choices. */
interface RecallableField {
  readonly kind: string
  readonly column?: string
  readonly name?: string
  readonly label?: string
  readonly inputType?: string
  readonly options?: ReadonlyArray<{ readonly value: string; readonly label?: string }>
}

/** The name a field's answer is posted under: its column, else its own name. */
const answerNameOf = (field: RecallableField): string | undefined =>
  field.kind === 'table-field' ? field.column : field.name

/**
 * `text` with each `{{name}}` replaced by the answer posted under that name in
 * `answers`, as plain text (a choice by its option's label). Only names the
 * text itself quotes are read, and only as own keys of the answers.
 */
const recalledForReader = (
  reader: SubmissionReader,
  form: Readonly<Form>,
  text: string,
  answers: Readonly<Record<string, unknown>>
): string => {
  const fields = form.fields as ReadonlyArray<RecallableField>
  const printed = recalledNames(text).map((name) => {
    const field = fields.find((candidate) => answerNameOf(candidate) === name)
    const optionLabels = Object.fromEntries(
      (field?.options ?? []).map((option) => [
        option.value,
        translatedForReader(reader, option.label ?? option.value),
      ])
    )
    const value = Object.hasOwn(answers, name) ? answers[name] : undefined
    return [name, recallAnswerText(value, optionLabels)] as const
  })
  return recallPlainText(text, Object.fromEntries(printed))
}

/** The form field whose answer is posted under `identifier`. */
const fieldAnsweredAs = (form: Readonly<Form>, identifier: string): RecallableField | undefined =>
  (form.fields as ReadonlyArray<RecallableField>).find(
    (candidate) => answerNameOf(candidate) === identifier
  )

/**
 * How to answer a ranking left as it is, for the reader: it is not empty, so
 * saying it is required would not help. `undefined` for any other field.
 */
const rankingUnsetForReader = (
  reader: SubmissionReader,
  field: RecallableField | undefined
): string | undefined =>
  field?.inputType === 'ranking'
    ? engineMessageForReader(reader, 'form.rankingUnset', '')
    : undefined

/**
 * The reason a required field left empty is refused with: the engine sentence
 * naming the field by its label, resolved for the reader, each answer it
 * recalls put in place as plain text from the same submission. The field's
 * submit name only when it has no label. A ranking left as it is says how to
 * answer it instead.
 */
export const requiredMessageForReader = (
  reader: SubmissionReader,
  form: Readonly<Form>,
  identifier: string,
  answers: Readonly<Record<string, unknown>>
): string => {
  const field = fieldAnsweredAs(form, identifier)
  const ranking = rankingUnsetForReader(reader, field)
  if (ranking !== undefined) return ranking
  const label = field?.label
  const named =
    label === undefined || label === ''
      ? identifier
      : recalledForReader(reader, form, translatedForReader(reader, label), answers)
  return engineMessageForReader(reader, 'form.requiredNamed', named)
}

/**
 * The first masked answer of `form` that does not fill its mask, with the
 * reason it is refused with: `form.maskRefused` naming the field by its label
 * and the format, never the answer posted. Nothing when every mask is filled.
 */
export const unfilledMaskRefusal = (
  reader: SubmissionReader,
  form: Readonly<Form>,
  values: Readonly<Record<string, unknown>>
): { readonly name: string; readonly message: string } | undefined => {
  const unmasked = findUnfilledMask(form.fields, values)
  if (unmasked === undefined) return undefined
  const label = answerLabelForReader(reader, form, unmasked.name).slice(0, 100)
  const message = engineMessageForReader(reader, 'form.maskRefused', label)
  return { name: unmasked.name, message: message.split('{mask}').join(unmasked.mask) }
}

/**
 * The reason written under a required field left empty, which the label above
 * already names (`form.required`). A ranking left as it is says how to answer
 * it instead, the same sentence the browser draws under its list.
 */
export const fieldRequiredMessageForReader = (
  reader: SubmissionReader,
  form: Readonly<Form>,
  identifier: string
): string =>
  rankingUnsetForReader(reader, fieldAnsweredAs(form, identifier)) ??
  engineMessageForReader(reader, 'form.required', fieldLabelForReader(reader, form, identifier))

/** What a submission's refusals are worded from: the app, and the language it was made in. */
interface SentenceConfig {
  readonly app: Readonly<App>
  readonly query?: Readonly<Record<string, string>> | undefined
}

/** A refusal naming a column's field by its label, in the language the submission was made in. */
export const refusalSentence =
  (config: SentenceConfig, form: Readonly<Form>) => (key: string, column: string) =>
    columnSentenceForReader({ app: config.app, lang: config.query?.['lang'] }, form, {
      key,
      column,
    })

/** The refusal of a link to a record that does not exist, naming its field by its label. */
export const missingRowSentence = (config: SentenceConfig, form: Readonly<Form>) => {
  const sentence = refusalSentence(config, form)
  return (column: string) => sentence('form.recordMissingNamed', column)
}
