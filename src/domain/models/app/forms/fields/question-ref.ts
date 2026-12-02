/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema, SchemaGetter } from 'effect'
import { VisibleWhenConditionSchema } from '../visible-when'

/**
 * Question reference — places a standalone question declared in another form
 * (its home) in this form, as if it were written here. Only `required` and
 * `visibleWhen` may be set locally; everything else is the home question's.
 * Which questions may be referenced spans every form, so it is judged where
 * the forms are read, where references are also expanded before any other
 * check runs.
 */
export const QuestionRefFieldStruct = Schema.Struct({
  kind: Schema.Literal('question-ref').annotate({
    description: 'Which kind of field this is. It decides which of the other keys apply.',
  }),
  form: Schema.String.annotate({
    description:
      "Name of the form the question is declared in, its home. Only the question travels: the home form's access, availability, destination and display are not inherited.",
  }).pipe(Schema.check(Schema.isMinLength(1))),
  field: Schema.String.annotate({
    description:
      'Name of the standalone question in the home form. It must name no other field of its form (no condition, option condition, recall or mask reference), since those names mean nothing here. The answer is stored under this name in this form.',
  }).pipe(Schema.check(Schema.isMinLength(1))),
  required: Schema.optional(
    Schema.Boolean.annotate({
      description: 'Whether the question must be answered in this form, whatever its home says.',
      defaultNote: "the home question's own",
    })
  ),
  visibleWhen: Schema.optional(
    VisibleWhenConditionSchema.annotate({
      description:
        'Shows the question in this form only while the condition holds on its other answers. The home form is not affected.',
    })
  ),
}).annotate({
  identifier: 'QuestionRefField',
  title: 'Question Reference',
  description:
    'Places a question declared in another form in this one, so it is written once and reaches every form that references it.',
})

/**
 * The reference as a member of the field union: what an author writes, never
 * what a decoded form holds. Every reference is replaced by its home question
 * when the config is read (`expandQuestionReferences`), before the schema
 * decodes it, so downstream code never sees the kind; one that reaches the
 * decode anyway is refused rather than kept.
 */
export const QuestionRefFieldSchema = QuestionRefFieldStruct.pipe(
  Schema.decodeTo(Schema.Never, {
    decode: SchemaGetter.forbidden(
      () => 'A question-ref field is replaced by its home question when the config is read'
    ),
    encode: SchemaGetter.forbidden(() => 'A decoded form holds no question-ref field'),
  })
)

/** A question reference, as an author writes it. @public */
export type QuestionRefField = Schema.Schema.Type<typeof QuestionRefFieldStruct>
