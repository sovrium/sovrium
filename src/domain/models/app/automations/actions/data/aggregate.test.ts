/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DataAggregateActionSchema } from './aggregate'

describe('DataAggregateActionSchema', () => {
  test('should accept count function without field', () => {
    const input = {
      name: 'countItems',
      type: 'data',
      operator: 'aggregate',
      props: { input: '{{trigger.data.items}}', function: 'count' },
    }
    const result = Schema.decodeUnknownSync(DataAggregateActionSchema)(input)
    expect(result.props.function).toBe('count')
    expect(result.props.field).toBeUndefined()
  })

  test('should accept sum with field and groupBy', () => {
    const input = {
      name: 'sumRevenue',
      type: 'data',
      operator: 'aggregate',
      props: {
        input: '{{trigger.data.orders}}',
        function: 'sum',
        field: 'amount',
        groupBy: 'category',
      },
    }
    const result = Schema.decodeUnknownSync(DataAggregateActionSchema)(input)
    expect(result.props.function).toBe('sum')
    expect(result.props.field).toBe('amount')
    expect(result.props.groupBy).toBe('category')
  })

  test('should reject sum without field', () => {
    const input = {
      name: 'bad',
      type: 'data',
      operator: 'aggregate',
      props: { input: '{{trigger.data.items}}', function: 'sum' },
    }
    expect(() => Schema.decodeUnknownSync(DataAggregateActionSchema)(input)).toThrow()
  })

  test('should reject invalid function literal', () => {
    const input = {
      name: 'bad',
      type: 'data',
      operator: 'aggregate',
      props: { input: '{{trigger.data.items}}', function: 'multiply', field: 'x' },
    }
    expect(() => Schema.decodeUnknownSync(DataAggregateActionSchema)(input)).toThrow()
  })
})
