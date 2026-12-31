/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { keyCanHold, outsideFilterRefusal } from './outside-query-validation'

const fields = [
  { name: 'customer_id', type: 'integer' },
  { name: 'company', type: 'single-line-text' },
  { name: 'credit_limit', type: 'decimal' },
  { name: 'active', type: 'checkbox' },
  { name: 'since', type: 'date' },
]

const refusalOf = (node: Parameters<typeof outsideFilterRefusal>[2]) =>
  outsideFilterRefusal(fields, 'integer', node)

describe('outsideFilterRefusal', () => {
  test('accepts the operators the engine compiles, with values their fields hold', () => {
    expect(
      refusalOf({
        and: [
          { field: 'customer_id', operator: 'in', value: [1, '2'] },
          { field: 'credit_limit', operator: 'gte', value: '2500.50' },
          { field: 'active', operator: 'isTrue' },
          { field: 'company', operator: 'contains', value: 'Atelier' },
          { or: [{ field: 'since', operator: 'lt', value: '2026-01-01' }] },
          { field: 'id', operator: 'equals', value: 3 },
        ],
      })
    ).toBeUndefined()
  })

  test('refuses an unknown operator, a field it does not declare and a value of the wrong type', () => {
    expect(refusalOf({ field: 'company', operator: 'resembles', value: 'x' })).toBe(
      'Unknown filter operator: resembles'
    )
    expect(refusalOf({ field: 'company', operator: 'equalsIgnoringCase', value: 'x' })).toBe(
      'Unknown filter operator: equalsIgnoringCase'
    )
    expect(refusalOf({ field: 'secret', operator: 'equals', value: 'x' })).toBe(
      'Unknown field: secret'
    )
    expect(refusalOf({ field: 'customer_id', operator: 'in', value: ['one', 'two'] })).toContain(
      'Invalid value'
    )
    expect(refusalOf({ field: 'credit_limit', operator: 'gt', value: 'lots' })).toContain(
      'Invalid value'
    )
    expect(refusalOf({ field: 'since', operator: 'gt', value: 'yesterday' })).toContain(
      'Invalid value'
    )
  })
})

describe('keyCanHold', () => {
  test('a uuid key is addressed only in its hyphenated form', () => {
    expect(keyCanHold(undefined, 'uuid', '3F2504E0-4F89-11D3-9A0C-0305E82C3301')).toBe(true)
    expect(keyCanHold(undefined, 'uuid', '3f2504e04f8911d39a0c0305e82c3301')).toBe(false)
    expect(keyCanHold(undefined, 'uuid', '{3f2504e0-4f89-11d3-9a0c-0305e82c3301}')).toBe(false)
  })

  test('an integer key takes whole numbers within its column range', () => {
    expect(keyCanHold('integer', 'integer', '42')).toBe(true)
    expect(keyCanHold('integer', 'integer', '99999999999')).toBe(false)
    expect(keyCanHold('integer', 'bigint', '99999999999')).toBe(true)
    expect(keyCanHold('integer', undefined, '99999999999')).toBe(true)
    expect(keyCanHold('integer', 'numeric', '123456789012345678901234567890')).toBe(true)
    expect(keyCanHold('integer', 'smallint', '40000')).toBe(false)
    expect(keyCanHold('integer', 'integer', 'customer-3')).toBe(false)
  })

  test('a text key takes any text, and an undeclared integer column its digits only', () => {
    expect(keyCanHold('single-line-text', 'text', 'customer-3')).toBe(true)
    expect(keyCanHold(undefined, 'integer', 'customer-3')).toBe(false)
    expect(keyCanHold(undefined, 'text', 'customer-3')).toBe(true)
  })

  test('the column type decides, declared as a field or not', () => {
    expect(keyCanHold(undefined, 'uuid', 'not-a-uuid')).toBe(false)
    expect(keyCanHold(undefined, 'uuid', '3F2504E0-4F89-11D3-9A0C-0305E82C3301')).toBe(true)
    expect(keyCanHold(undefined, 'text', 'batch-7')).toBe(true)
    expect(keyCanHold(undefined, 'character varying', 'batch-7')).toBe(true)
    expect(keyCanHold(undefined, 'integer', '12')).toBe(true)
    expect(keyCanHold(undefined, 'integer', '12.5')).toBe(false)
  })

  test('any other column type takes no id', () => {
    for (const type of ['jsonb', 'date', 'bytea', 'boolean', 'inet']) {
      expect(keyCanHold(undefined, type, '12')).toBe(false)
    }
  })
})
