/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DataMergeActionSchema } from './merge'

const merge = (props: Record<string, unknown>) =>
  Schema.decodeResult(DataMergeActionSchema)({
    name: 'joinOrders',
    type: 'data',
    operator: 'merge',
    props: { left: '{{customers.result}}', right: '{{orders.result}}', ...props },
  })

describe('DataMergeActionSchema', () => {
  test('should accept left/right without joinKey (concat)', () => {
    const input = {
      name: 'mergeLists',
      type: 'data',
      operator: 'merge',
      props: { left: '{{trigger.data.listA}}', right: '{{trigger.data.listB}}' },
    }
    const result = Schema.decodeUnknownSync(DataMergeActionSchema)(input)
    expect(result.props.joinKey).toBeUndefined()
  })

  test('should accept joinKey for join mode', () => {
    const input = {
      name: 'joinData',
      type: 'data',
      operator: 'merge',
      props: {
        left: '{{trigger.data.users}}',
        right: '{{trigger.data.orders}}',
        joinKey: 'userId',
      },
    }
    const result = Schema.decodeUnknownSync(DataMergeActionSchema)(input)
    expect(result.props.joinKey).toBe('userId')
  })

  test('should reject missing right', () => {
    const input = {
      name: 'bad',
      type: 'data',
      operator: 'merge',
      props: { left: '{{trigger.data.listA}}' },
    }
    expect(() => Schema.decodeUnknownSync(DataMergeActionSchema)(input)).toThrow()
  })

  test('accepts a join on differently named keys keeping every record, all matches', () => {
    const result = merge({ joinKey: 'id', rightKey: 'customerId', keep: 'all', multiple: 'all' })
    expect(result._tag).toBe('Success')
  })

  test('accepts a pairing by position keeping only the pairs', () => {
    expect(merge({ by: 'position', keep: 'matches' })._tag).toBe('Success')
  })

  test.each([
    [{ by: 'position', joinKey: 'id' }, 'use one'],
    [{ by: 'key' }, '"by: key" needs "joinKey"'],
    [{ keep: 'matches' }, '"keep" needs'],
    [{ rightKey: 'customerId' }, '"rightKey" needs "joinKey"'],
    [{ multiple: 'all' }, '"multiple" needs "joinKey"'],
    [{ by: 'position', multiple: 'all' }, '"multiple" needs "joinKey"'],
  ])('refuses props that do not go together: %j', (props, message) => {
    const result = merge(props)
    expect(result._tag).toBe('Failure')
    expect(String(result._tag === 'Failure' ? result.failure : '')).toContain(message)
  })
})
