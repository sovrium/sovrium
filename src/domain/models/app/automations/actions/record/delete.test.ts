/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { RecordDeleteActionSchema } from './delete'

describe('RecordDeleteActionSchema', () => {
  test('should accept valid record delete action', () => {
    const input = {
      name: 'deleteOld',
      type: 'record',
      operator: 'delete',
      props: {
        table: 'sessions',
        filter: {
          conditions: [{ field: '{{trigger.data.expired}}', operator: 'equals', value: true }],
        },
      },
    }
    const result = Schema.decodeUnknownSync(RecordDeleteActionSchema)(input)
    expect(result.type).toBe('record')
    expect(result.operator).toBe('delete')
    expect(result.props.table).toBe('sessions')
  })

  test('should reject missing filter', () => {
    const input = {
      name: 'bad',
      type: 'record',
      operator: 'delete',
      props: { table: 'sessions' },
    }
    expect(() => Schema.decodeUnknownSync(RecordDeleteActionSchema)(input)).toThrow()
  })

  test('should reject empty table name', () => {
    const input = {
      name: 'bad',
      type: 'record',
      operator: 'delete',
      props: {
        table: '',
        filter: { conditions: [{ field: 'id', operator: 'equals', value: '1' }] },
      },
    }
    expect(() => Schema.decodeUnknownSync(RecordDeleteActionSchema)(input)).toThrow()
  })
})
