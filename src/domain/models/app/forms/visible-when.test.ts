/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, it } from 'bun:test'
import { Schema } from 'effect'
import { ConditionOperatorSchema, VisibleWhenSchema } from './visible-when'

describe('ConditionOperatorSchema', () => {
  it.each(['eq', 'neq', 'contains', 'empty', 'notEmpty', 'gt', 'gte', 'lt', 'lte', 'in', 'notIn'])(
    'accepts operator %s',
    (op) => {
      expect(Schema.decodeSync(ConditionOperatorSchema)(op)).toBe(op)
    }
  )

  it('rejects an unknown operator', () => {
    expect(() => Schema.decodeUnknownSync(ConditionOperatorSchema)('greaterThan')).toThrow()
  })
})

describe('VisibleWhenSchema', () => {
  it('accepts a string-comparison rule', () => {
    const result = Schema.decodeSync(VisibleWhenSchema)({
      field: 'category',
      operator: 'eq',
      value: 'tech',
    })
    expect(result.field).toBe('category')
    expect(result.operator).toBe('eq')
    expect(result.value).toBe('tech')
  })

  it('accepts a numeric value', () => {
    const result = Schema.decodeSync(VisibleWhenSchema)({
      field: 'count',
      operator: 'eq',
      value: 42,
    })
    expect(result.value).toBe(42)
  })

  it('accepts a boolean value', () => {
    const result = Schema.decodeSync(VisibleWhenSchema)({
      field: 'agree',
      operator: 'eq',
      value: true,
    })
    expect(result.value).toBe(true)
  })

  it('omits value for empty/notEmpty operators', () => {
    const result = Schema.decodeSync(VisibleWhenSchema)({
      field: 'name',
      operator: 'notEmpty',
    })
    expect(result.field).toBe('name')
    expect(result.operator).toBe('notEmpty')
  })

  it('rejects empty field name', () => {
    expect(() =>
      Schema.decodeSync(VisibleWhenSchema)({ field: '', operator: 'eq', value: 'x' })
    ).toThrow()
  })

  it('rejects missing operator', () => {
    expect(() =>
      Schema.decodeUnknownSync(VisibleWhenSchema)({ field: 'category', value: 'tech' })
    ).toThrow()
  })

  it('accepts an array value for in / notIn operators', () => {
    const result = Schema.decodeSync(VisibleWhenSchema)({
      field: 'tier',
      operator: 'in',
      value: ['gold', 'platinum'],
    })
    expect(result.operator).toBe('in')
    expect(result.value).toEqual(['gold', 'platinum'])
  })
})
