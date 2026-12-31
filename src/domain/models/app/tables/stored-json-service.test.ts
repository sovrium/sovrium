/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeStoredJsonColumns, TEXT_STORED_JSON_FIELD_TYPES } from './stored-json-service'

const trips = {
  fields: [
    { name: 'name', type: 'single-line-text' },
    { name: 'legs', type: 'json' },
    { name: 'fare', type: 'json' },
  ],
}

describe('decodeStoredJsonColumns', () => {
  test('decodes a json list and object stored as text', () => {
    const row = { name: 'Alps', legs: '[{"from":"Lyon"}]', fare: '{"seats":2}' }
    expect(decodeStoredJsonColumns(trips, row)).toEqual({
      name: 'Alps',
      legs: [{ from: 'Lyon' }],
      fare: { seats: 2 },
    })
  })

  test('leaves a value the driver already decoded unchanged', () => {
    const row = { name: 'Alps', legs: [{ from: 'Lyon' }] }
    expect(decodeStoredJsonColumns(trips, row)).toBe(row)
  })

  test('never decodes a text column that happens to hold JSON', () => {
    const row = { name: '[1,2]' }
    expect(decodeStoredJsonColumns(trips, row)).toBe(row)
  })

  test('keeps a json column that is not valid JSON as written', () => {
    expect(decodeStoredJsonColumns(trips, { legs: 'not json' })).toEqual({ legs: 'not json' })
  })

  test('keeps a json column past its bound as the text that was stored, the others decoded', () => {
    const over = JSON.stringify(Array.from({ length: 2100 }, () => ({ 999: 0 })))
    expect(decodeStoredJsonColumns(trips, { legs: over, fare: '{"seats":2}' })).toEqual({
      legs: over,
      fare: { seats: 2 },
    })
  })

  test('an unknown table passes the row through', () => {
    const row = { legs: '[]' }
    expect(decodeStoredJsonColumns(undefined, row)).toBe(row)
  })

  test('decodes multi-select, array and a list of people stored as text', () => {
    const books = {
      fields: [
        { name: 'genres', type: 'multi-select' },
        { name: 'keywords', type: 'array' },
        { name: 'crew', type: 'user', allowMultiple: true },
        { name: 'owner', type: 'user' },
      ],
    }
    const row = {
      genres: '["Fiction","Classic"]',
      keywords: '["Sicily","nobility"]',
      crew: '["u1","u2"]',
      owner: '["u3"]',
    }
    expect(decodeStoredJsonColumns(books, row)).toEqual({
      genres: ['Fiction', 'Classic'],
      keywords: ['Sicily', 'nobility'],
      crew: ['u1', 'u2'],
      owner: '["u3"]',
    })
  })

  test('the decoded types are the list and document types SQLite stores as text', () => {
    expect([...TEXT_STORED_JSON_FIELD_TYPES].sort()).toEqual([
      'array',
      'json',
      'multi-select',
      'multiple-attachments',
      'sheet',
      'signature',
    ])
  })
})
