/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Live `AutomationScheduler`: one semaphore per automation and one cancellation
 * registry, built with the server runtime and gone with it.
 *
 * The state is built by the layer, not held by the module: the domain runtime
 * builds this layer once per server, so the run loop and the cancel endpoint
 * read the same instance, while a second server booted in the same process
 * (the E2E harness does) starts with empty queues, as after a real restart.
 *
 * Every slot is taken with `Effect.acquireRelease` and an interruptible
 * acquire: a run interrupted while it waits never takes the slot at all, and a
 * run interrupted after it took one gives it back as its scope closes. The
 * early give-back a finished run makes is the same release, guarded to run
 * once, so the scope's own release then does nothing.
 *
 * The runs holding a slot are counted beside the waiters, per automation, with
 * the most ever held at once: integers changed where a slot is taken and given
 * back, read only by a scrape (`figures`). The journaled writes of each run in
 * flight are counted the same way, for the road that undoes them. Each
 * registration keeps the fiber that made it: the server's stop interrupts the
 * runs still going through them (`stopRuns`), and each closes its own row.
 */

import { Deferred, Duration, Effect, Fiber, HashMap, Layer, Option, Ref, Semaphore } from 'effect'
import {
  AutomationScheduler,
  type SchedulerFigures,
} from '@/application/ports/services/automation-scheduler'

/** An automation's semaphore and the limit it was last sized to. */
interface AdmissionGate {
  readonly semaphore: Semaphore.Semaphore
  readonly limit: number
}

/**
 * One registration of a run: its identity, whether a cancel flagged it, and
 * the signal a step in flight waits on to be stopped.
 */
interface Registration {
  readonly token: symbol
  readonly cancelled: boolean
  readonly stopped: Deferred.Deferred<void>
  /** The fiber that registered the run: the one executing it, which the server's stop interrupts. */
  readonly fiber: Fiber.Fiber<unknown, unknown>
}

/** An effect that runs `effect` the first time it is run, and does nothing after. */
const once = (effect: Effect.Effect<unknown>): Effect.Effect<Effect.Effect<void>> =>
  Ref.make(false).pipe(
    Effect.map((done) =>
      Ref.getAndSet(done, true).pipe(
        Effect.flatMap((already) => (already ? Effect.void : Effect.asVoid(effect)))
      )
    )
  )

/** The runs holding a slot, per automation, and the most ever held at once. */
interface ActiveRuns {
  readonly byName: HashMap.HashMap<string, number>
  readonly total: number
  readonly peak: number
}

/** Add `by` to `automationName`'s count in `counts`. */
const shifted = (counts: HashMap.HashMap<string, number>, automationName: string, by: number) =>
  HashMap.set(
    counts,
    automationName,
    (Option.getOrUndefined(HashMap.get(counts, automationName)) ?? 0) + by
  )

/** One more run holding a slot of `automationName` (`by` 1), or one fewer (`by` -1). */
const shiftActive = (active: Ref.Ref<ActiveRuns>, automationName: string, by: 1 | -1) =>
  Ref.update(active, (current) => {
    const total = current.total + by
    return {
      byName: shifted(current.byName, automationName, by),
      total,
      peak: Math.max(current.peak, total),
    }
  })

/** The automation's gate, created on first use and re-sized when its limit changed. */
const gateOver =
  (gates: Ref.Ref<HashMap.HashMap<string, AdmissionGate>>) =>
  (automationName: string, limit: number) =>
    Ref.modify(gates, (current) => {
      const existing = Option.getOrUndefined(HashMap.get(current, automationName))
      const gate = existing ?? { semaphore: Semaphore.makeUnsafe(limit), limit }
      const sized = gate.limit === limit ? gate : { semaphore: gate.semaphore, limit }
      return [
        { gate: sized, resized: gate.limit !== limit },
        sized === existing ? current : HashMap.set(current, automationName, sized),
      ] as const
    }).pipe(
      Effect.tap(({ gate, resized }) => (resized ? gate.semaphore.resize(limit) : Effect.void)),
      Effect.map(({ gate }) => gate.semaphore)
    )

