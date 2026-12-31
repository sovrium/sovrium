/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AgentPermissionsSchema } from './permissions'

describe('AgentPermissionsSchema', () => {
  const decode = Schema.decodeUnknownSync(AgentPermissionsSchema)

  test('accepts valid permissions', () => {
    const result = decode({ type: 'agent' })
    expect(result.type).toBe('agent')
  })

  test('rejects the removed emailDomain option', () => {
    // The synthetic agent domain is a fixed constant that a hardcoded suffix
    // match in auth-routes depends on, so it is not configurable.
    expect(() =>
      Schema.decodeUnknownSync(AgentPermissionsSchema, { onExcessProperty: 'error' })({
        type: 'agent',
        emailDomain: 'bots.example.com',
      })
    ).toThrow()
  })

  test('rejects wrong type literal', () => {
    expect(() => decode({ type: 'user' })).toThrow()
  })

  test('rejects missing type', () => {
    expect(() => decode({})).toThrow()
  })
})
