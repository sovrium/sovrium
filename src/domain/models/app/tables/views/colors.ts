/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { ViewFilterNodeSchema } from './filters'

/**
 * A view's colours: rules that fill a row or one cell when a condition holds,
 * and scales that fill a number column from its lowest value to its highest.
 *
 * Record data may carry colour ([internal ref] A7): the colour is a fill, and the
 * text over it is derived to stay legible, as an option colour's is. The
 * server resolves the colours of each record it returns through the view, on
 * the fields the reader may read unmasked: a rule naming any other field is
 * skipped for that reader, so a colour never tells her a value she cannot read.
 */

/** The most colour rules and scales one view carries. */
export const MAX_VIEW_COLORS = 20

/** A fill colour, `#rrggbb`. */
const ViewColorValueSchema = Schema.String.pipe(
  Schema.annotate({
    description:
      'A fill colour, written #rrggbb. The text drawn over it is derived to stay legible.',
    examples: ['#16a34a', '#fde68a'],
  }),
  Schema.check(
    Schema.isPattern(/^#[0-9A-Fa-f]{6}$/, {
      message: 'a color is a #rrggbb hexadecimal colour, such as #16a34a',
    })
  )
)

/** A field name a colour rule or a scale targets. */
const TargetFieldSchema = Schema.String.pipe(
  Schema.annotate({ description: 'A field of the table, as the view shows it.' }),
  Schema.check(Schema.isMinLength(1))
)

/**
 * A rule: when its condition holds for a record, the row (or one cell) takes
 * its colour. For the row, the first row rule that holds wins; for a cell, the
 * first rule targeting that field that holds.
 */
export const ViewColorRuleSchema = Schema.Struct({
  when: ViewFilterNodeSchema.annotate({
    description:
      "The condition, in the view filters' grammar: a { field, operator, value }, or and/or groups of them. A rule naming a field the reader may not read is skipped for that reader.",
  }),
  color: ViewColorValueSchema,
  target: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description:
          'What the colour fills: row (the whole row), or the name of a field, to fill that one cell.',
        defaultNote: 'row',
        examples: ['row', 'amount'],
      }),
      Schema.check(Schema.isMinLength(1))
    )
  ),
}).pipe(
  Schema.annotate({
    identifier: 'ViewColorRule',
    title: 'View Color Rule',
    description: 'Fills the row, or one cell, with a colour when a condition holds for the record.',
    examples: [
      { when: { field: 'amount', operator: 'greaterThan', value: 10_000 }, color: '#bbf7d0' },
      {
        when: { field: 'status', operator: 'equals', value: 'late' },
        color: '#fecaca',
        target: 'due',
      },
    ],
  })
)

/** @public */
export type ViewColorRule = Schema.Schema.Type<typeof ViewColorRuleSchema>

/** The colours and the bounds of a colour scale. */
export const ViewColorScaleBoundsSchema = Schema.Struct({
  min: ViewColorValueSchema.annotate({ description: 'The colour of the lowest value.' }),
  mid: Schema.optional(
    ViewColorValueSchema.annotate({ description: 'The colour halfway between the two ends.' })
  ),
  max: ViewColorValueSchema.annotate({ description: 'The colour of the highest value.' }),
  from: Schema.optional(
    Schema.Finite.annotate({
      description:
        'The value the min colour sits at. Absent, the lowest value of the field among every row the view returns to the reader.',
    })
  ),
  to: Schema.optional(
    Schema.Finite.annotate({
      description:
        'The value the max colour sits at. Absent, the highest value of the field among every row the view returns to the reader.',
    })
  ),
}).pipe(
  Schema.annotate({
    identifier: 'ViewColorScaleBounds',
    title: 'View Color Scale',
    description:
      'Two or three colours spread over a number column, from its lowest value to its highest. An empty value is not filled.',
  })
)

/** A scale: fills each cell of a number column by where its value sits between two ends. */
export const ViewColorScaleSchema = Schema.Struct({
  target: TargetFieldSchema.annotate({
    description:
      'The number field whose cells the scale fills: a number, integer, decimal, currency, percentage, duration or rating.',
  }),
  scale: ViewColorScaleBoundsSchema,
}).pipe(
  Schema.annotate({
    identifier: 'ViewColorScale',
    title: 'View Color Scale Rule',
    description: 'Fills each cell of a number column with a colour taken from a scale.',
    examples: [{ target: 'amount', scale: { min: '#fee2e2', mid: '#fef9c3', max: '#bbf7d0' } }],
  })
)

/** @public */
export type ViewColorScale = Schema.Schema.Type<typeof ViewColorScaleSchema>

export const ViewColorsSchema = Schema.Array(
  Schema.Union([ViewColorRuleSchema, ViewColorScaleSchema])
).pipe(
  Schema.annotate({
    title: 'View Colors',
    description:
      'Colours the view draws on its records: rules that fill a row or a cell when a condition holds, and scales that fill a number column. A cell takes a matching rule first, then a scale, then a colour set by hand.',
  }),
  Schema.check(
    Schema.isMaxLength(MAX_VIEW_COLORS, {
      message: `a view has at most ${MAX_VIEW_COLORS} color rules`,
    })
  )
)

/** @public */
export type ViewColors = Schema.Schema.Type<typeof ViewColorsSchema>
