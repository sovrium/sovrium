/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { CommentTriggerFilterSchema, CommentTriggerSchema } from './comment'

describe('CommentTriggerSchema', () => {
  const decode = Schema.decodeUnknownSync(CommentTriggerSchema)

  test('should accept minimal comment trigger', () => {
    const result = decode({ type: 'comment', table: 'posts' })
    expect(result.type).toBe('comment')
    expect(result.table).toBe('posts')
  })

  test('should accept trigger with when filter', () => {
    for (const when of ['approved', 'created', 'any'] as const) {
      const result = decode({ type: 'comment', table: 'posts', when })
      expect(result.when).toBe(when)
    }
  })

  test('should reject empty table name', () => {
    expect(() => decode({ type: 'comment', table: '' })).toThrow()
  })

  test('should reject invalid when value', () => {
    expect(() => decode({ type: 'comment', table: 'posts', when: 'deleted' })).toThrow()
  })

  test('should reject wrong type literal', () => {
    expect(() => decode({ type: 'webhook', table: 'posts' })).toThrow()
  })

  test('should accept filter.topLevelOnly', () => {
    const result = decode({ type: 'comment', table: 'posts', filter: { topLevelOnly: true } })
    expect(result.filter?.topLevelOnly).toBe(true)
  })

  test('should accept filter.repliesOnly', () => {
    const result = decode({ type: 'comment', table: 'posts', filter: { repliesOnly: true } })
    expect(result.filter?.repliesOnly).toBe(true)
  })

  test('should accept filter.mentionsOnly', () => {
    const result = decode({ type: 'comment', table: 'posts', filter: { mentionsOnly: true } })
    expect(result.filter?.mentionsOnly).toBe(true)
  })

  test('should accept respectReadPermissions field', () => {
    const result = decode({ type: 'comment', table: 'posts', respectReadPermissions: false })
    expect(result.respectReadPermissions).toBe(false)
  })
})

describe('CommentTriggerFilterSchema', () => {
  const decode = Schema.decodeUnknownSync(CommentTriggerFilterSchema)

  test('should accept empty filter struct', () => {
    const result = decode({})
    expect(result.topLevelOnly).toBeUndefined()
  })

  test('should accept all three flags individually', () => {
    expect(decode({ topLevelOnly: true }).topLevelOnly).toBe(true)
    expect(decode({ repliesOnly: true }).repliesOnly).toBe(true)
    expect(decode({ mentionsOnly: true }).mentionsOnly).toBe(true)
  })

  test('should accept mentionsOnly + topLevelOnly combo', () => {
    const result = decode({ mentionsOnly: true, topLevelOnly: true })
    expect(result.mentionsOnly).toBe(true)
    expect(result.topLevelOnly).toBe(true)
  })

  test('should reject mutually exclusive topLevelOnly + repliesOnly', () => {
    expect(() => decode({ topLevelOnly: true, repliesOnly: true })).toThrow(
      'topLevelOnly and repliesOnly are mutually exclusive'
    )
  })
})
