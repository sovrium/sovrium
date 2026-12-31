/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { xmlRowsGrid } from './xml-rows-service'

describe('xmlRowsGrid', () => {
  test('the root children are rows, attributes and children columns in the order first met', () => {
    const read = xmlRowsGrid({
      registrations: {
        registration: [
          { '@id': 'r-101', attendee: 'Ana', seats: '2' },
          { '@id': 'r-102', attendee: 'Bruno', seats: '1', company: 'Scierie' },
        ],
      },
    })
    expect(read).toEqual({
      ok: true,
      grid: [
        ['id', 'attendee', 'seats', 'company'],
        ['r-101', 'Ana', '2', undefined],
        ['r-102', 'Bruno', '1', 'Scierie'],
      ],
      nested: [],
    })
  })

  test('a row named differently is still a row; a child holding elements is kept as its text', () => {
    const read = xmlRowsGrid({
      contacts: {
        contact: [{ name: 'Ana', address: { street: 'Rue Haute', city: 'Mons' } }],
        person: [{ name: 'Bruno' }],
      },
    })
    expect(read.ok && read.grid).toEqual([
      ['name', 'address'],
      ['Ana', 'Rue Haute Mons'],
      ['Bruno', undefined],
    ])
    expect(read.ok && read.nested).toEqual(['address'])
  })

  test('a document with no rows is refused', () => {
    expect(xmlRowsGrid({ empty: '' }).ok).toBe(false)
    expect(xmlRowsGrid({ a: { x: [] }, b: {} }).ok).toBe(false)
  })
})

/** `narrow` rows of one element, then one row of `wide` distinct elements. */
const wideDocument = (narrow: number, wide: number) => ({
  rows: {
    row: [
      ...Array.from({ length: narrow }, () => ({ c0: '1' })),
      Object.fromEntries(Array.from({ length: wide }, (_, n) => [`c${String(n)}`, '1'])),
    ],
  },
})

describe('xmlRowsGrid: its size, counted before any row is padded', () => {
  test('rows times the union of the columns past ten million cells is refused', () => {
    expect(xmlRowsGrid(wideDocument(10_001, 1000))).toEqual({
      ok: false,
      refusal: 'its rows times its widest row pass 10,000,000 cells',
    })
  })

  test('more than 1,000 columns is refused for its width', () => {
    expect(xmlRowsGrid(wideDocument(2, 1001))).toEqual({
      ok: false,
      refusal: 'a row holds more than 1,000 columns',
    })
  })

  test('under both limits the grid is padded and read', () => {
    const read = xmlRowsGrid(wideDocument(9000, 1000))
    expect(read.ok && read.grid.length).toBe(9002)
  })
})
