/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  ConditionOperatorsSchema,
  DisabledReasonSchema,
  DisabledWhenSchema,
  FieldConditionSchema,
  matchesConditionOperators,
  satisfiesFieldCondition,
} from './condition-operators'

describe('ConditionOperatorsSchema', () => {
  test('accepts an empty operator set', () => {
    expect(Schema.decodeSync(ConditionOperatorsSchema)({})).toEqual({})
  })

  test('accepts scalar operators across all three value types', () => {
    const decoded = Schema.decodeSync(ConditionOperatorsSchema)({
      eq: 'pending',
      gt: 3,
      neq: true,
    })
    expect(decoded).toEqual({ eq: 'pending', gt: 3, neq: true })
  })

  test('accepts array values for the set-membership operators', () => {
    const decoded = Schema.decodeSync(ConditionOperatorsSchema)({
      in: ['expiring', 'expired'],
    })
    expect(decoded.in).toEqual(['expiring', 'expired'])
  })

  test('rejects an array where a scalar is expected', () => {
    expect(() => Schema.decodeUnknownSync(ConditionOperatorsSchema)({ eq: ['a'] })).toThrow()
  })

  test('accepts the presence flags written as `true`', () => {
    expect(Schema.decodeSync(ConditionOperatorsSchema)({ isEmpty: true })).toEqual({
      isEmpty: true,
    })
    expect(Schema.decodeSync(ConditionOperatorsSchema)({ isNotEmpty: true })).toEqual({
      isNotEmpty: true,
    })
  })

  test('refuses a presence flag written as `false` — the negation has its own key', () => {
    expect(() => Schema.decodeUnknownSync(ConditionOperatorsSchema)({ isEmpty: false })).toThrow()
    expect(() =>
      Schema.decodeUnknownSync(ConditionOperatorsSchema)({ isNotEmpty: false })
    ).toThrow()
  })

  test('refuses a presence flag carrying a value to compare against', () => {
    expect(() => Schema.decodeUnknownSync(ConditionOperatorsSchema)({ isEmpty: '' })).toThrow()
  })
})

describe('FieldConditionSchema', () => {
  test('requires the field name', () => {
    expect(() => Schema.decodeUnknownSync(FieldConditionSchema)({ eq: 'pending' })).toThrow()
  })

  test('carries the operator vocabulary alongside the field name', () => {
    const decoded = Schema.decodeSync(FieldConditionSchema)({
      field: 'status',
      in: ['pending', 'ready'],
    })
    expect(decoded.field).toBe('status')
    expect(decoded.in).toEqual(['pending', 'ready'])
  })

  test('carries a presence flag as the predicate operator', () => {
    expect(Schema.decodeSync(FieldConditionSchema)({ field: 'phone', isNotEmpty: true })).toEqual({
      field: 'phone',
      isNotEmpty: true,
    })
  })
})

describe('matchesConditionOperators', () => {
  test('an empty operator set matches every value', () => {
    expect(matchesConditionOperators({}, 'anything')).toBe(true)
  })

  test.each([
    ['eq', { eq: 'pending' }, 'pending', true],
    ['eq mismatch', { eq: 'pending' }, 'shipped', false],
    ['neq', { neq: 'pending' }, 'shipped', true],
    ['in', { in: ['a', 'b'] }, 'b', true],
    ['in miss', { in: ['a', 'b'] }, 'c', false],
    ['notIn', { notIn: ['a', 'b'] }, 'c', true],
    ['contains', { contains: 'end' }, 'pending', true],
    ['gt', { gt: 2 }, 3, true],
    ['gt miss', { gt: 3 }, 3, false],
    ['gte', { gte: 3 }, 3, true],
    ['lt', { lt: 4 }, 3, true],
    ['lte', { lte: 3 }, 3, true],
  ])('%s', (_label, operators, value, expected) => {
    expect(matchesConditionOperators(operators, value)).toBe(expected)
  })

  test('ANDs every supplied operator', () => {
    expect(matchesConditionOperators({ gt: 1, lt: 5 }, 3)).toBe(true)
    expect(matchesConditionOperators({ gt: 1, lt: 2 }, 3)).toBe(false)
  })

  test('skips operators explicitly set to undefined', () => {
    expect(matchesConditionOperators({ eq: 'x', neq: undefined }, 'x')).toBe(true)
  })

  test('compares equality as strings so a numeric column matches a string operand', () => {
    expect(matchesConditionOperators({ eq: '3' }, 3)).toBe(true)
    expect(matchesConditionOperators({ gt: 2 }, '3')).toBe(true)
  })

  test('an ordering operator on a non-numeric value matches nothing', () => {
    expect(matchesConditionOperators({ gt: 2 }, 'pending')).toBe(false)
  })

  test('an unknown operator matches nothing rather than throwing', () => {
    expect(matchesConditionOperators({ startsWith: 'pen' }, 'pending')).toBe(false)
  })

  test('isEmpty matches NULL, a missing value, an empty text, an empty list and an empty object', () => {
    expect(matchesConditionOperators({ isEmpty: true }, null)).toBe(true)
    expect(matchesConditionOperators({ isEmpty: true }, undefined)).toBe(true)
    expect(matchesConditionOperators({ isEmpty: true }, '')).toBe(true)
    expect(matchesConditionOperators({ isEmpty: true }, [])).toBe(true)
    expect(matchesConditionOperators({ isEmpty: true }, {})).toBe(true)
  })

  test('an object with a key and a list with an entry are values', () => {
    expect(matchesConditionOperators({ isEmpty: true }, { a: null })).toBe(false)
    expect(matchesConditionOperators({ isEmpty: true }, [null])).toBe(false)
    expect(matchesConditionOperators({ isNotEmpty: true }, ['bug'])).toBe(true)
    expect(matchesConditionOperators({ isNotEmpty: true }, [])).toBe(false)
  })

  test('isEmpty reads a stored cell as the SQL filter does: the texts [] and {} are empty', () => {
    expect(matchesConditionOperators({ isEmpty: true }, '[]')).toBe(true)
    expect(matchesConditionOperators({ isEmpty: true }, '{}')).toBe(true)
    expect(matchesConditionOperators({ isNotEmpty: true }, '[]')).toBe(false)
  })

  test('only the presence flags decode: eq compares the stored text', () => {
    expect(matchesConditionOperators({ eq: '[]' }, '[]')).toBe(true)
  })

  test('isEmpty does not match a present value, including falsy ones', () => {
    expect(matchesConditionOperators({ isEmpty: true }, 'x')).toBe(false)
    expect(matchesConditionOperators({ isEmpty: true }, 0)).toBe(false)
    expect(matchesConditionOperators({ isEmpty: true }, false)).toBe(false)
    expect(matchesConditionOperators({ isEmpty: true }, 'null')).toBe(false)
  })

  test('isNotEmpty is the exact negation of isEmpty', () => {
    expect(matchesConditionOperators({ isNotEmpty: true }, null)).toBe(false)
    expect(matchesConditionOperators({ isNotEmpty: true }, undefined)).toBe(false)
    expect(matchesConditionOperators({ isNotEmpty: true }, '')).toBe(false)
    expect(matchesConditionOperators({ isNotEmpty: true }, '+33 1 23')).toBe(true)
    expect(matchesConditionOperators({ isNotEmpty: true }, 0)).toBe(true)
  })

  test('a presence flag holding anything but true matches nothing', () => {
    expect(matchesConditionOperators({ isEmpty: false }, null)).toBe(false)
    expect(matchesConditionOperators({ isNotEmpty: 'yes' }, 'x')).toBe(false)
  })

  test('a presence flag ANDs with the other operators', () => {
    expect(matchesConditionOperators({ isNotEmpty: true, neq: 'x' }, 'y')).toBe(true)
    expect(matchesConditionOperators({ isNotEmpty: true, neq: 'x' }, 'x')).toBe(false)
  })
})

