/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { FormOnSuccessSchema } from './on-success'
import { VisibleWhenConditionSchema } from './visible-when'

/**
 * One ending of a form: a condition over the accepted answers and the success
 * shown when it holds. The server evaluates the endings in order on the
 * answers it stored and the first that holds is shown; when none holds, the
 * form's own `onSuccess` is. Which fields a condition may name spans the
 * form's fields, so it is judged where the form's fields are read, not here.
 */
export const FormEndingSchema = Schema.Struct({
  /** The condition over the accepted answers that chooses this ending. */
  when: VisibleWhenConditionSchema,
  /** The success shown when this ending is chosen. */
  onSuccess: FormOnSuccessSchema,
}).annotate({
  identifier: 'FormEnding',
  title: 'Form Ending',
  description: 'One ending of a form: the condition that chooses it and the success it shows.',
})

/** @public */
export type FormEnding = Schema.Schema.Type<typeof FormEndingSchema>

/**
 * Several endings, chosen by the answers. The first whose condition holds is
 * shown; none holding, the form's `onSuccess` is.
 */
export const FormEndingsSchema = Schema.Array(FormEndingSchema)
  .annotate({
    description:
      "Endings chosen by the answers, tried in order once a submission is accepted: the first whose condition holds is shown, and when none holds the form's `onSuccess` is. The server chooses from the answers it stored, so nothing the browser sends can pick another. From 1 to 20 endings.",
  })
  .pipe(Schema.check(Schema.isMinLength(1), Schema.isMaxLength(20)))

/**
 * A copy of the answers mailed to the respondent when she asks for it, only
 * ever to her own account's confirmed address. The form draws an unticked box
 * beside its submit button for a signed-in respondent whose address is
 * confirmed, on an instance that sends mail; ticked, one copy goes to that
 * address once the submission is accepted. Nothing a request carries can name
 * another recipient, and for anyone else the key is inert: no box, a posted
 * tick ignored, nothing mailed.
 */
export const FormAnswerCopySchema = Schema.Boolean.annotate({
  identifier: 'FormAnswerCopy',
  title: 'Form Answer Copy',
  description:
    "Lets a signed-in respondent whose email address is confirmed ask for a copy of her answers by email: the form draws an unticked box beside its submit button, and once the submission is accepted with the box ticked one mail goes to her account's address, listing the questions the review page shows her with her answers. A visitor who is not signed in, an account whose address is not confirmed, and an instance with no mail transport are never offered the box. At most 100 copies per form per hour.",
})

/** @public */
export type FormAnswerCopy = Schema.Schema.Type<typeof FormAnswerCopySchema>
