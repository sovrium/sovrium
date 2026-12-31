/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DateStartOfActionSchema } from './start-of'

describe('DateStartOfActionSchema', () => {
  test('should accept input + unit', () => {
    const result = Schema.decodeSync(DateStartOfActionSchema)({
      name: 'dayStart',
      type: 'date',
      operator: 'startOf',
      props: { input: '{{trigger.record.createdAt}}', unit: 'day' },
    })
    expect(result.props.unit).toBe('day')
  })

  test('should accept a timezone — the reason this operator exists', () => {
    const result = Schema.decodeSync(DateStartOfActionSchema)({
      name: 'dayStart',
      type: 'date',
      operator: 'startOf',
      props: { input: '2026-03-15T00:30:00Z', unit: 'day', timezone: 'Europe/Paris' },
    })
    expect(result.props.timezone).toBe('Europe/Paris')
  })

  test('should reject `millisecond` — boundaries do not snap to one', () => {
    // `diff` accepts millisecond; the boundary operators deliberately do not.
    // Sharing one unit vocabulary between them would advertise a no-op.
    expect(() =>
      Schema.decodeUnknownSync(DateStartOfActionSchema)({
        name: 'dayStart',
        type: 'date',
        operator: 'startOf',
        props: { input: '2026-03-15T00:30:00Z', unit: 'millisecond' },
      })
    ).toThrow()
  })

  test('should reject a plural unit', () => {
    expect(() =>
      Schema.decodeUnknownSync(DateStartOfActionSchema)({
        name: 'dayStart',
        type: 'date',
        operator: 'startOf',
        props: { input: '2026-03-15T00:30:00Z', unit: 'days' },
      })
    ).toThrow()
  })

  test('should reject an invalid IANA timezone', () => {
    expect(() =>
      Schema.decodeSync(DateStartOfActionSchema)({
        name: 'dayStart',
        type: 'date',
        operator: 'startOf',
        props: { input: '2026-03-15T00:30:00Z', unit: 'day', timezone: 'Europe/Paris/Extra' },
      })
    ).toThrow()
  })
})
