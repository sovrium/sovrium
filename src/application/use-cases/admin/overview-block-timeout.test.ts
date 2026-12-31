/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { Duration, Effect } from 'effect'
import { withBlockTimeout } from './overview-block-timeout'

/**
 * Behavioral contract for the per-block latency guard used by the admin
 * overview roll-up (the admin dashboard overview requirement § Resilience & latency
 * contract). The wrapper bounds LATENCY only — the fast path is a pure
 * pass-through and the slow path substitutes `zero`. Failure handling is the
 * caller's `catchAll` contract and is deliberately NOT over-asserted here.
 */
describe('withBlockTimeout', () => {
  test('returns the effect value unchanged when it resolves before ms (fast pass-through)', async () => {
    const zero = { total: 0 }
    const fast = Effect.succeed({ total: 42 })

    const result = await Effect.runPromise(withBlockTimeout(fast, zero, 50))

    expect(result).toEqual({ total: 42 })
  })

  test('resolves to zero when the effect exceeds ms (does not reject or hang)', async () => {
    const zero = { total: 0 }
    // Sleeps well past the 10ms budget — the guard must substitute `zero`
    // instead of waiting for it (or hanging on an unbounded source).
    const slow = Effect.as(Effect.sleep(Duration.seconds(30)), { total: 99 })

    const result = await Effect.runPromise(withBlockTimeout(slow, zero, 10))

    expect(result).toEqual(zero)
  })

  test('resolves to zero for a never-settling source rather than hanging', async () => {
    const zero = { recent: 0, successRate: 1 }
    const stalled = Effect.never as Effect.Effect<{ recent: number; successRate: number }>

    const result = await Effect.runPromise(withBlockTimeout(stalled, zero, 10))

    expect(result).toEqual(zero)
  })
})
