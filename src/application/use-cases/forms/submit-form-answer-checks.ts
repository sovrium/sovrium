/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The checks a submission's answers meet after its required fields: a mask
 * each masked answer fills, the calculations recomputed from the other
 * answers, and an answer its question could have produced.
 */

import { Effect } from 'effect'
import { sanitizeFormRichText } from '@/domain/kernel/sanitize/html-sanitization'
import { recomputeSubmittedCalculations } from '@/domain/models/app/forms/form-calculation-service'
import {
  colourQuestionsOf,
  colourRefusalsOf,
  withNormalisedColours,
} from '@/domain/models/app/forms/form-colour-answer-service'
import {
  dateTimeQuestionsOf,
  dateTimeRefusalsOf,
} from '@/domain/models/app/forms/form-date-time-answer-service'
import { formTimeQuestions } from '@/domain/models/app/forms/form-field-helpers'
import {
  overlongPasswordsOf,
  PASSWORD_MAX_LENGTH,
} from '@/domain/models/app/forms/form-password-answer-service'
import {
  findQuestionAnswerRefusal,
  questionShapesOf,
} from '@/domain/models/app/forms/form-question-answers-service'
import {
  overlongRichTextAnswerOf,
  richTextQuestionsOf,
  withNormalisedRichTextAnswers,
} from '@/domain/models/app/forms/form-rich-text-answer-service'
import { cleanRichTextValues } from '@/domain/models/app/tables/record-write-values-validation'
import { applyMapping, filterDeclaredFields } from './submit-form-field-shaping'
import { FormFieldFormatError } from './submit-form-format-validation'
import {
  answerLabelForReader,
  engineMessageForReader,
  engineSentenceForReader,
  unfilledMaskRefusal,
  type SubmissionReader,
} from './submit-form-messages'
import { findTypedAnswerRefusal } from './submit-form-typed-answers'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

/** The form's shaped questions, a bound ranking ordering its column's options. */
export const questionsOf = (app: Readonly<App>, form: Readonly<Form>) =>
  questionShapesOf(
    form.fields,
    app.tables?.find((table) => table.name === form.submitTo.table)?.fields ?? []
  )

/**
 * A masked answer is stored as shown: one that does not fill its mask is
 * refused, naming the field by its label and the format, never the answer
 * posted.
 */
const refuseUnfilledMasksNow = (
  reader: SubmissionReader,
  form: Readonly<Form>,
  values: Readonly<Record<string, unknown>>
): Effect.Effect<void, FormFieldFormatError, never> => {
  const refused = unfilledMaskRefusal(reader, form, values)
  return refused === undefined
    ? Effect.void
    : Effect.fail(new FormFieldFormatError({ fieldName: refused.name, message: refused.message }))
}

/**
 * Calculations are recomputed from the inputs in dependency order: an omitted
 * value is filled, a disagreeing one refused against its field, named by its
 * label. Answers the values to store.
 */
const recomputeCalculationsNow = (
  reader: SubmissionReader,
  form: Readonly<Form>,
  values: Readonly<Record<string, unknown>>
): Effect.Effect<Readonly<Record<string, number>>, FormFieldFormatError, never> => {
  const calculated = recomputeSubmittedCalculations(
    form.fields,
    values,
    formTimeQuestions(form, reader.app.tables)
  )
  if (!('mismatch' in calculated)) return Effect.succeed(calculated.values)
  const label = answerLabelForReader(reader, form, calculated.mismatch)
  return Effect.fail(
    new FormFieldFormatError({
      fieldName: calculated.mismatch,
      message: engineMessageForReader(reader, 'form.calculationDisagrees', label),
    })
  )
}

/**
 * An answer its question could never have produced, refused against that
 * question, named by its label in the served language when the refusal has a
 * catalogue sentence.
 */
const refuseMalformedAnswersNow = (
  reader: SubmissionReader,
  form: Readonly<Form>,
  values: Readonly<Record<string, unknown>>
): Effect.Effect<void, FormFieldFormatError, never> => {
  // A standalone question answered against its own type (a number, an email, a date) first.
  const typed = findTypedAnswerRefusal(form.fields, values)
  const refused =
    typed === undefined
      ? findQuestionAnswerRefusal(questionsOf(reader.app, form), values)
      : { name: typed.name, sentence: { key: typed.key, values: {} } }
  if (refused === undefined) return Effect.void
  const { sentence, name } = refused
  const message = engineSentenceForReader(reader, sentence.key, {
    ...sentence.values,
    label: answerLabelForReader(reader, form, name),
  })
  return Effect.fail(new FormFieldFormatError({ fieldName: name, message }))
}

