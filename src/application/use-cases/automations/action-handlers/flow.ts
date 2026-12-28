/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { describeUnjudged, judgeGroup } from '@/domain/models/app/automations/condition-eval'
import { removingReplacedFiles } from '../run/run-replaced-files'
import { stopAnswer } from './response-precedence'
import { authoredActionProps, resolveOwnProp } from './run-context-resolution'
import type { ActionHandler, ActionOutcome } from './shared'

/** The run's error when an error stop carries no message. */
const DEFAULT_STOP_ERROR = 'The automation stopped with status error'

/** The stop's `{ status, message?, output? }` answer, its props resolved against the run. */
const stopBody = (runContext: NonNullable<Parameters<ActionHandler>[3]>) => {
  const props = authoredActionProps(runContext)
  const rawStatus = resolveOwnProp(runContext, props['status'])
  const status = rawStatus === 'success' ? 'success' : 'error'
  const message =
    props['message'] !== undefined
      ? String(resolveOwnProp(runContext, props['message']))
      : undefined
  const output =
    props['output'] !== undefined && typeof props['output'] === 'object' && props['output'] !== null
      ? (resolveOwnProp(runContext, props['output']) as Record<string, unknown>)
      : undefined
  return { status, message, output } as const
}

/**
 * `flow/stop` handler — terminate the run early, optionally with a status,
 * message, and structured output that surface in the synchronous trigger
 * response.
 *
 * Halting reuses the `automation:return` early-exit mechanism: a non-undefined
 * `returnData` sets `acc.halted` so subsequent actions are skipped (see
 * `run-automation.ts#pickReturnData`). The response body is shaped via
 * `responseOverride` so the dispatcher returns `{ status, message?, output? }`
 * verbatim instead of the default `{ success, id, status: 'completed' | 'failed' }`
 * envelope — STOP-001/002 assert against `body.status` / `body.message`
 * directly, STOP-003 against `body.output.*`.
 *
 * Templates in `props.output` (`{{steps.compute.total}}`) are resolved here
 * against the run context so whole-string references keep their original
 * type (number/array/object) — the run loop's global pass stringifies, so
 * this handler reads its props as AUTHORED like `data/set` does.
 * The HTTP status stays 200 regardless of the stop status (STOP-001 asserts
 * `response.status() === 200` even for `status: 'error'`), so the handler
 * itself records `status: 'success'` and lets `responseOverride` carry the
 * semantic stop status in the body. An error stop adds `stopError`: the step
 * stands (its answer, its early exit), and the run folds it into a `failure`
 * carrying the message — not a failed STEP, which would drop the answer inside
 * a path and let `continueOnItemError` run a loop on past the stop.
 *
 * Spec: the automation action flow stop specs + REGRESSION.
 */
export const handleFlowStop: ActionHandler = (_action, _app, _automation, runContext) =>
  Effect.sync(() => {
    if (runContext === undefined) {
      return { status: 'success' } as const satisfies ActionOutcome
    }
    const { status, message, output } = stopBody(runContext)
    const body: Readonly<Record<string, unknown>> = {
      status,
      ...(message !== undefined ? { message } : {}),
      ...(output !== undefined ? { output } : {}),
    }
    return {
      status: 'success',
      // The stop's answer is the caller's only when no response was set before it.
      responseOverride: stopAnswer(body),
      returnData: {},
      // An error stop ends the RUN failed, with its message as the run's error.
      ...(status === 'error' ? { stopError: message ?? DEFAULT_STOP_ERROR } : {}),
    } as const satisfies ActionOutcome
  }).pipe(Effect.withSpan('automations.handle-flow-stop'))

/** How many jumps a `flow/goto` makes when it declares no `maxJumps`. */
const DEFAULT_MAX_JUMPS = 10

/** The jumps this step already made in its sequence: its own last output, else none. */
const jumpsSoFar = (
  runContext: NonNullable<Parameters<ActionHandler>[3]>,
  stepName: string
): number => {
  const prior = runContext.previousSteps[stepName]?.['jumps']
  return typeof prior === 'number' && Number.isInteger(prior) && prior >= 0 ? prior : 0
}

