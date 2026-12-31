/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { catalogueEntriesFor, nearestSpelling } from './catalogue-index'

describe('catalogueEntriesFor', () => {
  test('finds an entry by any spelling, in any letter case', () => {
    expect(catalogueEntriesFor('concatenate')[0]?.name).toBe('CONCAT')
    expect(catalogueEntriesFor('DateAdd')[0]?.name).toBe('DATEADD')
    expect(catalogueEntriesFor('nope')).toEqual([])
  })

  test('answers every overload a spelling names', () => {
    expect(catalogueEntriesFor('find').map((entry) => entry.family)).toEqual(['text', 'lists'])
  })
})

describe('nearestSpelling', () => {
  test('within two edits, in the letter case written', () => {
    expect(nearestSpelling('UPPR')).toBe('UPPER')
    expect(nearestSpelling('roud')).toBe('round')
  })

  test('a spelling with one word added', () => {
    expect(nearestSpelling('UPPERCASE')).toBe('UPPER')
  })

  test('nothing when nothing is close', () => {
    expect(nearestSpelling('pg_read_file')).toBeUndefined()
  })
})
