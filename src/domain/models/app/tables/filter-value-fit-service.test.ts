/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  columnHoldsText,
  declaredFieldTypeOf,
  filterConditionFit,
  filterFieldTypeOf,
  withUnholdableValuesRefused,
} from './filter-value-fit-service'
import type { App } from '@/domain/models/app'

describe('columnHoldsText', () => {
  test('judges numbers, integers, dates and checkboxes', () => {
    expect(columnHoldsText('number', '41.5')).toBe(true)
    expect(columnHoldsText('number', 'abc')).toBe(false)
    expect(columnHoldsText('integer', '1.5')).toBe(false)
    expect(columnHoldsText('integer', '99999999999')).toBe(false)
    expect(columnHoldsText('date', '2026-02-30')).toBe(false)
    expect(columnHoldsText('checkbox', 'true')).toBe(true)
    expect(columnHoldsText('checkbox', 'maybe')).toBe(false)
  })

  test('leaves any other type, and an unknown one, to the query', () => {
    expect(columnHoldsText('single-line-text', 'anything')).toBe(true)
    expect(columnHoldsText(undefined, 'anything')).toBe(true)
  })
})

describe('filterConditionFit', () => {
  test('a word compared with a number is a mistyped value', () => {
    expect(filterConditionFit('number', 'greaterThan', 'abc')).toBe('mistyped-value')
    expect(filterConditionFit('number', 'gt', 'abc')).toBe('mistyped-value')
    expect(filterConditionFit('number', 'in', ['12', 'abc'])).toBe('mistyped-value')
  })

  test('a text operator on a number is refused, in either vocabulary', () => {
    expect(filterConditionFit('number', 'contains', '41')).toBe('mistyped-operator')
    expect(filterConditionFit('integer', 'startsWith', '4')).toBe('mistyped-operator')
    expect(filterConditionFit('currency', 'endsWith', '0')).toBe('mistyped-operator')
  })

  test('a well-typed condition fits', () => {
    expect(filterConditionFit('number', 'greaterThan', 3000)).toBe('fits')
    expect(filterConditionFit('number', 'gt', '3000')).toBe('fits')
    expect(filterConditionFit('number', 'between', ['10', '20'])).toBe('fits')
    expect(filterConditionFit('single-line-text', 'contains', 'Ada')).toBe('fits')
    expect(filterConditionFit('number', 'isEmpty', undefined)).toBe('fits')
  })

  test('a date takes a day or an instant, never an impossible day', () => {
    expect(filterConditionFit('date', 'gte', '2026-10-31')).toBe('fits')
    expect(filterConditionFit('date', 'gte', '2026-10-31T12:00:00.000Z')).toBe('fits')
    expect(filterConditionFit('date', 'gte', 'tomorrow')).toBe('mistyped-value')
  })

  test('a field of unknown type fits', () => {
    expect(filterConditionFit(undefined, 'contains', 'abc')).toBe('fits')
  })
})

describe('declaredFieldTypeOf', () => {
  test('reads the declared type, and nothing for a name the fields do not hold', () => {
    const typeOf = declaredFieldTypeOf([{ name: 'amount', type: 'number' }])
    expect(typeOf('amount')).toBe('number')
    expect(typeOf('id')).toBeUndefined()
    expect(declaredFieldTypeOf(undefined)('amount')).toBeUndefined()
  })
})

describe('filterFieldTypeOf', () => {
  const fields = [{ name: 'amount', type: 'number' }]

  test('an undeclared id is an integer under the default serial key', () => {
    expect(filterFieldTypeOf({ name: 'invoices', fields }, undefined)('id')).toBe('integer')
    expect(filterFieldTypeOf({ name: 'invoices', fields }, undefined)('amount')).toBe('number')
  })

  test('any other key, or a declared id, is left to what the table declares', () => {
    const uuid = { name: 'invoices', fields, primaryKey: { type: 'uuid' } }
    expect(filterFieldTypeOf(uuid, undefined)('id')).toBeUndefined()
    expect(filterFieldTypeOf({ name: 'invoices', fields }, ['invoices'])('id')).toBeUndefined()
    const declared = { name: 'invoices', fields: [{ name: 'id' }] }
    expect(filterFieldTypeOf(declared, undefined)('id')).toBeUndefined()
  })
})

/** A shop whose items each belong to one category, and a table keyed by text. */
const shop = {
  name: 'shop',
  auth: { scopeTables: ['branches'] },
  tables: [
    { id: 1, name: 'categories', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
    { id: 2, name: 'branches', fields: [{ id: 1, name: 'city', type: 'single-line-text' }] },
    {
      id: 3,
      name: 'items',
      fields: [
        { id: 1, name: 'slug', type: 'single-line-text' },
        { id: 2, name: 'category', type: 'relationship', relatedTable: 'categories' },
        { id: 3, name: 'branch', type: 'relationship', relatedTable: 'branches' },
        { id: 4, name: 'stock', type: 'integer' },
        { id: 5, name: 'price', type: 'decimal' },
      ],
    },
  ],
} as unknown as App

/** A condition on the items, with what its field cannot take refused. */
const refused = (condition: { field: string; operator: string; value?: unknown }) =>
  withUnholdableValuesRefused(condition, shop, 'items')

/** The condition on `field` that matches no row. */
const nothing = (field: string) => ({ field, operator: 'in', value: [] })

describe('withUnholdableValuesRefused', () => {
  test('matches nothing for a value the id, a relationship or a number field cannot hold', () => {
    for (const operator of ['eq', 'neq', 'gt', 'lt', 'gte', 'lte']) {
      expect(refused({ field: 'category', operator, value: 'pens' })).toEqual(nothing('category'))
    }
    expect(refused({ field: 'id', operator: 'eq', value: 'three' })).toEqual(nothing('id'))
    expect(refused({ field: 'stock', operator: 'eq', value: '1.5' })).toEqual(nothing('stock'))
    expect(refused({ field: 'stock', operator: 'between', value: ['1', 'many'] })).toEqual(
      nothing('stock')
    )
  })

  test('matches nothing for a text operator on a number field', () => {
    expect(refused({ field: 'price', operator: 'contains', value: '9' })).toEqual(nothing('price'))
  })

  test('drops from an in list the values its column cannot hold', () => {
    expect(refused({ field: 'id', operator: 'in', value: ['1', 'two', '3'] })).toEqual({
      field: 'id',
      operator: 'in',
      value: ['1', '3'],
    })
  })

  test('returns a condition that fits as it came', () => {
    for (const fits of [
      { field: 'category', operator: 'eq', value: '2' },
      { field: 'category', operator: 'contains', value: 'Pens' },
      { field: 'branch', operator: 'eq', value: 'lyon-1' },
      { field: 'stock', operator: 'gt', value: 1.5 },
      { field: 'slug', operator: 'contains', value: 'abc' },
      { field: 'ghost', operator: 'eq', value: 'x' },
      { field: 'stock', operator: 'isEmpty' },
    ]) {
      expect(refused(fits)).toBe(fits)
    }
    const elsewhere = { field: 'id', operator: 'eq', value: 'x' }
    expect(withUnholdableValuesRefused(elsewhere, shop, 'ghosts')).toBe(elsewhere)
  })
})
