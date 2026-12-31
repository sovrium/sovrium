/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The check a server on a shared PostgreSQL database makes before a run's next
 * step, once it went too long without knowing its hold on that run was current.
 *
 * A server that stalled past its hold (a paused container, a blocked process, a
 * host put to sleep) wakes with every timer overdue: the run's wait ends and its
 * next step would start at once, while the renewal that would tell it a peer
 * closed the run meanwhile needs two round trips first. So before each step the
 * run's last known-current instant (`run-hold-clock.ts`) is compared with now,
 * on the larger of the monotonic and the wall-clock time elapsed since. A run
 * this server admitted or resumed counts from the instant read just before the
 * statement that wrote its hold (`holdWriteStarts`), so a host put to sleep
 * before its first step checks before that step too; a run never noted so (no
 * road leaves one) counts from the check's first sight of it. Within
 * {@link RUN_HOLD_DANGER_MS}, nothing is asked. Past it, the run's hold is
 * renewed in one statement that first takes the run's row, as the renewal of a
 * run a write held does (`renewRunLeaseOnceFree`): it waits for a peer's close
 * in flight and judges the run again once the row is its own. Still held: the
 * hold is renewed, the clock resets and the step starts, and no peer may close
 * the run for a whole hold. Taken away: the run is stopped as the renewal stops
 * a run taken away, by its cancellation, and the step never starts. A step
 * already under way when the server stalled is never cut (L7).
 *
 * A check that cannot reach the database holds the next step back until one
 * answers: each failure is logged with its cause, then the check is tried again
 * after {@link holdCheckRetryDelayMs} (1 s, doubling, never longer than one
 * renewal interval). The run is never stopped because a check failed, only on
 * the answer that it was taken. The wait ends at once when the run is cancelled
 * (the step never starts) or its fiber is interrupted: by the run's own
 * timeout, which closes it as timed out, or by the server's stop. A run whose
 * timeout could not close it while the database was down is closed by the
 * stuck-run sweep once the database answers again.
 *
 * A SQLite database has one server and nobody closes its runs: nothing is
 * checked there.
 */

import { Data, Duration, Effect, Layer } from 'effect'
import { AutomationScheduler } from '@/application/ports/services/automation-scheduler'
import { RunHoldCheck, type RunHoldCheckShape } from '@/application/ports/services/run-hold-check'
import { RunOwner } from '@/application/ports/services/run-owner'
import { renewRunLeaseOnceFree } from '@/infrastructure/database/automation-run-lease'
import { Database } from '@/infrastructure/database/drizzle/layer'
import { logError, logWarning } from '@/infrastructure/logging/logger'
import { AutomationSchedulerLive } from './automation-scheduler-live'
import {
  RUN_HOLD_DANGER_MS,
  RunHoldClock,
  RunHoldClockLive,
  holdCheckDecision,
  holdCheckRetryDelayMs,
  holdClockNow,
  knownCurrentAt,
  noteCurrent,
} from './run-hold-clock'
import { makeRunLeaseRenewalLayer } from './run-lease-renewal-live'

/** A check that could not reach the database. */
export class RunHoldCheckError extends Data.TaggedError('RunHoldCheckError')<{
  readonly cause: unknown
}> {}

/** On SQLite: every step starts, nothing is asked, nothing is noted. */
const NO_CHECK: RunHoldCheckShape = {
  beforeNextStep: () => Effect.succeed(true),
  holdWriteStarts: Effect.succeed(() => Effect.void),
}

/** What the check reads and acts through; the database statement is injected so a test can fail it. */
export interface HoldCheckRoads {
  readonly clock: RunHoldClock['Service']
  /** Renew run `runId`'s hold once if this server still holds it: `true` held, `false` taken. */
  readonly renewOnce: (runId: string) => Effect.Effect<boolean, RunHoldCheckError>
  readonly scheduler: Pick<
    AutomationScheduler['Service'],
    'signalCancellation' | 'awaitCancellation'
  >
}

/** Ask once; its instant is taken before the statement, so a stall awaiting it still counts. */
const askOnce = (roads: HoldCheckRoads, runId: string) =>
  Effect.gen(function* () {
    const at = yield* holdClockNow
    if (yield* roads.renewOnce(runId)) {
      yield* noteCurrent(roads.clock, runId, at)
      return true
    }
    yield* Effect.sync(() =>
      logWarning(
        `[automations] run ${runId} was ended or taken by another road while this server stalled; stopping it before its next step`
      )
    )
    yield* roads.scheduler.signalCancellation(runId)
    return false
  })

/** Ask until the database answers, waiting a bounded backoff between two tries. */
const askUntilAnswered = (
  roads: HoldCheckRoads,
  runId: string,
  attempt: number
): Effect.Effect<boolean> =>
  askOnce(roads, runId).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logError(
          `[automations] could not check this server still holds run ${runId}; its next step waits, try ${String(attempt + 1)}`,
          cause
        )
      )
    ),
    // effect-swallow: logged above; not swallowed but retried, the step waiting for an answer.
    Effect.catch(() =>
      Effect.andThen(
        Effect.sleep(Duration.millis(holdCheckRetryDelayMs(attempt))),
        Effect.suspend(() => askUntilAnswered(roads, runId, attempt + 1))
      )
    )
  )

/** The answer, or `false` the moment the run is cancelled while it waits. */
const askDatabase = (roads: HoldCheckRoads, runId: string) =>
  Effect.raceFirst(
    askUntilAnswered(roads, runId, 0),
    Effect.as(roads.scheduler.awaitCancellation(runId), false)
  )

/** The check over `roads` (see the header). */
export const holdCheckOver = (roads: HoldCheckRoads): RunHoldCheckShape => {
  const { clock } = roads
  const beforeNextStep = (runId: string) =>
    Effect.gen(function* () {
      const at = yield* holdClockNow
      const decision = holdCheckDecision({
        now: at,
        renewedAt: yield* knownCurrentAt(clock, runId),
        dangerMs: RUN_HOLD_DANGER_MS,
      })
      if (decision === 'current') return true
      if (decision === 'first-seen') {
        yield* noteCurrent(clock, runId, at)
        return true
      }
      return yield* askDatabase(roads, runId)
    })
  // Read before the statement writing the hold: a stall while it is sent still counts.
  const holdWriteStarts = Effect.map(
    holdClockNow,
    (at) => (runId: string) => noteCurrent(clock, runId, at)
  )

  return { beforeNextStep, holdWriteStarts }
}

/** The check, for the runtime whose name, clock and scheduler are in scope. */
const makeCheck = Effect.gen(function* () {
  const { client, dialect } = yield* Database
  if (dialect.sql.singleWriter) return NO_CHECK
  const { name } = yield* RunOwner
  return holdCheckOver({
    clock: yield* RunHoldClock,
    scheduler: yield* AutomationScheduler,
    renewOnce: (runId) =>
      Effect.tryPromise({
        try: () => renewRunLeaseOnceFree(client, dialect, name, runId),
        catch: (cause) => new RunHoldCheckError({ cause }),
      }),
  })
})

/**
 * The renewal of this server's holds and the check before a run's next step,
 * sharing one clock, at a server's own boot; nothing anywhere else.
 */
export const makeRunHoldLayer = (options: { readonly atServerBoot: boolean }) =>
  options.atServerBoot
    ? Layer.mergeAll(
        makeRunLeaseRenewalLayer(options),
        Layer.effect(RunHoldCheck, makeCheck).pipe(Layer.provide(AutomationSchedulerLive))
      ).pipe(Layer.provide(RunHoldClockLive))
    : Layer.empty
