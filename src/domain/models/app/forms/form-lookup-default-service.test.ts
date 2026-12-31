/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  hiddenLookupFields,
  isLookupDefault,
  lookupDefaultKey,
  lookupDefaultOf,
  lookupDefaultPlans,
  withResolvedLookupDefaults,
} from './form-lookup-default-service'

const TEMPS = {
  lookup: { table: 'products', where: { field: 'name', operator: 'eq', value: 'Temps' } },
} as const

describe('isLookupDefault', () => {
  test('tells a lookup from a literal or a reference', () => {
    expect(isLookupDefault(TEMPS)).toBe(true)
    expect(isLookupDefault('$query.product')).toBe(false)
    expect(isLookupDefault(102)).toBe(false)
    expect(isLookupDefault(null)).toBe(false)
  })
})

describe('lookupDefaultPlans', () => {
  test('reads the first matching row of the related table, by id, one row only', () => {
    const plans = lookupDefaultPlans({
      fields: [
        { kind: 'table-field', column: 'hours' },
        { kind: 'table-field', column: 'product', defaultValue: TEMPS },
        { kind: 'standalone', defaultValue: TEMPS },
      ],
    })
    expect(plans).toEqual([
      {
        field: lookupDefaultKey('product'),
        source: {
          table: 'products',
          displayField: 'id',
          valueField: 'id',
          filter: [TEMPS.lookup.where],
          sort: [{ field: 'id', direction: 'asc' }],
          limit: 1,
        },
      },
    ])
  })
})

describe('lookupDefaultOf', () => {
  test('reads the one choice a lookup resolved to, or nothing', () => {
    const optionSets = {
      product: [{ value: '100' }, { value: '102' }],
      [lookupDefaultKey('product')]: [{ value: '102' }],
    }
    expect(lookupDefaultOf('product', optionSets)).toBe('102')
    expect(lookupDefaultOf('product', { [lookupDefaultKey('product')]: [] })).toBeUndefined()
    expect(lookupDefaultOf('product', undefined)).toBeUndefined()
  })

  test('its key never collides with a column name', () => {
    expect(lookupDefaultKey('product')).not.toMatch(/^[a-z_][a-z0-9_]*$/i)
  })
})

describe('withResolvedLookupDefaults', () => {
  const form: {
    readonly fields: readonly {
      readonly kind: string
      readonly column?: string
      readonly hidden?: boolean
      readonly defaultValue?: unknown
    }[]
  } = {
    fields: [
      { kind: 'table-field', column: 'product', hidden: true, defaultValue: TEMPS },
      { kind: 'table-field', column: 'client', defaultValue: TEMPS },
      { kind: 'table-field', column: 'hours' },
    ],
  }

  test('writes the id a hidden lookup found as its default, and leaves a visible one', () => {
    const resolved = withResolvedLookupDefaults(form, { product: '102' })
    expect(resolved.fields[0]).toEqual({
      kind: 'table-field',
      column: 'product',
      hidden: true,
      defaultValue: '102',
    })
    expect(resolved.fields[1]).toEqual(form.fields[1])
  })

  test('drops a hidden lookup that found nothing, so the field files under nothing', () => {
    expect(withResolvedLookupDefaults(form, {}).fields[0]).toEqual({
      kind: 'table-field',
      column: 'product',
      hidden: true,
    })
  })

  test('lists the hidden lookups by column', () => {
    expect(hiddenLookupFields(form)).toEqual([{ column: 'product', lookup: TEMPS.lookup }])
  })
})
