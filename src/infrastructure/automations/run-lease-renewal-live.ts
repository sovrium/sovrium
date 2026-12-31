/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The renewal of this server's hold on the automation runs it works on.
 *
 * Every {@link RUN_LEASE_RENEW_EVERY_MS}, while the server has a run holding or
 * waiting for a slot, ONE statement pushes the lapse of every run it owns
 * further out (`automation-run-lease.ts`). Another server sharing the database
 * then never closes them as interrupted. That statement never waits on a row: a
 * run whose row a journaled write in flight holds (the write's fence) is
 * skipped, and renewed by a statement of its own the moment that write commits,
 * on a fiber of its own so the next tick never waits for it (one per run at
 * most, interrupted with the runtime). A write lasting longer than a hold thus
 * never costs the server's other runs theirs, and the written run is renewed
 * ahead of a peer's close that queued behind the same write. An idle server sends nothing: its pool
 * may close its idle connections, and the presence words fall silent as they
 * do for a server nobody calls (`server-presence.ts`). The renewal after the
 * last run ended still runs once, and finds nothing.
 *
 * The renewal answers which runs it held. A run this server still executes that
 * is missing from them was taken away: a peer closed it once this server
 * stalled past its hold (a blocked event loop, a paused container), a cancel
 * ended it on another server, or the stuck-run sweep closed it. One read names
 * those (`runsTakenAway`) and each is cancelled here, through the scheduler, so
 * its step in flight stops and no later step writes: the window in which a run
 * a peer closed and rolled back still writes is one renewal interval. A run
 * this server ended itself keeps its owner and is never named; nothing is read
 * while every run executing here was renewed.
 *
 * A SQLite database has one server, whose runs nobody else closes: nothing is
 * renewed there. A renewal that fails is logged with its cause and tried again
 * at the next interval; the hold is four intervals long.
 *
 * Forked into the layer's scope, so the server's stop interrupts it with the
 * runtime (standing rule E3). Built at a server's own boot only.
 */

import { Data, Duration, Effect, HashSet, Layer, Ref, type Scope } from 'effect'
import { AutomationScheduler } from '@/application/ports/services/automation-scheduler'
import { RunOwner } from '@/application/ports/services/run-owner'
import {
  RUN_LEASE_RENEW_EVERY_MS,
  renewRunLeaseOnceFree,
  renewRunLeases,
  runsTakenAway,
} from '@/infrastructure/database/automation-run-lease'
import { Database } from '@/infrastructure/database/drizzle/layer'
import { logError, logWarning } from '@/infrastructure/logging/logger'
import { AutomationSchedulerLive } from './automation-scheduler-live'
import { forgetRunsNotRunning, holdClockNow, noteHoldsRenewed } from './run-hold-clock'

/** A renewal that could not reach the database. */
class RunLeaseRenewalError extends Data.TaggedError('RunLeaseRenewalError')<{
  readonly cause: unknown
}> {}

/**
 * Stop each run executing here that a renewal no longer held because something
 * else ended or took it (see the header). Nothing is read when every one was held.
 */
const stopRunsTakenAway = (
  scheduler: AutomationScheduler['Service'],
  name: string,
  renewed: readonly string[]
) =>
  Effect.gen(function* () {
    const held = new Set(renewed)
    const missing = (yield* scheduler.registeredRunIds).filter((id) => !held.has(id))
    if (missing.length === 0) return
    const { client } = yield* Database
    const taken = yield* Effect.tryPromise({
      try: () => runsTakenAway(client, name, missing),
      catch: (cause) => new RunLeaseRenewalError({ cause }),
    })
    yield* Effect.forEach(
      taken,
      (runId) =>
        Effect.andThen(
          Effect.sync(() =>
            logWarning(
              `[automations] run ${runId} was ended or taken by another road while this server ran it; stopping it here`
            )
          ),
          scheduler.signalCancellation(runId)
        ),
      { discard: true }
    )
  })

/** What the renewal loop keeps between its ticks. */
interface RenewalState {
  readonly name: string
  /** How many runs the last renewal found held. */
  readonly held: Ref.Ref<number>
  /** The runs whose renewal waits for a write to free their row: one wait per run at most. */
  readonly waiting: Ref.Ref<HashSet.HashSet<string>>
  /** The layer's scope: its close (the server's stop) interrupts every wait. */
  readonly scope: Scope.Scope
}

/**
 * Renew each run in `skipped` once the write that holds its row commits, each
 * on a fiber of its own so the loop's next tick never waits on it; a run whose
 * renewal already waits gets no second one. The run being written is renewed
 * right after its write, ahead of a peer's close queued later on the same row.
 */
const renewOnceFree = (state: RenewalState, skipped: readonly string[]) =>
  Effect.gen(function* () {
    const fresh = yield* Ref.modify(state.waiting, (current) => {
      const ids = skipped.filter((id) => !HashSet.has(current, id))
      return [ids, ids.reduce((set, id) => HashSet.add(set, id), current)] as const
    })
    if (fresh.length === 0) return
    const { client, dialect } = yield* Database
    yield* Effect.forEach(
      fresh,
      (runId) =>
        Effect.tryPromise({
          try: () => renewRunLeaseOnceFree(client, dialect, state.name, runId),
          catch: (cause) => new RunLeaseRenewalError({ cause }),
        }).pipe(
          Effect.tapCause((cause) =>
            Effect.sync(() =>
              logError(`[automations] could not renew the hold on run ${runId}`, cause)
            )
          ),
          // effect-swallow: logged above; the next tick renews it with the others.
          Effect.ignoreCause,
          Effect.ensuring(Ref.update(state.waiting, HashSet.remove(runId))),
          Effect.forkIn(state.scope)
        ),
      { discard: true }
    )
  })

/**
 * One renewal of the runs of the runtime named `name`: when a run holds or waits
 * for a slot here, or the last renewal still held a run, renew at once those no
 * write holds, the others once their write commits, remember how many there
 * were, and stop the runs taken away meanwhile.
 */
const renewOnce = (state: RenewalState) =>
  Effect.gen(function* () {
    const scheduler = yield* AutomationScheduler
    const figures = yield* scheduler.figures
    const busy = figures.byName.some((slot) => slot.active + slot.queued > 0)
    if (!busy && (yield* Ref.get(state.held)) === 0) {
      // Nothing to renew: still forget the runs that began and ended since the last tick.
      return yield* forgetRunsNotRunning(scheduler.registeredRunIds)
    }
    const { client, dialect } = yield* Database
    const at = yield* holdClockNow // before the statement: a stall awaiting it still counts
    const renewal = yield* Effect.tryPromise({
      try: () => renewRunLeases(client, dialect, state.name, Date.now()),
      catch: (cause) => new RunLeaseRenewalError({ cause }),
    })
    yield* Ref.set(state.held, renewal.held.length)
    yield* noteHoldsRenewed({ at, ...renewal, running: scheduler.registeredRunIds })
    yield* renewOnceFree(state, renewal.skipped)
    yield* stopRunsTakenAway(scheduler, state.name, renewal.held)
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logError("[automations] could not renew the hold on this server's runs", cause)
      )
    ),
    // effect-swallow: logged above; the next interval tries again, well within the hold.
    Effect.ignoreCause
  )

/**
 * The renewal loop of a server on a shared database, until the runtime stops:
 * the runs of THIS runtime's name, read once from its layer, so a later runtime
 * booted in the same process renews its own runs and never this one's.
 */
const renewing = Effect.gen(function* () {
  const { dialect } = yield* Database
  if (dialect.sql.singleWriter) return
  const state: RenewalState = {
    name: (yield* RunOwner).name,
    held: yield* Ref.make(0),
    waiting: yield* Ref.make(HashSet.empty<string>()),
    scope: yield* Effect.scope,
  }
  yield* Effect.forkScoped(
    Effect.forever(
      Effect.andThen(Effect.sleep(Duration.millis(RUN_LEASE_RENEW_EVERY_MS)), renewOnce(state))
    )
  )
})

/** The renewal, at a server's own boot; nothing anywhere else (a CLI verb renews nothing). */
export const makeRunLeaseRenewalLayer = (options: { readonly atServerBoot: boolean }) =>
  options.atServerBoot
    ? Layer.effectDiscard(renewing).pipe(Layer.provide(AutomationSchedulerLive))
    : Layer.empty
