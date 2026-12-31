/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readWrittenRows, unreadValueMessage } from './written-rows-service'

const FIELDS = [
  { name: 'weight', type: 'decimal' },
  { name: 'discount', type: 'percentage' },
  { name: 'boxes', type: 'integer' },
  { name: 'ordered', type: 'date' },
  { name: 'collected', type: 'datetime' },
  { name: 'due', type: 'date', format: 'dd/MM/yyyy' },
  { name: 'note', type: 'single-line-text' },
  { name: 'fragile', type: 'checkbox' },
  { name: 'status', type: 'single-line-text', default: 'packed' },
]

/** The values of one column once read, or why each is not. */
const read = (
  field: string,
  texts: readonly unknown[],
  given?: NonNullable<Parameters<typeof readWrittenRows>[2]>['given']
) => {
  const { rows, readings, unread } = readWrittenRows(
    FIELDS,
    texts.map((text) => ({ [field]: text })),
    { given }
  )
  const why = new Map(unread.map(({ row, reason }) => [row, reason]))
  return { values: rows.map((row, index) => why.get(index) ?? row[field]), readings }
}

describe('readWrittenRows, numbers', () => {
  test('settles what could be two numbers by what the rest of the column shows', () => {
    expect(read('weight', ['12,5', '1,250', '1.250', '3'])).toEqual({
      values: ['12.5', '1.250', '1250', '3'],
      readings: [{ field: 'weight', as: 'decimal-comma' }],
    })
    expect(read('weight', ['2.5', '1,250', '1.250'])).toEqual({
      values: ['2.5', '1250', '1.250'],
      readings: [{ field: 'weight', as: 'decimal-point' }],
    })
  })

  test('reads a point as it is read everywhere, and never guesses a comma', () => {
    expect(read('weight', ['1.250', '1,250', '12'])).toEqual({
      values: ['1.250', 'unclear', '12'],
      readings: [],
    })
  })

  test('settles nothing from a column that shows both ways', () => {
    expect(read('weight', ['12,5', '2.5', '1,250', '1.250'])).toEqual({
      values: ['12.5', '2.5', 'unclear', 'unclear'],
      readings: [],
    })
  })

  test('reads a comma in a whole number as the thousands', () => {
    expect(read('boxes', ['1,250', '1 250', '12']).values).toEqual(['1250', '1250', '12'])
    expect(read('boxes', ['1 250,00', '2.5']).values).toEqual(['1250', '2.5'])
  })

  test('sets a percent sign aside for a percentage only', () => {
    expect(read('discount', ['12,5 %', '5%', '%']).values).toEqual(['12.5', '5', 'invalid'])
    expect(read('weight', ['5%']).values).toEqual(['invalid'])
  })

  test('leaves numbers alone, and refuses what is no number', () => {
    expect(read('weight', [null, 1.25, '.5', '1e3', 'about 3', 'Infinity']).values).toEqual([
      ...[null, 1.25, '0.5', '1000', 'invalid', 'invalid'],
    ])
  })

  test('reads a part of a file as the whole file is written', () => {
    const given = [
      { field: 'weight', as: 'decimal-comma' as const },
      { field: 'secret', as: 'decimal-comma' as const },
      { field: 'boxes', as: 'day-first' as const },
    ]
    expect(read('weight', ['1,250', '1.250'], given).values).toEqual(['1.250', '1250'])
    expect(read('boxes', ['1,250'], given)).toEqual({
      values: ['1250'],
      readings: [{ field: 'weight', as: 'decimal-comma' }],
    })
  })
})

describe('readWrittenRows, days', () => {
  test('settles which figure is the day by what the rest of the column shows', () => {
    expect(read('ordered', ['03/04/2026', '24/09/2026', '2026-12-01'])).toEqual({
      values: ['2026-04-03', '2026-09-24', '2026-12-01'],
      readings: [{ field: 'ordered', as: 'day-first' }],
    })
    expect(read('collected', ['3/4/2026 9:30', '9/24/2026 14:30']).values).toEqual([
      '2026-03-04 09:30',
      '2026-09-24 14:30',
    ])
  })

  test('falls back on the format of the field, then tells a day that could be two', () => {
    expect(read('due', ['03/04/2026']).values).toEqual(['2026-04-03'])
    expect(read('due', ['03/04/2026', '09/24/2026']).values).toEqual(['2026-03-04', '2026-09-24'])
    expect(read('ordered', ['03/04/2026', '05/05/2026', '31/31/2026']).values).toEqual([
      ...['unclear', '2026-05-05', 'invalid'],
    ])
  })

  test('settles nothing from a column that shows both orders', () => {
    expect(read('ordered', ['24/09/2026', '09/24/2026', '03/04/2026'])).toEqual({
      values: ['2026-09-24', '2026-09-24', 'unclear'],
      readings: [],
    })
  })

  test('leaves any other text as written, for the field to judge', () => {
    expect(read('ordered', ['24 September 2026', 'soon', '24/09/26']).values).toEqual([
      ...['24 September 2026', 'soon', '24/09/26'],
    ])
    expect(read('note', ['03/04/2026']).values).toEqual(['03/04/2026'])
  })
})

describe('readWrittenRows, tick boxes', () => {
  test('ticks a box, or not, as the file marks it', () => {
    expect(read('fragile', ['Oui', 'x', 'NO', '0', true, 1, null]).values).toEqual([
      ...[true, true, false, false, true, 1, null],
    ])
  })

  test('tells any other word, never read as a no', () => {
    expect(read('fragile', ['ask first', 'yes']).values).toEqual(['invalid', true])
  })
})

describe('readWrittenRows, empty cells', () => {
  const row = { note: '', status: ' ', fragile: '', weight: '', boxes: '3', other: '' }

  test('sets them aside for a new record, whatever the field', () => {
    expect(readWrittenRows(FIELDS, [row])).toEqual({
      rows: [{ boxes: '3', other: '' }],
      ...{ readings: [], unread: [] },
    })
  })

  test('empties the record a row replaces, but for a field with a default', () => {
    const { rows } = readWrittenRows(FIELDS, [row], { replaces: { recognisedBy: 'boxes' } })
    expect(rows).toEqual([{ note: null, fragile: null, weight: null, boxes: '3', other: '' }])
  })

  test('keeps the recognising field named, holding nothing', () => {
    const { rows } = readWrittenRows(FIELDS, [{ status: '' }], {
      replaces: { recognisedBy: 'status' },
    })
    expect(rows).toEqual([{ status: null }])
  })

  test('hands back a row with none as it is', () => {
    const full = { note: 'Glass', weight: null }
    expect(readWrittenRows(FIELDS, [full]).rows[0]).toBe(full)
  })
})

describe('unreadValueMessage', () => {
  test('says what to write instead, for a number, a day and a tick box', () => {
    const unclear = { row: 0, field: 'weight', reason: 'unclear' } as const
    expect(unreadValueMessage(unclear, 'decimal')).toContain('1250 or 1.25')
    expect(unreadValueMessage(unclear, 'date')).toContain('2026-04-03')
    expect(unreadValueMessage({ ...unclear, reason: 'invalid' }, 'decimal')).toBe(
      "Field 'weight' must be a number, such as 1250.5"
    )
    expect(unreadValueMessage({ row: 0, field: 'fragile', reason: 'invalid' }, 'checkbox')).toBe(
      "Field 'fragile' must be yes or no"
    )
  })
})
