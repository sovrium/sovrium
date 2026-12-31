/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { bestEffort } from './best-effort'
import type { BestEffortLog } from './best-effort'

interface Logged {
  readonly message: string
  readonly cause: unknown
  readonly attributes: unknown
}

/** A sink that records what it was handed, instead of writing it. */
const recorder = (): { readonly log: BestEffortLog; readonly lines: Logged[] } => {
  const lines: Logged[] = []
  return {
    lines,
    log: (message, cause, attributes) => {
      lines.push({ message, cause, attributes })
    },
  }
}

describe('bestEffort — promise flavour', () => {
  test('answers the value and logs nothing when the promise resolves', async () => {
    const { log, lines } = recorder()
    expect(await bestEffort('source failed', {}, log).promise(Promise.resolve([1]), [])).toEqual([
      1,
    ])
    expect(lines).toEqual([])
  })

  test('logs the rejection under the label and attributes, then answers the fallback', async () => {
    const { log, lines } = recorder()
    const cause = new Error('connection refused')
    const answer = await bestEffort('source failed', { source: 'users' }, log).promise(
      Promise.reject(cause),
      []
    )
    expect(answer).toEqual([])
    expect(lines).toEqual([{ message: 'source failed', cause, attributes: { source: 'users' } }])
  })

  test('answers undefined when no fallback is given', async () => {
    const { log, lines } = recorder()
    expect(await bestEffort('x', {}, log).promise(Promise.reject(new Error('no')))).toBeUndefined()
    expect(lines).toHaveLength(1)
  })
})

describe('bestEffort — effect flavour', () => {
  test('answers the value and logs nothing when the program succeeds', async () => {
    const { log, lines } = recorder()
    const answer = await Effect.runPromise(
      Effect.succeed('ok').pipe(bestEffort('x', {}, log).effect('fallback'))
    )
    expect(answer).toBe('ok')
    expect(lines).toEqual([])
  })

  test('logs a typed failure before answering the fallback', async () => {
    const { log, lines } = recorder()
    const answer = await Effect.runPromise(
      Effect.fail('boom').pipe(bestEffort('write failed', { id: '7' }, log).effect(undefined))
    )
    expect(answer).toBeUndefined()
    expect(lines).toHaveLength(1)
    expect(lines[0]?.message).toBe('write failed')
    expect(String(lines[0]?.cause)).toContain('boom')
    expect(lines[0]?.attributes).toEqual({ id: '7' })
  })

  test('logs a defect too, which a typed-error tap would miss', async () => {
    const { log, lines } = recorder()
    const answer = await Effect.runPromise(
      Effect.die(new Error('bug')).pipe(bestEffort('read failed', {}, log).effect([]))
    )
    expect(answer).toEqual([])
    expect(lines).toHaveLength(1)
    expect(String(lines[0]?.cause)).toContain('bug')
  })
})
