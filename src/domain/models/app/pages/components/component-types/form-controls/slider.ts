/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import {
  SharedFilterPublisherSchema,
  SharedFilterRangePublisherSchema,
} from '../../data-source-publishers'
import { coreFields } from '../modules/core'
import { visibilityFields } from '../modules/visibility'

export const SliderTypeLiteral = Schema.Literal('slider')

export const sliderFields = {
  ...coreFields,
  ...visibilityFields,
  min: Schema.optional(Schema.Finite.annotate({ description: 'Minimum value for slider' })),
  max: Schema.optional(Schema.Finite.annotate({ description: 'Maximum value for slider' })),
  step: Schema.optional(
    Schema.Finite.pipe(
      Schema.annotate({ description: 'Step increment for slider' }),
      Schema.check(Schema.isGreaterThan(0))
    )
  ),
  showValue: Schema.optional(
    Schema.Boolean.annotate({ description: 'Display the current slider value' })
  ),
  /**
   * Where the slider starts. One number draws one thumb; a pair `[low, high]`
   * draws two, and the slider then picks a range: the pair IS the statement
   * that this control chooses a band (a price from 20 to 80), so no second key
   * says it. The low end may not be above the high end.
   */
  defaultValue: Schema.optional(
    Schema.Union([
      Schema.String,
      Schema.Finite,
      Schema.Boolean,
      Schema.Tuple([Schema.Finite, Schema.Finite]),
    ]).annotate({
      description:
        'Where the slider starts. One number draws one thumb; a pair [low, high] draws two thumbs that never cross, and the slider picks a range.',
      examples: [50, [20, 80]],
    })
  ),
  /**
   * Narrow the data components on a channel from the slider's value — with
   * `operator: lte`, "up to this price" is one slider. The value is published
   * when the thumb is released, not on every step it passes. A two-thumb
   * slider publishes its range instead: `{ bindTo, field }` keeps the records
   * from the low end to the high end, both included, and
   * `{ bindTo, params: { from, to } }` sends the two ends as request params.
   */
  publishes: Schema.optional(
    Schema.Union([SharedFilterPublisherSchema, SharedFilterRangePublisherSchema]).annotate({
      description:
        'The channel the slider narrows. One thumb publishes one condition or param; two thumbs publish the range form, both ends included.',
    })
  ),
} as const
