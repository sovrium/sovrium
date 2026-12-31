/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { RecordUpdateActionSchema } from './update'

describe('RecordUpdateActionSchema', () => {
  test('should accept valid record update action', () => {
    const input = {
      name: 'updateStatus',
      type: 'record',
      operator: 'update',
      props: {
        table: 'orders',
        data: { status: 'completed' },
        filter: {
          conditions: [{ field: 'id', operator: 'equals', value: '{{trigger.data.orderId}}' }],
        },
      },
    }
    const result = Schema.decodeUnknownSync(RecordUpdateActionSchema)(input)
    expect(result.type).toBe('record')
    expect(result.operator).toBe('update')
    expect(result.props.data).toEqual({ status: 'completed' })
  })

  test('should reject missing data', () => {
    const input = {
      name: 'bad',
      type: 'record',
      operator: 'update',
      props: {
        table: 'orders',
        filter: { conditions: [{ field: 'id', operator: 'equals', value: '1' }] },
      },
    }
    expect(() => Schema.decodeUnknownSync(RecordUpdateActionSchema)(input)).toThrow()
  })

  test('should accept an id in place of a filter', () => {
    const input = {
      name: 'markProcessed',
      type: 'record',
      operator: 'update',
      props: { table: 'orders', id: '{{trigger.data.orderId}}', data: { status: 'processed' } },
    }
    const result = Schema.decodeUnknownSync(RecordUpdateActionSchema)(input)
    expect(result.props.id).toBe('{{trigger.data.orderId}}')
    expect(result.props.filter).toBeUndefined()
  })

  test('should reject an id together with a filter', () => {
    const input = {
      name: 'bad',
      type: 'record',
      operator: 'update',
      props: {
        table: 'orders',
        id: '42',
        data: { status: 'done' },
        filter: { conditions: [{ field: 'status', operator: 'equals', value: 'draft' }] },
      },
    }
    expect(() => Schema.decodeUnknownSync(RecordUpdateActionSchema)(input)).toThrow(/not both/)
  })

  test('should reject missing filter and id', () => {
    const input = {
      name: 'bad',
      type: 'record',
      operator: 'update',
      props: {
        table: 'orders',
        data: { status: 'done' },
      },
    }
    expect(() => Schema.decodeUnknownSync(RecordUpdateActionSchema)(input)).toThrow(
      /needs an `id` or a `filter`/
    )
  })
})
