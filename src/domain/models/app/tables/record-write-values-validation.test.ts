/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  checkRecordWriteRows,
  secondsOfClockText,
  checkRecordWriteValues,
  cleanRichTextValues,
  findFieldFormatViolations,
  violationStatus,
} from './record-write-values-validation'

const FIELDS = [
  { name: 'headline', type: 'single-line-text' },
  { name: 'body', type: 'rich-text' },
  { name: 'source', type: 'url' },
  { name: 'contact', type: 'email' },
] as const

describe('cleanRichTextValues', () => {
  test('cleans a rich-text value: scripts, handlers and script links go, formatting stays', () => {
    const cleaned = cleanRichTextValues(FIELDS, {
      body: '<p>Harbour <strong>reopens</strong>.</p><script>x()</script><p onclick="x()">More</p><a href="javascript:alert(1)">T</a>',
    })
    expect(cleaned['body']).toBe(
      '<p>Harbour <strong>reopens</strong>.</p><p>More</p><a rel="noopener noreferrer nofollow">T</a>'
    )
  })

  test('leaves every other type byte-identical', () => {
    const values = { headline: '<b>a < b</b>', source: 'https://x.example' }
    expect(cleanRichTextValues(FIELDS, values)).toBe(values)
  })

  test('leaves a non-string rich-text value alone', () => {
    expect(cleanRichTextValues(FIELDS, { body: null })).toEqual({ body: null })
  })
})

describe('findFieldFormatViolations', () => {
  test('names every malformed address in field order, with its sentence', () => {
    expect(
      findFieldFormatViolations(FIELDS, { contact: 'nope', source: 'javascript:alert(1)' })
    ).toEqual([
      { field: 'source', message: "Invalid URL format for field 'source'" },
      { field: 'contact', message: "Invalid email format for field 'contact'" },
    ])
  })

  test('accepts a web address and skips an absent or empty value', () => {
    expect(findFieldFormatViolations(FIELDS, { source: 'https://x.example', contact: '' })).toEqual(
      []
    )
  })
})

describe('checkRecordWriteValues', () => {
  test('returns the cleaned values and the violations together', () => {
    const checked = checkRecordWriteValues(FIELDS, {
      body: '<p>a</p><script>x()</script>',
      source: 'data:text/html,x',
    })
    expect(checked.values).toEqual({ body: '<p>a</p>', source: 'data:text/html,x' })
    expect(checked.violations.map((v) => v.field)).toEqual(['source'])
  })
})

describe('checkRecordWriteRows', () => {
  test('cleans each row and carries the position of every broken one', () => {
    const checked = checkRecordWriteRows(FIELDS, [
      { body: '<p>a</p><script>x()</script>' },
      { source: 'vbscript:msgbox(1)' },
    ])
    expect(checked.rows).toEqual([{ body: '<p>a</p>' }, { source: 'vbscript:msgbox(1)' }])
    expect(checked.violations).toEqual([
      { field: 'source', message: "Invalid URL format for field 'source'", index: 1 },
    ])
  })
})

/** The value a whole-number column holds, on every write road. */
describe('whole numbers and durations', () => {
  const STOCK = [
    { name: 'quantity', type: 'integer' },
    { name: 'stars', type: 'rating' },
    { name: 'done', type: 'progress' },
    { name: 'prep_time', type: 'duration' },
    { name: 'price', type: 'decimal' },
  ] as const

  test('refuses a fraction for an integer, a rating and a progress field, naming each', () => {
    expect(
      checkRecordWriteValues(STOCK, { quantity: 2.5, stars: 3.5, done: 12.5 }).violations
    ).toEqual([
      { field: 'quantity', message: "Field 'quantity' must be a whole number" },
      { field: 'stars', message: "Field 'stars' must be a whole number" },
      { field: 'done', message: "Field 'done' must be a whole number" },
    ])
  })

  test('refuses text that is not a number for an integer field', () => {
    expect(checkRecordWriteValues(STOCK, { quantity: 'a dozen' }).violations).toEqual([
      { field: 'quantity', message: "Field 'quantity' must be a whole number" },
    ])
  })

  test('accepts a whole number, the text of one, a negative one and no value', () => {
    for (const quantity of [7, '7', -3, 0, null]) {
      expect(checkRecordWriteValues(STOCK, { quantity }).violations, String(quantity)).toEqual([])
    }
  })

  test('leaves a fraction for a decimal field alone', () => {
    expect(checkRecordWriteValues(STOCK, { price: 2.5 }).violations).toEqual([])
  })

  test('reads clock text for a duration as its number of seconds', () => {
    expect(checkRecordWriteValues(STOCK, { prep_time: '1:30' })).toEqual({
      values: { prep_time: 5400 },
      violations: [],
    })
    expect(checkRecordWriteValues(STOCK, { prep_time: '0:45:30' }).values).toEqual({
      prep_time: 2730,
    })
    expect(checkRecordWriteValues(STOCK, { prep_time: '120:05' }).values).toEqual({
      prep_time: 432_300,
    })
    expect(checkRecordWriteValues(STOCK, { prep_time: '5400' }).values).toEqual({
      prep_time: 5400,
    })
  })

  test('refuses a word, malformed clock text and a fraction of a second for a duration', () => {
    for (const prep_time of ['soon', '1h30', '1:75', '1:30:60', ':30', 90.5]) {
      expect(checkRecordWriteValues(STOCK, { prep_time }).violations, String(prep_time)).toEqual([
        {
          field: 'prep_time',
          message: "Field 'prep_time' must be a whole number of seconds, or a time such as 1:30",
        },
      ])
    }
  })

  test('carries the row of a fraction in a bulk write, refusing the batch', () => {
    const checked = checkRecordWriteRows(STOCK, [{ quantity: 4 }, { quantity: 6.5 }])
    expect(checked.violations).toEqual([
      { field: 'quantity', message: "Field 'quantity' must be a whole number", index: 1 },
    ])
  })

  test('judges only the columns a write supplies, so a row holding a fraction stays editable', () => {
    expect(checkRecordWriteValues(STOCK, { price: 3 }).violations).toEqual([])
  })

  test('reads two-part clock text as hours and minutes, and refuses any other text', () => {
    expect(secondsOfClockText('1:30')).toBe(5400)
    expect(secondsOfClockText('01:30:00')).toBe(5400)
    for (const text of ['soon', '1:5', '1:60', '1.30', '-1:30', '1:30:00:00']) {
      expect(secondsOfClockText(text), text).toBeUndefined()
    }
  })

  test('answers 400 for a refused number and 422 once a malformed format is among them', () => {
    const both = [...FIELDS, ...STOCK]
    expect(violationStatus(both, [{ field: 'quantity', message: 'x' }])).toBe(400)
    expect(violationStatus(both, [{ field: 'prep_time', message: 'x' }])).toBe(400)
    expect(
      violationStatus(both, [
        { field: 'source', message: 'x' },
        { field: 'quantity', message: 'x' },
      ])
    ).toBe(422)
  })
})

