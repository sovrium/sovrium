/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AnalyticsActionSchema } from './analytics-action'

describe('AnalyticsActionSchema', () => {
  const decode = Schema.decodeUnknownSync(AnalyticsActionSchema)
  const step = {
    name: 'step',
    type: 'analytics',
    operator: 'track',
    props: { event: 'user_signed_up' },
  }

  test('decodes the track step', () => {
    const result = decode(step)
    expect(result.type).toBe('analytics')
    expect(result.operator).toBe('track')
  })

  test('refuses any other analytics operator — track is the only one declared', () => {
    expect(() => decode({ ...step, operator: 'identify' })).toThrow('["operator"]')
  })

  test('refuses a step of another action type', () => {
    expect(() => decode({ ...step, type: 'webhook' })).toThrow('["type"]')
  })
})
