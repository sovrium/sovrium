/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ConditionGroupSchema, ConditionSchema } from './conditions'

describe('ConditionSchema', () => {
  test('should accept valid condition', () => {
    const input = { field: 'status', operator: 'equals', value: 'active' }
    const result = Schema.decodeUnknownSync(ConditionSchema)(input)
    expect(result.operator).toBe('equals')
  })

  test('should accept condition without value (isEmpty)', () => {
    const input = { field: '{{trigger.data.name}}', operator: 'isEmpty' }
    const result = Schema.decodeUnknownSync(ConditionSchema)(input)
    expect(result.operator).toBe('isEmpty')
  })

  test('should reject invalid operator', () => {
    const input = { field: 'f', operator: 'invalid', value: 'v' }
    expect(() => Schema.decodeUnknownSync(ConditionSchema)(input)).toThrow()
  })
})

describe('ConditionGroupSchema', () => {
  test('should accept group with AND logic', () => {
    const input = {
      logic: 'and',
      conditions: [
        { field: 'status', operator: 'equals', value: 'active' },
        { field: 'age', operator: 'greaterThan', value: 18 },
      ],
    }
    const result = Schema.decodeUnknownSync(ConditionGroupSchema)(input)
    expect(result.conditions).toHaveLength(2)
  })

  test('should accept group with default logic (no logic field)', () => {
    const input = {
      conditions: [{ field: 'x', operator: 'isNotNull' }],
    }
    const result = Schema.decodeUnknownSync(ConditionGroupSchema)(input)
    expect(result.conditions).toHaveLength(1)
  })

  test('should reject empty conditions array', () => {
    const input = { logic: 'and', conditions: [] }
    expect(() => Schema.decodeUnknownSync(ConditionGroupSchema)(input)).toThrow()
  })
})

/** Decoded as config arrives: unknown, so the decode is the check. */
const decodeUnknown = (input: unknown) => Schema.decodeUnknownSync(ConditionSchema)(input)

describe('ConditionSchema — list values', () => {
  test('accepts a list value on in and notIn', () => {
    const decoded = decodeUnknown({
      field: 'status',
      operator: 'in',
      value: ['active', 'past-due'],
    })
    expect(decoded.value).toEqual(['active', 'past-due'])
  })

  test('accepts one whole template on in', () => {
    expect(() =>
      decodeUnknown({
        field: 'status',
        operator: 'notIn',
        value: '{{trigger.data.statuses}}',
      })
    ).not.toThrow()
  })

  test('refuses a list on an operator that compares one value, pointing at in and notIn', () => {
    expect(() =>
      decodeUnknown({
        field: 'status',
        operator: 'equals',
        value: ['a', 'b'],
      })
    ).toThrow(/notIn/)
  })
})
