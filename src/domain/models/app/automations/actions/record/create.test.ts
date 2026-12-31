/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { RecordCreateActionSchema } from './create'

describe('RecordCreateActionSchema', () => {
  test('should accept valid record create action', () => {
    const input = {
      name: 'createOrder',
      type: 'record',
      operator: 'create',
      props: {
        table: 'orders',
        data: { status: 'pending', total: 99.99 },
      },
    }
    const result = Schema.decodeUnknownSync(RecordCreateActionSchema)(input)
    expect(result.type).toBe('record')
    expect(result.operator).toBe('create')
    expect(result.props.table).toBe('orders')
  })

  test('should accept with template variables in data', () => {
    const input = {
      name: 'createRecord',
      type: 'record',
      operator: 'create',
      props: {
        table: 'logs',
        data: { userId: '{{trigger.data.userId}}', action: 'login' },
      },
    }
    const result = Schema.decodeUnknownSync(RecordCreateActionSchema)(input)
    expect(result.props.data).toEqual({ userId: '{{trigger.data.userId}}', action: 'login' })
  })

  test('should reject empty table name', () => {
    const input = {
      name: 'bad',
      type: 'record',
      operator: 'create',
      props: { table: '', data: { x: 1 } },
    }
    expect(() => Schema.decodeUnknownSync(RecordCreateActionSchema)(input)).toThrow()
  })

  test('should reject missing data', () => {
    const input = {
      name: 'bad',
      type: 'record',
      operator: 'create',
      props: { table: 'orders' },
    }
    expect(() => Schema.decodeUnknownSync(RecordCreateActionSchema)(input)).toThrow()
  })
})
