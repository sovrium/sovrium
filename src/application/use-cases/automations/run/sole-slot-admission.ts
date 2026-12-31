/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The one slot of an automation limited to one run at a time, held across
 * every server of a shared database (`AutomationRunRepository.claimSoleSlot`).
 *
 * A run reaches here once it holds its own server's slot, its row `queued`. It
 * takes the database's slot, or waits and tries again: first after
 * {@link RETRY_FIRST_MS}, then after twice as long each time, up to
 * {@link RETRY_LONGEST_MS}. Nothing has to wake it: a run that ends on another
 * server is noticed at the next try, so the longest a free slot stays unused is
 * one {@link RETRY_LONGEST_MS}, and a try is two statements under one lock.
 *
 * A run defers to a run another server queued before it (arrival order) for
 * {@link ARRIVAL_DEFERENCE_MS} at most, then only to a run that runs: two
 * servers each holding their own slot while waiting behind the other's queued
 * run can never wait on each other for good. A cancel ends the wait at once.
 */

import { Clock, Duration, Effect } from 'effect'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { AutomationScheduler } from '@/application/ports/services/automation-scheduler'
import { logError } from '@/infrastructure/logging/logger'
import { onDevTimeline } from '@/infrastructure/process/server-boot-instant'
import { withHoldWritten } from './step-cancellation'
import type { ClosedRun } from '@/application/ports/repositories/automations/automation-run-outcome-repository'

/** The first wait before the slot is tried again. */
const RETRY_FIRST_MS = 250

/** The longest wait between two tries: how long a free slot may stay unused. */
const RETRY_LONGEST_MS = 2000

/** How long a run waits behind a run another server queued before it. */
const ARRIVAL_DEFERENCE_MS = 30_000

/** The slot taken at an instant, and the runs whose lapsed hold it took it from, closed. */
export interface SoleSlotTaken {
  readonly admittedAt: Date
  readonly replaced: readonly ClosedRun[]
}

/** What one try answers: the slot taken at that instant, or another wait. */
type Attempt = SoleSlotTaken | { readonly waitMs: number }

/** One try at the slot; a try that could not reach the database is logged and answers not taken. */
const claimOnce = (
  repository: AutomationRunRepository['Service'],
  claim: {
    readonly runId: string
    readonly automationName: string
    readonly admittedAt: Date
    readonly respectQueued: boolean
  }
) =>
  repository
    .claimSoleSlot({
      runId: claim.runId,
      automationName: claim.automationName,
      admittedAt: onDevTimeline(claim.admittedAt),
      respectQueued: claim.respectQueued,
    })
    .pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() =>
          logError(`[automation] run ${claim.runId} could not take its slot; trying again`, cause)
        )
      ),
      // effect-swallow: logged above; the run tries again after its wait.
      Effect.orElseSucceed(() => ({ claimed: false, replaced: [] as readonly ClosedRun[] }))
    )

/**
 * Wait until the queued run `runId` of `automationName` takes its automation's
 * one slot across servers, or is cancelled; answers the instant it was admitted,
 * and the runs the claim closed as interrupted to take it, for the caller to
 * tell and settle as a sweep's close.
 */
export const takeSoleSlotAcrossServers = (input: {
  readonly runId: string
  readonly automationName: string
}): Effect.Effect<SoleSlotTaken, never, AutomationRunRepository | AutomationScheduler> =>
  Effect.gen(function* () {
    const repository = yield* AutomationRunRepository
    const scheduler = yield* AutomationScheduler
    const since = yield* Clock.currentTimeMillis
    const attempt = (waitMs: number): Effect.Effect<Attempt> =>
      Effect.gen(function* () {
        const admittedAt = new Date()
        // A cancelled run takes nothing: it goes on, and its steps stop at once.
        if (yield* scheduler.isCancelled(input.runId)) return { admittedAt, replaced: [] }
        const deferring = (yield* Clock.currentTimeMillis) - since < ARRIVAL_DEFERENCE_MS
        // A claim that took the slot wrote the run's hold: its stall clock starts just before it.
        const claimed = yield* withHoldWritten(
          input.runId,
          claimOnce(repository, { ...input, admittedAt, respectQueued: deferring }),
          (outcome) => outcome.claimed
        )
        if (claimed.claimed) return { admittedAt, replaced: claimed.replaced }
        yield* Effect.raceFirst(
          Effect.sleep(Duration.millis(waitMs)),
          scheduler.awaitCancellation(input.runId)
        )
        return { waitMs: Math.min(waitMs * 2, RETRY_LONGEST_MS) }
      })
    const until = (waitMs: number): Effect.Effect<SoleSlotTaken> =>
      attempt(waitMs).pipe(
        Effect.filterOrElse(
          (outcome): outcome is SoleSlotTaken => 'admittedAt' in outcome,
          (outcome) => until(outcome.waitMs)
        )
      )
    return yield* until(RETRY_FIRST_MS)
  }).pipe(Effect.withSpan('automations.take-sole-slot-across-servers'))
