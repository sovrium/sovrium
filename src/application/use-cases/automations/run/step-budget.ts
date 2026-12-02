/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The step ceiling of one run (`SOVRIUM_AUTOMATION_MAX_RUN_STEPS`).
 *
 * Every step execution of the run is admitted here before it runs, at every
 * depth: a top-level step, a loop or a path step itself, each action its body
 * runs, each pass a `flow/goto` causes (a pass runs its steps again, each
 * admitted again). The execution that would pass the ceiling is refused and
 * does not run; the refusal fails the run, through every loop and path around
 * it (`ActionOutcome.runCeiling`), whatever `continueOnError` says.
 *
 * Once one execution is refused the ceiling is reached for good: every later
 * one is refused too, and the step that asked for it fails on the ceiling when
 * it returns, even when it caught the refusal (a script that swallows a
 * rejected `context.actions` call). Without that, the last step of a run could
 * keep asking, and the run would end without failing.
 *
 * The count is the run's: a resumed segment starts from what the run executed
 * before its pause, which its row keeps (`automation_runs.step_executions`),
 * and a run started through `automation/call` holds a budget of its own.
 */

import { Effect, Option, Ref } from 'effect'
import {
  resolveAutomationMaxRunSteps,
  resolveAutomationMaxStepOutputBytes,
  runStepCeilingError,
} from '@/domain/models/process-env/automation-run-ceilings'
import { withinOutputBound } from './step-output-bound'
import type { ActionOutcome } from '../action-handlers/shared'

/** One run's ceiling, and how many step executions it has performed so far. */
export interface StepBudget {
  readonly ceiling: number
  readonly executed: Ref.Ref<number>
  /** The ceiling error, set at the first refusal and never cleared. */
  readonly reached: Ref.Ref<string | undefined>
  /** The most output one step may keep, in bytes of JSON (`step-output-bound.ts`). */
  readonly outputBound: number
}

/**
 * The budget of a run about to execute: the operator's ceiling, counted from
 * `prior` (what a resumed run executed before its pause). Built with the run's
 * step context, which is built outside any fiber.
 */
export const stepBudgetOf = (
  processEnv: Readonly<Record<string, string | undefined>>,
  prior = 0
): StepBudget => ({
  ceiling: resolveAutomationMaxRunSteps(processEnv),
  executed: Ref.makeUnsafe(prior),
  reached: Ref.makeUnsafe<string | undefined>(undefined),
  outputBound: resolveAutomationMaxStepOutputBytes(processEnv),
})

/**
 * Admit one step execution: `undefined` when it may run (and is counted), else
 * the failing outcome of the step that did not run. Atomic, so the steps of a
 * script's parallel calls are counted one by one.
 */
export const admitStep = (
  budget: StepBudget,
  stepName: string
): Effect.Effect<ActionOutcome | undefined> =>
  Ref.modify(budget.executed, (executed): readonly [ActionOutcome | undefined, number] => {
    if (executed < budget.ceiling) return [undefined, executed + 1]
    const error = runStepCeilingError(budget.ceiling, stepName)
    return [{ status: 'failure', error, runCeiling: error }, executed]
  }).pipe(
    Effect.tap((refused) =>
      refused?.runCeiling === undefined
        ? Effect.void
        : Ref.update(budget.reached, (first) => first ?? refused.runCeiling)
    ),
    Effect.withSpan('automations.admit-step')
  )

/**
 * The outcome of a step that has returned: unchanged, unless the run reached
 * its ceiling while the step ran, in which case the step fails on the ceiling
 * whatever it returned (a refusal it caught included).
 */
export const settleWithinCeiling = (
  budget: StepBudget,
  outcome: ActionOutcome
): Effect.Effect<ActionOutcome> =>
  Effect.map(Ref.get(budget.reached), (reached) =>
    reached === undefined || outcome.runCeiling !== undefined
      ? outcome
      : { ...outcome, status: 'failure' as const, error: reached, runCeiling: reached }
  ).pipe(Effect.withSpan('automations.settle-within-ceiling'))

/**
 * The outcome of a step that has returned, settled against the run's bounds:
 * failed when its output passes the output bound (the output dropped), then
 * failed on the step ceiling when the run reached it while the step ran.
 */
export const settleStep = (
  budget: StepBudget,
  stepName: string,
  outcome: ActionOutcome
): Effect.Effect<ActionOutcome> =>
  settleWithinCeiling(budget, withinOutputBound(budget.outputBound, stepName, outcome)).pipe(
    Effect.withSpan('automations.settle-step')
  )

/** How many step executions the run has performed, its prior segments included. */
export const executedSteps = (budget: StepBudget): Effect.Effect<number> =>
  Ref.get(budget.executed).pipe(Effect.withSpan('automations.executed-steps'))

/**
 * Run `run` (one step's handler) only once the budget admits it; otherwise the
 * step's failure is its outcome and the handler never runs. A handler that ran
 * while the ceiling was reached, or returned more output than a step may keep,
 * fails on it ({@link settleStep}).
 */
export const withinStepBudget = <E, R>(
  budget: StepBudget,
  stepName: string,
  run: Effect.Effect<ActionOutcome, E, R>
): Effect.Effect<ActionOutcome, E, R> =>
  Effect.flatMap(admitStep(budget, stepName), (refused) =>
    Option.match(Option.fromNullishOr(refused), {
      onNone: () => Effect.flatMap(run, (outcome) => settleStep(budget, stepName, outcome)),
      onSome: (outcome) => Effect.succeed(outcome),
    })
  ).pipe(Effect.withSpan('automations.within-step-budget'))
