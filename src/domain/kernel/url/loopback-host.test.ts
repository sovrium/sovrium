/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isLoopbackHostname } from './loopback-host'

describe('isLoopbackHostname', () => {
  test('the loopback names and addresses are loopback', () => {
    for (const host of ['localhost', 'LOCALHOST', '127.0.0.1', '127.1.2.3', '::1', '[::1]']) {
      expect(isLoopbackHostname(host)).toBe(true)
    }
  })

  test('unset or empty reads as the loopback default', () => {
    expect(isLoopbackHostname(undefined)).toBe(true)
    expect(isLoopbackHostname('')).toBe(true)
  })

  test('the wildcard binds and public hosts are not loopback', () => {
    for (const host of ['0.0.0.0', '::', 'app.example.com', '10.0.0.5', 'localhost.evil.example']) {
      expect(isLoopbackHostname(host)).toBe(false)
    }
  })
})
