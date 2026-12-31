/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readStoredValues } from './stored-value-service'

const notices = {
  fields: [
    { name: 'title', type: 'single-line-text' },
    { name: 'pinned', type: 'checkbox' },
  ],
}

describe('readStoredValues', () => {
  test('reads a SQLite 1 / 0 checkbox as true / false', () => {
    expect(readStoredValues(notices, { id: 1, title: 'Closed', pinned: 1 })).toEqual({
      id: 1,
      title: 'Closed',
      pinned: true,
    })
    expect(readStoredValues(notices, { id: 2, pinned: 0 })).toEqual({ id: 2, pinned: false })
  })

  test('reads the text spellings of a stored boolean', () => {
    expect(readStoredValues(notices, { pinned: '1' })).toEqual({ pinned: true })
    expect(readStoredValues(notices, { pinned: 'false' })).toEqual({ pinned: false })
  })

  test('leaves a real boolean, null, and every non-boolean field unchanged', () => {
    expect(readStoredValues(notices, { pinned: true })).toEqual({ pinned: true })
    expect(readStoredValues(notices, { pinned: null })).toEqual({ pinned: null })
    expect(readStoredValues(notices, { title: '1' })).toEqual({ title: '1' })
  })

  test('adds no field the row did not carry, and passes a row of an unknown table', () => {
    const row = { id: 3, title: 'Parking' }
    expect(readStoredValues(notices, row)).toBe(row)
    expect(readStoredValues(undefined, { pinned: 1 })).toEqual({ pinned: 1 })
  })
})

const catalogue = {
  fields: [
    { name: 'item', type: 'single-line-text' },
    { name: 'unit_price', type: 'decimal' },
    { name: 'quantity', type: 'integer' },
    { name: 'visit_day', type: 'date' },
    { name: 'starts_at', type: 'datetime' },
  ],
}

describe('readStoredValues — numbers and dates', () => {
  test('reads the text of a decimal and a bigint as numbers', () => {
    expect(readStoredValues(catalogue, { unit_price: '12.50', quantity: BigInt(3) })).toEqual({
      unit_price: 12.5,
      quantity: 3,
    })
  })

  test('leaves a number column holding text that is not a number, and empty text, as written', () => {
    expect(readStoredValues(catalogue, { unit_price: 'n/a' })).toEqual({ unit_price: 'n/a' })
    expect(readStoredValues(catalogue, { unit_price: '' })).toEqual({ unit_price: '' })
  })

  test('reads a PostgreSQL date as its UTC calendar day', () => {
    expect(
      readStoredValues(catalogue, { visit_day: new Date('2026-10-01T00:00:00.000Z') })
    ).toEqual({ visit_day: '2026-10-01' })
  })

  test('reads a PostgreSQL instant as the text the write path stores', () => {
    expect(
      readStoredValues(catalogue, { starts_at: new Date('2026-10-01T11:30:00+02:00') })
    ).toEqual({ starts_at: '2026-10-01T09:30:00.000Z' })
  })

  test('leaves SQLite text, null, an invalid date and an untyped field unchanged', () => {
    const row = {
      item: '12.50',
      visit_day: '2026-10-01',
      starts_at: '2026-10-01T09:30:00.000Z',
      unit_price: null,
    }
    expect(readStoredValues(catalogue, row)).toEqual(row)
    const invalid = new Date('not a date')
    expect(readStoredValues(catalogue, { visit_day: invalid }).visit_day).toBe(invalid)
  })
})
