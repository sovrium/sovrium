/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  FRESH_BUDGET,
  makeSourceGate,
  MAX_PAGE_BYTES,
  MAX_ROW_BYTES,
  spendOn,
} from './sql-source-gate'

describe('the source gate', () => {
  test('admits pool.max statements at once and queues four times as many', async () => {
    const gate = makeSourceGate(2)
    const far = Date.now() + 60_000
    expect(await gate.acquire(far)).toBe('admitted')
    expect(await gate.acquire(far)).toBe('admitted')
    const waiting = Array.from({ length: 8 }, () => gate.acquire(far))
    expect(gate.load()).toEqual({ running: 2, waiting: 8 })
    expect(await gate.acquire(far)).toBe('busy')
    gate.release()
    expect(await waiting[0]).toBe('admitted')
    expect(gate.load()).toEqual({ running: 2, waiting: 7 })
  })

  test('a waiter gives up at its deadline, or when its caller goes away', async () => {
    const gate = makeSourceGate(1)
    expect(await gate.acquire(Date.now() + 60_000)).toBe('admitted')
    const startedAt = Date.now()
    expect(await gate.acquire(Date.now() + 50)).toBe('late')
    expect(Date.now() - startedAt).toBeLessThan(1000)
    const caller = new AbortController()
    const leaving = gate.acquire(Date.now() + 60_000, caller.signal)
    caller.abort()
    expect(await leaving).toBe('gone')
    expect(gate.load()).toEqual({ running: 1, waiting: 0 })
    gate.release()
    expect(gate.load()).toEqual({ running: 0, waiting: 0 })
  })
})

describe('the byte budget', () => {
  test('counts rows as they arrive and stops at a row over 1 MiB', () => {
    const small = spendOn(FRESH_BUDGET, [['a'], ['b']])
    expect(small.over).toBe(false)
    expect(small.spent).toBeGreaterThan(0)
    expect(spendOn(small, [['x'.repeat(MAX_ROW_BYTES + 1)]]).over).toBe(true)
  })

  test('stops a page past 64 MiB across batches, never after the whole result', () => {
    const batch = Array.from({ length: 64 }, () => ['x'.repeat(MAX_ROW_BYTES - 64)])
    const first = spendOn(FRESH_BUDGET, batch)
    expect(first.over).toBe(false)
    const second = spendOn(first, [['x'.repeat(4096)]])
    expect(second.over).toBe(second.spent > MAX_PAGE_BYTES)
    expect(spendOn(second, batch).over).toBe(true)
  })
})
