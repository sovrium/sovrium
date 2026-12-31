/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  CommentActionCommentIdSchema,
  CommentActionRecordIdSchema,
  CommentActionTableSchema,
  commentRunAsSchema,
} from './props'

describe('comment action props', () => {
  test('should take templated record and comment ids, and refuse empty ones', () => {
    expect(Schema.decodeSync(CommentActionRecordIdSchema)('{{trigger.record.id}}')).toBe(
      '{{trigger.record.id}}'
    )
    expect(Schema.decodeSync(CommentActionCommentIdSchema)('{{post.result.id}}')).toBe(
      '{{post.result.id}}'
    )
    expect(() => Schema.decodeSync(CommentActionRecordIdSchema)('')).toThrow()
    expect(() => Schema.decodeSync(CommentActionCommentIdSchema)('')).toThrow()
    expect(() => Schema.decodeSync(CommentActionTableSchema)('')).toThrow()
  })

  test('should build a runAs accepting exactly system and triggering-user', () => {
    const runAs = commentRunAsSchema('Whose comment it is.')
    expect(Schema.decodeSync(runAs)('system')).toBe('system')
    expect(Schema.decodeSync(runAs)('triggering-user')).toBe('triggering-user')
    expect(() => Schema.decodeUnknownSync(runAs)('owner')).toThrow()
  })
})
