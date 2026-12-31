/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  changesRecord,
  JUDGEMENT_WINDOW_MS,
  namedRecords,
  recordJudge,
} from './app-connection-follow'

describe('the threads a page names', () => {
  test('reads table:record pairs, each once, and skips what names no record', () => {
    expect(namedRecords('tickets:1,tickets:2,tickets:1,:3,costings:,bare')).toEqual([
      { table: 'tickets', recordId: '1' },
      { table: 'tickets', recordId: '2' },
    ])
  })

  test('names nothing when the page draws no thread', () => {
    expect(namedRecords(undefined)).toEqual([])
    expect(namedRecords('')).toEqual([])
  })

  test('follows at most thirty-two threads', () => {
    const many = Array.from({ length: 50 }, (_, index) => `tickets:${index + 1}`).join(',')
    expect(namedRecords(many)).toHaveLength(32)
  })
})

/** A judgement of her read that counts its database reads, answering `readable`. */
const counting = (readable: { value: boolean }) => {
  const reads = { count: 0 }
  return {
    reads,
    judge: async () => {
      reads.count += 1
      return readable.value
    },
  }
}

describe('her read of a followed record, judged before each frame', () => {
  const record = { table: 'costings', recordId: '1', pagePath: '/costing-thread' }
  const other = { table: 'costings', recordId: '2', pagePath: '/costing-thread' }

  test('a burst of frames about one record, with nothing changed, costs one judgement', async () => {
    const clock = { now: 1000 }
    const fake = counting({ value: true })
    const judge = recordJudge(fake.judge, { now: () => clock.now, stamp: () => 7 })
    await Promise.all(Array.from({ length: 20 }, () => judge.judge(record)))
    expect(fake.reads.count).toBe(1)
  })

  test('a frame after the window is judged again, and a withdrawn read refuses it', async () => {
    const clock = { now: 1000 }
    const readable = { value: true }
    const judge = recordJudge(async () => readable.value, { now: () => clock.now })
    expect(await judge.judge(record)).toBe(true)
    readable.value = false
    clock.now += JUDGEMENT_WINDOW_MS
    expect(await judge.judge(record)).toBe(false)
  })

  test('a change to the record drops the kept judgement: the next frame, inside the window, is judged afresh and refused', async () => {
    const clock = { now: 1000 }
    const readable = { value: true }
    const fake = counting(readable)
    const judge = recordJudge(fake.judge, { now: () => clock.now, stamp: () => 7 })
    expect(await judge.judge(record)).toBe(true)
    // The record is reassigned away from her, then a comment is posted 10 ms later.
    readable.value = false
    judge.forget(record)
    clock.now += 10
    expect(await judge.judge(record)).toBe(false)
    expect(fake.reads.count).toBe(2)
  })

  test('a change to one record keeps the judgement of another', async () => {
    const fake = counting({ value: true })
    const judge = recordJudge(fake.judge, { now: () => 1000, stamp: () => 7 })
    await judge.judge(record)
    await judge.judge(other)
    judge.forget(record)
    await judge.judge(other)
    expect(fake.reads.count).toBe(2)
    await judge.judge(record)
    expect(fake.reads.count).toBe(3)
  })

  test('a move of the identity stamp (her grant written, by whatever road) drops every kept judgement', async () => {
    const clock = { now: 1000 }
    const stamp = { value: 7 }
    const readable = { value: true }
    const fake = counting(readable)
    const judge = recordJudge(fake.judge, { now: () => clock.now, stamp: () => stamp.value })
    expect(await judge.judge(record)).toBe(true)
    expect(await judge.judge(other)).toBe(true)
    readable.value = false
    stamp.value = 8
    clock.now += 1
    expect(await judge.judge(record)).toBe(false)
    expect(await judge.judge(other)).toBe(false)
    expect(fake.reads.count).toBe(4)
  })

  test('a judgement that fails is a refusal', async () => {
    const judge = recordJudge(async () => {
      throw new Error('the database is gone')
    })
    expect(await judge.judge(record)).toBe(false)
  })
})

describe('a published table change, as it drops a kept judgement', () => {
  const record = { table: 'costings', recordId: '12' }

  test('a change naming the record touches it, whatever its kind', () => {
    for (const event of ['update', 'delete', 'insert']) {
      expect(
        changesRecord({ type: 'change', event, table: 'costings', recordId: '12' }, record)
      ).toBe(true)
    }
    expect(
      changesRecord({ type: 'change', event: 'update', table: 'costings', recordId: 12 }, record)
    ).toBe(true)
  })

  test('a bulk change of its table touches it', () => {
    expect(changesRecord({ type: 'resync', table: 'costings' }, record)).toBe(true)
  })

  test('a change of another record, or of another table, does not', () => {
    expect(changesRecord({ type: 'change', table: 'costings', recordId: '13' }, record)).toBe(false)
    expect(changesRecord({ type: 'change', table: 'quotes', recordId: '12' }, record)).toBe(false)
    expect(changesRecord({ type: 'resync', table: 'quotes' }, record)).toBe(false)
  })
})
