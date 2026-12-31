/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isMissingNumber,
  numberMissingRows,
  partlyNumberedFields,
  withoutMissingNumbers,
} from './seed-number-service'

/** The numbers given to rows written with `written`, in a table whose highest is `held`. */
const given = (written: readonly unknown[], held = 0): readonly unknown[] =>
  numberMissingRows(
    written.map((ticket) => ({ ticket })),
    'ticket',
    held
  ).map((row) => row['ticket'])

describe('isMissingNumber', () => {
  test('a field absent, null or left blank carries no number; zero does', () => {
    expect([undefined, null, '', '  '].map(isMissingNumber)).toEqual([true, true, true, true])
    expect([0, 41, '41', 'abc'].map(isMissingNumber)).toEqual([false, false, false, false])
  })
})

describe('withoutMissingNumbers', () => {
  test('drops an empty number and keeps every other empty value', () => {
    expect(withoutMissingNumbers({ work: '', ticket: '', slip: 3 }, ['ticket', 'slip'])).toEqual({
      work: '',
      slip: 3,
    })
  })
})

describe('partlyNumberedFields', () => {
  test('names a field only when some rows carry its number and others do not', () => {
    const rows = [
      { all: 1, some: 1 },
      { all: 2, some: null },
    ]
    expect(partlyNumberedFields(rows, ['all', 'some', 'none'])).toEqual(['some'])
  })
})

describe('numberMissingRows', () => {
  test('a row without a number follows the highest, wherever it stands in the file', () => {
    expect(given([41, undefined])).toEqual([41, 42])
    expect(given([undefined, 1])).toEqual([2, 1])
    expect(given([undefined, 5, null])).toEqual([6, 5, 7])
  })

  test('counts the numbers the table holds, and a number written as text', () => {
    expect(given([undefined, 3], 10)).toEqual([11, 3])
    expect(given(['41', ''])).toEqual(['41', 42])
  })

  test('leaves a value that is no whole number, and a number written twice, to the database', () => {
    expect(given(['abc', 1.5, undefined], 2)).toEqual(['abc', 1.5, 3])
    expect(given([7, 7, undefined])).toEqual([7, 7, 8])
  })

  test('keeps the order and the other values of the rows', () => {
    expect(numberMissingRows([{ work: 'Bell' }, { work: 'Tyre', ticket: 3 }], 'ticket', 2)).toEqual(
      [
        { work: 'Bell', ticket: 4 },
        { work: 'Tyre', ticket: 3 },
      ]
    )
  })
})
