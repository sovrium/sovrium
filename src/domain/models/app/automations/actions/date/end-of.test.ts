/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DateEndOfActionSchema } from './end-of'

describe('DateEndOfActionSchema', () => {
  test('should accept input + unit', () => {
    const result = Schema.decodeSync(DateEndOfActionSchema)({
      name: 'dayEnd',
      type: 'date',
      operator: 'endOf',
      props: { input: '{{trigger.record.createdAt}}', unit: 'day' },
    })
    expect(result.props.unit).toBe('day')
  })

  test('should carry its own operator literal, distinct from startOf', () => {
    const result = Schema.decodeSync(DateEndOfActionSchema)({
      name: 'dayEnd',
      type: 'date',
      operator: 'endOf',
      props: { input: '2026-03-15T22:30:00Z', unit: 'month', timezone: 'Europe/Paris' },
    })
    expect(result.operator).toBe('endOf')
    expect(result.props.timezone).toBe('Europe/Paris')
  })

  test('should reject `millisecond`, matching startOf', () => {
    expect(() =>
      Schema.decodeUnknownSync(DateEndOfActionSchema)({
        name: 'dayEnd',
        type: 'date',
        operator: 'endOf',
        props: { input: '2026-03-15T22:30:00Z', unit: 'millisecond' },
      })
    ).toThrow()
  })

  test('should reject an invalid IANA timezone', () => {
    expect(() =>
      Schema.decodeSync(DateEndOfActionSchema)({
        name: 'dayEnd',
        type: 'date',
        operator: 'endOf',
        props: { input: '2026-03-15T22:30:00Z', unit: 'day', timezone: 'UTC+2' },
      })
    ).toThrow()
  })
})
