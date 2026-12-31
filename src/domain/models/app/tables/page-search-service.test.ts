/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isPageSearchValue,
  PAGE_SEARCH_OPERATOR,
  pageSearchCondition,
  pageSearchOf,
  searchTermColumnsOf,
  searchTermOf,
} from './page-search-service'
import type { DataProtectionRule } from './data-protection'

const produce = {
  name: 'produce',
  fields: [
    { name: 'name', type: 'single-line-text' },
    { name: 'season', type: 'single-select' },
    { name: 'supplier', type: 'single-line-text' },
    { name: 'weight', type: 'decimal' },
    { name: 'notes', type: 'long-text' },
  ],
}

const nothingHidden = { restricted: new Set<string>(), translatable: new Set<string>() }

describe('searchTermOf', () => {
  test('trims a term and reads a blank one as no term', () => {
    expect(searchTermOf('  pear ')).toBe('pear')
    expect(searchTermOf('   ')).toBeUndefined()
    expect(searchTermOf(undefined)).toBeUndefined()
  })
})

describe('searchTermColumnsOf', () => {
  test('keeps the text-shaped columns in their declared order', () => {
    expect(searchTermColumnsOf(produce)).toEqual(['name', 'season', 'supplier', 'notes'])
  })
})

describe('pageSearchOf', () => {
  test('searches every text column the reader may read', () => {
    expect(pageSearchOf(produce, 'pear', nothingHidden)).toEqual({
      term: 'pear',
      fields: ['name', 'season', 'supplier', 'notes'],
    })
  })

  test('never searches a field hidden from the reader', () => {
    const hidden = { ...nothingHidden, restricted: new Set(['supplier']) }
    expect(pageSearchOf(produce, 'Hollowbrook', hidden)?.fields).toEqual([
      'name',
      'season',
      'notes',
    ])
  })

  test('leaves out translatable, masked and write-only fields', () => {
    const masked: DataProtectionRule = { detect: 'iban', fields: ['notes'], action: 'mask' }
    const table = {
      ...produce,
      fields: [...produce.fields, { name: 'code', type: 'single-line-text', writeOnly: true }],
      dataProtection: [masked],
    }
    const hidden = { ...nothingHidden, translatable: new Set(['name']) }
    expect(pageSearchOf(table, 'x', hidden)?.fields).toEqual(['season', 'supplier'])
  })

  test('searches only the word-searched fields of a table declaring them', () => {
    const table = {
      ...produce,
      fields: [...produce.fields, { name: 'story', type: 'long-text', fullTextSearch: true }],
    }
    expect(pageSearchOf(table, 'orchard', nothingHidden)?.fields).toEqual(['story'])
  })

  test('asks nothing of a blank term', () => {
    expect(pageSearchOf(produce, ' ', nothingHidden)).toBeUndefined()
  })
})

describe('pageSearchCondition', () => {
  test('carries the search under the server-written operator', () => {
    const search = { term: 'pear', fields: ['name'] }
    const condition = pageSearchCondition(search)
    expect(condition).toEqual({ field: 'id', operator: PAGE_SEARCH_OPERATOR, value: search })
    expect(isPageSearchValue(condition.value)).toBe(true)
  })

  test('recognises only a well-formed search value', () => {
    expect(isPageSearchValue({ term: '', fields: [] })).toBe(false)
    expect(isPageSearchValue({ term: 'a', fields: [1] })).toBe(false)
    expect(isPageSearchValue('pear')).toBe(false)
  })
})
