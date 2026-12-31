/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { CommentListActionSchema } from './list'

const decode = Schema.decodeUnknownSync(CommentListActionSchema)

describe('CommentListActionSchema', () => {
  test('should accept a thread to read, with a page size and a reader', () => {
    const action = decode({
      name: 'thread',
      type: 'comment',
      operator: 'list',
      props: { table: 'requests', recordId: '{{trigger.record.id}}', limit: 50, runAs: 'system' },
    })
    expect(action.props.limit).toBe(50)
    expect(action.props.runAs).toBe('system')
  })

  test('should reject a page size outside 1-1000 or not whole', () => {
    const props = { table: 'requests', recordId: '7' }
    const base = { name: 'thread', type: 'comment', operator: 'list' }
    expect(() => decode({ ...base, props: { ...props, limit: 0 } })).toThrow()
    expect(() => decode({ ...base, props: { ...props, limit: 1001 } })).toThrow()
    expect(() => decode({ ...base, props: { ...props, limit: 2.5 } })).toThrow()
  })
})
