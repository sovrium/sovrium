/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Clock, Duration, Effect, Fiber, Semaphore, type Scope } from 'effect'
import { SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS_VAR } from '@/domain/models/process-env/computer'
import { logError } from '@/infrastructure/logging/logger'
import type {
  ComputerOsAdapter,
  KeepAwakeHold,
  KeepAwakeReleaseReason,
  KeepAwakeTakeReason,
} from './computer-host-adapter'
import type {
  ComputerFailure,
  ComputerHost,
  ComputerRun,
} from '@/application/ports/services/computer-host'

/**
 * The runs that keep the machine awake, one engine's ([internal ref] D3a).
 *
 * A run is marked by its `keepAwake` step and holds the machine for the
 * stretches it works: released while it waits, taken again when it works
 * again, released for good when it ends. The operator's cap
 * (`SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS`) bounds the SUM of its held stretches:
 * a timer releases the hold when the run's time is spent, marks it spent for
 * good and leaves a note the run writes on its record; the run carries on.
 * Every take and release is one call of the OS adapter. One lock serialises
 * them, so a cap firing never races a release.
 */

type KeepAwakeApi = ComputerHost['Service']['keepAwake']

interface Held {
  readonly since: number
  readonly hold: KeepAwakeHold
  readonly timer: Fiber.Fiber<void>
}

interface RunHold {
  readonly run: ComputerRun
  /** The time held in the stretches already released. */
  heldMs: number
  /** The cap was reached: the run holds nothing more. */
  capped: boolean
  held: Held | undefined
  notes: readonly string[]
}

/** What every operation of one registry reads. */
interface Registry {
  readonly adapter: ComputerOsAdapter
  readonly capMs: number
  readonly scope: Scope.Scope
  readonly runs: Map<string, RunHold>
  readonly locked: <A, E>(effect: Effect.Effect<A, E>) => Effect.Effect<A, E>
}

const newRunHold = (run: ComputerRun): RunHold => ({
  run,
  heldMs: 0,
  capped: false,
  held: undefined,
  notes: [],
})

const capNote = (capMs: number): string =>
  `computer/keepAwake: the machine was held awake for ${String(capMs)} ms in total, the most ${SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS_VAR} allows one run; the hold was released and the run carried on.`

/** Log a take or a release the OS refused: a hold ends with its own time or the engine all the same. */
const logged = (
  effect: Effect.Effect<unknown, ComputerFailure>,
  what: string
): Effect.Effect<void> =>
  effect.pipe(
    Effect.tapCause((cause) => Effect.sync(() => logError(`[computer] ${what}`, cause))),
    // effect-swallow: logged above; a hold is bounded by its own time and the engine's life.
    Effect.ignoreCause
  )

/** Release the run's hold, if it has one, counting the stretch against its cap. */
const release = (
  entry: RunHold,
  reason: KeepAwakeReleaseReason,
  run: ComputerRun | undefined
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const { held } = entry
    if (held === undefined) return
    entry.held = undefined
    const heldMs = Math.max(0, (yield* Clock.currentTimeMillis) - held.since)
    entry.heldMs += heldMs
    // The cap's own timer releases with `cap`: it must not interrupt itself.
    if (reason !== 'cap') yield* Fiber.interrupt(held.timer)
    yield* logged(held.hold.release({ reason, heldMs, run }), 'a keep-awake hold was not released')
  })

/** After `afterMs` of holding, release the run's hold for good and say so on its record. */
const capTimer = (registry: Registry, entry: RunHold, afterMs: number): Effect.Effect<void> =>
  Effect.sleep(Duration.millis(afterMs)).pipe(
    Effect.andThen(
      registry.locked(
        Effect.gen(function* () {
          if (entry.held === undefined) return
          yield* release(entry, 'cap', entry.run)
          entry.capped = true
          entry.notes = [...entry.notes, capNote(registry.capMs)]
        })
      )
    )
  )

/** Take a hold for the run with what is left of its cap; answers when the cap would release it. */
const take = (
  registry: Registry,
  entry: RunHold,
  reason: KeepAwakeTakeReason
): Effect.Effect<number, ComputerFailure> =>
  Effect.gen(function* () {
    const left = registry.capMs - entry.heldMs
    const hold = yield* registry.adapter.keepAwakeTake({ run: entry.run, reason, capMs: left })
    const since = yield* Clock.currentTimeMillis
    const timer = yield* Effect.forkIn(capTimer(registry, entry, left), registry.scope)
    entry.held = { since, hold, timer }
    return since + left
  })

/** The step: mark the run and take its hold, unless it holds one or its cap is spent. */
const holdForStep = (registry: Registry, run: ComputerRun) =>
  Effect.gen(function* () {
    const known = registry.runs.get(run.runId)
    if (known?.held !== undefined) {
      return { heldUntil: known.held.since + (registry.capMs - known.heldMs) }
    }
    if (known?.capped === true) return { heldUntil: yield* Clock.currentTimeMillis }
    const entry = known ?? newRunHold(run)
    const heldUntil = yield* take(registry, entry, 'step')
    registry.runs.set(run.runId, entry)
    return { heldUntil }
  })

/** The run works again: take its hold again when it is marked, holds none and has time left. */
const holdForWork = (registry: Registry, run: ComputerRun, heldEarlier: boolean) =>
  Effect.gen(function* () {
    const known = registry.runs.get(run.runId)
    const entry = known ?? (heldEarlier ? newRunHold(run) : undefined)
    if (entry === undefined || entry.held !== undefined || entry.capped) return
    registry.runs.set(run.runId, entry)
    yield* logged(take(registry, entry, 'resumed'), 'a keep-awake hold was not taken again')
  })

/** The registry, its timers forked in the layer's scope, its holds released when the engine stops. */
export const makeKeepAwakeRuns = (
  adapter: ComputerOsAdapter,
  capMs: number
): Effect.Effect<KeepAwakeApi, never, Scope.Scope> =>
  Effect.gen(function* () {
    const lock = Semaphore.makeUnsafe(1)
    const registry: Registry = {
      adapter,
      capMs,
      scope: yield* Effect.scope,
      runs: new Map(),
      locked: (effect) => lock.withPermits(1)(effect),
    }
    const { runs, locked } = registry
    yield* Effect.addFinalizer(() =>
      locked(
        Effect.forEach([...runs.values()], (entry) => release(entry, 'run-ended', undefined), {
          discard: true,
        })
      )
    )
    return {
      hold: (run) => locked(holdForStep(registry, run)),
      working: (run, heldEarlier) => locked(holdForWork(registry, run, heldEarlier)),
      waiting: (runId) => {
        const entry = runs.get(runId)
        return entry === undefined ? Effect.void : locked(release(entry, 'waiting', entry.run))
      },
      ended: (runId) =>
        locked(
          Effect.suspend(() => {
            const entry = runs.get(runId)
            if (entry === undefined) return Effect.void
            runs.delete(runId)
            return release(entry, 'run-ended', entry.run)
          })
        ),
      notes: (runId) =>
        locked(
          Effect.sync(() => {
            const entry = runs.get(runId)
            if (entry === undefined) return []
            const { notes } = entry
            entry.notes = []
            return notes
          })
        ),
    }
  })
