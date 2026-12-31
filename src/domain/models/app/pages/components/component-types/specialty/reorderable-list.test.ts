/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ReorderableListTypeLiteral, reorderableListFields } from './reorderable-list'

describe('ReorderableListTypeLiteral', () => {
  test('decodes the literal value "reorderable-list"', () => {
    const result = Schema.decodeSync(ReorderableListTypeLiteral)('reorderable-list')
    expect(result).toBe('reorderable-list')
  })

  test('rejects invalid values', () => {
    expect(() => Schema.decodeUnknownSync(ReorderableListTypeLiteral)('other')).toThrow()
  })
})

describe('reorderableListFields', () => {
  test('decodes reorderable and refuses an invalid reorderable', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(reorderableListFields))
    expect(decode({ reorderable: true })).toEqual({ reorderable: true })
    expect(() => decode({ reorderable: 'yes' })).toThrow('at ["reorderable"]')
  })
})
