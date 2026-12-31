/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { RecordBatchDeleteActionSchema } from './batch-delete'

describe('RecordBatchDeleteActionSchema', () => {
  test('should accept valid batch delete', () => {
    const input = {
      name: 'cleanupOld',
      type: 'record',
      operator: 'batchDelete',
      props: {
        table: 'logs',
        filter: {
          logic: 'and',
          conditions: [{ field: 'createdAt', operator: 'lessThan', value: '2024-01-01' }],
        },
      },
    }
    const result = Schema.decodeUnknownSync(RecordBatchDeleteActionSchema)(input)
    expect(result.props.table).toBe('logs')
  })

  test('should accept with limit', () => {
    const input = {
      name: 'safeDelete',
      type: 'record',
      operator: 'batchDelete',
      props: {
        table: 'temp',
        filter: {
          conditions: [{ field: 'status', operator: 'equals', value: 'expired' }],
        },
        limit: 500,
      },
    }
    const result = Schema.decodeUnknownSync(RecordBatchDeleteActionSchema)(input)
    expect(result.props.limit).toBe(500)
  })

  test('should reject limit over 10000', () => {
    const input = {
      name: 'bad',
      type: 'record',
      operator: 'batchDelete',
      props: {
        table: 't',
        filter: { conditions: [{ field: 'f', operator: 'equals', value: 'v' }] },
        limit: 50_000,
      },
    }
    expect(() => Schema.decodeUnknownSync(RecordBatchDeleteActionSchema)(input)).toThrow()
  })
})
