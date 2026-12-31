/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { substituteScopedVars } from '@/domain/models/app/pages/substitute-record-vars'
import { READER_ZONE_KEY } from '@/presentation/render/props/reader-zone-moments'
import {
  readerZoneCurrentLabelOf,
  readerZoneSegmentsOf,
  withReaderZoneChildren,
} from './reader-zone-substitution'

const moment = {
  dateTime: '2025-03-20T14:05:00.000Z',
  recipe: [{ f: { hour: '2-digit' as const } }],
  locale: 'en-US',
}

/** A page record as its text site reads it: the formatted text, and the local moment. */
const record = {
  number: 'INV-031',
  remind_at: 'Mar 20, 2025 at 03:05 PM',
  'remind_at.raw': '2025-03-20T14:05:00.000Z',
  [READER_ZONE_KEY]: { remind_at: moment },
}

describe('readerZoneSegmentsOf', () => {
  test('splits the text around a local moment, the moment carrying its reading', () => {
    expect(readerZoneSegmentsOf('Remind $record.remind_at for $record.number', { record })).toEqual(
      [{ text: 'Remind ' }, { text: 'Mar 20, 2025 at 03:05 PM', moment }, { text: ' for INV-031' }]
    )
  })

  test('the segments join into exactly what the whole template substitutes to', () => {
    const segments = readerZoneSegmentsOf('$record.remind_at.', { record }) ?? []
    expect(segments.map((segment) => segment.text).join('')).toBe('Mar 20, 2025 at 03:05 PM.')
  })

  test('nothing for a template naming no local moment, or a record carrying none', () => {
    expect(readerZoneSegmentsOf('Invoice $record.number', { record })).toBeUndefined()
    expect(
      readerZoneSegmentsOf('Remind $record.remind_at', { record: { remind_at: 'x' } })
    ).toBeUndefined()
  })

  test('an escaped token, a chain and a .raw path are not the moment and stay text', () => {
    expect(readerZoneSegmentsOf('\\$record.remind_at', { record })).toBeUndefined()
    expect(readerZoneSegmentsOf('$record.remind_at|$record.number', { record })).toBeUndefined()
    expect(readerZoneSegmentsOf('$record.number|$record.remind_at', { record })).toBeUndefined()
    expect(readerZoneSegmentsOf('$record.remind_at.raw', { record })).toBeUndefined()
    expect(readerZoneSegmentsOf('$record.remind_at.day.x', { record })).toBeUndefined()
  })

  test('a token after an escaped one and a `|` stands alone, as the substitutor fills it', () => {
    const template = '\\$record.number|$record.remind_at'
    const segments = readerZoneSegmentsOf(template, { record })
    expect(segments).toEqual([
      { text: '$record.number|' },
      { text: 'Mar 20, 2025 at 03:05 PM', moment },
    ])
    expect(segments?.map((segment) => segment.text).join('')).toBe(
      substituteScopedVars(template, { record })
    )
  })

  test('the same moment twice, and two different moments, each carry their own reading', () => {
    const due = { ...moment, dateTime: '2025-04-01T08:00:00.000Z' }
    const twoFields = {
      ...record,
      due_at: 'Apr 1, 2025 at 10:00 AM',
      [READER_ZONE_KEY]: { remind_at: moment, due_at: due },
    }
    expect(readerZoneSegmentsOf('$record.remind_at / $record.remind_at', { record })).toEqual([
      { text: 'Mar 20, 2025 at 03:05 PM', moment },
      { text: ' / ' },
      { text: 'Mar 20, 2025 at 03:05 PM', moment },
    ])
    expect(
      readerZoneSegmentsOf('From $record.remind_at to $record.due_at', { record: twoFields })
    ).toEqual([
      { text: 'From ' },
      { text: 'Mar 20, 2025 at 03:05 PM', moment },
      { text: ' to ' },
      { text: 'Apr 1, 2025 at 10:00 AM', moment: due },
    ])
  })
})

describe('withReaderZoneChildren', () => {
  test('stamps one list per string child writing a local moment, props unchanged otherwise', () => {
    const props = { id: 'x' }
    expect(withReaderZoneChildren(props, ['plain', { type: 'text' }], record)).toBe(props)
    expect(withReaderZoneChildren(props, ['At $record.remind_at'], record)).toEqual({
      id: 'x',
      _readerZoneChildren: [[{ text: 'At ' }, { text: 'Mar 20, 2025 at 03:05 PM', moment }]],
    })
  })
})

describe('readerZoneCurrentLabelOf', () => {
  test('a current label writing a local moment carries its segments', () => {
    expect(readerZoneCurrentLabelOf('Due $record.remind_at', record)).toEqual({
      _readerZoneCurrentLabel: [{ text: 'Due ' }, { text: 'Mar 20, 2025 at 03:05 PM', moment }],
    })
    expect(readerZoneCurrentLabelOf(undefined, record)).toEqual({})
  })
})
