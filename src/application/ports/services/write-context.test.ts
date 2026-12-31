/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Cause, Effect, Exit } from 'effect'
import { isAnsweredRollback } from '@/domain/errors/answered-before-commit-error'
import {
  answeredStopOf,
  currentWriteMark,
  NO_WRITE_CONTEXT,
  pastTheAnswer,
  stopOnceAnswered,
  withoutMutationId,
  WriteContext,
  writeWasStopped,
  type AnsweredWatch,
} from './write-context'

/** A request a test answers in its handler's place when it chooses. */
const answerable = () => {
  const facts = { answered: false, stops: 0 }
  const watch: AnsweredWatch = {
    instead: () =>
      facts.answered
        ? { method: 'POST', route: '/api/tables/contracts/records', status: 504 }
        : undefined,
    noteStopped: () => {
      facts.stops += 1
      return facts.stops === 1
    },
    stopped: () => facts.stops > 0,
  }
  return { watch, answer: () => void (facts.answered = true), facts }
}

const inRequest = <A, E>(watch: AnsweredWatch | undefined, program: Effect.Effect<A, E>) =>
  Effect.runPromiseExit(
    Effect.provideService(program, WriteContext, { ...NO_WRITE_CONTEXT, answered: watch })
  )

describe('stopOnceAnswered', () => {
  test('outside a request, and before any deadline, a write goes on', async () => {
    expect(Exit.isSuccess(await Effect.runPromiseExit(stopOnceAnswered))).toBe(true)
    const request = answerable()
    expect(Exit.isSuccess(await inRequest(request.watch, stopOnceAnswered))).toBe(true)
    expect(request.facts.stops).toBe(0)
  })

  test('once a deadline answered the request, a write is stopped and the stop is noted', async () => {
    const request = answerable()
    request.answer()
    const exit = await inRequest(request.watch, stopOnceAnswered)
    expect(Exit.isFailure(exit)).toBe(true)
    if (Exit.isFailure(exit)) expect(isAnsweredRollback(Cause.squash(exit.cause))).toBe(true)
    expect(
      await Effect.runPromise(
        Effect.provideService(writeWasStopped, WriteContext, {
          ...NO_WRITE_CONTEXT,
          answered: request.watch,
        })
      )
    ).toBe(true)
  })

  test('only the first stop of a request is the one logged', () => {
    const request = answerable()
    request.answer()
    expect(answeredStopOf(request.watch)?.first).toBe(true)
    expect(answeredStopOf(request.watch)?.first).toBe(false)
    expect(answeredStopOf(undefined)).toBeUndefined()
  })
})

describe('pastTheAnswer', () => {
  test('work past the answer (a commit released, a background run) is never stopped', async () => {
    const request = answerable()
    request.answer()
    expect(Exit.isSuccess(await inRequest(request.watch, pastTheAnswer(stopOnceAnswered)))).toBe(
      true
    )
    expect(request.facts.stops).toBe(0)
    // The request's own writes still are.
    expect(Exit.isFailure(await inRequest(request.watch, stopOnceAnswered))).toBe(true)
  })
})

describe('withoutMutationId', () => {
  const pressed = { ...NO_WRITE_CONTEXT, mutationId: 'press-7', writerSessionId: () => 's-1' }
  const inPress = <A>(program: Effect.Effect<A>) =>
    Effect.runPromise(Effect.provideService(program, WriteContext, pressed))

  test('a run a write sets off keeps no mark of that write', async () => {
    expect(await inPress(withoutMutationId(currentWriteMark))).toBeUndefined()
  })

  test('the write itself keeps its mark', async () => {
    expect(await inPress(currentWriteMark)).toEqual({ mutationId: 'press-7', sessionId: 's-1' })
  })
})
