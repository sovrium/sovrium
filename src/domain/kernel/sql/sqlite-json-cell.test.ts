/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { parseJsonObjectCell, parseJsonArrayCell } from './sqlite-json-cell'

describe('parseJsonObjectCell', () => {
  test('recovers the object a SQLite JSONB column reads back as TEXT', () => {
    const cell = '{"filename":"invoice.pdf","url":"/api/buckets/default/files/abc-invoice.pdf"}'

    expect(parseJsonObjectCell(cell)).toEqual({
      filename: 'invoice.pdf',
      url: '/api/buckets/default/files/abc-invoice.pdf',
    })
  })

  test('declines a bare storage key so the caller keeps the string', () => {
    // The Postgres/plain-string case. Returning anything here would turn a
    // valid key into `undefined` and lose the file.
    expect(parseJsonObjectCell('abc-invoice.pdf')).toBeUndefined()
  })

  test('declines a key that merely begins with a brace', () => {
    // Opens with `{` but is not JSON. Guessing here would corrupt a real key.
    expect(parseJsonObjectCell('{not-json')).toBeUndefined()
  })

  test('declines a JSON array — an array is not an object', () => {
    // `multiple-attachments` reads back as `'[…]'`. Letting it through as an
    // "object" is how a list gets mistaken for a single attachment.
    expect(parseJsonObjectCell('["a","b"]')).toBeUndefined()
  })

  test('declines a document with trailing garbage rather than parsing the prefix', () => {
    expect(parseJsonObjectCell('{"a":1} trailing')).toBeUndefined()
  })

  test('declines a value that is already parsed', () => {
    // The Postgres path hands over a real object; only strings are parsed, so
    // double-application is a no-op rather than a crash.
    expect(parseJsonObjectCell({ key: 'abc' })).toBeUndefined()
    expect(parseJsonObjectCell(null)).toBeUndefined()
    expect(parseJsonObjectCell(42)).toBeUndefined()
  })
})

describe('parseJsonArrayCell', () => {
  test('recovers the array a SQLite TEXT[] column reads back as TEXT', () => {
    expect(parseJsonArrayCell('["alpha","beta"]')).toEqual(['alpha', 'beta'])
  })

  test('recovers a ONE-element array', () => {
    // A single element is the case a length-based or arity-based shortcut gets
    // wrong, while 0 and 2+ both fail loudly.
    expect(parseJsonArrayCell('["alpha"]')).toEqual(['alpha'])
  })

  test('recovers an EMPTY array rather than reporting nothing to parse', () => {
    expect(parseJsonArrayCell('[]')).toEqual([])
  })

  test('declines an object, a bare string, and a malformed array', () => {
    expect(parseJsonArrayCell('{"a":1}')).toBeUndefined()
    expect(parseJsonArrayCell('alpha')).toBeUndefined()
    expect(parseJsonArrayCell('[unclosed')).toBeUndefined()
  })

  test('declines a value that is already an array', () => {
    // Postgres returns a native array; only strings are parsed.
    expect(parseJsonArrayCell(['alpha'])).toBeUndefined()
  })
})

/** Objects that each leave out 999 whole numbers, without the brackets of their list. */
const sparse = (count: number): string => Array(count).fill('{"999":0}').join(',')

describe('a cell whose objects leave out too many whole numbers', () => {
  test('stays the text it is, where one within the bound is read', () => {
    expect(parseJsonArrayCell(`[${sparse(2)}]`)).toHaveLength(2)
    expect(parseJsonArrayCell(`[${sparse(2200)}]`)).toBeUndefined()
    expect(parseJsonObjectCell(`{"key":"a.png","tags":[${sparse(2)}]}`)).toBeDefined()
    expect(parseJsonObjectCell(`{"key":"a.png","tags":[${sparse(2200)}]}`)).toBeUndefined()
  })
})
