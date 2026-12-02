/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data, type Effect } from 'effect'

/** Database error for the forms' openings ledger. */
export class FormOpeningDatabaseError extends Data.TaggedError('FormOpeningDatabaseError')<{
  readonly cause: unknown
}> {}

/** What the engine last saw of one watched form: open or not, and since when. */
export interface FormSeenState {
  readonly isOpen: boolean
  readonly since: Date
}

/** One run an opening queues: the automation, its trigger entry, its trigger data, its mark. */
export interface QueuedOpeningRunInput {
  readonly automationId: string
  readonly triggerName: string | undefined
  readonly triggerData: unknown
  readonly confidential: boolean
}

/** A run an opening queued and no sweep has started yet. */
export interface QueuedOpeningRun {
  readonly runId: string
  readonly formName: string
  /** When the opening queued it: the run's creation instant. */
  readonly queuedAt: Date
}

/**
 * `system.form_openings` port — what the engine saw of each form an
 * `event: opened` trigger watches, the openings it ran, and the runs those
 * openings queued and no sweep has started yet. Names forms only.
 */
export class FormOpeningRepository extends Context.Service<
  FormOpeningRepository,
  {
    /** What was last seen of each of `formNames`; a form never seen is absent. One read. */
    readonly seenStates: (
      formNames: readonly string[]
    ) => Effect.Effect<ReadonlyMap<string, FormSeenState>, FormOpeningDatabaseError>

    /**
     * Record that `formName` was seen open or not at `at`: kept as the first
     * sight when none is recorded, else replaced when it changed.
     */
    readonly markSeen: (
      formName: string,
      isOpen: boolean,
      at: Date
    ) => Effect.Effect<void, FormOpeningDatabaseError>

    /**
     * Claim one opening and queue its runs, in ONE transaction: the claim row,
     * then one `queued` run row per entry of `runs`, each marked as an
     * opening's. `true` for the one caller whose claim lands (its runs are
     * queued with it), `false` for every other (the opening was already
     * claimed, here or by another server), which queues nothing. A failure
     * writes nothing, so the next sweep claims it again.
     */
    readonly claimOpening: (
      formName: string,
      openingKey: string,
      at: Date,
      runs: readonly QueuedOpeningRunInput[]
    ) => Effect.Effect<boolean, FormOpeningDatabaseError>

    /** The runs openings queued that no sweep has started yet, oldest first. */
    readonly queuedOpeningRuns: Effect.Effect<readonly QueuedOpeningRun[], FormOpeningDatabaseError>

    /**
     * Start one queued opening run: `queued` → `running` by compare-and-set,
     * `true` for the one caller that moved it. Its mark is cleared either way,
     * so a run another caller started (or an operator cancelled) is not
     * looked at again.
     */
    readonly claimQueuedOpeningRun: (
      runId: string,
      at: Date
    ) => Effect.Effect<boolean, FormOpeningDatabaseError>
  }
>()('FormOpeningRepository') {}