describe('dates', () => {
  const DIARY = [
    { name: 'note', type: 'single-line-text' },
    { name: 'visited_on', type: 'date' },
  ] as const

  test('an instant is stored as its day in the zone handed in, and the write is accepted', () => {
    const checked = checkRecordWriteValues(
      DIARY,
      { note: 'Site visit', visited_on: '2026-09-24T21:00:00Z' },
      'Pacific/Auckland'
    )
    expect(checked.violations).toEqual([])
    expect(checked.values['visited_on']).toBe('2026-09-25')
    // With no zone handed in, the day is the UTC one.
    expect(checkRecordWriteValues(DIARY, { visited_on: '2026-09-24T21:00:00Z' }).values).toEqual({
      visited_on: '2026-09-24',
    })
  })

  test('text that names no day refuses the write with 400, naming the field, in a batch too', () => {
    const checked = checkRecordWriteValues(DIARY, { visited_on: 'next Tuesday' })
    expect(checked.violations.map((v) => v.field)).toEqual(['visited_on'])
    expect(violationStatus(DIARY, checked.violations)).toBe(400)
    const rows = checkRecordWriteRows(
      DIARY,
      [{ visited_on: '2026-09-24T21:00:00Z' }, { visited_on: 'soon' }],
      'Pacific/Auckland'
    )
    expect(rows.rows[0]).toEqual({ visited_on: '2026-09-25' })
    expect(rows.violations).toEqual([
      { field: 'visited_on', message: expect.stringContaining('visited_on'), index: 1 },
    ])
  })
})

describe('times of day', () => {
  const SHOPS = [
    { name: 'name', type: 'single-line-text' },
    { name: 'opens_at', type: 'time' },
  ]

  test('a time is stored as HH:MM:SS, and one naming no time of day refuses the write with 400', () => {
    expect(checkRecordWriteValues(SHOPS, { opens_at: '8:05' }).values).toEqual({
      opens_at: '08:05:00',
    })
    const checked = checkRecordWriteValues(SHOPS, { name: 'Bookshop', opens_at: '10:00+02:00' })
    expect(checked.violations).toEqual([
      { field: 'opens_at', message: "Field 'opens_at' must be a time of day, such as 14:30" },
    ])
    expect(violationStatus(SHOPS, checked.violations)).toBe(400)
  })
})

describe('a value past its 32-bit column', () => {
  const FILES = [
    { name: 'size_bytes', type: 'integer', int32: true },
    { name: 'archived_bytes', type: 'integer' },
  ]

  test('is refused naming the field and the range a 32-bit column holds', () => {
    const checked = checkRecordWriteValues(FILES, { size_bytes: 5_368_709_120 })
    expect(checked.violations).toEqual([
      {
        field: 'size_bytes',
        message: "Field 'size_bytes' must be a whole number from -2,147,483,648 to 2,147,483,647",
      },
    ])
    expect(violationStatus(FILES, checked.violations)).toBe(400)
  })

  test('takes both edges of the range, and any whole number in a column not held to it', () => {
    expect(checkRecordWriteValues(FILES, { size_bytes: 2_147_483_647 }).violations).toEqual([])
    expect(checkRecordWriteValues(FILES, { size_bytes: -2_147_483_648 }).violations).toEqual([])
    expect(
      checkRecordWriteValues(FILES, { archived_bytes: 9_007_199_254_740_991 }).violations
    ).toEqual([])
  })
})