/** A slot just taken, counted in; its give-back: once, and counted out of the active runs. */
const releaseOver =
  (active: Ref.Ref<ActiveRuns>) => (semaphore: Semaphore.Semaphore, automationName: string) =>
    Effect.andThen(
      shiftActive(active, automationName, 1),
      once(Effect.andThen(semaphore.release(1), shiftActive(active, automationName, -1)))
    )

/** A slot taken only when free now and nobody waits for one: a free slot is theirs, in arrival order. */
const admitIfFreeOver =
  (
    waiters: Ref.Ref<HashMap.HashMap<string, number>>,
    gateFor: ReturnType<typeof gateOver>,
    releaseOf: ReturnType<typeof releaseOver>
  ) =>
  (automationName: string, limit: number) =>
    Effect.gen(function* () {
      const semaphore = yield* gateFor(automationName, limit)
      const queued = Option.getOrUndefined(HashMap.get(yield* Ref.get(waiters), automationName))
      return yield* Effect.acquireRelease(
        Effect.flatMap(
          (queued ?? 0) > 0 ? Effect.succeed(false) : semaphore.takeIfAvailable(1),
          (taken) => (taken ? releaseOf(semaphore, automationName) : Effect.undefined)
        ),
        (release) => release ?? Effect.void
      )
    }).pipe(
      Effect.withSpan('automations.scheduler.admit-if-free', {
        attributes: { 'automation.name': automationName },
      })
    )

/** Admission: a slot of the automation's gate, waited for in arrival order, or taken if free. */
const admissionOver = (
  gates: Ref.Ref<HashMap.HashMap<string, AdmissionGate>>,
  waiters: Ref.Ref<HashMap.HashMap<string, number>>,
  active: Ref.Ref<ActiveRuns>
) => {
  const shift = (automationName: string, by: number) =>
    Ref.update(waiters, (current) => shifted(current, automationName, by))
  /** Count the run among the waiters while `take` waits, however the wait ends. */
  const countedWhileWaiting =
    (automationName: string) =>
    <A>(take: Effect.Effect<A>): Effect.Effect<A> =>
      shift(automationName, 1).pipe(
        Effect.andThen(take),
        Effect.ensuring(shift(automationName, -1))
      )
  const gateFor = gateOver(gates)
  const releaseOf = releaseOver(active)

  const admit = (automationName: string, limit: number) =>
    Effect.gen(function* () {
      const semaphore = yield* gateFor(automationName, limit)
      return yield* Effect.acquireRelease(
        semaphore
          .take(1)
          .pipe(
            countedWhileWaiting(automationName),
            Effect.andThen(releaseOf(semaphore, automationName))
          ),
        (release) => release,
        // A run interrupted while it waits must be able to stop waiting.
        { interruptible: true }
      )
    }).pipe(
      Effect.withSpan('automations.scheduler.admit', {
        attributes: { 'automation.name': automationName },
      })
    )

  return { admit, admitIfFree: admitIfFreeOver(waiters, gateFor, releaseOf) }
}

/** Flag `runId` as cancelled and tell its step in flight to stop; `false` when no run holds it. */
const signalCancellationOver =
  (registrations: Ref.Ref<HashMap.HashMap<string, Registration>>) => (runId: string) =>
    Ref.modify(registrations, (current) => {
      const registration = Option.getOrUndefined(HashMap.get(current, runId))
      return registration === undefined
        ? ([undefined, current] as const)
        : ([
            registration,
            HashMap.set(current, runId, { ...registration, cancelled: true }),
          ] as const)
    }).pipe(
      Effect.flatMap((registration) =>
        registration === undefined
          ? Effect.succeed(false)
          : Effect.as(Deferred.succeed(registration.stopped, undefined), true)
      ),
      Effect.withSpan('automations.scheduler.signal-cancellation', {
        attributes: { 'automation.run_id': runId },
      })
    )

