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
 *
 * Shared by every road that starts a run on a request: the button press
 * (`tables`), the manual trigger endpoint and the page press (`automations`),
 * and the MCP automation tool (`mcp`), which answer an accepted run alike.
 */

import { Effect, Fiber, Option } from 'effect'
import { AutomationFiberBridge } from '@/application/ports/services/automation-fiber-bridge'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { triggerAcceptedResponseSchema } from '@/domain/models/api/automations/automations'
import { runAnswerBudgetMs } from './run-answer-budget'
import { respondWith } from './run-effect'
import type { Context } from 'hono'

/** What a run started by a request tells it as it goes. */
export interface RunProgress {
  /** The run's row has landed, under this id. */
  readonly persisted: (runId: string) => void
  /** The run holds a slot and runs. */
  readonly admitted: () => void
}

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
    const progress: { runId?: string; admitted: boolean } = { admitted: false }
    const bridge = yield* AutomationFiberBridge
    const fiber = yield* Effect.forkDetach(
      bridge.trackBackground(
        start({
          persisted: (runId) => {
            progress.runId = runId
          },
          admitted: () => {
            progress.admitted = true
          },
        })
      )
    )
    const inTime = yield* Fiber.join(fiber).pipe(
      Effect.timeoutOption(runAnswerBudgetMs(yield* ProcessEnv))
    )
    if (Option.isSome(inTime)) return { _tag: 'Ended' as const, outcome: inTime.value }
    if (progress.runId === undefined) {
      return { _tag: 'Ended' as const, outcome: yield* Fiber.join(fiber) }
    }
    const accepted: AcceptedRun = {
      runId: progress.runId,
      status: progress.admitted ? 'running' : 'queued',
    }
    return { _tag: 'Accepted' as const, accepted }
  })

/**
 * Start `start` in the background and wait for it up to the budget, then
 * answer with `answer` on its outcome, or `202` when it has not ended.
 */
export const answerRunWithinBudget = <A, E, R, E2, R2>(
  c: Context,
  start: (progress: RunProgress) => Effect.Effect<A, E, R>,
  answer: (outcome: A) => Effect.Effect<Response, E2, R2>
) =>
  Effect.gen(function* () {
    const run = yield* runWithinAnswerBudget(start)
    if (run._tag === 'Ended') return yield* answer(run.outcome)
    return yield* respondWith(c, Effect.succeed(run.accepted), triggerAcceptedResponseSchema, 202)
  })
