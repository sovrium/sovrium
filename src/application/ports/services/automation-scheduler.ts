/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The automation run scheduler the server keeps in memory.
 *
 * Two pieces of cross-run state no single run can own:
 *
 *   1. **Admission** — for each automation, a cap on the runs that execute at
 *      once (`automation.concurrency.limit`). A run beyond it waits, in arrival
 *      order, until one in flight gives its slot back.
 *   2. **Cancellation** — the runs a cancel request can still reach, by id. The
 *      cancel endpoint flags one; the run reads the flag between its phases and
 *      ends as `cancelled`. Each registration also keeps the run's fiber, so the
 *      server's stop can interrupt the runs it still executes and let each
 *      close itself.
 *   3. **Writes in flight** — the journaled record writes of each run not yet
 *      settled, so the road that undoes an interrupted run's writes waits for
 *      the last of them to land first: a started write is never cancelled, and
 *      one that lands after its undo would survive it.
 *
 * Both are SCOPED: a slot and a registration are handed back when the caller's
 * scope closes, however it closes — success, failure, a defect, or an
 * interruption, including one that lands while the run is still waiting for
 * its slot. A run that could leave either behind would lower its automation's
 * effective concurrency for the life of the server.
 *
 * One instance per server runtime, single-process by design: a restart forgets
 * the queues, while the run rows keep every queued/running/terminal transition.
 */

import { Context, type Effect, type Scope } from 'effect'

/** One automation's runs holding a slot and waiting for one, now. */
export interface AutomationSlotCount {
  readonly automation: string
  readonly active: number
  readonly queued: number
}

/** What the scheduler holds now, and the most runs it ever held at once. */
export interface SchedulerFigures {
  /** Every automation admitted since the server started, zero included. */
  readonly byName: readonly AutomationSlotCount[]
  /** The most runs holding a slot at once, across automations, since the server started. */
  readonly activePeak: number
}

export class AutomationScheduler extends Context.Service<
  AutomationScheduler,
  {
    /**
     * Take one of `automationName`'s `limit` slots, waiting until one frees.
     * The slot is given back when the caller's scope closes, or earlier through
     * the effect answered, which gives it back at most once.
     */
    readonly admit: (
      automationName: string,
      limit: number
    ) => Effect.Effect<Effect.Effect<void>, never, Scope.Scope>
    /**
     * {@link admit}, only when a slot is free now: `undefined` without waiting
     * when every slot is held (or runs already wait for one), so the caller can
     * record the run as queued first.
     */
    readonly admitIfFree: (
      automationName: string,
      limit: number
    ) => Effect.Effect<Effect.Effect<void> | undefined, never, Scope.Scope>
    /** How many runs of `automationName` are waiting for one of its slots right now. */
    readonly waiting: (automationName: string) => Effect.Effect<number>
    /** The runs holding a slot and waiting for one, by automation, and the peak (read by a scrape). */
    readonly figures: Effect.Effect<SchedulerFigures>
    /**
     * Make `runId` cancellable for the caller's scope, replacing any earlier
     * registration of it. The effect answered drops the registration early; it
     * never drops a later caller's registration of the same run.
     */
    readonly registerCancellation: (
      runId: string
    ) => Effect.Effect<Effect.Effect<void>, never, Scope.Scope>
    /**
     * {@link registerCancellation}, only when no registration holds the run
     * already: `undefined` then, since another caller in this process owns it.
     */
    readonly registerCancellationIfAbsent: (
      runId: string
    ) => Effect.Effect<Effect.Effect<void> | undefined, never, Scope.Scope>
    /** Flag `runId` as cancelled. `false` when no registration holds it (the run already ended). */
    readonly signalCancellation: (runId: string) => Effect.Effect<boolean>
    /** Whether `runId` is registered and flagged as cancelled. */
    readonly isCancelled: (runId: string) => Effect.Effect<boolean>
    /**
     * Completes once `runId` is cancelled; never, for a run no registration
     * holds. What a step in flight races, so a cancel stops it at once.
     */
    readonly awaitCancellation: (runId: string) => Effect.Effect<void>
    /** The runs a cancel can reach now: those this server runs, or that wait for a slot here. */
    readonly registeredRunIds: Effect.Effect<readonly string[]>
    /**
     * The server stopping: give every run registered here `graceMs` to end on
     * its own, then interrupt the ones still going and wait until each has
     * exited (its own guard closes its row). Answers the ids of the runs that
     * were registered when the stop began.
     */
    readonly stopRuns: (graceMs: number) => Effect.Effect<readonly string[]>
    /** Count one journaled write of `runId` in flight for the caller's scope. */
    readonly holdWrite: (runId: string) => Effect.Effect<void, never, Scope.Scope>
    /** Completes once no journaled write of `runId` is in flight; at once when none is. */
    readonly writesSettled: (runId: string) => Effect.Effect<void>
  }
>()('AutomationScheduler') {}
