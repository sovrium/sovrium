/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { consoleAllowedRanges, validateConsoleNetworksEnv } from './console-network-posture'

describe('console network posture', () => {
  test('leaves the console unlimited while the variable is unset', () => {
    expect(consoleAllowedRanges({})).toBeUndefined()
    expect(validateConsoleNetworksEnv({})).toBeUndefined()
  })

  test('reads the listed networks', () => {
    expect(
      consoleAllowedRanges({ SOVRIUM_CONSOLE_ALLOWED_NETWORKS: '203.0.113.0/24, ::1' })
    ).toHaveLength(2)
  })

  test('refuses a malformed value at boot and closes the console if one is read', () => {
    for (const value of ['office-lan', '203.0.113.7/24', ' , ']) {
      const source = { SOVRIUM_CONSOLE_ALLOWED_NETWORKS: value }
      expect(validateConsoleNetworksEnv(source), value).toContain(
        'SOVRIUM_CONSOLE_ALLOWED_NETWORKS'
      )
      expect(consoleAllowedRanges(source), value).toEqual([])
    }
  })
})
