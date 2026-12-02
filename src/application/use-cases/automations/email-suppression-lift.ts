/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  EmailDeliverabilityRepository,
  type EmailDeliverabilityDatabaseError,
  type EmailUnsuppressOutcome,
} from '@/application/ports/repositories/automations/email-deliverability-repository'

/**
 * Put an address back on a list: take its suppression entry off for one
 * category, or every entry without `category`. A `bounce` or `complaint`
 * entry is lifted only with `force`; without it the outcome is a refusal and
 * nothing is lifted. What the admin route runs; the `email/unsuppress` step
 * reaches the same repository write.
 */
export const liftEmailSuppression = (input: {
  readonly address: string
  readonly category?: string | undefined
  readonly force: boolean
}): Effect.Effect<
  EmailUnsuppressOutcome,
  EmailDeliverabilityDatabaseError,
  EmailDeliverabilityRepository
> =>
  Effect.gen(function* () {
    return yield* (yield* EmailDeliverabilityRepository).unsuppress(input)
  }).pipe(Effect.withSpan('email.lift-suppression'))
