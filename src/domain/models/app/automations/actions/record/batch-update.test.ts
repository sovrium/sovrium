/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { RecordBatchUpdateActionSchema } from './batch-update'

describe('RecordBatchUpdateActionSchema', () => {
  test('should accept valid batch update', () => {
    const input = {
      name: 'bulkUpdate',
      type: 'record',
      operator: 'batchUpdate',
      props: { table: 'users', items: '{{transform.updates}}' },
    }
    const result = Schema.decodeUnknownSync(RecordBatchUpdateActionSchema)(input)
    expect(result.props.table).toBe('users')
  })

  test('should accept with all optional fields', () => {
    const input = {
      name: 'bulkUp',
      type: 'record',
      operator: 'batchUpdate',
      props: {
        table: 'orders',
        items: '{{data}}',
        continueOnItemError: true,
      },
    }
    const result = Schema.decodeUnknownSync(RecordBatchUpdateActionSchema)(input)
    expect(result.props.continueOnItemError).toBe(true)
  })
})