/**
 * Every time, duration and date-range answer its question could not have
 * produced, refused together in the form's order, each named by its label in
 * the served language. Only the fields of `form` are read, so a caller may
 * narrow it to a step's.
 */
export const dateTimeRefusalsFor = (
  reader: SubmissionReader,
  form: Readonly<Form>,
  values: Readonly<Record<string, unknown>>
): ReadonlyArray<{ readonly name: string; readonly message: string }> => {
  const columns = reader.app.tables?.find((table) => table.name === form.submitTo.table)?.fields
  const questions = dateTimeQuestionsOf(form.fields, columns)
  return dateTimeRefusalsOf(questions, values, reader.starting).map(({ name, key }) => ({
    name,
    message: engineSentenceForReader(reader, key, {
      label: answerLabelForReader(reader, form, name),
    }),
  }))
}

/** {@link dateTimeRefusalsFor} as a refusal of the submission, in its span. */
export const refuseDateTimeAnswers = (
  reader: SubmissionReader,
  form: Readonly<Form>,
  values: Readonly<Record<string, unknown>>
): Effect.Effect<void, FormFieldFormatError, never> =>
  Effect.suspend(() => {
    const [first, ...others] = dateTimeRefusalsFor(reader, form, values)
    return first === undefined
      ? Effect.void
      : Effect.fail(
          new FormFieldFormatError({
            fieldName: first.name,
            message: first.message,
            ...(others.length === 0 ? {} : { alsoRefused: others }),
          })
        )
  }).pipe(Effect.withSpan('forms.refuse-date-time-answers'))

/** The colour questions of `form`: standalone ones, and those bound to a `color` column. */
const colourQuestionsFor = (app: Readonly<App>, form: Readonly<Form>) =>
  colourQuestionsOf(
    form.fields,
    app.tables?.find((table) => table.name === form.submitTo.table)?.fields ?? []
  )

/**
 * Every colour answer that is not `#rrggbb`, refused together in the form's
 * order, each named by its label in the served language (`form.colourInvalid`).
 */
const refuseColourAnswers = (
  reader: SubmissionReader,
  form: Readonly<Form>,
  values: Readonly<Record<string, unknown>>
): Effect.Effect<void, FormFieldFormatError, never> =>
  Effect.suspend(() => {
    const [first, ...others] = colourRefusalsOf(colourQuestionsFor(reader.app, form), values).map(
      (name) => ({
        name,
        message: engineSentenceForReader(reader, 'form.colourInvalid', {
          label: answerLabelForReader(reader, form, name),
        }),
      })
    )
    return first === undefined
      ? Effect.void
      : Effect.fail(
          new FormFieldFormatError({
            fieldName: first.name,
            message: first.message,
            ...(others.length === 0 ? {} : { alsoRefused: others }),
          })
        )
  })

/** A password answer longer than 128 characters, refused before any hash (`form.tooLongNamed`). */
const refuseOverlongPasswords = (
  reader: SubmissionReader,
  form: Readonly<Form>,
  values: Readonly<Record<string, unknown>>
): Effect.Effect<void, FormFieldFormatError, never> =>
  Effect.suspend(() => {
    const name = overlongPasswordsOf(form, values)[0]
    if (name === undefined) return Effect.void
    const message = engineSentenceForReader(reader, 'form.tooLongNamed', {
      label: answerLabelForReader(reader, form, name),
      max: String(PASSWORD_MAX_LENGTH),
    })
    return Effect.fail(new FormFieldFormatError({ fieldName: name, message }))
  })

/** The rich-text questions of `form`: table fields over a `rich-text` column, and standalone ones. */
const richTextQuestionsFor = (app: Readonly<App>, form: Readonly<Form>) =>
  richTextQuestionsOf(
    form.fields,
    app.tables?.find((table) => table.name === form.submitTo.table)?.fields ?? []
  )

