/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { tickOf, yieldsTickToEarlierEntry } from './cron-tick-service'

const everyFourSeconds = { expression: '*/4 * * * * *', timezone: 'UTC' }
const everyTwoSeconds = { expression: '*/2 * * * * *', timezone: 'UTC' }
const sevenAmParis = { expression: '0 7 * * *', timezone: 'Europe/Paris' }
const everyMinute = { expression: '* * * * *', timezone: 'UTC' }

const at = (iso: string): Date => new Date(iso)

describe('tickOf', () => {
  test('rounds a wake-up a few milliseconds off either side to its second', () => {
    expect(tickOf(at('2026-10-08T09:00:04.003Z')).toISOString()).toBe('2026-10-08T09:00:04.000Z')
    expect(tickOf(at('2026-10-08T09:00:03.998Z')).toISOString()).toBe('2026-10-08T09:00:04.000Z')
  })
})

describe('yieldsTickToEarlierEntry', () => {
  const shelfCount = [everyFourSeconds, everyTwoSeconds]

  test('the first entry never yields', () => {
    expect(yieldsTickToEarlierEntry(shelfCount, 0, at('2026-10-08T09:00:04Z'))).toBe(false)
  })

  test('a later entry yields a tick an earlier entry shares', () => {
    expect(yieldsTickToEarlierEntry(shelfCount, 1, at('2026-10-08T09:00:04Z'))).toBe(true)
  })

  test('a later entry keeps a tick no earlier entry falls due at', () => {
    expect(yieldsTickToEarlierEntry(shelfCount, 1, at('2026-10-08T09:00:06Z'))).toBe(false)
  })

  test('a five-field schedule is due at second 0 of its minute, in its own timezone', () => {
    const digest = [sevenAmParis, everyMinute]
    // 07:00 in Paris is 05:00 UTC in October (CEST).
    expect(yieldsTickToEarlierEntry(digest, 1, at('2026-10-08T05:00:00Z'))).toBe(true)
    expect(yieldsTickToEarlierEntry(digest, 1, at('2026-10-08T07:00:00Z'))).toBe(false)
    expect(yieldsTickToEarlierEntry(digest, 1, at('2026-10-08T05:01:00Z'))).toBe(false)
  })

  test('an expression that no longer parses never takes a tick', () => {
    const broken = [{ expression: 'not a schedule', timezone: 'UTC' }, everyTwoSeconds]
    expect(yieldsTickToEarlierEntry(broken, 1, at('2026-10-08T09:00:04Z'))).toBe(false)
  })
})
