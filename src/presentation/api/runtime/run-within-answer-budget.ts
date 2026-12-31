/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Answer a request that starts an automation run within the request's time
 * budget (`runAnswerBudgetMs`): the run's own answer when it ends in time,
 * else `202` with its run id and whether it still waits for a concurrency
 * slot (`queued`) or already runs (`running`). The run goes on in the
 * background and completes; it is tracked so a stopping server drains it.
 * Until the `202`, the run is its request's: a deadline answering in the
 * handler's place first stops its writes, as it would under the request.
 * A run whose row could not be recorded never starts: no id would open it,
 * so the request answers its start failure, never a `202`.
 *
 * Shared by every road that starts a run on a request: the button press
 * (`tables`), the manual trigger endpoint and the page press (`automations`),
 * the synchronous webhook (`automations`), and the MCP automation tool
 * (`mcp`), which answer an accepted run alike.
 */

import { Effect, Fiber, Option } from 'effect'
import { AutomationFiberBridge } from '@/application/ports/services/automation-fiber-bridge'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { WriteContext, type WriteContextShape } from '@/application/ports/services/write-context'
import { triggerAcceptedResponseSchema } from '@/domain/models/api/automations/automations'
import { runAnswerBudgetMs } from './run-answer-budget'
import { respondWith, toErrorResponse } from './run-effect'
import type { Context } from 'hono'

/** What a run started by a request tells it as it goes. */
export interface RunProgress {
  /** The run's row has landed, under this id. */
  readonly persisted: (runId: string) => void
  /** The run holds a slot and runs. */
  readonly admitted: () => void
  /** The run's row could not be recorded: it never starts. */
  readonly unrecorded: () => void
  /**
   * Asked as a run whose end is its caller's answer drops its row: `true` while
   * the request still waits, which then waits for the run's end; `false` once
   * it was answered `202`, so the run keeps the row its id points to.
   */
  readonly callerStillWaits: () => boolean
}

/** What the run has told its request so far. */
interface HeardFromRun {
  runId?: string
  admitted: boolean
  unrecorded: boolean
}

/** Who has the request's answer: still open, claimed by the run's end, or the `202`. */
type AnswerClaim = 'open' | 'run' | 'accepted'

/**
 * The request's write context for the run it waits for: its answered watch
 * holds until the request answers `202`. A deadline that answers in the
 * handler's place first stops the run's writes, as for a run under its
 * request, and for good; once answered `202`, the run writes past its answer.
 */
const boundUntilAccepted = (
  request: WriteContextShape,
  claim: { readonly value: AnswerClaim }
): WriteContextShape => {
  const watch = request.answered
  if (watch === undefined) return request
  return {
    ...request,
    answered: {
      ...watch,
      instead: () => (claim.value === 'accepted' ? undefined : watch.instead()),
    },
  }
}

/** A run whose row could not be recorded: it never started, and no id names it. */
const UNRECORDED = { _tag: 'Unrecorded' as const }

/** A run that had not ended when the budget ran out: its id, and whether it holds a slot. */
export interface AcceptedRun {
  readonly runId: string
  readonly status: 'queued' | 'running'
}

/**
 * Start `start` in the background and wait for it up to the budget: its
 * outcome when it ends in time, else the run's id and status. A run with no
 * row yet has no id to follow, so its outcome is waited for instead. For a
 * road with no HTTP response of its own (the MCP tool); a route answers
 * through {@link answerRunWithinBudget}.
 */
export const runWithinAnswerBudget = <A, E, R>(
  start: (progress: RunProgress) => Effect.Effect<A, E, R>
) =>
  Effect.gen(function* () {
    const progress: HeardFromRun = { admitted: false, unrecorded: false }
    const claim: { value: AnswerClaim } = { value: 'open' }
    const request = yield* WriteContext
    const bridge = yield* AutomationFiberBridge
    const fiber = yield* Effect.forkDetach(
      bridge.trackBackground(
        'webhook',
        Effect.provideService(
          start({
            persisted: (runId) => {
              progress.runId = runId
            },
            admitted: () => {
              progress.admitted = true
            },
            unrecorded: () => {
              progress.unrecorded = true
            },
            callerStillWaits: () => {
              if (claim.value === 'accepted') return false
              claim.value = 'run'
              return true
            },
          }),
          WriteContext,
          boundUntilAccepted(request, claim)
        ),
        // The request waits for it: a run that ends in time is in its count.
        'awaited-by-request'
      )
    )
    const inTime = yield* Fiber.join(fiber).pipe(
      Effect.timeoutOption(runAnswerBudgetMs(yield* ProcessEnv))
    )
    // A run never recorded ends at once, having started nothing: its start failed.
    const ended = (outcome: A) =>
      progress.unrecorded ? UNRECORDED : { _tag: 'Ended' as const, outcome }
    if (Option.isSome(inTime)) return ended(inTime.value)
    // No id to follow yet, or an end that drops its row already claimed the answer.
    if (progress.runId === undefined || claim.value === 'run')
      return ended(yield* Fiber.join(fiber))
    // Answered in the handler's place already: the run's writes stay stopped.
    if (request.answered?.instead() === undefined) claim.value = 'accepted'
    const accepted: AcceptedRun = {
      runId: progress.runId,
      status: progress.admitted ? 'running' : 'queued',
    }
    return { _tag: 'Accepted' as const, accepted }
  })

/** Logged server-side only: the caller reads the sanitized internal error. */
const RUN_NOT_RECORDED = 'The automation run could not be recorded'

/**
 * Start `start` in the background and wait for it up to the budget, then
 * answer with `answer` on its outcome, `202` when it has not ended, or the
 * start failure of a run that could not be recorded.
 */
export const answerRunWithinBudget = <A, E, R, E2, R2>(
  c: Context,
  start: (progress: RunProgress) => Effect.Effect<A, E, R>,
  answer: (outcome: A) => Effect.Effect<Response, E2, R2>
) =>
  Effect.gen(function* () {
    const run = yield* runWithinAnswerBudget(start)
    if (run._tag === 'Ended') return yield* answer(run.outcome)
    // A start failure, through the sanitized envelope: a 500 that names no run.
    if (run._tag === 'Unrecorded') return toErrorResponse(c, new Error(RUN_NOT_RECORDED))
    return yield* respondWith(c, Effect.succeed(run.accepted), triggerAcceptedResponseSchema, 202)
  })
