/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { RECORD_TEXT_KEY } from '../pages/substitute-record-vars'
import { formatDateTimeJoined } from './cell-value-format'
import {
  isoDateTextFieldsOf,
  formatRecordText,
  sheetNamesText,
  listValuesOf,
  recordTextOf,
  withDecimalMark,
  withRecordTextFields,
} from './record-text-service'

/** The clock a caller supplies: the real one. */
const NOW = new Date()

const STAGES = { draft: 'Draft', sent: 'Sent to client' }
const TAGS = { urgent: 'Urgent', review: 'Needs review', legal: 'Legal hold' }

describe('withDecimalMark', () => {
  test('keeps every digit and groups nothing', () => {
    expect(withDecimalMark(1.25, ',')).toBe('1,25')
    expect(withDecimalMark('1200.50', ',')).toBe('1200,50')
    expect(withDecimalMark(-0.5, ',')).toBe('-0,5')
    expect(withDecimalMark(12_000, ',')).toBe('12000')
  })
})

describe('formatRecordText', () => {
  test('prints a percentage at the field precision, in the page language', () => {
    expect(formatRecordText(12.5, { format: 'percent', precision: 1 }, 'en-US', NOW)).toBe('12.5%')
    expect(formatRecordText('12.50', { format: 'percent', precision: 1 }, 'fr-FR', NOW)).toMatch(
      /^12,5\s%$/
    )
    expect(formatRecordText(12.5, { format: 'percent' }, 'en-US', NOW)).toBe('13%')
  })

  test('prints a decimal with every digit it is stored with, only its mark changed', () => {
    const comma = { format: 'decimal', mark: ',' } as const
    expect(formatRecordText('1200.50', comma, 'fr-FR', NOW)).toBe('1200,50')
    expect(formatRecordText(-1.25, comma, 'fr-FR', NOW)).toBe('-1,25')
    expect(formatRecordText(12, comma, 'fr-FR', NOW)).toBe('12')
  })

  test('prints a checkbox as yes or no whatever the driver answered', () => {
    expect(formatRecordText(true, { format: 'yes-no' }, 'en-US', NOW)).toBe('Yes')
    expect(formatRecordText(1, { format: 'yes-no' }, 'fr-FR', NOW)).toBe('Oui')
    expect(formatRecordText('false', { format: 'yes-no' }, 'en-US', NOW)).toBe('No')
    expect(formatRecordText(0, { format: 'yes-no' }, 'en-US', NOW)).toBe('No')
  })

  test('prints an option by its label, and an undeclared value as stored', () => {
    expect(formatRecordText('sent', { format: 'option', labels: STAGES }, 'en-US', NOW)).toBe(
      'Sent to client'
    )
    expect(formatRecordText('lost', { format: 'option', labels: STAGES }, 'en-US', NOW)).toBe(
      'lost'
    )
  })

  test('joins several options as the page language writes a list, from any stored shape', () => {
    const field = { format: 'options', labels: TAGS } as const
    const expected = 'Urgent, Needs review, and Legal hold'
    expect(formatRecordText(['urgent', 'review', 'legal'], field, 'en-US', NOW)).toBe(expected)
    expect(formatRecordText('["urgent","review","legal"]', field, 'en-US', NOW)).toBe(expected)
    expect(formatRecordText('{urgent,review,legal}', field, 'en-US', NOW)).toBe(expected)
    expect(formatRecordText(['urgent', 'review', 'legal'], field, 'fr-FR', NOW)).toBe(
      'Urgent, Needs review et Legal hold'
    )
  })

  test('prints a duration in its display format, from seconds or interval text', () => {
    expect(formatRecordText('01:30:00', { format: 'duration-clock' }, 'en-US', NOW)).toBe('1:30')
    expect(
      formatRecordText(2525, { format: 'duration-clock', displayFormat: 'h:mm:ss' }, 'en-US', NOW)
    ).toBe('0:42:05')
  })

  test('joins a date-time with the glue it is handed, the same on every runtime', () => {
    const field = { format: 'datetime', timeZone: 'UTC', glue: ' at ' } as const
    expect(formatRecordText('2025-03-20T14:05:00Z', field, 'en-US', NOW)).toBe(
      formatDateTimeJoined('2025-03-20T14:05:00Z', 'en-US', ' at ', 'UTC')
    )
    expect(formatRecordText('2025-03-20T14:05:00Z', field, 'en-US', NOW)).toMatch(
      /^Mar 20, 2025 at 02:05\sPM$/
    )
  })

  test('prints a date through the grid format, in the zone it is handed', () => {
    const field = { format: 'short-date', timeZone: 'UTC' } as const
    expect(formatRecordText('2025-03-14', field, 'en-US', new Date('2026-01-01'))).toBe(
      'Mar 14, 2025'
    )
  })

  test('prints nothing for null', () => {
    expect(formatRecordText(null, { format: 'yes-no' }, 'en-US', NOW)).toBe('')
  })
})

