/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { formQuestionClassName } from '../classes'
import { VisibleWhenSchema } from '../visible-when'
import { TableBoundFieldSchema } from './table-bound'

/** How many rows a group can take at most, whatever it declares. */
export const REPEAT_ROWS_CEILING = 50

/** How many rows a group takes when it declares no `maxRows`. */
export const REPEAT_DEFAULT_MAX_ROWS = 10

/**
 * Repeat field — the same questions asked once per row, each row written as a
 * record of a child table linked to the record the submission creates.
 *
 * The parent record and every row are written together or not at all. A row's
 * questions are `table-field`s of the child table; a row holds no condition, no
 * calculation and no other group. The submission ledger keeps the rows as a list
 * of objects under the group's `name`.
 */
export const RepeatFieldSchema = Schema.Struct({
  kind: Schema.Literal('repeat').annotate({
    description: 'Which kind of field this is. It decides which of the other keys apply.',
  }),
  name: Schema.String.annotate({
    description:
      'Identifier of the group within the form: the key its rows are posted, stored and reported under.',
    examples: ['attendees'],
  }).pipe(Schema.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,62}$/))),
  label: Schema.String.annotate({
    description:
      'The name of the group, shown above its rows and used in its refusals ("Attendees, row 2: …"). A $t: key is accepted.',
    examples: ['Attendees'],
  }).pipe(Schema.check(Schema.isMinLength(1))),
  helpText: Schema.optional(
    Schema.String.annotate({ description: 'A sentence shown under the group’s name.' })
  ),
  table: Schema.String.annotate({
    description: 'The child table each row is written into, one record per row.',
    examples: ['attendees'],
  }).pipe(Schema.check(Schema.isMinLength(1))),
  link: Schema.String.annotate({
    description:
      "The child table's relationship column pointing at the form's `submitTo.table`: each row's record is linked through it to the record the submission creates.",
    examples: ['registration'],
  }).pipe(Schema.check(Schema.isMinLength(1))),
  fields: Schema.Array(TableBoundFieldSchema)
    .annotate({
      description:
        'The questions each row asks, 1 to 20, each a `table-field` over a column of the child table. They pass the same checks as any answer.',
    })
    .pipe(Schema.check(Schema.isMinLength(1), Schema.isMaxLength(20))),
  minRows: Schema.optional(
    Schema.Finite.pipe(
      Schema.annotate({
        description: 'The fewest rows a submission may send, from 0 to 50.',
        defaultNote: '0, or 1 when `required` is set',
      }),
      Schema.check(
        Schema.isInt(),
        Schema.isGreaterThanOrEqualTo(0),
        Schema.isLessThanOrEqualTo(REPEAT_ROWS_CEILING)
      )
    )
  ),
  maxRows: Schema.optional(
    Schema.Finite.pipe(
      Schema.annotate({
        description:
          'The most rows a submission may send, from 1 to 50. The add button is no longer offered once they are drawn.',
        defaultNote: String(REPEAT_DEFAULT_MAX_ROWS),
      }),
      Schema.check(
        Schema.isInt(),
        Schema.isGreaterThanOrEqualTo(1),
        Schema.isLessThanOrEqualTo(REPEAT_ROWS_CEILING)
      )
    )
  ),
  required: Schema.optional(
    Schema.Boolean.annotate({
      description: 'At least one row must be sent.',
      defaultNote: 'false',
    })
  ),
  addLabel: Schema.optional(
    Schema.String.annotate({
      description: 'The words of the button adding a row. A $t: key is accepted.',
      defaultNote: '"Add a row", in the page language',
      examples: ['Add an attendee'],
    }).pipe(Schema.check(Schema.isMinLength(1), Schema.isMaxLength(80)))
  ),
  rowLabel: Schema.optional(
    Schema.String.annotate({
      description:
        'The name of one row, followed by its place ("Attendee 2"). A $t: key is accepted.',
      defaultNote: '"Row", in the page language',
      examples: ['Attendee'],
    }).pipe(Schema.check(Schema.isMinLength(1), Schema.isMaxLength(80)))
  ),
  /** Classes on the group's wrapper. */
  className: formQuestionClassName,
  visibleWhen: Schema.optional(VisibleWhenSchema),
}).annotate({
  identifier: 'RepeatField',
  title: 'Repeating Group',
  description:
    'The same questions asked once per row, each row written as a record of a child table linked to the record the submission creates',
})

export type RepeatField = Schema.Schema.Type<typeof RepeatFieldSchema>
