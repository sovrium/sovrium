/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { BaseFieldSchema } from '../base-field'
import { MomentDisplayFields } from './moment-display-fields'

/**
 * Updated At Field
 *
 * Automatically updates the timestamp whenever a record is modified.
 * This field is system-managed and cannot be manually edited.
 * Automatically updates on every record update operation.
 * Commonly used for tracking last modification time and cache invalidation.
 *
 * @example
 * ```typescript
 * const field = {
 *   id: 1,
 *   name: 'updated_at',
 *   type: 'updated-at',
 * }
 * ```
 */
export const UpdatedAtFieldSchema = BaseFieldSchema.pipe(
  Schema.fieldsAssign({
    type: Schema.Literal('updated-at').pipe(
      Schema.annotate({
        description: "Constant value 'updated-at' for type discrimination in discriminated unions",
      })
    ),
    ...MomentDisplayFields,
  }),
  Schema.annotate({
    title: 'Updated At Field',
    description:
      'Automatically updates the timestamp whenever a record is modified. System-managed field that updates on every change.',
    examples: [
      {
        id: 1,
        name: 'updated_at',
        type: 'updated-at',
      },
    ],
  })
)

/** @public */
export type UpdatedAtField = Schema.Schema.Type<typeof UpdatedAtFieldSchema>