/** Completes once `runId` is cancelled; never, for a run no registration holds. */
const awaitCancellationOver =
  (registrations: Ref.Ref<HashMap.HashMap<string, Registration>>) => (runId: string) =>
    Ref.get(registrations).pipe(
      Effect.flatMap((current) => {
        const registration = Option.getOrUndefined(HashMap.get(current, runId))
        return registration === undefined ? Effect.never : Deferred.await(registration.stopped)
      })
    )

/** Cancellation: the registry of the runs a cancel can still reach. */
const cancellationsOver = (registrations: Ref.Ref<HashMap.HashMap<string, Registration>>) => {
  /** Drop the run's registration if it is still `token`'s. */
  const dropRegistration = (runId: string, token: symbol) =>
    Ref.update(registrations, (current) =>
      Option.getOrUndefined(HashMap.get(current, runId))?.token === token
        ? HashMap.remove(current, runId)
        : current
    )

  /** Register `runId` for the caller's scope; `ifAbsent` refuses a run already held. */
  const register = (runId: string, ifAbsent: boolean) =>
    Effect.acquireRelease(
      Effect.withFiber((fiber) =>
        Effect.flatMap(Deferred.make<void>(), (stopped) =>
          Ref.modify(registrations, (current) => {
            if (ifAbsent && HashMap.has(current, runId)) return [undefined, current] as const
            const token = Symbol(runId)
            const registration = { token, cancelled: false, stopped, fiber }
            return [token, HashMap.set(current, runId, registration)] as const
          })
        )
      ),
      (token) => (token === undefined ? Effect.void : dropRegistration(runId, token))
    ).pipe(
      Effect.map((token) => (token === undefined ? undefined : dropRegistration(runId, token))),
      Effect.withSpan('automations.scheduler.register-cancellation', {
        attributes: { 'automation.run_id': runId, 'automation.if_absent': ifAbsent },
      })
    )

  const registerCancellation = (runId: string) =>
    register(runId, false).pipe(Effect.map((drop) => drop ?? Effect.void))

  const registerCancellationIfAbsent = (runId: string) => register(runId, true)

  const signalCancellation = signalCancellationOver(registrations)

  const isCancelled = (runId: string) =>
    Ref.get(registrations).pipe(
      Effect.map(
        (current) => Option.getOrUndefined(HashMap.get(current, runId))?.cancelled === true
      ),
      Effect.withSpan('automations.scheduler.is-cancelled', {
        attributes: { 'automation.run_id': runId },
      })
    )

  return {
    registerCancellation,
    registerCancellationIfAbsent,
    signalCancellation,
    isCancelled,
    awaitCancellation: awaitCancellationOver(registrations),
  }
}

/**
 * The server stopping: every registered run gets `graceMs` to end, then the
 * fibers still going are interrupted and awaited, each run's guard closing its
 * row on the way out. Answers the ids registered when the stop began.
 */
const stopRunsOver =
  (registrations: Ref.Ref<HashMap.HashMap<string, Registration>>) => (graceMs: number) =>
    Effect.gen(function* () {
      const held = yield* Ref.get(registrations)
      const ids = [...HashMap.keys(held)]
      // One fiber can execute several runs (a run calling another in place).
      const fibers = [...new Set([...HashMap.values(held)].map((entry) => entry.fiber))]
      if (fibers.length === 0) return ids
      // A timeout is the expected way out: the runs still going are interrupted below.
      yield* Fiber.awaitAll(fibers).pipe(Effect.timeoutOption(Duration.millis(graceMs)))
      yield* Fiber.interruptAll(fibers)
      return ids
    }).pipe(Effect.withSpan('automations.scheduler.stop-runs'))

