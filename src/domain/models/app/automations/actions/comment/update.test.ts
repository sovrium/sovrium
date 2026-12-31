/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { CommentUpdateActionSchema } from './update'

const decode = Schema.decodeUnknownSync(CommentUpdateActionSchema)
const base = { name: 'correctStatus', type: 'comment', operator: 'update' } as const

describe('CommentUpdateActionSchema', () => {
  test('should accept a comment addressed by its thread and its id, with its new text', () => {
    const action = decode({
      ...base,
      props: {
        table: 'requests',
        recordId: '{{trigger.record.id}}',
        commentId: '{{postStatus.result.id}}',
        content: 'Build passed on the second attempt.',
        runAs: 'triggering-user',
      },
    })
    expect(action.props.content).toBe('Build passed on the second attempt.')
    expect(action.props.runAs).toBe('triggering-user')
  })

  test('should reject an edit that names no comment, or carries no text', () => {
    const props = { table: 'requests', recordId: '7', commentId: 'c-1', content: 'Fixed.' }
    const { commentId: _commentId, ...withoutComment } = props
    const { content: _content, ...withoutContent } = props
    expect(() => decode({ ...base, props: withoutComment })).toThrow()
    expect(() => decode({ ...base, props: withoutContent })).toThrow()
    expect(() => decode({ ...base, props: { ...props, content: '' } })).toThrow()
  })

  test('should refuse a moderation status: the status is the moderate operator', () => {
    // GIVEN: an author edit that also tries to approve the comment
    const props = { table: 'requests', recordId: '7', commentId: 'c-1', content: 'Fixed.' }

    // WHEN / THEN: the extra key is refused rather than silently dropped
    expect(() =>
      decode({ ...base, props: { ...props, status: 'approved' } }, { onExcessProperty: 'error' })
    ).toThrow()
  })
})