/** The bound a `flow/goto` declares, read as written (the schema holds it to 1-1000). */
const maxJumpsOf = (props: Readonly<Record<string, unknown>>): number => {
  const raw = props['maxJumps']
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 ? raw : DEFAULT_MAX_JUMPS
}

/**
 * `flow/goto` handler — decide whether the run jumps back to an earlier step
 * of the same sequence. The jump itself is the sequence runner's: a step whose
 * output reads `jumped: true` sends the cursor of the sequence it sits in back
 * to `props.step` (`run/action-loop.ts`, `nested-sequence.ts`).
 *
 * The count of jumps already made is the step's own previous output, which
 * the run keeps by step name: the count survives a pause and its resume, and
 * starts again for each loop item, whose outputs are its own. Once `maxJumps`
 * jumps are spent and the condition still holds, the step FAILS, naming
 * itself, its target and the bound: a check that never converges ends the run
 * rather than looping until its timeout.
 */
/** The jump's condition group, resolved against the run context when there is one. */
const gotoCondition = (
  props: Readonly<Record<string, unknown>>,
  runContext: Parameters<ActionHandler>[3]
): Readonly<Record<string, unknown>> => {
  if (runContext === undefined) {
    return (props['condition'] ?? {}) as Readonly<Record<string, unknown>>
  }
  const raw = authoredActionProps(runContext)['condition'] ?? props['condition'] ?? {}
  return resolveOwnProp(runContext, raw) as Readonly<Record<string, unknown>>
}

export const handleFlowGoto: ActionHandler = (action, _app, _automation, runContext) =>
  Effect.sync((): ActionOutcome => {
    const props = (action['props'] ?? {}) as Readonly<Record<string, unknown>>
    const name = String(action['name'] ?? '')
    const target = String(props['step'] ?? '')
    const jumps = runContext === undefined ? 0 : jumpsSoFar(runContext, name)
    const { passed, unjudged } = judgeGroup(gotoCondition(props, runContext))
    // A `matches` condition that could not be judged fails the step: no jump is made.
    if (unjudged.length > 0) {
      return {
        status: 'failure',
        error: `flow/goto '${name}' failed: ${unjudged.map(describeUnjudged).join('; ')}`,
      }
    }
    if (!passed) return { status: 'success', output: { jumped: false, jumps } }
    const maxJumps = maxJumpsOf(props)
    if (jumps >= maxJumps) {
      return {
        status: 'failure',
        error: `flow/goto '${name}' jumped back to '${target}' ${String(jumps)} times, its maxJumps bound of ${String(maxJumps)}, and its condition still holds`,
      }
    }
    return { status: 'success', output: { jumped: true, jumps: jumps + 1, to: target } }
  }).pipe(Effect.withSpan('automations.handle-flow-goto'))

/** Where a settled step sends its sequence: the step a `flow/goto` jumped back to, if it did. */
export const jumpTargetOf = (
  action: Readonly<Record<string, unknown>>,
  output: unknown
): string | undefined => {
  if (action['type'] !== 'flow' || action['operator'] !== 'goto') return undefined
  if (typeof output !== 'object' || output === null) return undefined
  const { jumped, to } = output as Readonly<Record<string, unknown>>
  return jumped === true && typeof to === 'string' ? to : undefined
}

/**
 * `flow/commit` handler — keep every record write the run made before it: the
 * entries of the run's write journal are forgotten, so a later failure undoes
 * only the writes made after this step. Validate allows the step only with
 * `onFailure: rollback`; without a journal it does nothing. The files those
 * writes replaced can no longer be given back, so they go now.
 */
export const handleFlowCommit: ActionHandler = (_action, app, _automation, runContext) => {
  const journal = runContext?.writeJournal
  return (
    journal === undefined
      ? Effect.void
      : removingReplacedFiles({ ...journal, app }, journal.forget())
  ).pipe(
    Effect.as({ status: 'success', output: {} } as const),
    Effect.withSpan('automations.handle-flow-commit')
  )
}
