/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  rollupCurrencySource,
  rollupResultKind,
  withInheritedCurrency,
} from './rollup-currency-service'

const payments = {
  name: 'payments',
  fields: [
    {
      name: 'amount',
      type: 'currency',
      currency: 'EUR',
      precision: 2,
      symbolPosition: 'before',
    },
    { name: 'units', type: 'integer' },
    { name: 'invoice', type: 'relationship', relatedTable: 'invoices' },
  ],
}

type Field = Readonly<Record<string, unknown>> & { readonly name: string; readonly type: string }

const rollup = (overrides: Readonly<Record<string, unknown>> = {}): Field => ({
  name: 'total_paid',
  type: 'rollup',
  relationshipField: 'payments',
  relatedField: 'amount',
  aggregation: 'SUM',
  ...overrides,
})

const invoicesWith = (field: Field) => ({
  name: 'invoices',
  fields: [
    {
      name: 'payments',
      type: 'relationship',
      relatedTable: 'payments',
      relationType: 'one-to-many',
    },
    field,
  ],
})

const resolve = (field: Field) =>
  withInheritedCurrency(field, invoicesWith(field), [invoicesWith(field), payments])

describe('withInheritedCurrency', () => {
  test('an amount rollup over a currency field takes its five display keys', () => {
    const shown = resolve(rollup())
    expect(shown).toMatchObject({ currency: 'EUR', precision: 2, symbolPosition: 'before' })
    expect('negativeFormat' in shown).toBe(false)
  })

  test.each(['sum', 'AVG', 'min', 'Max'])('%s inherits (case-insensitive)', (aggregation) => {
    expect(resolve(rollup({ aggregation }))['currency']).toBe('EUR')
  })

  test.each(['COUNT', 'counta', 'COUNTALL', 'ARRAYUNIQUE'])('%s never inherits', (aggregation) => {
    const field = rollup({ aggregation })
    expect(resolve(field)).toBe(field)
  })

  test('a declared key overrides that key only', () => {
    expect(resolve(rollup({ precision: 0 }))).toMatchObject({ currency: 'EUR', precision: 0 })
    expect(resolve(rollup({ currency: 'USD' }))).toMatchObject({ currency: 'USD', precision: 2 })
  })

  test('a rollup over a plain number keeps what it declares', () => {
    const field = rollup({ relatedField: 'units', currency: 'GBP' })
    expect(resolve(field)).toBe(field)
  })

  test('an unresolved relationship or a non-rollup field comes back unchanged', () => {
    const dangling = rollup({ relationshipField: 'nothing' })
    expect(resolve(dangling)).toBe(dangling)
    const amount = payments.fields[0]!
    expect(withInheritedCurrency(amount, payments, [payments])).toBe(amount)
  })
})

describe('rollupCurrencySource', () => {
  test('names the source currency field of an amount rollup', () => {
    const field = rollup()
    expect(rollupCurrencySource(field, invoicesWith(field), [payments])?.name).toBe('amount')
  })

  test('is undefined when the related table is unknown', () => {
    const field = rollup()
    expect(rollupCurrencySource(field, invoicesWith(field), [])).toBeUndefined()
  })
})

const kindOf = (overrides: Readonly<Record<string, unknown>>) => {
  const field = rollup(overrides)
  return rollupResultKind(field, invoicesWith(field), [payments])
}

describe('rollupResultKind', () => {
  test('an amount aggregation over a currency field is money', () => {
    for (const aggregation of ['SUM', 'avg', 'MIN', 'MAX']) {
      expect(kindOf({ aggregation })).toBe('currency')
    }
  })

  test('an amount aggregation over a number, and any count, is a number', () => {
    expect(kindOf({ relatedField: 'units' })).toBe('number')
    expect(kindOf({ aggregation: 'COUNT' })).toBe('number')
    expect(kindOf({ aggregation: 'counta', relatedField: 'invoice' })).toBe('number')
  })

  test('ARRAYUNIQUE is a list, and an unresolved source is text', () => {
    expect(kindOf({ aggregation: 'ARRAYUNIQUE' })).toBe('list')
    expect(kindOf({ aggregation: 'MIN', relatedField: 'invoice' })).toBe('text')
    expect(kindOf({ relationshipField: 'nothing' })).toBe('text')
  })

  test('a field that is not a rollup has no result kind', () => {
    const amount = payments.fields[0]!
    expect(rollupResultKind(amount, payments, [payments])).toBeUndefined()
  })
})

const paymentsWithFormulas = {
  ...payments,
  fields: [
    ...payments.fields,
    { name: 'units_doubled', type: 'formula', formula: 'units * 2', resultType: 'INTEGER' },
    { name: 'label', type: 'formula', formula: "CONCAT('#', units)", resultType: 'text' },
    { name: 'untyped', type: 'formula', formula: 'units * 2' },
  ],
}

const kindOverFormulas = (overrides: Readonly<Record<string, unknown>>) => {
  const field = rollup(overrides)
  return rollupResultKind(field, invoicesWith(field), [paymentsWithFormulas])
}

describe('rollupResultKind over a formula or the row id', () => {
  test('a formula with a numeric result type is a number, whatever its case', () => {
    expect(kindOverFormulas({ relatedField: 'units_doubled' })).toBe('number')
  })

  test('a text formula, and a formula declaring no result type, is text', () => {
    expect(kindOverFormulas({ relatedField: 'label' })).toBe('text')
    expect(kindOverFormulas({ relatedField: 'untyped' })).toBe('text')
  })

  test('the row id, never declared, is a number and never money', () => {
    const field = rollup({ relatedField: 'id', aggregation: 'MAX' })
    expect(rollupResultKind(field, invoicesWith(field), [payments])).toBe('number')
    expect(rollupCurrencySource(field, invoicesWith(field), [payments])).toBeUndefined()
  })
})
