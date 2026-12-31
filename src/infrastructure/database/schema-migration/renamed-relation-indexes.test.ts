/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isStrandedIndex, strandedIndexStatements } from './renamed-relation-indexes'

const NOW_BASE = { physical: 'bookings_base', other: 'bookings' }
const NOW_PLAIN = { physical: 'bookings', other: 'bookings_base' }
const FIELDS = [{ name: 'code' }, { name: 'room' }]

const index = (name: string, extra: { unique?: boolean; held?: boolean } = {}) => ({
  ...{ name, unique: name.endsWith('_key'), held: false },
  ...extra,
})

describe('isStrandedIndex', () => {
  test.each([
    ['bookings_code_key'],
    ['bookings_former_key'],
    ['idx_bookings_room_fk'],
    ['idx_bookings_deleted_at'],
  ])('%s is named after the relation the rows have left', (name) => {
    expect(isStrandedIndex(index(name), NOW_BASE, FIELDS)).toBe(true)
  })

  test.each([
    ['bookings_base_code_key', 'today’s own'],
    ['idx_bookings_base_room_fk', 'today’s own'],
    ['idx_bookings_by_room', 'made by hand'],
    ['roombookings_code_key', 'another table’s name'],
  ])('%s stays: %s', (name) => {
    expect(isStrandedIndex(index(name), NOW_BASE, FIELDS)).toBe(false)
  })

  test('an index that ends like a unique one and is not is made by hand', () => {
    expect(isStrandedIndex(index('bookings_by_key', { unique: false }), NOW_BASE, FIELDS)).toBe(
      false
    )
  })

  test('on a table that lost its view, a field named base_… keeps its index', () => {
    const name = index('bookings_base_ref_key')
    expect(isStrandedIndex(name, NOW_PLAIN, [{ name: 'base_ref' }])).toBe(false)
    expect(isStrandedIndex(name, NOW_PLAIN, [{ name: 'ref' }])).toBe(true)
  })
})

describe('strandedIndexStatements', () => {
  test('drops them, and renames the one a foreign key relies on', () => {
    expect(
      strandedIndexStatements(
        [index('bookings_room_key'), index('bookings_code_key', { held: true })],
        NOW_BASE,
        FIELDS
      )
    ).toEqual([
      'DROP INDEX IF EXISTS bookings_room_key',
      'ALTER INDEX bookings_code_key RENAME TO bookings_base_code_key',
    ])
  })

  test('leaves the one a foreign key relies on when its name is taken', () => {
    const indexes = [index('bookings_code_key', { held: true }), index('bookings_base_code_key')]
    expect(strandedIndexStatements(indexes, NOW_BASE, FIELDS)).toEqual([])
  })
})
