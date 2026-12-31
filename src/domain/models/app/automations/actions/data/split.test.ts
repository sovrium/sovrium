/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DataSplitActionSchema } from './split'

describe('DataSplitActionSchema', () => {
  test('should accept input/size props', () => {
    const input = {
      name: 'chunkItems',
      type: 'data',
      operator: 'split',
      props: { input: '{{trigger.data.items}}', size: 2 },
    }
    const result = Schema.decodeUnknownSync(DataSplitActionSchema)(input)
    expect(result.props.size).toBe(2)
  })

  test('should reject non-positive size', () => {
    const input = {
      name: 'bad',
      type: 'data',
      operator: 'split',
      props: { input: '{{trigger.data.items}}', size: 0 },
    }
    expect(() => Schema.decodeUnknownSync(DataSplitActionSchema)(input)).toThrow()
  })
})
