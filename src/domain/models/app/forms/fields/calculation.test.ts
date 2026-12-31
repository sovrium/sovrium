/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, it } from 'bun:test'
import { Schema } from 'effect'
import { CalculationFieldSchema } from './calculation'

describe('CalculationFieldSchema', () => {
  it('decodes a minimal calculation field', () => {
    const result = Schema.decodeSync(CalculationFieldSchema)({
      kind: 'calculation',
      name: 'total',
      formula: '{{multiply price quantity}}',
    })
    expect(result.kind).toBe('calculation')
    expect(result.name).toBe('total')
    expect(result.formula).toBe('{{multiply price quantity}}')
  })

  it.each(['number', 'currency', 'percent', 'text'] as const)('accepts format=%s', (format) => {
    const result = Schema.decodeSync(CalculationFieldSchema)({
      kind: 'calculation',
      name: 'total',
      formula: '{{add a b}}',
      format,
    })
    expect(result.format).toBe(format)
  })

  it('rejects an unknown format', () => {
    expect(() =>
      Schema.decodeUnknownSync(CalculationFieldSchema)({
        kind: 'calculation',
        name: 'total',
        formula: '{{a}}',
        format: 'binary',
      })
    ).toThrow()
  })

  it('rejects an empty formula', () => {
    expect(() =>
      Schema.decodeSync(CalculationFieldSchema)({
        kind: 'calculation',
        name: 'total',
        formula: '',
      })
    ).toThrow()
  })

  it('accepts a nested helper expression and a bare field reference', () => {
    for (const formula of ['{{round (multiply quantity unit_price) 2}}', '{{subtotal}}']) {
      expect(
        Schema.decodeSync(CalculationFieldSchema)({ kind: 'calculation', name: 'total', formula })
          .formula
      ).toBe(formula)
    }
  })

  it.each(['{{quantity}} * {{unit_price}}', 'quantity * unit_price', '{{a}}{{b}}'])(
    'rejects a formula that is not exactly one template expression: %s',
    (formula) => {
      expect(() =>
        Schema.decodeSync(CalculationFieldSchema)({ kind: 'calculation', name: 'total', formula })
      ).toThrow()
    }
  )

  it.each(['1total', 'total!', 'has space'])('rejects invalid name pattern: %s', (name) => {
    expect(() =>
      Schema.decodeSync(CalculationFieldSchema)({
        kind: 'calculation',
        name,
        formula: '{{add a b}}',
      })
    ).toThrow()
  })

  it('rejects wrong kind discriminator', () => {
    expect(() =>
      Schema.decodeUnknownSync(CalculationFieldSchema)({
        kind: 'standalone',
        name: 'total',
        formula: '{{add a b}}',
      })
    ).toThrow()
  })

  it('passes through commonFieldProps such as label and visibleWhen', () => {
    const result = Schema.decodeSync(CalculationFieldSchema)({
      kind: 'calculation',
      name: 'total',
      formula: '{{a}}',
      label: 'Total',
      visibleWhen: { field: 'show', operator: 'eq', value: true },
    })
    expect(result.label).toBe('Total')
    // commonFieldProps.visibleWhen accepts compound `{ and: [...] }` / `{ or:
    // [...] }` shapes too, so the runtime value is a discriminated union —
    // narrow to the simple variant before reading `.field`.
    const rule = result.visibleWhen
    expect(rule && 'field' in rule ? rule.field : undefined).toBe('show')
  })

  it('decodes cases, each a condition and a formula', () => {
    const result = Schema.decodeSync(CalculationFieldSchema)({
      kind: 'calculation',
      name: 'delivery_fee',
      formula: '{{0}}',
      cases: [
        { when: { field: 'delivery', operator: 'eq', value: 'express' }, formula: '{{12}}' },
        {
          when: {
            and: [
              { field: 'delivery', operator: 'eq', value: 'standard' },
              { field: 'order_total', operator: 'lt', value: 50 },
            ],
          },
          formula: '{{4.9}}',
        },
      ],
    })
    expect(result.cases).toHaveLength(2)
  })

  it('refuses an empty case list and a case formula that is not one expression', () => {
    const base = { kind: 'calculation', name: 'fee', formula: '{{0}}' }
    expect(() => Schema.decodeUnknownSync(CalculationFieldSchema)({ ...base, cases: [] })).toThrow()
    expect(() =>
      Schema.decodeUnknownSync(CalculationFieldSchema)({
        ...base,
        cases: [{ when: { field: 'delivery', operator: 'eq', value: 'express' }, formula: '12' }],
      })
    ).toThrow()
  })
})
