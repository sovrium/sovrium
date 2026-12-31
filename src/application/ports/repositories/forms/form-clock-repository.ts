/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data, type Effect } from 'effect'
import type { WithinOrganization } from '@/application/ports/services/organization-boundary'

/** Database error for the clocks of timed forms. */
export class FormClockDatabaseError extends Data.TaggedError('FormClockDatabaseError')<{
  readonly cause: unknown
}> {}

/** When one signed-in respondent first opened one timed form. */
export interface FormClock {
  readonly formName: string
  readonly startedAt: Date
}

/**
 * `system.form_clocks` port — the instant a signed-in respondent first opened
 * a form with `availability.timeLimit`, so reopening it continues one
 * countdown. Erased with her account (the foreign key cascades).
 */
export class FormClockRepository extends Context.Service<
  FormClockRepository,
  WithinOrganization<{
    /**
     * Her clock on this form: the instant already kept, else `at`, kept now.
     * Two first openings at once keep one instant: the first written.
     */
    readonly startOrRead: (
      userId: string,
      formName: string,
      at: Date
    ) => Effect.Effect<Date, FormClockDatabaseError>

    /** The instant kept for her on this form, if any. */
    readonly readClock: (
      userId: string,
      formName: string
    ) => Effect.Effect<Date | undefined, FormClockDatabaseError>

    /** Forget her clock on this form: she sent it. */
    readonly forget: (
      userId: string,
      formName: string
    ) => Effect.Effect<void, FormClockDatabaseError>

    /**
     * Delete every clock kept for a form not named here (one no longer
     * declared or no longer timed); the count deleted.
     */
    readonly forgetAllBut: (
      timedForms: readonly string[]
    ) => Effect.Effect<number, FormClockDatabaseError>

    /** Every clock kept for her, for her data export. */
    readonly listForUser: (
      userId: string
    ) => Effect.Effect<readonly FormClock[], FormClockDatabaseError>
  }>
>()('FormClockRepository') {}
