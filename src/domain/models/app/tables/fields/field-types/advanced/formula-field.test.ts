/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { Schema } from 'effect'
import { FormulaFieldSchema } from './formula-field'

describe('FormulaFieldSchema', () => {
  test('should accept valid formula field', () => {
    // Given: A valid input
    const field = {
      id: 1,
      name: 'total',
      type: 'formula' as const,
      formula: 'price * quantity',
    }

    // When: The value is validated against the schema
    const result = Schema.decodeSync(FormulaFieldSchema)(field)

    // Then: Validation succeeds and the value is accepted
    expect(result).toEqual(field)
  })
})

/**
 * A formula over money is money, so the field says WHICH money: a formula over
 * a `currency: EUR` column renders in euros, beside the values it is computed
 * from.
 *
 * The renderer half lives in `domain/kernel/format/currency-format.ts`
 * (`resolveCurrencyOptions`), which keeps the code for any field that declares
 * one, whatever its TYPE.
 */
describe('FormulaFieldSchema currency display', () => {
  const decode = Schema.decodeUnknownSync(FormulaFieldSchema)
  const base = { id: 27, name: 'stock_value', type: 'formula' as const }

  test('should accept the currency code the inventory template needs', () => {
    const field = {
      ...base,
      formula: 'unit_price * stock_on_hand',
      resultType: 'number',
      format: 'currency',
      currency: 'EUR',
    }

    expect(decode(field)).toEqual(field)
  })

  test('should accept the full currency display set', () => {
    const field = {
      ...base,
      formula: 'unit_price * stock_on_hand',
      currency: 'EUR',
      precision: 2,
      symbolPosition: 'after' as const,
      negativeFormat: 'parentheses' as const,
      thousandsSeparator: 'space' as const,
    }

    expect(decode(field)).toEqual(field)
  })

  test('should stay valid with no currency declared (undeclared keeps the USD default)', () => {
    // Declaring nothing is not an error: the default rendering applies.
    const field = { ...base, formula: 'price * quantity' }

    expect(decode(field)).toEqual(field)
  })

  test('should reject a currency code that is not ISO 4217', () => {
    // Shared with `CurrencyFieldSchema` via `currency-display.ts`, so a formula
    // cannot declare a looser code than a currency field can.
    expect(() => decode({ ...base, formula: 'a * b', currency: 'eur' })).toThrow()
    expect(() => decode({ ...base, formula: 'a * b', currency: 'EURO' })).toThrow()
  })

  test('should reject a precision outside the shared 0-10 range', () => {
    expect(() => decode({ ...base, formula: 'a * b', precision: 11 })).toThrow()
  })

  test('should still reject an undeclared display key', () => {
    // Excess keys are a validation error, so the surface is CLOSED: accepting
    // `currency` must not widen it to anything else.
    expect(() =>
      decode({ ...base, formula: 'a * b', currencySymbol: '€' }, { onExcessProperty: 'error' })
    ).toThrow()
  })
})
