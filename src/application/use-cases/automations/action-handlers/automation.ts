/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { chainWritesForCall } from './mail-chain-writes'
import type { ActionHandler, ActionOutcome } from './shared'

/**
 * `automation/call` handler — invoke another automation as a sub-workflow.
 *
 * The heavy lifting (target resolution, inputSchema validation, recursion
 * guard, running the callee through the shared engine loop) lives in the
 * `invokeAutomation` callback threaded through the run context by
 * `run-automation.ts` — the handler file cannot import the run loop
 * directly without a circular dependency. The callee's `automation:return`
 * payload comes back wrapped as `{ result }` and is surfaced as the call
 * step's output (so the caller reads it via `steps.{name}.result`).
 *
 * `mode: 'async'` fires the callee fire-and-forget; the call step still
 * records `{ result: {} }` so subsequent actions stay total.
 *
 * Spec: the automation action automation call specs + REGRESSION.
 */
const fail = (error: string): Effect.Effect<ActionOutcome> =>
  Effect.succeed({ status: 'failure', error } as const satisfies ActionOutcome)

/**
 * The call depth a chain of automations stops at when the call names none:
 * the `automation:call` action's `maxDepth` default, and the limit a chain of
 * requests to the app's own origin shares, each one level of call depth, so a
 * self-call loop stops where a call loop would.
 */
export const DEFAULT_MAX_CALL_DEPTH = 10

/** Resolve `maxDepth` from props with a default of {@link DEFAULT_MAX_CALL_DEPTH}. */
const resolveMaxDepth = (raw: unknown): number =>
  typeof raw === 'number' && Number.isFinite(raw) && raw >= 1
    ? Math.floor(raw)
    : DEFAULT_MAX_CALL_DEPTH

/**
 * The failure of a call: the callee's error, and — when the callee's run
 * showed a reader who does not read every run a refused write in its place —
 * the same refusal, so the caller's step reads as the callee's run does.
 */
const callFailureOf = (cause: unknown): ActionOutcome => {
  const error = cause instanceof Error ? cause.message : String(cause)
  const shown = (cause as { readonly clientError?: unknown } | null)?.clientError
  return typeof shown === 'string'
    ? { status: 'failure', error, refusedWrite: { unique: true } }
    : { status: 'failure', error }
}

export const handleAutomationCall: ActionHandler = (action, app, automation, runContext) => {
  const props = (action['props'] ?? {}) as Readonly<Record<string, unknown>>
  const name = String(props['name'] ?? '')
  if (name === '') {
    return fail("automation:call requires a 'name' prop referencing the automation to invoke")
  }
  const invoke = runContext?.invokeAutomation
  if (invoke === undefined) {
    return fail('automation:call is not available in this execution context')
  }
  const inputData = (props['inputData'] ?? {}) as Readonly<Record<string, unknown>>
  const mode = props['mode'] === 'async' ? 'async' : 'sync'
  return Effect.tryPromise({
    try: () =>
      invoke({
        ...{ name, inputData, mode, maxDepth: resolveMaxDepth(props['maxDepth']) },
        ...chainWritesForCall(app, automation, runContext),
      }),
    catch: callFailureOf,
  }).pipe(
    Effect.map(
      ({ result }) => ({ status: 'success', output: { result } }) as const satisfies ActionOutcome
    ),
    Effect.catch((failure) => Effect.succeed(failure)),
    Effect.withSpan('automations.handle-automation-call')
  )
}

/**
 * `automation/return` handler — hand a key-value payload back to the
 * `automation:call` caller. Templates in `props.data` are resolved by the
 * run loop before this handler runs (it sees concrete values), so the
 * handler just forwards the object as `outcome.returnData`. The run loop
 * short-circuits the remaining actions in the callee once a `return`
 * fires (early-exit semantics).
 *
 * Outside an `automation-call` context the payload simply has nowhere to
 * go — the action still succeeds (the run completes normally), matching
 * an automation action automation return spec ("ineffective, not an error").
 *
 * Spec: the automation action automation return specs + REGRESSION.
 */
export const handleAutomationReturn: ActionHandler = (action) => {
  const props = (action['props'] ?? {}) as Readonly<Record<string, unknown>>
  const data = (props['data'] ?? {}) as Readonly<Record<string, unknown>>
  return Effect.succeed({
    status: 'success',
    returnData: data,
  } as const satisfies ActionOutcome).pipe(Effect.withSpan('automations.handle-automation-return'))
}