describe('satisfiesFieldCondition', () => {
  test('an absent predicate is always visible', () => {
    expect(satisfiesFieldCondition(undefined, { status: 'shipped' })).toBe(true)
  })

  test('matches against the named field of the record', () => {
    expect(satisfiesFieldCondition({ field: 'status', eq: 'pending' }, { status: 'pending' })).toBe(
      true
    )
    expect(satisfiesFieldCondition({ field: 'status', eq: 'pending' }, { status: 'shipped' })).toBe(
      false
    )
  })

  test('a field absent from the record fails an equality predicate', () => {
    expect(satisfiesFieldCondition({ field: 'status', eq: 'pending' }, { other: 'pending' })).toBe(
      false
    )
  })

  test('does not treat the `field` key itself as an operator', () => {
    // `field` must be stripped before matching — leaving it in would evaluate
    // an unknown operator and drag every predicate to false.
    expect(satisfiesFieldCondition({ field: 'status' }, { status: 'anything' })).toBe(true)
  })
  test('a presence flag reads a field missing from the record as empty', () => {
    expect(satisfiesFieldCondition({ field: 'phone', isEmpty: true }, { other: 1 })).toBe(true)
    expect(satisfiesFieldCondition({ field: 'phone', isNotEmpty: true }, { phone: null })).toBe(
      false
    )
  })
})

describe('a checkbox gate compares yes or no', () => {
  test('a boolean value matches the literal that means the same thing', () => {
    expect(satisfiesFieldCondition({ field: 'done', eq: true }, { done: true })).toBe(true)
    expect(satisfiesFieldCondition({ field: 'done', eq: 1 }, { done: true })).toBe(true)
    expect(satisfiesFieldCondition({ field: 'done', eq: 'true' }, { done: true })).toBe(true)
    expect(satisfiesFieldCondition({ field: 'done', eq: 0 }, { done: false })).toBe(true)
    expect(satisfiesFieldCondition({ field: 'done', neq: 1 }, { done: false })).toBe(true)
    expect(satisfiesFieldCondition({ field: 'done', neq: true }, { done: true })).toBe(false)
    expect(satisfiesFieldCondition({ field: 'done', in: [1] }, { done: true })).toBe(true)
  })
})

describe('DisabledWhenSchema', () => {
  test('accepts the same predicate visibleWhen accepts', () => {
    const condition = { field: 'credit_balance', lt: 8 }
    expect(Schema.decodeSync(DisabledWhenSchema)(condition)).toEqual(condition)
  })

  test('refuses a predicate naming no field', () => {
    expect(() => Schema.decodeUnknownSync(DisabledWhenSchema)({ lt: 8 })).toThrow()
  })
})

describe('DisabledReasonSchema', () => {
  test('accepts a sentence, a record reference and a translation key', () => {
    for (const reason of [
      'Il vous faut au moins 8 crédits.',
      'Only $record.credit_balance credits left.',
      '$t:credits.notEnough',
    ]) {
      expect(Schema.decodeSync(DisabledReasonSchema)(reason)).toBe(reason)
    }
  })
})
