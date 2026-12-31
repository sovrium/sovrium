/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { LOGIC_OPERATORS, lookupLogicOperator, oppositeOperator } from './logic-mappings'

describe('the form logic tables', () => {
  test('every opposite is its own opposite’s opposite', () => {
    const operators = [
      'eq',
      'neq',
      'gt',
      'gte',
      'lt',
      'lte',
      'empty',
      'notEmpty',
      'in',
      'notIn',
    ] as const
    for (const operator of operators) {
      const opposite = oppositeOperator(operator)
      expect(opposite === undefined ? undefined : oppositeOperator(opposite)).toBe(operator)
    }
    expect(oppositeOperator('contains')).toBeUndefined()
  })

  test('reads Typeform and Tally comparisons in their own spelling', () => {
    expect(lookupLogicOperator('typeform', 'lower_than')).toBe('lt')
    expect(lookupLogicOperator('typeform', 'always')).toBe('always')
    expect(lookupLogicOperator('tally', 'IS_ANY_OF')).toBe('in')
    expect(lookupLogicOperator('tally', 'is')).toBeUndefined()
    expect(Object.keys(LOGIC_OPERATORS.fillout)).toEqual([])
  })
})
