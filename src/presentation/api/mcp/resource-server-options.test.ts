/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { mcpDpopOrigin } from './resource-server-options'

describe('mcpDpopOrigin()', () => {
  test('with BASE_URL declared, the configured origin wins, even for a loopback request', () => {
    const env = { BASE_URL: 'https://crm.example.com/', PORT: '3000' }

    expect(mcpDpopOrigin(env, 'http://127.0.0.1:3000/mcp')).toBe('https://crm.example.com')
    expect(mcpDpopOrigin(env, 'http://10.0.0.5:3000/mcp')).toBe('https://crm.example.com')
  })

  test('without BASE_URL, a loopback request is checked against its own origin', () => {
    expect(mcpDpopOrigin({ PORT: '3000' }, 'http://127.0.0.1:3000/mcp')).toBe(
      'http://127.0.0.1:3000'
    )
    expect(mcpDpopOrigin({ PORT: '0' }, 'http://localhost:51234/mcp')).toBe(
      'http://localhost:51234'
    )
    expect(mcpDpopOrigin({}, 'http://[::1]:3000/mcp')).toBe('http://[::1]:3000')
  })

  test('without BASE_URL, a non-loopback request never sets the origin', () => {
    expect(mcpDpopOrigin({ PORT: '3000' }, 'http://evil.example:3000/mcp')).toBe(
      'http://localhost:3000'
    )
  })
})
