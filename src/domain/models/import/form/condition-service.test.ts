/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  FALSE,
  TRUE,
  allOf,
  anyOf,
  isRefusal,
  negate,
  readCondition,
  toVisibleWhen,
  type ConditionFields,
  type LogicExpr,
} from './condition-service'

const leaf = (field: string, operator: 'eq' | 'neq' | 'contains', value: string): LogicExpr => ({
  kind: 'leaf',
  rule: { field, operator, value },
})

const FIELDS: ConditionFields = {
  question: (id) => (id === 'q1' ? 'city' : undefined),
  hidden: (name) => (name === 'utm_source' ? 'utm_source' : undefined),
  variable: () => undefined,
}

describe('the condition algebra', () => {
  test('constants absorb and vanish as they should', () => {
    expect(allOf([TRUE, leaf('a', 'eq', 'x')])).toEqual(leaf('a', 'eq', 'x'))
    expect(allOf([FALSE, leaf('a', 'eq', 'x')])).toEqual(FALSE)
    expect(anyOf([TRUE, leaf('a', 'eq', 'x')])).toEqual(TRUE)
    expect(allOf([])).toEqual(TRUE)
    expect(anyOf([])).toEqual(FALSE)
  })

  test('negation follows De Morgan, and refuses a comparison with no opposite', () => {
    expect(negate(allOf([leaf('a', 'eq', 'x'), leaf('b', 'neq', 'y')]))).toEqual(
      anyOf([leaf('a', 'neq', 'x'), leaf('b', 'eq', 'y')])
    )
    expect(negate(leaf('a', 'contains', 'x'))).toBeUndefined()
  })

  test('prints as visibleWhen, a constant printing nothing', () => {
    expect(toVisibleWhen(anyOf([leaf('a', 'eq', 'x'), leaf('b', 'eq', 'y')]))).toEqual({
      or: [
        { field: 'a', operator: 'eq', value: 'x' },
        { field: 'b', operator: 'eq', value: 'y' },
      ],
    })
    expect(toVisibleWhen(TRUE)).toBeUndefined()
  })
})

const refused = (condition: Parameters<typeof readCondition>[1]) =>
  isRefusal(readCondition('typeform', condition, FIELDS))

describe('readCondition', () => {
  test('reads a source condition through its tool table, a group recursively', () => {
    const read = readCondition(
      'typeform',
      {
        combinator: 'and',
        rules: [
          {
            left: {
              combinator: 'or',
              rules: [{ left: { question: 'q1' }, operator: 'is', right: 'Tokyo' }],
            },
            operator: 'group',
          },
          { left: { hidden: 'utm_source' }, operator: 'is_not', right: ['mail'] },
        ],
      },
      FIELDS
    )
    expect(read).toEqual(allOf([leaf('city', 'eq', 'Tokyo'), leaf('utm_source', 'neq', 'mail')]))
  })

  test('an absent condition and an `always` hold', () => {
    expect(readCondition('typeform', undefined, FIELDS)).toEqual(TRUE)
    expect(
      readCondition(
        'typeform',
        { combinator: 'and', rules: [{ left: undefined, operator: 'always' }] },
        FIELDS
      )
    ).toEqual(TRUE)
  })

  test('refuses an unknown comparison, a variable and a value that is not a scalar', () => {
    expect(
      refused({
        combinator: 'and',
        rules: [{ left: { question: 'q1' }, operator: 'begins_with', right: 'T' }],
      })
    ).toBe(true)
    expect(
      refused({
        combinator: 'and',
        rules: [{ left: { variable: 'score' }, operator: 'is', right: 1 }],
      })
    ).toBe(true)
    expect(
      refused({
        combinator: 'and',
        rules: [{ left: { question: 'q1' }, operator: 'is', right: { a: 1 } }],
      })
    ).toBe(true)
  })
})
