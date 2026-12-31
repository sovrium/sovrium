/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { positionOf } from './sheet-address-service'
import { readingOrderOf, type ToRead } from './sheet-reading-order-service'
import { addressOfKey, keyOf, openWorkingCopy, reach } from './sheet-working-copy-service'

/** The cell key of an A1 address. */
const keyAt = (address: string): number => {
  const position = positionOf(address)
  if (position === undefined) throw new Error(`not an address: ${address}`)
  return keyOf(position.row, position.column)
}

/** Each cell read, as its sheet, its address and whether the batch writes it. */
const readable = (order: readonly ToRead[]) =>
  order.map((each) => [each.sheet.id, addressOfKey(each.key), each.written])

/** One sheet holding three formulas, A1, B2 and C3. */
const threeFormulas = () =>
  openWorkingCopy(
    [
      {
        id: 'sheet1',
        name: 'Sheet1',
        rowCount: 10,
        columnCount: 5,
        cells: { A1: { f: '=1' }, B2: { f: '=2' }, C3: { f: '=3' } },
      },
    ],
    undefined,
    1000
  )

describe('readingOrderOf', () => {
  test('reads the formulas the batch writes first, in their order, then the others in document order', () => {
    const copy = openWorkingCopy(
      [
        {
          id: 'sheet1',
          name: 'Sheet1',
          rowCount: 10,
          columnCount: 5,
          cells: { A1: { f: '=1' }, B2: { f: '=2' }, C3: { f: '=3' }, D4: { v: 4 } },
        },
      ],
      undefined,
      1000
    )
    const order = readingOrderOf(copy, [
      { op: 'setCells', sheet: 'sheet1', cells: { C3: { formula: '=3' }, D4: { value: 5 } } },
    ])
    expect(order.map((each) => [addressOfKey(each.key), each.written])).toEqual([
      ['C3', true],
      ['A1', false],
      ['B2', false],
    ])
  })

  test('reads the formulas a replace searching formulas rewrote after the written ones', () => {
    const copy = threeFormulas()
    reach(copy, 'sheet1', [keyAt('B2'), keyAt('C3')])
    const order = readingOrderOf(copy, [
      { op: 'setCells', sheet: 'sheet1', cells: { C3: { formula: '=3' } } },
      { op: 'findReplace', find: '2', replacement: '4', includeFormulas: true, sheet: 'sheet1' },
    ])
    expect(readable(order)).toEqual([
      ['sheet1', 'C3', true],
      ['sheet1', 'B2', true],
      ['sheet1', 'A1', false],
    ])
  })

  test('reads nothing first for a replace that searched values only', () => {
    const copy = threeFormulas()
    reach(copy, 'sheet1', [keyAt('B2')])
    const order = readingOrderOf(copy, [
      { op: 'findReplace', find: '2', replacement: '4', sheet: 'sheet1' },
    ])
    expect(readable(order)).toEqual([
      ['sheet1', 'A1', false],
      ['sheet1', 'B2', false],
      ['sheet1', 'C3', false],
    ])
  })

  test('reads each formula once, skips a written cell holding no formula or on no sheet, and keeps sheet order', () => {
    const copy = openWorkingCopy(
      [
        {
          id: 'sheet1',
          name: 'Sheet1',
          rowCount: 10,
          columnCount: 5,
          cells: { A1: { f: '=1' }, B1: { v: 2 } },
        },
        {
          id: 'sheet2',
          name: 'Sheet2',
          rowCount: 10,
          columnCount: 5,
          cells: { A1: { f: '=1' }, A2: { f: '=2' } },
        },
      ],
      undefined,
      1000
    )
    const order = readingOrderOf(copy, [
      { op: 'setCells', sheet: 'sheet2', cells: { A2: { formula: '=2' } } },
      { op: 'setCells', sheet: 'sheet2', cells: { A2: { formula: '=2' } } },
      { op: 'setCells', sheet: 'ghost', cells: { A1: { formula: '=1' } } },
      { op: 'setCells', sheet: 'sheet1', cells: { B1: { formula: '=2' } } },
    ])
    expect(readable(order)).toEqual([
      ['sheet2', 'A2', true],
      ['sheet1', 'A1', false],
      ['sheet2', 'A1', false],
    ])
  })
})
