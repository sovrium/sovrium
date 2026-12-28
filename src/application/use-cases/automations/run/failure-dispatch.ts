/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `automation-failure` trigger fan-out for the automation run loop.
 *
 * Extracted from `run-automation.ts` (P1.2 decomposition). When a run
 * fails (or exhausts), every `automation-failure` automation whose filter
 * matches is run with a `{ body: { automationName, runId, error, … } }`
 * trigger envelope.
 *
 * `executeAutomationRun` and `resolveAutomationId` live in the orchestrator
 * (`run-automation.ts`); they are injected here as a `runners` parameter so
 * this module need not import the orchestrator (avoids an import cycle).
 */

import { Effect } from 'effect'
import { relayFrom, type RunRelay } from '@/domain/models/app/automations/run-relay-service'
import { firstMatchingTrigger } from '@/domain/models/app/automations/trigger-entries-service'
import { defaultActionHandlers } from '../action-handlers'
import { asEventStart } from './run-organization-reach'
import { heldReadsOf } from './run-refs-hand-over'
import { cryptoRandomId } from './types'
import type { TriggerData } from '../resolve-trigger-data'
import type { ExecutedStep, ResolvedRetryConfig, RunRequirements } from './types'
import type { App } from '@/domain/models/app'
import type { RunReads } from '@/domain/models/app/automations/run-record-refs-service'
import type { Trigger } from '@/domain/models/app/automations/trigger'

/**
 * Input bag for the `automation-failure` dispatch. Shared with the
 * orchestrator's post-run failure-effects helper.
 */
export interface DispatchFailureHandlersInput {
  readonly app: App
  readonly failedAutomationName: string
  readonly failedTriggerType: string
  readonly runId: string
  readonly error: string
  readonly steps: ReadonlyArray<ExecutedStep>
  readonly retryConfig: ResolvedRetryConfig | undefined
  readonly startedAt: string
  readonly failedAt: string
  /** Everything the failed run read: each handler holds its error, and is indexed against it. */
  readonly reads?: RunReads | undefined
}

/**
 * Orchestrator-owned run primitives injected into the failure dispatch so
 * this module need not import `run-automation.ts`. Both effects run inside
 * the {@link RunRequirements} context the dispatch already provides — the
 * `R` channel is widened to `RunRequirements` accordingly, and `E` is left
 * `unknown` because the caller wraps `resolveAutomationId` in
 * `Effect.orElseSucceed` (its error tag is irrelevant here).
 */
export interface FailureDispatchRunners {
  readonly resolveAutomationId: (
    name: string,
    automation: NonNullable<App['automations']>[number]
  ) => Effect.Effect<string, unknown, RunRequirements>
  readonly executeAutomationRun: (input: {
    readonly name: string
    readonly automation: NonNullable<App['automations']>[number]
    readonly trigger: Trigger
    readonly automationId: string
    readonly app: App
    readonly triggerData: TriggerData
    readonly handlers: typeof defaultActionHandlers
    readonly userId: string | undefined
    readonly relay?: RunRelay
    readonly fedReads?: RunReads
  }) => Effect.Effect<unknown, never, RunRequirements>
}

/** Select the `automation-failure` handlers whose filter matches a failed run. */
const matchingFailureHandlers = (
  app: App,
  failedAutomationName: string
): ReadonlyArray<{
  readonly handler: NonNullable<App['automations']>[number]
  readonly trigger: Trigger
}> =>
  (app.automations ?? []).flatMap((handler) => {
    // A switched-off handler (`enabled: false`) does not run, as no other trigger does.
    if (handler.enabled === false) return []
    // One handler run per failure: the first failure entry that watches it.
    const trigger = firstMatchingTrigger(
      handler,
      'automation-failure',
      ({ automations }) =>
        automations === undefined ||
        (automations as ReadonlyArray<string>).includes(failedAutomationName)
    )
    return trigger === undefined ? [] : [{ handler, trigger }]
  })

/**
 * Build the `trigger.data` envelope for an `automation-failure` handler run.
 * `attempt` = how many times the failing action ran (retryCount + 1, read
 * from the last failing step's `output.retryCount`).
 */
const buildFailureTriggerData = (input: DispatchFailureHandlersInput): TriggerData => {
  const lastFailingStep = input.steps.findLast((s) => s.status === 'failure')
  const retryCount =
    typeof lastFailingStep?.output?.['retryCount'] === 'number'
      ? (lastFailingStep.output['retryCount'] as number)
      : 0
  return {
    body: {
      automationName: input.failedAutomationName,
      runId: input.runId,
      error: input.error,
      attempt: retryCount + 1,
      maxAttempts: input.retryConfig?.maxAttempts ?? 1,
      startedAt: input.startedAt,
      failedAt: input.failedAt,
      triggerType: input.failedTriggerType,
    },
  }
}

/**
 * Find every `automation-failure` automation whose filter matches a failed
 * run, and run each with `{ trigger: { data: { automationName, runId,
 * error, attempt, maxAttempts, startedAt, failedAt, triggerType } } }`.
 * Errors are swallowed — a failing run must not be re-failed by a broken
 * error handler, and an error handler's own failure does not cascade
 * (it has an `automation-failure` trigger, so `executeAutomationRun`
 * skips re-dispatch for it).
 */
export const dispatchFailureHandlers = (
  input: DispatchFailureHandlersInput,
  runners: FailureDispatchRunners
): Effect.Effect<void, never, RunRequirements> =>
  Effect.gen(function* () {
    const handlers = matchingFailureHandlers(input.app, input.failedAutomationName)
    if (handlers.length === 0) return
    const failureTriggerData = buildFailureTriggerData(input)
    // Everything the failed run read, its segments before a pause and what its
    // called runs read included, resolved to refs against the rows holding them.
    const fedReads = yield* heldReadsOf(
      input.app,
      input.runId,
      input.reads ?? { refs: [], calledRuns: [] }
    )
    yield* Effect.forEach(
      handlers,
      ({ handler, trigger }) =>
        Effect.gen(function* () {
          const automationId = yield* runners.resolveAutomationId(handler.name, handler).pipe(
            // effect-swallow: the id only LABELS this run in the activity log; a lookup that fails must not stop the automation it was about to run, and a random id keeps the run traceable within itself.
            Effect.orElseSucceed(() => cryptoRandomId())
          )
          yield* runners
            .executeAutomationRun({
              name: handler.name,
              automation: handler,
              trigger,
              automationId,
              app: input.app,
              triggerData: failureTriggerData,
              handlers: defaultActionHandlers,
              userId: undefined,
              // The handler records which run fed it: what it was handed (the
              // error above all) is judged by everything the failed run had read.
              relay: relayFrom(input.runId, input.steps.length),
              // Indexed against everything the failed run read, whatever history it keeps.
              fedReads,
            })
            .pipe(asEventStart)
        }),
      { concurrency: 1 }
    )
  }).pipe(Effect.withSpan('automations.dispatch-failure-handlers'))
