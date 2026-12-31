/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { PermissionValueSchema } from '@/domain/models/app/auth/permissions'

/**
 * One question a form's results page summarises: counts per choice, the
 * average of a number, a rating or a scale, and the words most used across
 * text answers. `latest` also lists a text question's latest answers, as
 * written; it is opt-in because those answers are shown to the whole audience.
 */
export const FormResultsQuestionSchema = Schema.Struct({
  name: Schema.String.annotate({
    description:
      'The question summarised: a field name of this form. A choice question shows its count per choice, a number, rating or scale question its average, a text question the words used in at least two answers.',
    examples: ['favourite_workshop'],
  }).pipe(Schema.check(Schema.isMinLength(1))),
  latest: Schema.optional(
    Schema.Finite.pipe(
      Schema.annotate({
        description:
          "Also lists this many of a text question's latest answers, as written, newest first, from 1 to 20. Only on a short or long text question.",
      }),
      Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(20))
    )
  ),
}).annotate({
  identifier: 'FormResultsQuestion',
  title: 'Form Results Question',
  description: 'One question the results page summarises, and how many latest answers it lists.',
})

/** @public */
export type FormResultsQuestion = Schema.Schema.Type<typeof FormResultsQuestionSchema>

/**
 * A results page respondents may read, at `/forms/<name>/results` (and under
 * the form's `path`): a summary of the named questions over every accepted
 * answer. The form's own gate applies first, then `audience`.
 */
export const FormResultsSchema = Schema.Struct({
  audience: PermissionValueSchema.annotate({
    description:
      'Who may read the results page: `all`, `authenticated` or a list of roles. The form’s own gate (sign-in, password, email domains, countries) applies first; anyone else is answered as if the page did not exist.',
  }),
  questions: Schema.Array(FormResultsQuestionSchema)
    .annotate({
      description:
        'The questions summarised, in this order. Email, address, phone, file, signature, matrix and ranking questions, write-only columns and fields the audience may not read are refused.',
    })
    .pipe(Schema.check(Schema.isMinLength(1), Schema.isMaxLength(50))),
  minAnswers: Schema.optional(
    Schema.Finite.pipe(
      Schema.annotate({
        description:
          'How many accepted answers the form needs before any figure is shown, from 1 to 1000. Until then the page says how many are still awaited, so the first answers cannot be read off the summary.',
        defaultNote: '5',
      }),
      Schema.check(
        Schema.isInt(),
        Schema.isGreaterThanOrEqualTo(1),
        Schema.isLessThanOrEqualTo(1000)
      )
    )
  ),
}).annotate({
  identifier: 'FormResults',
  title: 'Form Results',
  description:
    'A summary of chosen questions that respondents may read at the form’s `/results` address, once enough answers have come in. The submit confirmation links to it for anyone the audience admits.',
})

/** @public */
export type FormResults = Schema.Schema.Type<typeof FormResultsSchema>
