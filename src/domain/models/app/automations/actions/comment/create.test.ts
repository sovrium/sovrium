/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { CommentCreateActionSchema } from './create'

const decode = Schema.decodeUnknownSync(CommentCreateActionSchema)

describe('CommentCreateActionSchema', () => {
  test('should accept a templated comment on a templated record, as the system by default', () => {
    const action = decode({
      name: 'mirrorGithubComment',
      type: 'comment',
      operator: 'create',
      props: {
        table: 'requests',
        recordId: '{{findRequest.data.id}}',
        content: '{{trigger.data.body.comment.body}}',
      },
    })
    expect(action.props.table).toBe('requests')
    expect(action.props.recordId).toBe('{{findRequest.data.id}}')
    expect(action.props.runAs).toBeUndefined()
  })

  test('should accept a reply, mentions and the triggering user as author', () => {
    const action = decode({
      name: 'answer',
      type: 'comment',
      operator: 'create',
      props: {
        table: 'requests',
        recordId: '{{trigger.record.id}}',
        content: 'Thanks @[{{trigger.comment.author.id}}], we are on it.',
        parentCommentId: '{{trigger.comment.id}}',
        mentions: ['{{trigger.record.owner_id}}'],
        runAs: 'triggering-user',
      },
    })
    expect(action.props.parentCommentId).toBe('{{trigger.comment.id}}')
    expect(action.props.mentions).toEqual(['{{trigger.record.owner_id}}'])
    expect(action.props.runAs).toBe('triggering-user')
  })

  test('should reject empty content, a missing record and an unknown runAs', () => {
    const base = { name: 'note', type: 'comment', operator: 'create' }
    expect(() =>
      decode({ ...base, props: { table: 'requests', recordId: '1', content: '' } })
    ).toThrow()
    expect(() => decode({ ...base, props: { table: 'requests', content: 'Hello' } })).toThrow()
    expect(() =>
      decode({
        ...base,
        props: { table: 'requests', recordId: '1', content: 'Hello', runAs: 'record-owner' },
      })
    ).toThrow()
  })
})
