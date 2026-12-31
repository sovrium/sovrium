/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AutomationFiberBridge } from '@/application/ports/services/automation-fiber-bridge'
import { ProcessEnv } from '@/application/ports/services/process-env'
import {
  NO_WRITE_CONTEXT,
  pastTheAnswer,
  WriteContext,
  type AnsweredWatch,
} from '@/application/ports/services/write-context'
import {
  answerRunWithinBudget,
  runWithinAnswerBudget,
  type RunProgress,
} from './run-within-answer-budget'
import type { AnsweredInstead } from '@/domain/errors/answered-before-commit-error'
import type { Context } from 'hono'

/** A budget of one second: the floor, under a 3 s deadline. */
const ENV = { API_TIMEOUT_MS: '3000' }

const DEADLINE_504: AnsweredInstead = { method: 'POST', route: '/api/x', status: 504 }

/** A request's answered watch, which a test marks answered by a deadline. */
const requestWatch = () => {
  const facts: { instead: AnsweredInstead | undefined } = { instead: undefined }
  const watch: AnsweredWatch = {
    instead: () => facts.instead,
    noteStopped: () => true,
    stopped: () => false,
  }
  return { watch, answerByDeadline: () => (facts.instead = DEADLINE_504) }
}

/** What a write of the run would read: whether its request was answered in its place. */
const writeWouldStop = Effect.map(WriteContext, (context) => context.answered?.instead())

/** Never called here: the runs under test are plain effects. */
const unusedRunner = () => Promise.reject(new Error('unused'))

/** The live bridge's terms: a tracked run goes on past its request's answer. */
const bridge = {
  promiseRunner: () => unusedRunner,
  trackBackground: <A, E, R>(_kind: unknown, program: Effect.Effect<A, E, R>) =>
    pastTheAnswer(program),
}

/** Run `start` within the budget, on the live bridge's terms, under `watch`. */
const within = <A>(start: (progress: RunProgress) => Effect.Effect<A>, watch: AnsweredWatch) =>
  Effect.runPromise(
    runWithinAnswerBudget(start).pipe(
      Effect.provideService(AutomationFiberBridge, bridge),
      Effect.provideService(ProcessEnv, ENV),
      Effect.provideService(WriteContext, { ...NO_WRITE_CONTEXT, answered: watch })
    )
  )

describe('runWithinAnswerBudget', () => {
  test('a run that claims its caller before the budget runs out is answered with its outcome', async () => {
    const { watch } = requestWatch()
    const outcome = await within(
      (progress) =>
        Effect.gen(function* () {
          progress.persisted('run-1')
          progress.admitted()
          yield* Effect.sleep('900 millis')
          const waits = progress.callerStillWaits()
          // Its row is dropped past the budget: the caller must wait for this end.
          yield* Effect.sleep('400 millis')
          return waits
        }),
      watch
    )
    expect(outcome).toEqual({ _tag: 'Ended', outcome: true })
  })

  test('a run that asks once its caller was answered 202 is told nobody waits', async () => {
    const { watch } = requestWatch()
    const asked = Promise.withResolvers<boolean>()
    const outcome = await within(
      (progress) =>
        Effect.gen(function* () {
          progress.persisted('run-2')
          progress.admitted()
          yield* Effect.sleep('1200 millis')
          asked.resolve(progress.callerStillWaits())
        }),
      watch
    )
    expect(outcome).toEqual({ _tag: 'Accepted', accepted: { runId: 'run-2', status: 'running' } })
    expect(await asked.promise).toBe(false)
  })

  test('a deadline that answers in its place before the 202 stops the run writes, then too', async () => {
    const { watch, answerByDeadline } = requestWatch()
    const read = Promise.withResolvers<readonly unknown[]>()
    const outcome = await within(
      (progress) =>
        Effect.gen(function* () {
          progress.persisted('run-3')
          progress.admitted()
          yield* Effect.sleep('200 millis')
          answerByDeadline()
          const before = yield* writeWouldStop
          yield* Effect.sleep('1200 millis')
          read.resolve([before, yield* writeWouldStop])
        }),
      watch
    )
    expect(outcome._tag).toBe('Accepted')
    expect(await read.promise).toEqual([DEADLINE_504, DEADLINE_504])
  })

  test('once answered 202, the run writes past the answer', async () => {
    const { watch, answerByDeadline } = requestWatch()
    const read = Promise.withResolvers<unknown>()
    const outcome = await within(
      (progress) =>
        Effect.gen(function* () {
          progress.persisted('run-4')
          yield* Effect.sleep('1200 millis')
          answerByDeadline()
          read.resolve(yield* writeWouldStop)
        }),
      watch
    )
    expect(outcome).toEqual({ _tag: 'Accepted', accepted: { runId: 'run-4', status: 'queued' } })
    expect(await read.promise).toBeUndefined()
  })

  test('a run whose row could not be recorded is a start failure, never an accepted run', async () => {
    const { watch } = requestWatch()
    const outcome = await within((progress) => {
      // Admission tells the caller so in place of an id; the run starts nothing.
      progress.unrecorded()
      return Effect.succeed({ runId: 'never-recorded', status: 'failure' })
    }, watch)
    expect(outcome).toEqual({ _tag: 'Unrecorded' })
  })

  test('a route answers a run that could not be recorded 500, naming no run', async () => {
    const { watch } = requestWatch()
    const response = await Effect.runPromise(
      answerRunWithinBudget(
        fakeContext(),
        (progress) => {
          progress.unrecorded()
          return Effect.succeed({ runId: 'never-recorded' })
        },
        () => Effect.succeed(new Response('the run answered', { status: 200 }))
      ).pipe(
        Effect.provideService(AutomationFiberBridge, bridge),
        Effect.provideService(ProcessEnv, ENV),
        Effect.provideService(WriteContext, { ...NO_WRITE_CONTEXT, answered: watch })
      )
    )
    expect(response.status).toBe(500)
    const body = (await response.json()) as Record<string, unknown>
    expect(body['code']).toBe('INTERNAL_ERROR')
    expect(JSON.stringify(body)).not.toContain('never-recorded')
  })
})

/** The three members `toErrorResponse` reads off a Hono context: dependency injection, no mock. */
function fakeContext(): Context {
  const store = new Map<string, unknown>([['requestId', 'test-request-id']])
  return {
    get: (key: string) => store.get(key),
    req: {
      method: 'POST',
      path: '/api/automations/close-ticket/trigger',
      raw: new Request('http://localhost/'),
    },
    json: (body: unknown, status?: number) =>
      new Response(JSON.stringify(body), {
        status: status ?? 200,
        headers: { 'Content-Type': 'application/json' },
      }),
  } as unknown as Context
}
