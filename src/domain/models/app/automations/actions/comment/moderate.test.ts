/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { COMMENT_MODERATION_STATUSES, CommentModerateActionSchema } from './moderate'

const decode = Schema.decodeUnknownSync(CommentModerateActionSchema)
const base = { name: 'approveReview', type: 'comment', operator: 'moderate' } as const
const thread = { table: 'reviews', recordId: '{{trigger.record.id}}', commentId: 'c-12' }

describe('CommentModerateActionSchema', () => {
  test('should accept each of the three moderation statuses', () => {
    for (const status of COMMENT_MODERATION_STATUSES) {
      expect(decode({ ...base, props: { ...thread, status } }).props.status).toBe(status)
    }
  })

  test('should reject a status outside the three, and a missing one', () => {
    expect(() => decode({ ...base, props: { ...thread, status: 'hidden' } })).toThrow()
    expect(() => decode({ ...base, props: thread })).toThrow()
  })

  test('should refuse new text: the text is the update operator', () => {
    expect(() =>
      decode(
        { ...base, props: { ...thread, status: 'approved', content: 'Edited by moderation.' } },
        { onExcessProperty: 'error' }
      )
    ).toThrow()
  })
})
