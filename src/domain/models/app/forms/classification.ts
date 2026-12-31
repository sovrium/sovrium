/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * A classification label on one form: a short label and a sentence saying how
 * its answers are handled, shown to whoever answers it, and kept with each
 * answer it accepts.
 */
export const FormClassificationSchema = Schema.Struct({
  label: Schema.String.annotate({
    description:
      'The label shown on the form and kept with each answer, from 1 to 60 characters, written as text. Accepts a `$t:` key: the respondent reads it in her language, and each answer keeps it in the app’s default language.',
    examples: ['Confidential', '$t:forms.classification.internal'],
  }).pipe(Schema.check(Schema.isMinLength(1), Schema.isMaxLength(60))),
  description: Schema.optional(
    Schema.String.annotate({
      description:
        'A sentence shown beside the label saying who reads the answers or how long they are kept, up to 500 characters, written as text. Accepts a `$t:` key.',
      examples: ['Answers are read by the people team only and deleted after a year.'],
    }).pipe(Schema.check(Schema.isMinLength(1), Schema.isMaxLength(500)))
  ),
  column: Schema.optional(
    Schema.String.annotate({
      description:
        "A single-line text column of the form's table receiving the label, in the app’s default language, on each row the form writes. Written by the server; a value the browser sends for it is ignored.",
      examples: ['classification'],
    }).pipe(Schema.check(Schema.isMinLength(1)))
  ),
}).annotate({
  identifier: 'FormClassification',
  title: 'Form Classification',
  description:
    'A classification label on the form, such as Confidential or Internal: shown wherever the form is answered, on its own page, where a page places it and in the launcher’s frame, and kept with each answer it accepts.',
  examples: [
    {
      label: 'Confidential',
      description: 'Answers are read by the people team only and deleted after a year.',
    },
  ],
})

/** @public */
export type FormClassification = Schema.Schema.Type<typeof FormClassificationSchema>
