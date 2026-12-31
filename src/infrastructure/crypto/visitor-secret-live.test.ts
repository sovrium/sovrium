/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { VisitorSecret } from '@/application/ports/services/visitor-secret'
import { VisitorSecretLive } from './visitor-secret-live'

/** Ask one freshly built service for the keys of the given days, in order. */
const keysFor = (days: readonly string[]): Promise<readonly CryptoKey[]> =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const service = yield* VisitorSecret
        return yield* Effect.forEach(days, (day) => service.keyFor(day))
      }).pipe(Effect.provide(VisitorSecretLive))
    )
  )

const MESSAGE = new TextEncoder().encode('2026-10-31|203.0.113.17|curl/8')

/** What a key signs the fixed message to: two keys sign alike only if they are the same secret. */
const signature = async (key: CryptoKey): Promise<string> =>
  Buffer.from(await crypto.subtle.sign('HMAC', key, MESSAGE)).toString('hex')

describe('VisitorSecretLive', () => {
  test('hands out a non-extractable signing key and no bytes', async () => {
    const [key] = await keysFor(['2026-10-31'])
    expect(key).toBeInstanceOf(CryptoKey)
    expect(key?.extractable).toBe(false)
    expect(key?.usages).toEqual(['sign'])
    expect(key?.algorithm).toMatchObject({ name: 'HMAC', hash: { name: 'SHA-256' }, length: 256 })
    await expect(crypto.subtle.exportKey('raw', key as CryptoKey)).rejects.toThrow()
  })

  test('hands out one key for the whole of a day', async () => {
    const [first, second] = await keysFor(['2026-10-31', '2026-10-31'])
    expect(second).toBe(first as CryptoKey)
  })

  test('starts a new key when the day changes', async () => {
    const [today, tomorrow, again] = await keysFor(['2026-10-31', '2026-11-01', '2026-11-01'])
    expect(await signature(tomorrow as CryptoKey)).not.toBe(await signature(today as CryptoKey))
    expect(again).toBe(tomorrow as CryptoKey)
  })

  test('leaves the previous day whole for a request still holding it after midnight', async () => {
    const [before, after] = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const service = yield* VisitorSecret
          const yesterday = yield* service.keyFor('2026-10-31')
          // effect-promise: total -- signing with a key the service just handed out cannot reject.
          const first = yield* Effect.promise(() => signature(yesterday))
          yield* service.keyFor('2026-11-01')
          // effect-promise: total -- as above; the rotation must not have touched the key.
          const second = yield* Effect.promise(() => signature(yesterday))
          return [first, second] as const
        }).pipe(Effect.provide(VisitorSecretLive))
      )
    )
    expect(after).toBe(before)
  })

  test('answers an earlier day with a one-off key and keeps the current day', async () => {
    const [current, earlier, earlierAgain, currentAgain] = await keysFor([
      '2026-11-01',
      '2026-10-31',
      '2026-10-31',
      '2026-11-01',
    ])
    expect(earlier).not.toBe(current as CryptoKey)
    expect(await signature(earlierAgain as CryptoKey)).not.toBe(
      await signature(earlier as CryptoKey)
    )
    expect(currentAgain).toBe(current as CryptoKey)
  })

  test('agrees on one key when requests ask for a new day concurrently', async () => {
    const keys = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const service = yield* VisitorSecret
          return yield* Effect.forEach(
            Array.from({ length: 8 }, () => '2026-11-01'),
            (day) => service.keyFor(day),
            { concurrency: 'unbounded' }
          )
        }).pipe(Effect.provide(VisitorSecretLive))
      )
    )
    expect(new Set(keys).size).toBe(1)
  })

  test('gives each build its own key, so a restart starts afresh', async () => {
    const [first] = await keysFor(['2026-10-31'])
    const [second] = await keysFor(['2026-10-31'])
    expect(await signature(second as CryptoKey)).not.toBe(await signature(first as CryptoKey))
  })
})
