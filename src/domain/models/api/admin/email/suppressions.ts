/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'

/**
 * The wire contract of `DELETE /api/admin/email/suppressions`: an admin puts
 * an address back on a list by taking its entry off the suppression list.
 *
 * The address travels in the JSON body, never in the path or the query: a URL
 * reaches access logs, and the suppression list is personal data. The answer
 * names the category and how many entries went, never the address. A `bounce`
 * or `complaint` entry is lifted only with `force: true`; without it the route
 * answers `409` naming the reason and lifts nothing.
 *
 * No `identifier`: both shapes are inlined at their single use site, like the
 * transform-cache purge's.
 */
export const liftEmailSuppressionRequestSchema = Schema.Struct({
  address: Schema.String.annotate({
    description: 'The one address to put back on a list. Compared without case.',
  }).pipe(Schema.check(Schema.isMinLength(3), Schema.isMaxLength(320))),
  category: optionalField(
    Schema.String.annotate({
      description:
        'The one category to put the address back on, a slug such as `digest`. Without it, every entry of the address is lifted.',
    }).pipe(Schema.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,62}$/)))
  ),
  force: optionalField(
    Schema.Boolean.annotate({
      description:
        'Also lift an entry recorded for a bounce or a complaint. Without it such an entry is kept and the route answers 409.',
    })
  ),
})

/** @public */
export type LiftEmailSuppressionRequest = typeof liftEmailSuppressionRequestSchema.Type

export const liftEmailSuppressionResponseSchema = Schema.Struct({
  lifted: Schema.Int.annotate({
    description: 'How many suppression entries this call took off: 0 when the address had none',
  }).pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0))),
  category: Schema.NullOr(Schema.String).annotate({
    description: 'The category the call named, or null when it lifted every entry of the address',
  }),
})

/** @public */
export type LiftEmailSuppressionResponse = typeof liftEmailSuppressionResponseSchema.Type
