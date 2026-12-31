/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { RecordBatchCreateActionSchema } from './batch-create'

describe('RecordBatchCreateActionSchema', () => {
  test('should accept valid batch create', () => {
    const input = {
      name: 'importUsers',
      type: 'record',
      operator: 'batchCreate',
      props: { table: 'users', items: '{{parseCSV.result}}' },
    }
    const result = Schema.decodeUnknownSync(RecordBatchCreateActionSchema)(input)
    expect(result.props.table).toBe('users')
  })

  test('should accept with optional fields', () => {
    const input = {
      name: 'batchImport',
      type: 'record',
      operator: 'batchCreate',
      props: {
        table: 'orders',
        items: '{{transform.data}}',
        continueOnItemError: true,
      },
    }
    const result = Schema.decodeUnknownSync(RecordBatchCreateActionSchema)(input)
    expect(result.props.continueOnItemError).toBe(true)
  })

  test('should reject the removed batchSize option', () => {
    const input = {
      name: 'bad',
      type: 'record',
      operator: 'batchCreate',
      props: { table: 't', items: 'i', batchSize: 100 },
    }
    expect(() =>
      Schema.decodeUnknownSync(RecordBatchCreateActionSchema, { onExcessProperty: 'error' })(input)
    ).toThrow()
  })
})
