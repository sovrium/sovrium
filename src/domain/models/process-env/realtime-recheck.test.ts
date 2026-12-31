/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { realtimeRecheckIntervalMs, SOVRIUM_REALTIME_RECHECK_SECONDS_VAR } from './realtime-recheck'

describe('realtimeRecheckIntervalMs', () => {
  test('leaves the engine default when the variable is unset or blank', () => {
    expect(realtimeRecheckIntervalMs({})).toBeUndefined()
    expect(realtimeRecheckIntervalMs({ [SOVRIUM_REALTIME_RECHECK_SECONDS_VAR]: '  ' })).toBe(
      undefined
    )
  })

  test('takes a whole number of seconds from 1 to 300, in milliseconds', () => {
    expect(realtimeRecheckIntervalMs({ SOVRIUM_REALTIME_RECHECK_SECONDS: '1' })).toBe(1000)
    expect(realtimeRecheckIntervalMs({ SOVRIUM_REALTIME_RECHECK_SECONDS: '15' })).toBe(15_000)
    expect(realtimeRecheckIntervalMs({ SOVRIUM_REALTIME_RECHECK_SECONDS: '300' })).toBe(300_000)
  })

  test('leaves the engine default on a value it cannot use', () => {
    const refused = ['0', '-1', '1.5', '30s', 'Infinity', 'NaN', '301']
    refused.forEach((value) => {
      expect(realtimeRecheckIntervalMs({ SOVRIUM_REALTIME_RECHECK_SECONDS: value })).toBe(undefined)
    })
  })
})
