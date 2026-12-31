/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { chunkHoldsOnlyReadable, chunkNamesFields, rowOfSourceRef } from './rag-chunk-read-gate'

describe('rowOfSourceRef', () => {
  test('reads the table and record id of a table chunk', () => {
    expect(rowOfSourceRef('table:projects:42:0')).toEqual({ table: 'projects', recordId: '42' })
  })

  test('a null source ref is not a table chunk', () => {
    expect(rowOfSourceRef(null)).toBeUndefined()
  })

  test('a non-table kind is not a table chunk', () => {
    expect(rowOfSourceRef('document:handbook.md:0')).toBeUndefined()
  })

  test('a table ref with no table name or no record id is not a table chunk', () => {
    expect(rowOfSourceRef('table::42:0')).toBeUndefined()
    expect(rowOfSourceRef('table:projects')).toBeUndefined()
  })

  test('an empty record id still names a row', () => {
    expect(rowOfSourceRef('table:projects:')).toEqual({ table: 'projects', recordId: '' })
  })
})

describe('chunkNamesFields', () => {
  test('a chunk with recorded fields can be judged', () => {
    expect(chunkNamesFields(['title'])).toBe(true)
  })

  test('a chunk with no or empty recorded fields cannot', () => {
    expect(chunkNamesFields(undefined)).toBe(false)
    expect(chunkNamesFields([])).toBe(false)
  })
})

const readable = (field: string): boolean => field === 'title' || field === 'body'

describe('chunkHoldsOnlyReadable', () => {
  test('served when every recorded field is readable', () => {
    expect(chunkHoldsOnlyReadable(['title', 'body'], readable)).toBe(true)
  })

  test('dropped when any recorded field is unreadable', () => {
    expect(chunkHoldsOnlyReadable(['title', 'salary'], readable)).toBe(false)
  })

  test('dropped when the chunk records no field, even if everything is readable', () => {
    expect(chunkHoldsOnlyReadable(undefined, () => true)).toBe(false)
    expect(chunkHoldsOnlyReadable([], () => true)).toBe(false)
  })
})
