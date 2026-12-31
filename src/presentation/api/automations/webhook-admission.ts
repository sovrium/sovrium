/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The bound on the runs of one automation waiting for a slot.
 *
 * An automation runs at most `concurrency.limit` runs at once and queues the
 * others. A webhook anyone can call would otherwise let a caller queue runs
 * faster than they finish, each one a row of history and a waiting fiber. Past
 * {@link MAX_WAITING_RUNS} waiting runs, a webhook call answers `503` with a
 * `Retry-After`, before any run is recorded: the caller tries again later
 * rather than the server holding an ever longer queue.
 */

import { Effect, type Scope } from 'effect'
import { AutomationScheduler } from '@/application/ports/services/automation-scheduler'
import { resolveConcurrencyLimit } from '@/application/use-cases/automations/run/concurrency-limit'
import { ApiErrorCode } from '@/domain/models/api/error'
import { errorBody } from '@/presentation/api/runtime/auth-helpers'
import type { ProcessEnvShape } from '@/application/ports/services/process-env'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/** The most runs of one automation a webhook call may leave waiting for a slot. */
export const MAX_WAITING_RUNS = 100

/** The seconds a refused caller is asked to wait before calling again. */
const RETRY_AFTER_SECONDS = 30

/** The refusal of a call to an automation whose queue is full. */
const webhookQueueFull = (c: Context): Response =>
  c.json(
    errorBody({
      error: 'queue_full',
      message: 'This automation has too many runs waiting; try again later',
      code: ApiErrorCode.SERVICE_UNAVAILABLE,
    }),
    503,
    { 'Retry-After': String(RETRY_AFTER_SECONDS) }
  )

/** The `503` a call to `automationName` answers while its queue is full, else `undefined`. */
export const refuseFullQueue = (c: Context, automationName: string) =>
  Effect.map(
    AutomationScheduler.use((scheduler) => scheduler.waiting(automationName)),
    (waiting) => (waiting >= MAX_WAITING_RUNS ? webhookQueueFull(c) : undefined)
  )

/**
 * The `503` a request starting runs of several automations answers while the
 * queue of any of them is full, else `undefined`: such a request (a telemetry
 * ingest) starts all of its runs or none, so a retry delivers nothing twice.
 */
export const refuseFullQueues = (c: Context, automationNames: readonly string[]) =>
  Effect.map(
    Effect.forEach(automationNames, (name) => refuseFullQueue(c, name)),
    (answers) => answers.find((answer) => answer !== undefined)
  )

/** The seconds a function endpoint's refused caller is asked to wait: a call lasts at most 30. */
const FUNCTION_RETRY_AFTER_SECONDS = 5

/** The refusal of a call to a function endpoint already holding all the calls it may. */
export const functionEndpointBusy = (c: Context): Response =>
  c.json(
    errorBody({
      error: 'busy',
      message: 'This function is answering as many calls as it can; try again shortly',
      code: ApiErrorCode.SERVICE_UNAVAILABLE,
    }),
    503,
    { 'Retry-After': String(FUNCTION_RETRY_AFTER_SECONDS) }
  )

/**
 * The calls each function endpoint holds, running or waiting for a slot, by
 * the path it is served at (`/fn/<path>`): a reload of the app keeps the count
 * while the calls it admitted are still going.
 */
const heldCalls = new Map<string, number>()

/** The calls the function endpoint at `path` holds now. */
export const functionCallsHeld = (path: string): number => heldCalls.get(path) ?? 0

/**
 * The most calls the function endpoint of `automationName` may hold: twice its
 * automation's concurrency, that many runs running and as many waiting for a
 * slot.
 */
export const functionCallCeiling = (
  app: App,
  automationName: string,
  env: ProcessEnvShape
): number => {
  const automation = (app.automations ?? []).find((candidate) => candidate.name === automationName)
  return (automation === undefined ? 1 : resolveConcurrencyLimit(automation, env)) * 2
}

const releaseHeldCall = (path: string): void => {
  const remaining = functionCallsHeld(path) - 1
  if (remaining > 0) heldCalls.set(path, remaining)
  else heldCalls.delete(path)
}

/**
 * Hold one call of the function endpoint at `path`, as a resource of the
 * enclosing scope: `true` when held, `false` when the endpoint already holds
 * `ceiling` calls. The check and the hold happen in one synchronous step, so
 * calls arriving together cannot all pass it, and the release is attached to
 * the hold itself, so the slot is given back when the scope closes, whatever
 * happens between the hold and the answer.
 */
export const holdFunctionCall = (
  path: string,
  ceiling: number
): Effect.Effect<boolean, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const current = functionCallsHeld(path)
      if (current >= ceiling) return false
      heldCalls.set(path, current + 1)
      return true
    }),
    (held) => (held ? Effect.sync(() => releaseHeldCall(path)) : Effect.void)
  )
