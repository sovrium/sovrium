/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Fiber } from 'effect'
import { TestClock } from 'effect/testing'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { lastOutputAsSeenBy } from '../run-person-address-mask'
import { adminNestedSteps, outputsOfStored, readStoredNested } from './nested-step-record'
import { buildRunResult } from './run-result'
import { stepRowOf } from './run-step-rows'
import { foldOutcome } from './step-outcome'
import { dispatchWithRetry } from './step-retry'
import { EMPTY_RUN_ACCUMULATOR, type StepContext } from './types'
import type { ActionOutcome } from '../action-handlers'
import type { App } from '@/domain/models/app'

/**
 * A retried step whose attempts end differently: each one is judged on its own
 * for the person who started the run, and what she is shown is kept beside the
 * step's output, never in it.
 */

const app = {
  name: 'badge-desk',
  env: [{ key: 'PRINTER_TOKEN', default: 'prn-live-4c81e7' }],
} as unknown as App

const TAKEN: ActionOutcome = {
  status: 'failure',
  error: 'Failed to update record 101 in employees',
  refusedWrite: { unique: true },
}
const OFFLINE: ActionOutcome = { status: 'failure', error: 'badge printer offline' }
const DONE: ActionOutcome = { status: 'success', output: { record: { id: '101' } } }

const rebadge = { name: 'rebadge', type: 'record', operator: 'update' }

const contextOf = (startedByHand: boolean) =>
  ({
    app,
    processEnv: {},
    variableEnv: {},
    triggerData: {},
    automation: { name: 'give-badge', id: 'a-1', ...(startedByHand ? { startedByHand } : {}) },
  }) as unknown as StepContext

/** Dispatch the step under `retry: { maxAttempts: 2 }`, its attempts ending as `outcomes` say. */
const dispatch = (outcomes: readonly ActionOutcome[], ctx: StepContext): Promise<ActionOutcome> => {
  // @effect-diagnostics-next-line unsafeEffectTypeAssertion:off -- retry test: the handler is a stub that needs no service and the environment is provided below, so the cast declares a requirement set the runtime genuinely satisfies here
  const program = dispatchWithRetry({
    handler: (_action, _app, _automation, runContext) =>
      Effect.succeed(outcomes[(runContext?.attempt ?? 1) - 1] ?? DONE),
    action: rebadge,
    app,
    automation: ctx.automation,
    runContext: {} as Parameters<typeof dispatchWithRetry>[0]['runContext'],
    retry: { maxAttempts: 2 },
  }) as Effect.Effect<ActionOutcome>
  return Effect.runPromise(
    Effect.gen(function* () {
      const running = yield* Effect.forkChild(program)
      yield* TestClock.adjust('1 hour')
      return yield* Fiber.join(running)
    }).pipe(Effect.provideService(ProcessEnv, {}), Effect.provide(TestClock.layer()))
  )
}

const errorsOf = (output: unknown): ReadonlyArray<string | undefined> =>
  (
    (output as { readonly attempts?: ReadonlyArray<{ readonly error?: string }> }).attempts ?? []
  ).map((attempt) => attempt.error)

/** Run the step, record it and answer: its stored row, its answer and what a later step reads. */
const runOf = async (outcomes: readonly ActionOutcome[], startedByHand = true) => {
  const ctx = contextOf(startedByHand)
  const outcome = await dispatch(outcomes, ctx)
  const acc = foldOutcome({
    acc: EMPTY_RUN_ACCUMULATOR,
    rawAction: rebadge,
    resolvedProps: {},
    outcome,
    ctx,
  })
  const step = acc.steps[0]
  if (step === undefined) throw new Error('no step was recorded')
  return {
    outcome,
    acc,
    row: stepRowOf(step, 0, new Date(0)),
    result: buildRunResult('r', acc, ctx),
  }
}

const answerOf = (result: Awaited<ReturnType<typeof runOf>>['result'], readsWhole: boolean) =>
  lastOutputAsSeenBy(app, { automationName: 'give-badge', readsWhole, result })

describe('the attempts of a retried step started by hand', () => {
  test('an attempt refused for a taken value reads as a refusal once the next one succeeds', async () => {
    const { result } = await runOf([TAKEN, DONE])
    expect(errorsOf(answerOf(result, false))).toEqual(['Resource not found', undefined])
    expect(errorsOf(answerOf(result, true))).toEqual([TAKEN.error, undefined])
  })

  test('an attempt that failed for another reason keeps its own error, first or last', async () => {
    const failedLast = await runOf([TAKEN, OFFLINE])
    expect(errorsOf(answerOf(failedLast.result, false))).toEqual([
      'Resource not found',
      OFFLINE.error,
    ])
    const refusedLast = await runOf([OFFLINE, TAKEN])
    expect(refusedLast.result.clientError).toBe('Resource not found')
    expect(errorsOf(answerOf(refusedLast.result, false))).toEqual([
      OFFLINE.error,
      'Resource not found',
    ])
  })

  test('a run nobody started by hand keeps every reason', async () => {
    const { outcome, row, result } = await runOf([TAKEN, DONE], false)
    expect(outcome.attemptClientErrors).toBeUndefined()
    expect(row.nested).toBeUndefined()
    expect(errorsOf(answerOf(result, false))).toEqual([TAKEN.error, undefined])
  })
})

describe('a configured secret an attempt’s error quotes', () => {
  test('is masked in the answer, for its starter and an administrator, and in the kept row', async () => {
    const refused = { status: 'failure', error: 'refused token prn-live-4c81e7' } as const
    const masked = ['refused token ***', 'refused token ***']
    const { result, row } = await runOf([refused, refused])
    expect(errorsOf(answerOf(result, false))).toEqual(masked)
    expect(errorsOf(answerOf(result, true))).toEqual(masked)
    expect(errorsOf(row.output)).toEqual(masked)
    expect(row.error).toBe('refused token ***')
  })
})

describe('an attempt whose database statement failed', () => {
  test('keeps the statement and none of the values it was given', async () => {
    const failed = {
      status: 'failure',
      error: 'Failed query: insert into "badges" ("holder") values ($1)\nparams: Noé Lambert',
    } as const
    const { result, row } = await runOf([failed, DONE])
    const shown = [
      'Failed query: insert into "badges" ("holder") values ($1)\nparams: [redacted]',
      undefined,
    ]
    expect(errorsOf(answerOf(result, false))).toEqual(shown)
    expect(errorsOf(answerOf(result, true))).toEqual(shown)
    expect(errorsOf(row.output)).toEqual(shown)
  })
})

describe('where the shown errors are kept', () => {
  test('neither the stored output nor what a later step reads carries them', async () => {
    const { acc, row } = await runOf([TAKEN, DONE])
    const attempts = [
      { attemptNumber: 1, timestamp: expect.any(String), error: TAKEN.error },
      { attemptNumber: 2, timestamp: expect.any(String) },
    ]
    // Exact: a key added to an attempt fails here.
    expect(row.output).toEqual({ record: { id: '101' }, attempts })
    expect(acc.actions['rebadge']).toEqual({ record: { id: '101' }, attempts })
    expect(row.nested).toEqual({ attemptClientErrors: ['Resource not found', null] })
  })

  test('a step read back from its row, by an admin or a resumed run, has no trace of them', async () => {
    const { row } = await runOf([TAKEN, DONE])
    expect(adminNestedSteps(row.nested)).toEqual({})
    const stored = { name: 'rebadge', output: row.output, ...readStoredNested(row.nested) }
    expect(JSON.stringify(outputsOfStored([stored]))).not.toContain('Resource not found')
  })
})
