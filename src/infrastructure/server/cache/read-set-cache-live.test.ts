/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { ReadSetCache } from '@/application/ports/services/read-set-cache'
import {
  READ_SET_CACHE_BUDGET_BYTES,
  READ_SET_CACHE_CEILING_MS,
  READ_SET_CACHE_ENABLED,
  READ_SET_CACHE_MAX_ENTRY_BYTES,
  makeReadSetStore,
  readSetCacheLayerFor,
  readsFromReplicas,
} from './read-set-cache-live'

const run = <A, E>(effect: Effect.Effect<A, E>): A => Effect.runSync(effect)

/** A store over a small budget and a clock the test moves. */
const storeOf = (budgetBytes = 1000) => {
  const clock = { now: 0 }
  const hits: string[] = []
  const store = makeReadSetStore({
    configChecksumOf: () => 'digest',
    budgetBytes,
    now: () => clock.now,
    onHit: (label) => hits.push(label),
  })
  const put = (key: string, answer: string) => run(store.cache.store(key, answer))
  const get = (key: string) => run(store.cache.lookup(key, `table-of-${key}`))
  return { store, clock, hits, put, get }
}

describe('the constants', () => {
  test('32 MB per process, a quarter of it per answer, five minutes at most', () => {
    expect(READ_SET_CACHE_BUDGET_BYTES).toBe(32 * 1024 * 1024)
    expect(READ_SET_CACHE_MAX_ENTRY_BYTES).toBe(8 * 1024 * 1024)
    expect(READ_SET_CACHE_CEILING_MS).toBe(300_000)
  })
})

describe('makeReadSetStore', () => {
  test('an answer kept is answered back, and a hit is told with what was read', () => {
    const { put, get, hits } = storeOf()
    expect(get('a')).toBeUndefined()
    put('a', 'answer')
    expect(get('a')).toBe('answer')
    expect(hits).toEqual(['table-of-a'])
  })

  test('the bytes held count a key and its answer at two bytes a character', () => {
    const { store, put } = storeOf()
    put('ab', 'cdef')
    expect(store.heldBytes()).toBe(12)
    put('ab', 'c')
    expect(store.heldBytes()).toBe(6)
    expect(store.size()).toBe(1)
  })

  test('the least recently used answer leaves first when the budget is full', () => {
    const { store, put, get } = storeOf(1000)
    // Each entry weighs 2 * (1 + 99) = 200 bytes: five fill the budget.
    for (const key of ['a', 'b', 'c', 'd', 'e']) put(key, 'x'.repeat(99))
    expect(store.heldBytes()).toBe(1000)
    // `a` is used again, so `b` is now the least recently used.
    expect(get('a')).toBeDefined()
    put('f', 'x'.repeat(99))
    expect(get('b')).toBeUndefined()
    expect(get('a')).toBeDefined()
    expect(get('f')).toBeDefined()
    expect(store.heldBytes()).toBeLessThanOrEqual(1000)
  })

  test('an answer above a quarter of the budget is not kept, and evicts nothing', () => {
    const { store, put, get } = storeOf(1000)
    put('small', 'x')
    put('big', 'x'.repeat(125))
    expect(get('big')).toBeUndefined()
    expect(get('small')).toBe('x')
    expect(store.size()).toBe(1)
  })

  test('an answer is forgotten at its ceiling, whatever happened', () => {
    const { store, clock, put, get } = storeOf()
    put('a', 'answer')
    clock.now = READ_SET_CACHE_CEILING_MS - 1
    expect(get('a')).toBe('answer')
    clock.now = READ_SET_CACHE_CEILING_MS
    expect(get('a')).toBeUndefined()
    expect(store.size()).toBe(0)
    expect(store.heldBytes()).toBe(0)
  })

  test('a hit does not make an answer younger', () => {
    const { clock, put, get } = storeOf()
    put('a', 'answer')
    clock.now = READ_SET_CACHE_CEILING_MS - 1
    expect(get('a')).toBe('answer')
    clock.now = READ_SET_CACHE_CEILING_MS + 1
    expect(get('a')).toBeUndefined()
  })

  test('clearing empties it', () => {
    const { store, put, get } = storeOf()
    put('a', 'answer')
    store.clear()
    expect(get('a')).toBeUndefined()
    expect(store.heldBytes()).toBe(0)
  })

  test('it reads generations from the clock it is handed', () => {
    const store = makeReadSetStore({
      configChecksumOf: () => 'd',
      generationOf: (_app, table) => table.length,
    })
    expect(store.cache.generationOf('app', 'deals')).toBe(5)
    expect(store.cache.keeps).toBe(true)
    expect(store.cache.configChecksumOf({})).toBe('d')
  })
})