/**
 * The answers with each rich-text answer read as the server stores it, whether
 * or not the page's editor ran: plain text as escaped paragraphs, HTML
 * cleaned, and an answer holding no text as no answer (`null`).
 */
export const withRichTextAnswersRead = (
  app: Readonly<App>,
  form: Readonly<Form>,
  values: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> =>
  withNormalisedRichTextAnswers(richTextQuestionsFor(app, form), values)

/**
 * A rich-text answer longer, as cleaned, than its column's `maxLength` (or the
 * form's ceiling), refused naming the question and the bound (`form.tooLongNamed`).
 */
const refuseOverlongRichText = (
  reader: SubmissionReader,
  form: Readonly<Form>,
  values: Readonly<Record<string, unknown>>
): Effect.Effect<void, FormFieldFormatError, never> =>
  Effect.suspend(() => {
    const overlong = overlongRichTextAnswerOf(richTextQuestionsFor(reader.app, form), values)
    if (overlong === undefined) return Effect.void
    const message = engineSentenceForReader(reader, 'form.tooLongNamed', {
      label: answerLabelForReader(reader, form, overlong.name),
      max: String(overlong.maxLength),
    })
    return Effect.fail(new FormFieldFormatError({ fieldName: overlong.name, message }))
  })

/** The answers with each colour stored as `#rrggbb` in lower case. */
export const withStoredColours = (
  app: Readonly<App>,
  form: Readonly<Form>,
  values: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> => withNormalisedColours(colourQuestionsFor(app, form), values)

/** {@link refuseUnfilledMasksNow}, in its span. */
export const refuseUnfilledMasks = (
  reader: SubmissionReader,
  form: Readonly<Form>,
  values: Readonly<Record<string, unknown>>
) =>
  refuseUnfilledMasksNow(reader, form, values).pipe(Effect.withSpan('forms.refuse-unfilled-masks'))

/**
 * The answers' shapes, in order: every time, duration and date range its
 * control could not have sent, then a colour that is not `#rrggbb`, then a
 * mask left unfilled, then a shaped answer its question could not have
 * produced.
 */
export const refuseAnswerShapes = (
  reader: SubmissionReader,
  form: Readonly<Form>,
  values: Readonly<Record<string, unknown>>
) =>
  refuseDateTimeAnswers(reader, form, values).pipe(
    Effect.andThen(refuseColourAnswers(reader, form, values)),
    Effect.andThen(refuseOverlongPasswords(reader, form, values)),
    Effect.andThen(refuseOverlongRichText(reader, form, values)),
    Effect.andThen(refuseUnfilledMasks(reader, form, values)),
    Effect.andThen(refuseMalformedAnswers(reader, form, values)),
    Effect.withSpan('forms.refuse-answer-shapes')
  )

/** {@link recomputeCalculationsNow}, in its span. */
export const recomputeCalculations = (
  reader: SubmissionReader,
  form: Readonly<Form>,
  values: Readonly<Record<string, unknown>>
) =>
  recomputeCalculationsNow(reader, form, values).pipe(
    Effect.withSpan('forms.recompute-calculations')
  )

/** {@link refuseMalformedAnswersNow}, in its span. */
export const refuseMalformedAnswers = (
  reader: SubmissionReader,
  form: Readonly<Form>,
  values: Readonly<Record<string, unknown>>
) =>
  refuseMalformedAnswersNow(reader, form, values).pipe(
    Effect.withSpan('forms.refuse-malformed-answers')
  )

/**
 * The answers as they are stored: each colour written `#rrggbb` in lower case,
 * every declared answer under the column it writes, the calculations, and a
 * rich-text answer cleaned, for the ledger, the record and every automation alike.
 */
export const storedAnswers = (
  app: Readonly<App>,
  form: Readonly<Form>,
  values: Readonly<Record<string, unknown>>,
  calculated: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> =>
  cleanRichTextValues(
    app.tables?.find((t) => t.name === form.submitTo.table)?.fields ?? [],
    {
      ...applyMapping(
        filterDeclaredFields(withStoredColours(app, form, values), form),
        form.submitTo.mapping
      ),
      ...calculated,
    },
    // The form profile: an answer whoever opens the form sent keeps no image.
    sanitizeFormRichText
  )
