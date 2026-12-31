/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AgentLimitsSchema } from './limits'

describe('AgentLimitsSchema', () => {
  const decode = Schema.decodeUnknownSync(AgentLimitsSchema)

  test('accepts empty config (all fields optional)', () => {
    const result = decode({})
    expect(result).toBeDefined()
  })

  test('accepts full config', () => {
    const result = decode({
      maxActionsPerMinute: 10,
      maxTokensPerDay: 100_000,
      maxConcurrentTasks: 3,
    })
    expect(result.maxActionsPerMinute).toBe(10)
    expect(result.maxTokensPerDay).toBe(100_000)
    expect(result.maxConcurrentTasks).toBe(3)
  })

  test('rejects non-positive maxActionsPerMinute', () => {
    expect(() => decode({ maxActionsPerMinute: 0 })).toThrow()
  })

  test('rejects non-positive maxTokensPerDay', () => {
    expect(() => decode({ maxTokensPerDay: -1 })).toThrow()
  })

  test('rejects non-integer values', () => {
    expect(() => decode({ maxConcurrentTasks: 2.5 })).toThrow()
  })
})

describe('AgentLimitsSchema perMember', () => {
  const decode = Schema.decodeUnknownSync(AgentLimitsSchema)

  test('accepts an allowance per member with a role override', () => {
    const result = decode({
      perMember: { tokens: 20_000, period: 'month', roles: { admin: 200_000 } },
    })
    expect(result.perMember?.tokens).toBe(20_000)
    expect(result.perMember?.roles?.['admin']).toBe(200_000)
  })

  test('leaves the period unset when omitted (monthly by default)', () => {
    expect(decode({ perMember: { tokens: 5000 } }).perMember?.period).toBeUndefined()
  })

  test('refuses a period other than a day or a month', () => {
    expect(() => decode({ perMember: { tokens: 5000, period: 'week' } })).toThrow()
  })

  test('refuses a role allowance that is not a positive integer', () => {
    expect(() => decode({ perMember: { tokens: 5000, roles: { viewer: 0 } } })).toThrow()
  })
})
