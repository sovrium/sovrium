/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Exit } from 'effect'
import { StorageError } from '@/application/ports/services/storage-service'
import { identityOnceCatalogReachable } from './local-store-deferral'
import { StoreCatalogUnreachable } from './local-store-preparation'

/** A preparation answering each call with the next outcome, counting its calls. */
const scripted = (outcomes: readonly ('unreachable' | 'broken' | string)[]) => {
  const calls = { count: 0 }
  const prepare: Effect.Effect<string, StorageError | StoreCatalogUnreachable> = Effect.suspend(
    () => {
      const outcome = outcomes[Math.min(calls.count, outcomes.length - 1)] ?? 'broken'
      calls.count += 1
      if (outcome === 'unreachable')
        return Effect.fail<StorageError | StoreCatalogUnreachable>(
          new StoreCatalogUnreachable({ cause: 'refused' })
        )
      if (outcome === 'broken') return Effect.fail(new StorageError({ cause: 'bad mark' }))
      return Effect.succeed(outcome)
    }
  )
  return { prepare, calls }
}

describe('a local store prepared once its database answers', () => {
  test('a store prepared at start keeps that identity', async () => {
    const { prepare, calls } = scripted(['local:a'])
    const identity = await Effect.runPromise(identityOnceCatalogReachable(prepare))
    expect(await Effect.runPromise(identity)).toBe('local:a')
    expect(calls.count).toBe(1)
  })

  test('any other failure at start still fails the start', async () => {
    const { prepare } = scripted(['broken'])
    const started = await Effect.runPromiseExit(identityOnceCatalogReachable(prepare))
    expect(Exit.isFailure(started)).toBe(true)
  })

  test('an unreachable database starts the store, which is prepared on use until it succeeds', async () => {
    const { prepare, calls } = scripted(['unreachable', 'unreachable', 'local:b'])
    // WHEN: the database cannot be reached at start
    const identity = await Effect.runPromise(identityOnceCatalogReachable(prepare))
    // THEN: a use while it is still down fails as a storage error
    const early = await Effect.runPromiseExit(identity)
    expect(Exit.isFailure(early)).toBe(true)
    expect(JSON.stringify(early)).toContain('StorageError')
    // AND: once it answers, the identity is prepared and kept
    expect(await Effect.runPromise(identity)).toBe('local:b')
    expect(await Effect.runPromise(identity)).toBe('local:b')
    expect(calls.count).toBe(3)
  })
})
