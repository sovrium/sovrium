/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  CONSOLE_ALLOWED_NETWORKS_VAR,
  parseConsoleAllowedNetworks,
} from './console-allowed-networks'

describe('SOVRIUM_CONSOLE_ALLOWED_NETWORKS', () => {
  test('limits nothing when unset or empty', () => {
    expect(parseConsoleAllowedNetworks(undefined)).toEqual({ ok: true, ranges: undefined })
    expect(parseConsoleAllowedNetworks('')).toEqual({ ok: true, ranges: undefined })
  })

  test('reads a list of ranges', () => {
    const reading = parseConsoleAllowedNetworks('203.0.113.0/24, 2001:db8:42::/48,')
    expect(reading.ok && reading.ranges?.length).toBe(2)
  })

  test('refuses a list of separators only, and any entry that is not a range, naming it', () => {
    const empty = parseConsoleAllowedNetworks(' , ')
    expect(empty.ok).toBe(false)
    expect(!empty.ok && empty.refusal).toContain('lists no network')
    const bad = parseConsoleAllowedNetworks('203.0.113.0/24,office')
    expect(bad.ok).toBe(false)
    expect(!bad.ok && bad.refusal).toContain(`${CONSOLE_ALLOWED_NETWORKS_VAR}: "office"`)
  })
})
