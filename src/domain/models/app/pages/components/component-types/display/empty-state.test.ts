/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { EmptyStateTypeLiteral, emptyStateFields } from './empty-state'

describe('EmptyStateTypeLiteral', () => {
  const decode = Schema.decodeUnknownSync(EmptyStateTypeLiteral)

  test('should accept "empty"', () => {
    expect(decode('empty')).toBe('empty')
  })

  test('should reject other values', () => {
    expect(() => decode('placeholder')).toThrow()
  })
})

describe('emptyStateFields', () => {
  test('decodes emptyIcon, emptyTitle, emptyDescription and refuses an invalid emptyTitle', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(emptyStateFields))
    expect(
      decode({
        emptyIcon: 'inbox',
        emptyTitle: 'No orders yet',
        emptyDescription: 'Orders appear here.',
      })
    ).toEqual({
      emptyIcon: 'inbox',
      emptyTitle: 'No orders yet',
      emptyDescription: 'Orders appear here.',
    })
    expect(() => decode({ emptyTitle: 4 })).toThrow('at ["emptyTitle"]')
  })

  test('should include emptyIcon field', () => {
    expect(emptyStateFields.emptyIcon).toBeDefined()
  })

  test('should include emptyTitle field', () => {
    expect(emptyStateFields.emptyTitle).toBeDefined()
  })

  test('should include emptyDescription field', () => {
    expect(emptyStateFields.emptyDescription).toBeDefined()
  })
})
