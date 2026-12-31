/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { TreeTypeLiteral, treeFields } from './fields'

const decode = Schema.decodeUnknownSync(Schema.Struct(treeFields))

describe('tree', () => {
  test('TreeTypeLiteral decodes "tree"', () => {
    expect(Schema.decodeSync(TreeTypeLiteral)('tree')).toBe('tree')
  })

  test('decodes a self-nested table with icons, counts, sorting and a publisher', () => {
    const decoded = decode({
      dataSource: { table: 'folders' },
      parentField: 'parent',
      labelField: 'name',
      iconField: 'icon',
      countField: 'document_count',
      sortBy: { field: 'name', direction: 'asc' },
      expanded: 2,
      search: true,
      onSelect: { type: 'navigate', path: '/folders/$record.id' },
      publishes: { bindTo: 'folder-filter', param: 'folder' },
    })
    expect(decoded.parentField).toBe('parent')
    expect(decoded.sortBy).toEqual({ field: 'name', direction: 'asc' })
    expect(decoded.expanded).toBe(2)
  })

  test('accepts zero expanded levels and refuses a negative or fractional one', () => {
    const base = { parentField: 'parent', labelField: 'name' }
    expect(decode({ ...base, expanded: 0 }).expanded).toBe(0)
    expect(() => decode({ ...base, expanded: -1 })).toThrow('at ["expanded"]')
    expect(() => decode({ ...base, expanded: 1.5 })).toThrow('at ["expanded"]')
  })

  test('requires the parent field and the label field', () => {
    expect(() => decode({ labelField: 'name' })).toThrow('parentField')
    expect(() => decode({ parentField: 'parent' })).toThrow('labelField')
  })
})
