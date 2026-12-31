/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { Effect } from 'effect'
import {
  countBackgroundRuns,
  drainBackgroundRuns,
} from '@/infrastructure/automations/background-runs'
import {
  AuthBackgroundTaskError,
  awaitAuthTask,
  runAuthTaskInBackground,
} from './auth-background-tasks'

/** Past the turn on which the process reports a rejection nobody handled. */
const settled = () => Bun.sleep(5)

describe('awaitAuthTask', () => {
  test('a task that rejects fails with a tagged AuthBackgroundTaskError carrying its cause', async () => {
    const cause = new Error('smtp refused')
    const result = await Effect.runPromise(Effect.result(awaitAuthTask(Promise.reject(cause))))
    expect(result._tag).toBe('Failure')
    if (result._tag !== 'Failure') return
    expect(result.failure).toBeInstanceOf(AuthBackgroundTaskError)
    expect(result.failure._tag).toBe('AuthBackgroundTaskError')
    expect(result.failure.cause).toBe(cause)
  })

  test('a task that resolves succeeds with its value', async () => {
    const value = await Effect.runPromise(awaitAuthTask(Promise.resolve('sent')))
    expect(value).toBe('sent')
  })
})

describe('runAuthTaskInBackground', () => {
  const state: { rejections: unknown[]; lines: string[]; restore: () => void } = {
    rejections: [],
    lines: [],
    restore: () => undefined,
  }

  const onRejection = (reason: unknown): void => {
    state.rejections = [...state.rejections, reason]
  }

  beforeEach(() => {
    state.rejections = []
    state.lines = []
    const spies = [process.stdout, process.stderr].map((stream) =>
      spyOn(stream, 'write').mockImplementation((chunk) => {
        state.lines = [...state.lines, String(chunk)]
        return true
      })
    )
    state.restore = () => spies.forEach((spy) => spy.mockRestore())
    process.on('unhandledRejection', onRejection)
  })

  afterEach(() => {
    process.off('unhandledRejection', onRejection)
    state.restore()
  })

  const linesOf = (words: string) => state.lines.filter((line) => line.includes(words))

  test('a task a stopping server cuts off ends with one log line and no rejection', async () => {
    const mail = Promise.withResolvers<unknown>()
    runAuthTaskInBackground(mail.promise)
    expect(countBackgroundRuns()).toBe(1)

    await Effect.runPromise(drainBackgroundRuns(0))
    await settled()

    expect(countBackgroundRuns()).toBe(0)
    expect(state.rejections).toEqual([])
    expect(linesOf('cut off by the server stopping')).toHaveLength(1)
    expect(linesOf('a background auth task failed')).toEqual([])

    // The mail server answering after the stop has nobody left to tell.
    mail.reject(new Error('smtp closed'))
    await settled()
    expect(state.rejections).toEqual([])
  })

  test('a task that fails is logged with its own error, and rejects nothing', async () => {
    runAuthTaskInBackground(Promise.reject(new Error('smtp refused')))
    await settled()

    expect(state.rejections).toEqual([])
    expect(linesOf('a background auth task failed')).toHaveLength(1)
    expect(state.lines.join('\n')).toContain('smtp refused')
    expect(linesOf('cut off')).toEqual([])
  })
})
