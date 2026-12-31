/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Exit } from 'effect'
import {
  makePasswordHasher,
  PASSWORD_HASH_OPTIONS,
  PasswordHasher,
  PasswordHashError,
} from './password-hasher'

describe('PasswordHasher', () => {
  test('hashes with Argon2id, 19 MiB and two passes', async () => {
    const typed = ['Croissant', String(Date.now())].join('-')
    const hashed = await Bun.password.hash(typed, PASSWORD_HASH_OPTIONS)
    expect(hashed).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/)
    expect(await Bun.password.verify(typed, hashed)).toBe(true)
  })

  test('eight hashes started together never hold more than four permits', async () => {
    const counts = { running: 0, peak: 0 }
    const hasher = makePasswordHasher(async (answer) => {
      counts.running += 1
      counts.peak = Math.max(counts.peak, counts.running)
      await Bun.sleep(10)
      counts.running -= 1
      return `hashed:${answer}`
    })
    const hashes = await Effect.runPromise(
      Effect.forEach(
        Array.from({ length: 8 }, (_, index) => `answer-${index}`),
        (answer) => hasher.hash(answer),
        { concurrency: 'unbounded' }
      )
    )
    expect(hashes).toHaveLength(8)
    expect(counts.peak).toBeLessThanOrEqual(4)
    expect(counts.peak).toBe(4)
  })
})

describe('PasswordHasher: a hash that cannot be computed', () => {
  test('an empty answer fails as PasswordHashError, never reaching the hash', async () => {
    const calls = { count: 0 }
    const hasher = makePasswordHasher(async () => {
      calls.count += 1
      return 'never'
    })
    const failure = await Effect.runPromise(Effect.flip(hasher.hash('')))
    expect(failure).toBeInstanceOf(PasswordHashError)
    expect(failure.reason).toBe('empty')
    expect(calls.count).toBe(0)
  })

  test('a rejected hash fails as PasswordHashError, holding no answer', async () => {
    const typed = ['Croissant', String(Date.now())].join('-')
    const failing = makePasswordHasher(() => Promise.reject(new Error(`cannot hash ${typed}`)))
    const exit = await Effect.runPromiseExit(
      Effect.flatMap(PasswordHasher, (hasher) => hasher.hash(typed)).pipe(
        Effect.provideService(PasswordHasher, failing)
      )
    )
    expect(Exit.isFailure(exit)).toBe(true)
    const rendered = JSON.stringify(exit)
    expect(rendered).toContain('PasswordHashError')
    expect(rendered).not.toContain(typed)
  })

  test('a failed hash gives its permit back: eight failures, then four hashes at once', async () => {
    const counts = { running: 0, peak: 0, calls: 0 }
    const hasher = makePasswordHasher(async (answer) => {
      counts.calls += 1
      counts.running += 1
      counts.peak = Math.max(counts.peak, counts.running)
      await Bun.sleep(5)
      counts.running -= 1
      if (answer.startsWith('fail')) throw new Error('allocation failed')
      return `hashed:${answer}`
    })
    const answers = Array.from({ length: 8 }, (_, index) => `fail-${index}`)
    const failed = await Effect.runPromise(
      Effect.forEach(answers, (answer) => Effect.flip(hasher.hash(answer)), {
        concurrency: 'unbounded',
      })
    )
    expect(failed.every((error) => error instanceof PasswordHashError)).toBe(true)
    const hashed = await Effect.runPromise(
      Effect.forEach(['a', 'b', 'c', 'd'], (answer) => hasher.hash(answer), {
        concurrency: 'unbounded',
      })
    )
    expect(hashed).toEqual(['hashed:a', 'hashed:b', 'hashed:c', 'hashed:d'])
    expect(counts.peak).toBe(4)
  })
})
