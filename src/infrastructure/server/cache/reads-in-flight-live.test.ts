/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Exit } from 'effect'
import { makeReadsInFlight, type HeldBounds } from './reads-in-flight-live'
import type { HeldFor, SharedAnswer } from '@/application/ports/services/reads-in-flight'

/** Run `text` as the computation of `key`, held for `heldFor` when given. */
const settle = (
  store: ReturnType<typeof makeReadsInFlight>,
  key: string,
  text: string,
  heldFor?: HeldFor
) =>
  Effect.runPromise(
    store.lead(
      key,
      'stamp-1',
      Effect.succeed<SharedAnswer>({
        answer: () => Promise.resolve(text),
        left: false,
        ...(heldFor === undefined ? {} : { heldFor }),
      })
    )
  )

/** The text a held entry under `key` hands over, or `undefined` when nothing is held there. */
const heldText = async (
  store: ReturnType<typeof makeReadsInFlight>,
  key: string
): Promise<string | undefined> => {
  const found = store.held(key, 'marta')
  if (found === undefined) return undefined
  const outcome = await Effect.runPromise(found.settled)
  return outcome !== undefined && Exit.isSuccess(outcome)
    ? await outcome.value.answer?.()
    : undefined
}

const forMarta = (until: AbortSignal = new AbortController().signal): HeldFor => ({
  owner: 'marta',
  until,
})

describe('makeReadsInFlight: late page answers', () => {
  test('a computation in time leaves nothing behind it', async () => {
    const store = makeReadsInFlight()
    await settle(store, 'orders', 'rows')
    expect(store.find('orders')).toBeUndefined()
  })

  test('a late page read leaves its answer, under its stamp, for its one reader, apart from the computations in flight', async () => {
    const store = makeReadsInFlight()
    await settle(store, 'orders', 'rows', forMarta())
    expect(store.find('orders')).toBeUndefined()
    expect(store.held('orders', 'noor')).toBeUndefined()
    expect(store.held('orders', 'marta')?.stamp).toBe('stamp-1')
    expect(await heldText(store, 'orders')).toBe('rows')
  })

  test('a computation under the same key, started while her answer is held, leaves it in place', async () => {
    const store = makeReadsInFlight()
    await settle(store, 'orders', 'rows', forMarta())
    await settle(store, 'orders', 'rows again')
    expect(await heldText(store, 'orders')).toBe('rows')
  })

  test('is let go once dropped, and a stale entry is never dropped in place of the one there now', async () => {
    const store = makeReadsInFlight()
    await settle(store, 'orders', 'rows', forMarta())
    const first = store.held('orders', 'marta')!
    store.drop(first)
    expect(store.held('orders', 'marta')).toBeUndefined()
    await settle(store, 'orders', 'rows again', forMarta())
    store.drop(first)
    expect(await heldText(store, 'orders')).toBe('rows again')
  })

  test("is let go when its page's wait ends, and never held once it has", async () => {
    const store = makeReadsInFlight()
    const wait = new AbortController()
    await settle(store, 'orders', 'rows', forMarta(wait.signal))
    wait.abort()
    expect(store.held('orders', 'marta')).toBeUndefined()
    await settle(store, 'orders', 'rows', forMarta(wait.signal))
    expect(store.held('orders', 'marta')).toBeUndefined()
  })

  test('holds no more answers, nor characters, than its bounds, and frees them as they go', async () => {
    const bounds: HeldBounds = { answers: 2, characters: 10 }
    const store = makeReadsInFlight(bounds)
    await settle(store, 'a', 'four', forMarta())
    await settle(store, 'b', 'four', forMarta())
    await settle(store, 'c', 'four', forMarta())
    expect([
      await heldText(store, 'a'),
      await heldText(store, 'b'),
      store.held('c', 'marta'),
    ]).toEqual(['four', 'four', undefined])
    store.drop(store.held('a', 'marta')!)
    // One place is free, but 4 + 7 characters pass the bound: not held.
    await settle(store, 'c', 'sevenxx', forMarta())
    expect(store.held('c', 'marta')).toBeUndefined()
    await settle(store, 'c', 'six666', forMarta())
    expect(await heldText(store, 'c')).toBe('six666')
  })

  test('a reader who left holds nothing', async () => {
    const store = makeReadsInFlight()
    await Effect.runPromise(
      store.lead(
        'orders',
        'stamp-1',
        Effect.succeed<SharedAnswer>({
          answer: () => Promise.resolve('rows'),
          left: true,
          heldFor: forMarta(),
        })
      )
    )
    expect(store.held('orders', 'marta')).toBeUndefined()
  })

  test('a page read that settled before its page said it was late is held when the page says so, and only then', async () => {
    const store = makeReadsInFlight()
    const says: { hold?: (heldFor: HeldFor) => void } = {}
    await Effect.runPromise(
      store.lead(
        'orders',
        'stamp-1',
        Effect.succeed<SharedAnswer>({
          answer: () => Promise.resolve('rows'),
          left: false,
          heldOnceLate: (hold) => {
            says.hold = hold
          },
        })
      )
    )
    expect(store.held('orders', 'marta')).toBeUndefined()
    says.hold?.(forMarta())
    await Promise.resolve()
    expect(store.held('orders', 'marta')?.stamp).toBe('stamp-1')
    expect(await heldText(store, 'orders')).toBe('rows')
  })

  test("a page read said late once its page's wait has ended holds nothing", async () => {
    const store = makeReadsInFlight()
    const says: { hold?: (heldFor: HeldFor) => void } = {}
    await Effect.runPromise(
      store.lead(
        'orders',
        'stamp-1',
        Effect.succeed<SharedAnswer>({
          answer: () => Promise.resolve('rows'),
          left: false,
          heldOnceLate: (hold) => {
            says.hold = hold
          },
        })
      )
    )
    const wait = new AbortController()
    wait.abort()
    says.hold?.(forMarta(wait.signal))
    await Promise.resolve()
    expect(store.held('orders', 'marta')).toBeUndefined()
  })
})
