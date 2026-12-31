/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { checkAndRecordDedup, createDedupStore } from './webhook-dedup'

describe('createDedupStore', () => {
  test('a key seen within its window is a duplicate, and is new again after it', () => {
    const store = createDedupStore()
    expect(store.seen('order-1', 1000, 0)).toBe(false)
    expect(store.seen('order-1', 1000, 999)).toBe(true)
    expect(store.seen('order-1', 1000, 1000)).toBe(false)
  })

  test('forgets every expired key on a later write', () => {
    const store = createDedupStore()
    Array.from({ length: 50 }, (_, index) => store.seen(`key-${String(index)}`, 1000, 0))
    expect(store.size()).toBe(50)
    store.seen('fresh', 1000, 5000)
    expect(store.size()).toBe(1)
  })

  test('never holds more than its ceiling, forgetting the oldest key first', () => {
    const store = createDedupStore(3)
    ;['a', 'b', 'c', 'd'].forEach((key) => store.seen(key, 60_000, 0))
    expect(store.size()).toBe(3)
    expect(store.seen('a', 60_000, 1)).toBe(false)
    expect(store.seen('d', 60_000, 2)).toBe(true)
  })

  test('a key of any length is held under a fixed-size digest', () => {
    const store = createDedupStore()
    const huge = 'x'.repeat(1_000_000)
    expect(store.seen(huge, 1000, 0)).toBe(false)
    expect(store.seen(huge, 1000, 1)).toBe(true)
    expect(store.seen(`${huge}y`, 1000, 2)).toBe(false)
  })
})

/** Whether the same request, sent for this organisation, was already seen. */
const received = (organizationId?: string) =>
  checkAndRecordDedup({
    automationName: 'register-order',
    trigger: { type: 'webhook', deduplicationKey: 'ORD-1' } as never,
    triggerData: { body: {} } as never,
    templates: { render: (text: string) => text } as never,
    organizationId,
  }).isDuplicate

describe('checkAndRecordDedup', () => {
  test('takes the same key sent for two organisations as two requests', () => {
    expect([received('org-a'), received('org-b'), received()]).toEqual([false, false, false])
    expect([received('org-a'), received('org-b'), received()]).toEqual([true, true, true])
  })
})
