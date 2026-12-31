/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { BaseFieldSchema } from '../base-field'
import { AiReviewSchema } from './ai-review'

/**
 * AI Categorize Field
 *
 * Automatically classifies records into exactly one category from a predefined list
 * using AI analysis of source fields. Ideal for triage, routing, and priority
 * assignment without manual labeling.
 *
 * Business Rules:
 * - Output is always a single value from the `categories` list (never free-form)
 * - Minimum 2 categories required; duplicates are rejected
 * - Returns NULL when all source fields are empty or NULL
 * - Falls back to NULL with error logged if AI returns value outside categories list
 *
 * @example
 * ```typescript
 * const field = {
 *   id: 3,
 *   name: 'department',
 *   type: 'ai-categorize',
 *   sourceFields: ['subject', 'description'],
 *   categories: ['billing', 'technical', 'account', 'general'],
 *   computeOn: 'create',
 * }
 * ```
 */
export const AiCategorizeFieldSchema = BaseFieldSchema.pipe(
  Schema.fieldsAssign({
    type: Schema.Literal('ai-categorize').pipe(
      Schema.annotate({
        description:
          "Constant value 'ai-categorize' for type discrimination in discriminated unions",
      })
    ),
    sourceFields: Schema.Array(
      Schema.String.annotate({
        description: 'One field of this table whose value is fed to the model as input.',
      })
    ).pipe(
      Schema.annotate({
        description: 'Field names used as input context for AI classification',
      }),
      Schema.check(Schema.isMinLength(1))
    ),
    categories: Schema.Array(
      Schema.String.annotate({
        description:
          'One category the model may choose from. The model is constrained to this list.',
      })
    ).pipe(
      Schema.annotate({
        description:
          'Predefined list of categories the AI must choose from. Minimum 2 entries, no duplicates.',
        examples: [['billing', 'technical', 'account', 'general']],
      }),
      Schema.check(Schema.isMinLength(2)),
      Schema.check(
        Schema.makeFilter((categories) => {
          const unique = new Set(categories)
          return (
            categories.length === unique.size ||
            'Categories must be unique (duplicate categories found)'
          )
        })
      )
    ),
    prompt: Schema.optional(
      Schema.String.pipe(
        Schema.annotate({
          description:
            'Custom prompt to guide classification logic. Uses default prompt if omitted.',
        })
      )
    ),
    systemPrompt: Schema.optional(
      Schema.String.pipe(
        Schema.annotate({
          description: 'System prompt for setting AI persona and context',
        })
      )
    ),
    computeOn: Schema.Literals(['create', 'update', 'both']).pipe(
      Schema.annotate({
        description: 'When to compute the AI field: on record creation, update, or both',
      })
    ),
    review: Schema.optional(AiReviewSchema),
  }),
  Schema.annotate({
    identifier: 'AiCategorizeField',
    title: 'AI Categorize Field',
    description:
      'Automatically classifies records into exactly one category from a predefined list using AI analysis of source fields.',
    examples: [
      {
        id: 3,
        name: 'department',
        type: 'ai-categorize',
        sourceFields: ['subject', 'description'],
        categories: ['billing', 'technical', 'account', 'general'],
        computeOn: 'create',
      },
      {
        id: 4,
        name: 'priority',
        type: 'ai-categorize',
        sourceFields: ['subject', 'description'],
        categories: ['critical', 'high', 'medium', 'low'],
        prompt: 'Assess the urgency of this support ticket and classify its priority',
        computeOn: 'create',
      },
    ],
  })
)

/** @public */
export type AiCategorizeField = Schema.Schema.Type<typeof AiCategorizeFieldSchema>
