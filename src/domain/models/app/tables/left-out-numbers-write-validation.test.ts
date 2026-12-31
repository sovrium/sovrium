/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  findLeftOutNumbersViolation,
  keepsWrittenJson,
  leftOutNumbersMessage,
} from './left-out-numbers-write-validation'
import {
  checkRecordWriteRows,
  checkRecordWriteValues,
  violationStatus,
} from './record-write-values-validation'

const FIELDS = [
  { name: 'meter', type: 'single-line-text' },
  { name: 'readings', type: 'json' },
  { name: 'tags', type: 'multi-select' },
  { name: 'parts', type: 'array' },
  { name: 'crew', type: 'user', allowMultiple: true },
  { name: 'keeper', type: 'user' },
  { name: 'contact', type: 'email' },
]

/** So many objects, each leaving out 999 whole numbers. */
const sparse = (count: number): readonly unknown[] =>
  Array.from({ length: count }, () => ({ 999: 0 }))
const text = (count: number): string => JSON.stringify(sparse(count))

const OVER = 2100
const UNDER = 2099

describe('keepsWrittenJson', () => {
  test('names the fields that keep JSON, a list of people among them', () => {
    expect(FIELDS.filter(keepsWrittenJson).map(({ name }) => name)).toEqual([
      'readings',
      'tags',
      'parts',
      'crew',
    ])
  })

  test('names the answers of AI that are held as JSON, and not the ones held as text', () => {
    const types = ['ai-extract', 'ai-tag', 'ai-sentiment', 'ai-summary', 'ai-categorize']
    expect(types.filter((type) => keepsWrittenJson({ name: 'answer', type }))).toEqual([
      'ai-extract',
      'ai-tag',
      'ai-sentiment',
    ])
  })

  test('leaves a sheet to its own operations', () => {
    expect(keepsWrittenJson({ name: 'workbook', type: 'sheet' })).toBe(false)
    expect(keepsWrittenJson({ name: 'photo', type: 'single-attachment' })).toBe(true)
  })
})

describe('findLeftOutNumbersViolation', () => {
  test.each([
    ['a text', { readings: text(OVER) }, 'readings'],
    ['a structure', { readings: sparse(OVER) }, 'readings'],
    ['a text in a list field', { tags: text(OVER) }, 'tags'],
    ['the texts an array field lists', { parts: Array(OVER).fill('{"999":0}') }, 'parts'],
    ['a text in a list of people', { crew: text(OVER) }, 'crew'],
    ['a text and a structure together', { readings: text(1050), parts: sparse(1050) }, 'parts'],
  ])('refuses %s past the bound', (_, row, field) => {
    expect(findLeftOutNumbersViolation(FIELDS, [row])).toEqual({
      field,
      message: leftOutNumbersMessage(field),
      index: 0,
    })
  })

  test.each([
    ['a text just under it', { readings: text(UNDER) }],
    ['a structure just under it', { readings: sparse(UNDER) }],
    ['a text field holding the same text', { meter: text(OVER) }],
    ['a text that is no JSON', { readings: 'to be read next week' }],
    ['no value', { readings: null, tags: undefined }],
    ['an ordinary row', { meter: 'Quai de Saône 14', readings: [{ 12: 4 }], tags: ['read'] }],
  ])('takes %s', (_, row) => {
    expect(findLeftOutNumbersViolation(FIELDS, [row])).toBeUndefined()
  })

  test('counts every row of one write together and names the row it passes at', () => {
    const third = { readings: text(900) }
    expect(findLeftOutNumbersViolation(FIELDS, [third, third])).toBeUndefined()
    expect(findLeftOutNumbersViolation(FIELDS, [{ meter: 'a' }, third, third, third])?.index).toBe(
      3
    )
  })
})

describe('the record write rule', () => {
  test('refuses one write with 400, naming the field', () => {
    const { violations } = checkRecordWriteValues(FIELDS, { readings: text(OVER) })
    expect(violations).toEqual([{ field: 'readings', message: leftOutNumbersMessage('readings') }])
    expect(violationStatus(FIELDS, violations)).toBe(400)
  })

  test('refuses a bulk write whole, naming the row too', () => {
    const third = { readings: text(900) }
    const { violations } = checkRecordWriteRows(FIELDS, [third, third, third])
    expect(violations).toEqual([
      { field: 'readings', message: leftOutNumbersMessage('readings'), index: 2 },
    ])
  })

  test('answers 422 when a malformed address stands beside it', () => {
    const { violations } = checkRecordWriteValues(FIELDS, {
      contact: 'nobody',
      readings: text(OVER),
    })
    expect(violations.map(({ field }) => field)).toEqual(['contact', 'readings'])
    expect(violationStatus(FIELDS, violations)).toBe(422)
  })
})
