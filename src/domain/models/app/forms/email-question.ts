/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * Form Email Question
 *
 * Lets an email step draw the form's first question inside a message with the
 * `formQuestion` template helper: one link per answer, each opening the form
 * with that answer kept. Opening a link writes nothing, so a mail scanner that
 * follows every link records no answer; only a press on the form sends it.
 *
 * The first question must be one a single click answers (a radio or select of
 * at most ten written options, a rating, a scale, or a single-select column of
 * at most ten options); that rule spans the form's fields, so it is judged
 * where the form's fields are read, not here.
 */
export const FormEmailQuestionSchema = Schema.Struct({
  enabled: Schema.Boolean.annotate({
    description:
      'Let an email step draw this form\'s first question inside a message with `{{{formQuestion "<form name>"}}}`, one link per answer. A link opens the form with that answer kept and writes nothing; the respondent sends the form from it. The first question must be answerable by one click: a radio or a select with at most ten written options, a rating, a scale, or a single-select column with at most ten options.',
  }),
}).annotate({
  identifier: 'FormEmailQuestion',
  title: 'Form Email Question',
  description:
    "Lets the form's first question be drawn inside an email, a click opening the form with that answer given.",
})

/** @public */
export type FormEmailQuestion = Schema.Schema.Type<typeof FormEmailQuestionSchema>
