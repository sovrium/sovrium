/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { availableParallelism } from 'node:os'
import { Deferred, Duration, Effect, Layer, Option, Ref } from 'effect'
import {
  CodeReadModelAdmission,
  CodeReadModelBusyError,
  CodeReadModelShareSpentError,
} from '@/application/ports/services/code-read-model-admission'
import {
  abandonCodeRun,
  arriveCodeRun,
  EMPTY_ADMISSION,
  releaseCodeRun,
  type CodeRunAdmissionState,
  type CodeRunCaller,
} from '@/domain/models/app/read-models/code-run-admission-service'
import { resolveCodeReadModelSlots } from '@/domain/models/process-env/code-read-model-concurrency'

/** How long a run waits for a slot before the server answers it is busy, in milliseconds. */
export const CODE_READ_MODEL_ADMISSION_WAIT_MS = 2000

const WAIT = Duration.millis(CODE_READ_MODEL_ADMISSION_WAIT_MS)

/** What the busy server and a spent share tell the caller to wait. */
const BUSY_RETRY_AFTER_SECONDS = 2
const SHARE_RETRY_AFTER_SECONDS = 1

/** One server's ceiling: its slots, who runs and waits, and how each waiting run is woken. */
interface Ceiling {
  readonly slots: number
  readonly state: Ref.Ref<CodeRunAdmissionState>
  readonly wakeUps: Ref.Ref<ReadonlyMap<string, Deferred.Deferred<void>>>
}

const busy = () =>
  new CodeReadModelBusyError({
    retryAfterSeconds: BUSY_RETRY_AFTER_SECONDS,
    message: 'The server is busy. Please try again shortly.',
  })

const forget = (ceiling: Ceiling, id: string) =>
  Ref.update(ceiling.wakeUps, (map) => new Map([...map].filter(([key]) => key !== id)))

/** A run ends: its slot frees, and every waiting run that may start now is woken. */
const release = (ceiling: Ceiling, id: string) =>
  Effect.gen(function* () {
    const started = yield* Ref.modify(ceiling.state, (current) => {
      const next = releaseCodeRun(current, id, ceiling.slots)
      return [next.started, next.state] as const
    })
    const waiting = yield* Ref.get(ceiling.wakeUps)
    yield* Effect.forEach(started, (startedId) => {
      const wakeUp = waiting.get(startedId)
      return wakeUp === undefined ? Effect.void : Deferred.succeed(wakeUp, undefined)
    })
  })

/** Wait for the slot a release hands over, two seconds at most; refused busy past them. */
const waitForSlot = (ceiling: Ceiling, id: string, wakeUp: Deferred.Deferred<void>) =>
  Effect.gen(function* () {
    const woken = yield* Deferred.await(wakeUp).pipe(Effect.timeoutOption(WAIT))
    if (Option.isSome(woken)) return id
    const startedMeanwhile = yield* Ref.modify(ceiling.state, (current) => {
      const next = abandonCodeRun(current, id)
      return [next.started, next.state] as const
    })
    return startedMeanwhile ? id : yield* busy()
  })

/** Arrive: run, wait, or be refused, never having run. */
const admit = (
  ceiling: Ceiling,
  id: string,
  caller: CodeRunCaller,
  wakeUp: Deferred.Deferred<void>
) =>
  Effect.gen(function* () {
    const outcome = yield* Ref.modify(ceiling.state, (current) => {
      const next = arriveCodeRun(current, { id, caller }, ceiling.slots)
      return [next.outcome, next.state] as const
    })
    if (outcome === 'run') return id
    if (outcome === 'share') {
      return yield* new CodeReadModelShareSpentError({
        retryAfterSeconds: SHARE_RETRY_AFTER_SECONDS,
      })
    }
    return outcome === 'busy' ? yield* busy() : yield* waitForSlot(ceiling, id, wakeUp)
  })

/** Take a slot: the wake-up is registered first and forgotten however the arrival ends. */
const acquire = (ceiling: Ceiling, caller: CodeRunCaller) =>
  Effect.gen(function* () {
    const id = crypto.randomUUID()
    const wakeUp = yield* Deferred.make<void>()
    yield* Ref.update(ceiling.wakeUps, (map) => new Map([...map, [id, wakeUp]]))
    return yield* admit(ceiling, id, caller, wakeUp).pipe(Effect.ensuring(forget(ceiling, id)))
  })

/**
 * The ceiling on `code` read-model runs at once, as a resource of the server:
 * its state lives in this layer, built once per server (`domain-runtime.ts`),
 * never in the module, so two servers in one process hold two ceilings.
 *
 * A waiting run is woken by the release that starts it; its wake-up is
 * registered before it arrives, so a release between its arrival and its wait
 * cannot miss it. The slot is taken and given back around the run with
 * `acquireUseRelease`, so it is returned on every exit: success, failure,
 * defect or interruption. A refused run holds nothing.
 */
export const CodeReadModelAdmissionLive = Layer.effect(
  CodeReadModelAdmission,
  Effect.gen(function* () {
    const ceiling: Ceiling = {
      slots: resolveCodeReadModelSlots(process.env, availableParallelism()),
      state: yield* Ref.make<CodeRunAdmissionState>(EMPTY_ADMISSION),
      wakeUps: yield* Ref.make<ReadonlyMap<string, Deferred.Deferred<void>>>(new Map()),
    }
    return CodeReadModelAdmission.of({
      withSlot: (caller, run) =>
        Effect.acquireUseRelease(
          acquire(ceiling, caller),
          () => run,
          (id) => release(ceiling, id)
        ).pipe(Effect.withSpan('automations.code-read-model-slot')),
    })
  })
)
