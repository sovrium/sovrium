/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'

/**
 * A distinct or an empty count is a whole number, never `null`: over no
 * records there are no values, and no empty ones, so it answers 0. Flat for
 * one field, keyed by field for several.
 */
const countAggregationValueSchema = Schema.Union([
  Schema.Finite,
  Schema.Record(Schema.String, Schema.Finite),
])

/** The two value counts of `aggregationsSchema`, which only the aggregate read answers. */
export const valueCountAggregationFields = {
  countDistinct: optionalField(
    countAggregationValueSchema.annotate({
      description:
        'Number of different non-empty values of the field(s), compared as stored; 0 over no records. Answered by the aggregate read only',
    })
  ),
  countEmpty: optionalField(
    countAggregationValueSchema.annotate({
      description:
        'Number of records where the field(s) are empty, by the isEmpty filter rule; 0 over no records. Answered by the aggregate read only',
    })
  ),
}