describe('recordTextOf', () => {
  test('formats the planned fields that hold a value, and only those', () => {
    const fields = {
      stage: { format: 'option', labels: STAGES },
      paid: { format: 'yes-no' },
      discount: { format: 'percent', precision: 1 },
    } as const
    expect(
      recordTextOf({ stage: 'sent', paid: null, ref: 'INV-1', discount: 5 }, fields, 'en-US', NOW)
    ).toEqual({ stage: 'Sent to client', discount: '5.0%' })
  })
})

describe('withRecordTextFields', () => {
  test('attaches the text under the text key, keeping text already carried', () => {
    const record = { stage: 'sent', [RECORD_TEXT_KEY]: { due: 'Mar 14, 2025' } }
    expect(
      withRecordTextFields(record, { stage: { format: 'option', labels: STAGES } }, 'en-US', NOW)
    ).toEqual({
      stage: 'sent',
      [RECORD_TEXT_KEY]: { due: 'Mar 14, 2025', stage: 'Sent to client' },
    })
  })

  test('returns the record itself when nothing reads differently', () => {
    const record = { ref: 'INV-1' }
    expect(withRecordTextFields(record, undefined, 'en-US', NOW)).toBe(record)
    expect(withRecordTextFields(record, { paid: { format: 'yes-no' } }, 'en-US', NOW)).toBe(record)
  })
})

describe('listValuesOf', () => {
  test('reads a multi-select from every shape a driver hands back', () => {
    expect(listValuesOf(['red', 'blue'])).toEqual(['red', 'blue'])
    expect(listValuesOf('["red","blue"]')).toEqual(['red', 'blue'])
    expect(listValuesOf('red, blue')).toEqual(['red', 'blue'])
    expect(listValuesOf('{red,blue}')).toEqual(['red', 'blue'])
  })

  test('reads an empty list as no value at all', () => {
    expect(listValuesOf([])).toEqual([])
    expect(listValuesOf('[]')).toEqual([])
  })
})

describe('isoDateTextFieldsOf', () => {
  test('reads an ISO instant as a date-time and an ISO date as a date', () => {
    expect(
      isoDateTextFieldsOf(
        { bootedAt: '2026-10-15T10:00:00.000Z', date: '2026-06-01', title: 'SQLite', count: 3 },
        'Europe/Paris'
      )
    ).toEqual({
      bootedAt: { format: 'datetime', timeZone: 'Europe/Paris' },
      date: { format: 'long-date', timeZone: 'UTC' },
    })
  })

  test('leaves a string that only starts like a date alone', () => {
    expect(
      isoDateTextFieldsOf({ id: '2026-06-01-migration', note: '2026-06-01 at noon' }, 'UTC')
    ).toEqual({})
  })

  test('prints a calendar date on its own day, whatever the zone', () => {
    const fields = isoDateTextFieldsOf({ date: '2026-06-01' }, 'America/Los_Angeles')
    expect(recordTextOf({ date: '2026-06-01' }, fields, 'en-US', NOW)).toEqual({
      date: 'June 1, 2026',
    })
  })
})

describe('a sheet field in a sentence', () => {
  test("reads as its sheets' names, never a cell", () => {
    const summary = {
      version: 2,
      cells: 1,
      bytes: 90,
      sheets: [
        { id: 'sheet1', name: 'Sheet1', cells: 1 },
        { id: 'risks', name: 'Risks', cells: 0 },
      ],
    }
    expect(formatRecordText(summary, { format: 'sheet' }, 'en-US', new Date())).toBe(
      'Sheet1, Risks'
    )
    expect(
      formatRecordText({ cells: { A1: { v: 'x' } } }, { format: 'sheet' }, 'en-US', new Date())
    ).toBe('')
  })
})

describe('a sheet field as text', () => {
  test("reads as its sheets' names in tab order, from a summary or a document, never a cell", () => {
    expect(
      sheetNamesText({
        sheets: [
          { id: 'a', name: 'Costs', cells: 2 },
          { id: 'b', name: 'Notes', cells: 1 },
        ],
      })
    ).toBe('Costs, Notes')
    expect(sheetNamesText({ sheets: [{ name: 'Costs', cells: { A1: { v: 'Rent' } } }] })).toBe(
      'Costs'
    )
    expect(sheetNamesText(null)).toBe('')
    expect(sheetNamesText('Costs')).toBe('')
    expect(sheetNamesText({ sheets: [{ id: 'a' }, { name: 'Plan' }] })).toBe('Plan')
  })
})
