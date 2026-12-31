/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { createConfirmationStore, type OwnedConfirmation } from './chat-confirmation-store'

interface Entry extends OwnedConfirmation {
  readonly label: string
}

const storeAt = (clock: { at: number }, maxEntries = 10, ttlMs = 1000) => {
  const store = createConfirmationStore<Entry>({ maxEntries, now: () => clock.at })
  return {
    put: (token: string, entry: Entry) => store.put(token, entry, ttlMs),
    take: (token: string, presenterUserId: string) => store.take(token, presenterUserId, ttlMs),
    size: store.size,
  }
}

describe('createConfirmationStore', () => {
  test('redeems a token for the person it was issued to, once', () => {
    const clock = { at: 0 }
    const store = storeAt(clock)
    store.put('t1', { userId: 'nadia', issuedAt: 0, label: 'delete drafts' })
    expect(store.take('t1', 'nadia')?.label).toBe('delete drafts')
    expect(store.take('t1', 'nadia')).toBeUndefined()
  })

  test('answers a token presented by someone else as unknown, and keeps it for its owner', () => {
    const clock = { at: 0 }
    const store = storeAt(clock)
    store.put('t1', { userId: 'nadia', issuedAt: 0, label: 'delete drafts' })
    expect(store.take('t1', 'marc')).toBeUndefined()
    expect(store.size()).toBe(1)
    expect(store.take('t1', 'nadia')?.label).toBe('delete drafts')
  })

  test('drops an expired token on lookup', () => {
    const clock = { at: 0 }
    const store = storeAt(clock)
    store.put('t1', { userId: 'nadia', issuedAt: 0, label: 'a' })
    clock.at = 1001
    expect(store.take('t1', 'nadia')).toBeUndefined()
    expect(store.size()).toBe(0)
  })

  test('sweeps expired tokens on insert', () => {
    const clock = { at: 0 }
    const store = storeAt(clock)
    store.put('t1', { userId: 'nadia', issuedAt: 0, label: 'a' })
    store.put('t2', { userId: 'marc', issuedAt: 0, label: 'b' })
    clock.at = 2000
    store.put('t3', { userId: 'nadia', issuedAt: 2000, label: 'c' })
    expect(store.size()).toBe(1)
  })

  test('evicts the oldest token past the cap', () => {
    const clock = { at: 0 }
    const store = storeAt(clock, 2)
    store.put('t1', { userId: 'u', issuedAt: 0, label: 'a' })
    store.put('t2', { userId: 'u', issuedAt: 0, label: 'b' })
    store.put('t3', { userId: 'u', issuedAt: 0, label: 'c' })
    expect(store.size()).toBe(2)
    expect(store.take('t1', 'u')).toBeUndefined()
    expect(store.take('t2', 'u')?.label).toBe('b')
    expect(store.take('t3', 'u')?.label).toBe('c')
  })
})
