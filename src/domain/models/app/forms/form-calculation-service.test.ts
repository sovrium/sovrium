/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  calculationHelpers,
  calculationReferences,
  computeCalculations,
  evaluateCalculation,
  orderCalculations,
  parseCalculationFormula,
  recomputeSubmittedCalculations,
  type CalculationExpression,
} from './form-calculation-service'

const parse = (formula: string): CalculationExpression => {
  const parsed = parseCalculationFormula(formula)
  if ('error' in parsed) throw new Error(parsed.error)
  return parsed
}

describe('parseCalculationFormula', () => {
  test('reads a field name, a literal and a nested helper call', () => {
    expect(parse('{{quantity}}')).toEqual({ ref: 'quantity' })
    expect(parse('{{ 2.5 }}')).toEqual({ num: 2.5 })
    expect(parse('{{round (multiply covers price_per_cover) 2}}')).toEqual({
      call: 'round',
      args: [
        { call: 'multiply', args: [{ ref: 'covers' }, { ref: 'price_per_cover' }] },
        { num: 2 },
      ],
    })
  })

  test('refuses an unclosed parenthesis and a formula that is not one expression', () => {
    expect(parseCalculationFormula('{{round (multiply a b 2}}')).toHaveProperty('error')
    expect(parseCalculationFormula('{{a}} * {{b}}')).toHaveProperty('error')
  })

  test('lists references and helpers without repeats', () => {
    const expr = parse('{{add (multiply a b) (multiply a 2)}}')
    expect(calculationReferences(expr)).toEqual(['a', 'b'])
    expect(calculationHelpers(expr)).toEqual(['add', 'multiply', 'multiply'])
  })
})

describe('evaluateCalculation', () => {
  test('rounds to a number, not a fixed-digit string', () => {
    expect(evaluateCalculation(parse('{{round (multiply a 1.1) 2}}'), { a: 444 })).toBe(488.4)
  })

  test('leaves the result empty while an input holds no number', () => {
    expect(evaluateCalculation(parse('{{multiply a b}}'), { a: '24', b: '' })).toBeUndefined()
  })

  test('divides by zero to zero, like the template helper', () => {
    expect(evaluateCalculation(parse('{{divide a b}}'), { a: 3, b: 0 })).toBe(0)
  })
})

describe('orderCalculations', () => {
  test('puts a calculation after the one it reads', () => {
    const total = { name: 'total', expression: parse('{{multiply subtotal 2}}') }
    const subtotal = { name: 'subtotal', expression: parse('{{multiply a b}}') }
    const order = orderCalculations([total, subtotal])
    expect('ordered' in order && order.ordered.map((c) => c.name)).toEqual(['subtotal', 'total'])
  })

  test('names the members of a cycle', () => {
    const order = orderCalculations([
      { name: 'deposit', expression: parse('{{subtract s balance}}') },
      { name: 'balance', expression: parse('{{subtract s deposit}}') },
    ])
    expect(order).toEqual({ cycle: ['deposit', 'balance', 'deposit'] })
  })

  test('computes chained values in order', () => {
    const ordered = [
      { name: 'subtotal', expression: parse('{{multiply a b}}') },
      { name: 'total', expression: parse('{{add subtotal 1}}') },
    ]
    expect(computeCalculations(ordered, { a: 2, b: 3 }, [])).toEqual({ subtotal: 6, total: 7 })
  })
})

describe('recomputeSubmittedCalculations', () => {
  const fields = [
    { kind: 'standalone', name: 'a' },
    { kind: 'calculation', name: 'double', formula: '{{multiply a 2}}' },
  ]

  test('fills an omitted value and accepts an agreeing one', () => {
    expect(recomputeSubmittedCalculations(fields, { a: 4 }, [])).toEqual({ values: { double: 8 } })
    expect(recomputeSubmittedCalculations(fields, { a: '4', double: '8' }, [])).toEqual({
      values: { double: 8 },
    })
  })

  test('refuses a disagreeing value by name', () => {
    expect(recomputeSubmittedCalculations(fields, { a: 4, double: 1 }, [])).toEqual({
      mismatch: 'double',
    })
  })
})

describe('calculation cases', () => {
  const fee = {
    kind: 'calculation',
    name: 'delivery_fee',
    formula: '{{0}}',
    cases: [
      { when: { field: 'delivery', operator: 'eq' as const, value: 'express' }, formula: '{{12}}' },
      {
        when: {
          and: [
            { field: 'delivery', operator: 'eq' as const, value: 'standard' },
            { field: 'order_total', operator: 'lt' as const, value: 50 },
          ],
        },
        formula: '{{4.9}}',
      },
    ],
  }

  test('the first case that holds gives the value, else the formula', () => {
    expect(
      recomputeSubmittedCalculations([fee], { delivery: 'express', order_total: 30 }, [])
    ).toEqual({
      values: { delivery_fee: 12 },
    })
    expect(
      recomputeSubmittedCalculations([fee], { delivery: 'standard', order_total: '30' }, [])
    ).toEqual({
      values: { delivery_fee: 4.9 },
    })
    expect(
      recomputeSubmittedCalculations([fee], { delivery: 'standard', order_total: 64 }, [])
    ).toEqual({
      values: { delivery_fee: 0 },
    })
  })

  test('refuses a value another case would give', () => {
    expect(
      recomputeSubmittedCalculations([fee], { delivery: 'express', delivery_fee: 4.9 }, [])
    ).toEqual({ mismatch: 'delivery_fee' })
  })

  test('orders a calculation after one its case condition reads', () => {
    const order = orderCalculations([
      {
        name: 'fee',
        expression: { num: 0 },
        cases: [{ when: { field: 'discount', operator: 'gt', value: 0 }, expression: { num: 1 } }],
      },
      { name: 'discount', expression: { num: 2 } },
    ])
    expect('ordered' in order && order.ordered.map((calc) => calc.name)).toEqual([
      'discount',
      'fee',
    ])
  })
})

describe('a calculation case reading a time question', () => {
  const surcharge = {
    kind: 'calculation',
    name: 'surcharge',
    formula: '{{0}}',
    cases: [
      { when: { field: 'arrival', operator: 'gte' as const, value: '22:00' }, formula: '{{15}}' },
      { when: { field: 'note', operator: 'gte' as const, value: '22:00' }, formula: '{{99}}' },
    ],
  }

  test('a time question compares as a time of day, a text one as text', () => {
    expect(recomputeSubmittedCalculations([surcharge], { arrival: '23:10' }, ['arrival'])).toEqual({
      values: { surcharge: 15 },
    })
    expect(recomputeSubmittedCalculations([surcharge], { arrival: '21:10' }, ['arrival'])).toEqual({
      values: { surcharge: 0 },
    })
    expect(recomputeSubmittedCalculations([surcharge], { note: '23:10' }, ['arrival'])).toEqual({
      values: { surcharge: 0 },
    })
  })
})
