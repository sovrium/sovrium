/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, it } from 'bun:test'
import {
  ARRAY_ITEM_TYPE_NAMES,
  isSupportedArrayItemType,
  resolveArrayItemSqlType,
} from './array-item-type'

describe('resolveArrayItemSqlType', () => {
  it('resolves the alias the array field documents in its own examples', () => {
    // The schema annotation ships `itemType: 'string'` in the generated JSON
    // Schema, so refusing it would break the published example.
    expect(resolveArrayItemSqlType('string')).toBe('TEXT')
  })

  it('resolves the canonical SQL spelling unchanged', () => {
    expect(resolveArrayItemSqlType('text')).toBe('TEXT')
  })

  it('defaults an omitted itemType to TEXT', () => {
    expect(resolveArrayItemSqlType(undefined)).toBe('TEXT')
  })

  it('treats a blank itemType as omitted rather than unknown', () => {
    expect(resolveArrayItemSqlType('   ')).toBe('TEXT')
  })

  it('normalises case and surrounding whitespace', () => {
    expect(resolveArrayItemSqlType('  Integer ')).toBe('INTEGER')
  })

  it('resolves numeric aliases onto their SQL types', () => {
    expect(resolveArrayItemSqlType('int')).toBe('INTEGER')
    expect(resolveArrayItemSqlType('number')).toBe('DECIMAL')
    expect(resolveArrayItemSqlType('bool')).toBe('BOOLEAN')
  })

  it('returns undefined for a value that names no SQL element type', () => {
    // The refusal half: without it the generator would emit `NOTATYPE[]` and
    // the database would abort startup.
    expect(resolveArrayItemSqlType('notatype')).toBeUndefined()
  })

  it('never resolves to a type spelled as an array', () => {
    // The generator appends `[]` itself; a value that already carried one
    // would produce `TEXT[][]`.
    for (const name of ARRAY_ITEM_TYPE_NAMES) {
      expect(resolveArrayItemSqlType(name)).not.toContain('[]')
    }
  })
})

describe('isSupportedArrayItemType', () => {
  it('accepts every advertised spelling', () => {
    expect(ARRAY_ITEM_TYPE_NAMES.every((name) => isSupportedArrayItemType(name))).toBe(true)
  })

  it('rejects an unknown spelling', () => {
    expect(isSupportedArrayItemType('notatype')).toBe(false)
  })
})