const LEDGER = { name: 'ledger', tables: [] }

/** What a store built by `layer` keeps of one answer offered to it. */
const keptBy = (layer: ReturnType<typeof readSetCacheLayerFor>) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const cache = yield* ReadSetCache
        yield* cache.store('k', 'v')
        return {
          keeps: cache.keeps,
          kept: yield* cache.lookup('k', 't'),
          digest: cache.configChecksumOf(LEDGER),
          again: cache.configChecksumOf(LEDGER),
          reloaded: cache.configChecksumOf({ ...LEDGER, tables: [{ name: 't' }] }),
        }
      }).pipe(Effect.provide(layer))
    )
  )

describe('the layers', () => {
  test('a server’s own boot keeps answers, each under the digest of the app it was asked of', async () => {
    const kept = await keptBy(readSetCacheLayerFor({ atServerBoot: true }, true))
    expect(kept.keeps).toBe(true)
    expect(kept.kept).toBe('v')
    expect(kept.digest).toMatch(/^[0-9a-f]{64}$/)
    // A config applied to the running server is another app: another digest.
    expect(kept.reloaded).not.toBe(kept.digest)
    expect(kept.again).toBe(kept.digest)
  })

  test('any other process keeps nothing', async () => {
    const kept = await keptBy(readSetCacheLayerFor({}, true))
    expect(kept.keeps).toBe(false)
    expect(kept.kept).toBeUndefined()
  })

  test('a server keeps answers by default, and nothing when the store is switched off', async () => {
    expect(READ_SET_CACHE_ENABLED).toBe(true)
    expect((await keptBy(readSetCacheLayerFor({ atServerBoot: true }))).keeps).toBe(true)
    const kept = await keptBy(readSetCacheLayerFor({ atServerBoot: true }, false))
    expect(kept.keeps).toBe(false)
    expect(kept.kept).toBeUndefined()
  })

  test('a server reading from replicas keeps nothing', async () => {
    const primary = { DATABASE_URL: 'postgresql://app@db.example/app' }
    const replicas = {
      ...primary,
      DATABASE_READ_REPLICA_URLS: 'postgresql://app@replica.example/app',
    }
    expect(readsFromReplicas(primary)).toBe(false)
    expect(readsFromReplicas(replicas)).toBe(true)
    // SQLite has no replica: the variable alone changes nothing there.
    expect(
      readsFromReplicas({ DATABASE_READ_REPLICA_URLS: replicas.DATABASE_READ_REPLICA_URLS })
    ).toBe(false)
    expect((await keptBy(readSetCacheLayerFor({ atServerBoot: true }, true, primary))).keeps).toBe(
      true
    )
    const kept = await keptBy(readSetCacheLayerFor({ atServerBoot: true }, true, replicas))
    expect(kept.keeps).toBe(false)
    expect(kept.kept).toBeUndefined()
  })

  test('with no layer at all, nothing is kept', () => {
    const cache = run(Effect.map(ReadSetCache, (installed) => installed))
    expect(cache.keeps).toBe(false)
    expect(run(cache.lookup('k', 't'))).toBeUndefined()
  })
})
