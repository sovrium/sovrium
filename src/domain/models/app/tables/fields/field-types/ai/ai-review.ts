/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * The `review` option shared by the seven AI field types.
 *
 * With `review: true` the engine never writes the field: what the model
 * computes is kept as a proposal beside the record, and only a person who may
 * write the field stores it, by writing its value with the ordinary update.
 * Without it the field behaves as before (a local value, then the model's
 * answer written over it).
 */
export const AiReviewSchema = Schema.Boolean.pipe(
  Schema.annotate({
    title: 'Review',
    defaultNote: 'false',
    description:
      "Keeps what the model computes as a proposal instead of writing it into the field. The record's value changes only when a person who may write the field accepts the proposal by writing its value, or types her own; she can also dismiss it. A reviewed field gets no locally computed value, and a proposal is shown only to readers who may read the field and every one of its source fields.",
    examples: [true],
  })
)

/** @public */
export type AiReview = Schema.Schema.Type<typeof AiReviewSchema>
