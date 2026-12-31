/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { declaredApiServerTiming, parseApiServerTiming } from './api-server-timing'

describe('SOVRIUM_API_SERVER_TIMING', () => {
  test('off unless the operator writes on', () => {
    expect(parseApiServerTiming({})).toBe(false)
    expect(parseApiServerTiming({ SOVRIUM_API_SERVER_TIMING: ' ' })).toBe(false)
    expect(parseApiServerTiming({ SOVRIUM_API_SERVER_TIMING: 'off' })).toBe(false)
    expect(parseApiServerTiming({ SOVRIUM_API_SERVER_TIMING: 'ON' })).toBe(true)
  })

  test('any other value refuses the start, naming the variable', () => {
    expect(() => parseApiServerTiming({ SOVRIUM_API_SERVER_TIMING: 'yes' })).toThrow(
      'SOVRIUM_API_SERVER_TIMING: "yes" is not accepted; write on or off, or unset it.'
    )
  })

  test('the never-throwing reading takes a refused value as off', () => {
    expect(declaredApiServerTiming({ SOVRIUM_API_SERVER_TIMING: 'yes' })).toBe(false)
    expect(declaredApiServerTiming({ SOVRIUM_API_SERVER_TIMING: 'on' })).toBe(true)
  })
})
