/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { ANALYTICS_BEACON_RATE_LIMIT } from './beacon-rate-limit'

describe('ANALYTICS_BEACON_RATE_LIMIT', () => {
  test('is 120 per address over a 60-second window', () => {
    expect(ANALYTICS_BEACON_RATE_LIMIT).toEqual({ perAddress: 120, windowSeconds: 60 })
  })

  test('counts whole beacons over whole seconds, the units the sliding-window limiter reads', () => {
    for (const figure of Object.values(ANALYTICS_BEACON_RATE_LIMIT)) {
      expect(Number.isSafeInteger(figure) && figure > 0).toBe(true)
    }
  })
})
