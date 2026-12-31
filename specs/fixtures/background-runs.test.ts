/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { drainTimeoutMessage, inFlightOf, pollUntilDrained } from './background-runs'

/** A clock that advances only when the wait sleeps, so no test waits for real. */
const fakeClock = () => {
  let time = 0
  const pauses: number[] = []
  return {
    pauses,
    now: () => time,
    sleep: async (ms: number) => {
      pauses.push(ms)
      time += ms
    },
  }
}

/** A read that answers `counts` in order, repeating the last one. */
const reads = (counts: readonly number[]) => {
  let index = 0
  return async () => counts[Math.min(index++, counts.length - 1)] ?? 0
}

/** A read of a closed route. */
const closed = async (): Promise<number> => {
  throw new Error('route closed')
}

describe('inFlightOf', () => {
  test('reads a non-negative integer count', () => {
    expect(inFlightOf({ inFlight: 0 })).toBe(0)
    expect(inFlightOf({ inFlight: 3 })).toBe(3)
  })

  test('refuses a body that carries no usable count', () => {
    expect(inFlightOf(undefined)).toBeUndefined()
    expect(inFlightOf(null)).toBeUndefined()
    expect(inFlightOf('<html>not found</html>')).toBeUndefined()
    expect(inFlightOf({})).toBeUndefined()
    expect(inFlightOf({ inFlight: '0' })).toBeUndefined()
    expect(inFlightOf({ inFlight: -1 })).toBeUndefined()
    expect(inFlightOf({ inFlight: 1.5 })).toBeUndefined()
  })
})

describe('pollUntilDrained', () => {
  test('returns at the first read of 0 without sleeping', async () => {
    const clock = fakeClock()
    await pollUntilDrained(reads([0]), 1000, clock)
    expect(clock.pauses).toEqual([])
  })

  test('keeps reading, backing off, until the count drops to 0', async () => {
    const clock = fakeClock()
    await pollUntilDrained(reads([2, 1, 1, 1, 1, 0]), 10_000, clock)
    expect(clock.pauses).toEqual([50, 100, 250, 500, 500])
  })

  test('fails after the timeout naming the count it last saw', async () => {
    const clock = fakeClock()
    await expect(pollUntilDrained(reads([3, 2]), 1000, clock)).rejects.toThrow(
      drainTimeoutMessage(2, 1000)
    )
    expect(clock.now()).toBe(1000)
  })

  test('a read that throws ends the wait with that error, without retrying', async () => {
    const clock = fakeClock()
    await expect(pollUntilDrained(closed, 1000, clock)).rejects.toThrow('route closed')
    expect(clock.pauses).toEqual([])
  })
})

describe('drainTimeoutMessage', () => {
  test('names the timeout and the last count', () => {
    expect(drainTimeoutMessage(4, 10_000)).toContain('within 10000 ms (last saw 4 in flight)')
  })
})
