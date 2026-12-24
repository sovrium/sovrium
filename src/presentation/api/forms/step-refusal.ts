/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Why a multi-step form's step is refused when the respondent moves on: a
 * required answer of the step left empty, or an answer that does not fill its
 * mask. Only the step's own fields count, and only those the respondent
 * answers now (visible and open).
 */

import { Effect } from 'effect'
import {
  dateTimeRefusalsFor,
  withRichTextAnswersRead,
} from '@/application/use-cases/forms/submit-form-answer-checks'
import { withoutUnrenderedHiddenValues } from '@/application/use-cases/forms/submit-form-hidden-defaults'
import { foldedAnswers } from '@/application/use-cases/forms/submit-form-kept-pins'
import {
  requiredMessageForReader,
  unfilledMaskRefusal,
} from '@/application/use-cases/forms/submit-form-messages'
import { startingValuesFor } from '@/application/use-cases/forms/submit-form-prefetch-pins'
import { checkRepeatRows } from '@/application/use-cases/forms/submit-form-repeat-rows'
import {
  buildConditionValueMap,
  formTimeQuestions,
  fieldSubmitIdentifier,
  isAbsentValue,
  isFieldOpen,
  isFieldRequired,
  isFieldVisible,
} from '@/domain/models/app/forms/form-field-helpers'
import { readRequestQuery } from '@/presentation/api/runtime/request-query'
import { resolveFormOptionVisitor, type FormRequestSession } from './access-gate'
import type { App } from '@/domain/models/app'
import type { Form, FormField } from '@/domain/models/app/forms'
import type { Context } from 'hono'

/**
 * Validate required + visible fields belonging to the supplied step.
 * Returns the first offending field's identifier, or undefined when all
 * fields pass. Mirrors `checkFormRequiredFields` in `submit-form.ts` but
 * scoped to a single step's `step.fields[]` registry.
 */
function findFirstStepValidationError(
  app: App,
  form: Readonly<Form>,
  stepFields: ReadonlyArray<string>,
  body: Readonly<Record<string, unknown>>
): string | undefined {
  const values = buildConditionValueMap(form, body, formTimeQuestions(form, app.tables))
  const declared = new Map(
    form.fields
      .map((f) => [fieldSubmitIdentifier(f), f] as const)
      .filter(([id]) => id !== undefined) as ReadonlyArray<readonly [string, FormField]>
  )
  return stepFields.reduce<string | undefined>((acc, fieldName) => {
    if (acc !== undefined) return acc
    const field = declared.get(fieldName)
    if (field === undefined) return undefined
    if (!isFieldVisible(field, values) || !isFieldOpen(field, values)) return undefined
    if (!isFieldRequired(field, values)) return undefined
    if (!(fieldName in body) || isAbsentValue(body[fieldName])) return fieldName
    return undefined
  }, undefined)
}

/**
 * The first answer of the step that does not fill its mask, refused as the
 * final submit refuses it (`form.maskRefused`, in the step's language), so a
 * client without the runtime, or a forged request, is held on the step too.
 * Only the step's fields the respondent answers now (visible and open) count.
 */
function findStepMaskRefusal(
  reader: { readonly app: App; readonly lang: string | undefined },
  form: Readonly<Form>,
  stepFields: ReadonlyArray<string>,
  body: Readonly<Record<string, unknown>>
): { readonly name: string; readonly message: string } | undefined {
  const values = buildConditionValueMap(form, body, formTimeQuestions(form, reader.app.tables))
  const answered = form.fields.filter((field) => {
    const id = fieldSubmitIdentifier(field)
    return (
      id !== undefined &&
      stepFields.includes(id) &&
      isFieldVisible(field, values) &&
      isFieldOpen(field, values)
    )
  })
  return (
    unfilledMaskRefusal(reader, { ...form, fields: answered }, body) ??
    // A time, a duration or a range of dates of the step its control could not have sent.
    dateTimeRefusalsFor(reader, { ...form, fields: answered }, body)[0]
  )
}

/**
 * Why the step's answers are refused, if they are: its first required answer
 * left empty (the whole form's sentence, naming the field by its label in the
 * reader's language), else its first answer that does not fill its mask, else
 * its first time, duration or date range its control could not have sent.
 */
export function findStepRefusal(
  reader: {
    readonly app: App
    readonly lang: string | undefined
    /** The starting values the submission vouches for (`stepAnswersOf`). */
    readonly starting?: Readonly<Record<string, unknown>>
  },
  form: Readonly<Form>,
  stepFields: ReadonlyArray<string>,
  posted: Readonly<Record<string, unknown>>
): { readonly name: string; readonly message: string } | undefined {
  // A shaped question's boxes (a duration's, a range's) read as one answer, as the submission reads them.
  // A rich-text answer is read as the submission reads it: one holding no text is unanswered.
  const read = withRichTextAnswersRead(reader.app, form, posted)
  const body = foldedAnswers(reader.app, form, read, reader.starting)
  const offending = findFirstStepValidationError(reader.app, form, stepFields, body)
  return offending === undefined
    ? findStepMaskRefusal(reader, form, stepFields, body)
    : { name: offending, message: requiredMessageForReader(reader, form, offending, body) }
}

/**
 * A step's answers as the final submission reads them: a hidden value the
 * server could not have drawn for her dropped (its default then applies), and
 * the starting values a duration the app supplied is kept against, read again
 * with her rights. A step therefore refuses nothing the submission accepts,
 * and accepts nothing it refuses; the draft keeps what was posted, which the
 * submission judges again.
 */
export const stepAnswersOf = (input: {
  readonly app: App
  readonly form: Readonly<Form>
  readonly merged: Readonly<Record<string, unknown>>
  readonly query: Readonly<Record<string, string>>
  readonly session: FormRequestSession | undefined
}) =>
  Effect.gen(function* () {
    const { app, form, query, session } = input
    const visitor = yield* resolveFormOptionVisitor(session)
    const who = { visitor, submitterUserId: session?.userId }
    const body = yield* withoutUnrenderedHiddenValues({
      app,
      form: form as Form,
      body: input.merged,
      ...who,
    })
    const starting = yield* startingValuesFor({ app, form, body, query, ...who })
    return { body, starting }
  }).pipe(Effect.withSpan('forms.step-answers-of', { attributes: { form: input.form.name } }))

/**
 * Why a step's answers are refused, if they are: a repeating group on the
 * step (its count, then every row, as on submission), else the step's own
 * required and masked answers, read as the submission reads them
 * (`stepAnswersOf`).
 */
export const stepRefusalOf = (
  c: Context,
  request: { readonly app: App; readonly session: FormRequestSession | undefined },
  shown: Readonly<Form>,
  step: {
    readonly fields: ReadonlyArray<string>
    readonly merged: Readonly<Record<string, unknown>>
  }
) =>
  Effect.gen(function* () {
    const { app, session } = request
    const { body, starting } = yield* stepAnswersOf({
      ...{ app, form: shown, merged: step.merged, query: readRequestQuery(c), session },
    })
    const reader = { app, lang: c.req.query('lang'), starting }
    return yield* checkRepeatRows(reader, shown, body, { groups: new Set(step.fields) }).pipe(
      Effect.map(() => findStepRefusal(reader, shown, step.fields, body)),
      Effect.catch((refused) =>
        Effect.succeed({ name: refused.fieldName, message: refused.message })
      )
    )
  })
