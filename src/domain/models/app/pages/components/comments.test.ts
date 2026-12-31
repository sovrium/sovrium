/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { CommentsComponentSchema } from './comments'

describe('CommentsComponentSchema', () => {
  const decode = Schema.decodeUnknownSync(CommentsComponentSchema)

  test('should accept empty object (all optional)', () => {
    expect(decode({})).toEqual({})
  })

  test('should accept full config', () => {
    const result = decode({
      placeholder: 'Add a comment...',
      limit: 10,
      sort: 'newest',
      paginationStyle: 'loadMore',
      showCount: true,
      emptyMessage: 'No comments yet',
    })
    expect(result.placeholder).toBe('Add a comment...')
    expect(result.limit).toBe(10)
    expect(result.sort).toBe('newest')
  })

  test('should reject invalid sort value', () => {
    expect(() => decode({ sort: 'random' })).toThrow()
  })

  test('should reject non-positive limit', () => {
    expect(() => decode({ limit: 0 })).toThrow()
  })

  test('should reject non-integer limit', () => {
    expect(() => decode({ limit: 5.5 })).toThrow()
  })
})
