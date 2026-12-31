/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { CommentDeleteActionSchema } from './delete'

const decode = Schema.decodeUnknownSync(CommentDeleteActionSchema)

describe('CommentDeleteActionSchema', () => {
  test('should accept a comment addressed by its thread and its id', () => {
    const action = decode({
      name: 'retract',
      type: 'comment',
      operator: 'delete',
      props: {
        table: 'requests',
        recordId: '{{trigger.record.id}}',
        commentId: '{{findMirrored.comments.0.id}}',
        runAs: 'triggering-user',
      },
    })
    expect(action.props.commentId).toBe('{{findMirrored.comments.0.id}}')
    expect(action.props.runAs).toBe('triggering-user')
  })

  test('should reject a deletion that names no comment or no record', () => {
    const base = { name: 'retract', type: 'comment', operator: 'delete' }
    expect(() => decode({ ...base, props: { table: 'requests', recordId: '7' } })).toThrow()
    expect(() => decode({ ...base, props: { table: 'requests', commentId: 'c-1' } })).toThrow()
  })
})
