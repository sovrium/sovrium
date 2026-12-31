/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DataLimitActionSchema } from './limit'

describe('DataLimitActionSchema', () => {
  test('should accept input/count props', () => {
    const input = {
      name: 'limitItems',
      type: 'data',
      operator: 'limit',
      props: { input: '{{trigger.data.items}}', count: 2 },
    }
    const result = Schema.decodeUnknownSync(DataLimitActionSchema)(input)
    expect(result.props.count).toBe(2)
  })

  test('should reject non-positive count', () => {
    const input = {
      name: 'bad',
      type: 'data',
      operator: 'limit',
      props: { input: '{{trigger.data.items}}', count: 0 },
    }
    expect(() => Schema.decodeUnknownSync(DataLimitActionSchema)(input)).toThrow()
  })

  test('should reject non-integer count', () => {
    const input = {
      name: 'bad',
      type: 'data',
      operator: 'limit',
      props: { input: '{{trigger.data.items}}', count: 1.5 },
    }
    expect(() => Schema.decodeUnknownSync(DataLimitActionSchema)(input)).toThrow()
  })
})
