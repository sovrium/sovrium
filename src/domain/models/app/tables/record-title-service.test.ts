/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { recordSheetTitleOf, recordTitleFields, recordTitleOf } from './record-title-service'

const QUOTE_FIELDS = [
  { name: 'amount', type: 'currency' },
  { name: 'reference', type: 'single-line-text' },
  { name: 'notes', type: 'long-text' },
  { name: 'contact', type: 'email' },
  { name: 'body', type: 'rich-text' },
  { name: 'secret', type: 'single-line-text', writeOnly: true },
]

describe('recordTitleFields', () => {
  test('lists the one-line text fields in declared order, leaving out long text, rich text and write-only fields', () => {
    expect(recordTitleFields(QUOTE_FIELDS)).toEqual(['reference', 'contact'])
  })

  test('answers nothing for a table without fields', () => {
    expect(recordTitleFields(undefined)).toEqual([])
  })
})

describe('recordTitleOf', () => {
  test('reads the first text field holding a value', () => {
    expect(recordTitleOf(QUOTE_FIELDS, { id: 7, reference: 'DV-0142', notes: 'Kitchen' })).toBe(
      'DV-0142'
    )
  })

  test('skips a blank text field and long text for the next one-line field, reading its first line', () => {
    const record = {
      id: 7,
      reference: '  ',
      notes: 'Island lower',
      contact: '\njulien@example.com\n',
    }
    expect(recordTitleOf(QUOTE_FIELDS, record)).toBe('julien@example.com')
  })

  test('never names a record by rich text or a write-only value', () => {
    expect(recordTitleOf(QUOTE_FIELDS, { id: 7, body: '<p>Hi</p>', secret: 's3cret' })).toBe('7')
  })

  test('falls back to the id, then to nothing for a record not loaded yet', () => {
    expect(recordTitleOf(QUOTE_FIELDS, { id: 'rec-9' })).toBe('rec-9')
    expect(recordTitleOf(QUOTE_FIELDS, {})).toBe('')
  })
})

describe('recordSheetTitleOf', () => {
  test('a record holding a text value keeps it as its title', () => {
    expect(recordSheetTitleOf(QUOTE_FIELDS, { id: 3, reference: 'DV-2026-0142' }, 'Quote')).toBe(
      'DV-2026-0142'
    )
  })

  test('a record holding no text value is named by its noun and its id', () => {
    expect(recordSheetTitleOf(QUOTE_FIELDS, { id: 3, amount: 2650 }, 'Quote')).toBe('Quote 3')
  })

  test('with no noun, or no id yet, it reads as recordTitleOf', () => {
    expect(recordSheetTitleOf(QUOTE_FIELDS, { id: 3 }, undefined)).toBe('3')
    expect(recordSheetTitleOf(QUOTE_FIELDS, { id: 3 }, '')).toBe('3')
    expect(recordSheetTitleOf(QUOTE_FIELDS, {}, 'Quote')).toBe('')
  })
})