/** A run's journaled writes in flight, and the signal that the last one settled. */
interface WritesInFlight {
  readonly count: number
  readonly settled: Deferred.Deferred<void>
}

/** Writes in flight: counted per run while they last, awaited by the road that undoes them. */
const writesInFlightOver = (inFlight: Ref.Ref<HashMap.HashMap<string, WritesInFlight>>) => {
  const settleOne = (runId: string) =>
    Ref.modify(inFlight, (current) => {
      const entry = Option.getOrUndefined(HashMap.get(current, runId))
      if (entry === undefined) return [undefined, current] as const
      return entry.count <= 1
        ? ([entry.settled, HashMap.remove(current, runId)] as const)
        : ([undefined, HashMap.set(current, runId, { ...entry, count: entry.count - 1 })] as const)
    }).pipe(
      Effect.flatMap((settled) =>
        settled === undefined ? Effect.void : Deferred.succeed(settled, undefined)
      )
    )
  const holdWrite = (runId: string) =>
    Effect.acquireRelease(
      Effect.flatMap(Deferred.make<void>(), (fresh) =>
        Ref.update(inFlight, (current) => {
          const entry = Option.getOrUndefined(HashMap.get(current, runId))
          return HashMap.set(
            current,
            runId,
            entry === undefined
              ? { count: 1, settled: fresh }
              : { ...entry, count: entry.count + 1 }
          )
        })
      ),
      () => settleOne(runId)
    )
  const writesSettled = (runId: string) =>
    Ref.get(inFlight).pipe(
      Effect.flatMap((current) => {
        const entry = Option.getOrUndefined(HashMap.get(current, runId))
        return entry === undefined ? Effect.void : Deferred.await(entry.settled)
      }),
      Effect.withSpan('automations.scheduler.writes-settled', {
        attributes: { 'automation.run_id': runId },
      })
    )
  return { holdWrite, writesSettled }
}

/** The figures a scrape reads: every automation admitted or waiting so far, zero included. */
const figuresOver = (
  waiters: Ref.Ref<HashMap.HashMap<string, number>>,
  active: Ref.Ref<ActiveRuns>
): Effect.Effect<SchedulerFigures> =>
  Effect.map(Effect.all([Ref.get(waiters), Ref.get(active)]), ([queued, running]) => {
    const names = new Set([...HashMap.keys(queued), ...HashMap.keys(running.byName)])
    return {
      byName: [...names].map((automation) => ({
        automation,
        active: Option.getOrUndefined(HashMap.get(running.byName, automation)) ?? 0,
        queued: Option.getOrUndefined(HashMap.get(queued, automation)) ?? 0,
      })),
      activePeak: running.peak,
    }
  })

const makeAutomationScheduler = Effect.gen(function* () {
  const gates = yield* Ref.make(HashMap.empty<string, AdmissionGate>())
  const waiters = yield* Ref.make(HashMap.empty<string, number>())
  const active = yield* Ref.make<ActiveRuns>({ byName: HashMap.empty(), total: 0, peak: 0 })
  const registrations = yield* Ref.make(HashMap.empty<string, Registration>())
  const inFlight = yield* Ref.make(HashMap.empty<string, WritesInFlight>())
  return AutomationScheduler.of({
    ...admissionOver(gates, waiters, active),
    waiting: (automationName) =>
      Ref.get(waiters).pipe(
        Effect.map((current) => Option.getOrUndefined(HashMap.get(current, automationName)) ?? 0)
      ),
    figures: figuresOver(waiters, active),
    ...cancellationsOver(registrations),
    registeredRunIds: Ref.get(registrations).pipe(
      Effect.map((current) => [...HashMap.keys(current)])
    ),
    stopRuns: stopRunsOver(registrations),
    ...writesInFlightOver(inFlight),
  })
}).pipe(Effect.withSpan('automations.scheduler.make'))

export const AutomationSchedulerLive = Layer.effect(AutomationScheduler, makeAutomationScheduler)
