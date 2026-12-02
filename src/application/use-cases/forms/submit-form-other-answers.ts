/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  readOtherAnswers,
  type OtherRefusal,
} from '@/domain/models/app/forms/form-other-choice-service'
import { FormFieldFormatError } from './submit-form-format-validation'
import {
  answerLabelForReader,
  engineSentenceForReader,
  translatedForReader,
  type SubmissionReader,
} from './submit-form-messages'
import type { Form } from '@/domain/models/app/forms'

/** The Other choice's own label in the served language: its `label`, else « Other ». */
const otherLabelOf = (reader: SubmissionReader, form: Readonly<Form>, name: string): string => {
  const field = form.fields.find(
    (candidate) => candidate.kind === 'standalone' && candidate.name === name
  )
  const label = field?.kind === 'standalone' ? field.other?.label : undefined
  return label === undefined
    ? engineSentenceForReader(reader, 'form.otherChoice', {})
    : translatedForReader(reader, label)
}

/** The sentence an Other answer is refused with, in the served language. */
const refusalMessage = (
  reader: SubmissionReader,
  form: Readonly<Form>,
  refusal: OtherRefusal
): string =>
  refusal.reason === 'empty'
    ? engineSentenceForReader(reader, 'form.otherEmpty', {
        label: otherLabelOf(reader, form, refusal.name),
      })
    : engineSentenceForReader(
        reader,
        refusal.reason === 'many' ? 'form.optionNotOfferedNamed' : 'form.tooLongNamed',
        { label: answerLabelForReader(reader, form, refusal.name), max: refusal.maxLength }
      )

/**
 * The answers with each Other choice read into its question's answer
 * (`readOtherAnswers`), or the refusal of an Other picked with its box empty
 * or longer than it takes, against that question.
 */
export const readOtherChoices = (
  reader: SubmissionReader,
  form: Readonly<Form>,
  body: Readonly<Record<string, unknown>>
): Effect.Effect<Readonly<Record<string, unknown>>, FormFieldFormatError> => {
  const reading = readOtherAnswers(form.fields, body)
  const answered: Effect.Effect<
    Readonly<Record<string, unknown>>,
    FormFieldFormatError
  > = reading.kind === 'read'
    ? Effect.succeed(reading.body)
    : Effect.fail(
        new FormFieldFormatError({
          fieldName: reading.refusal.name,
          message: refusalMessage(reader, form, reading.refusal),
        })
      )
  return answered.pipe(Effect.withSpan('forms.read-other-choices'))
}
