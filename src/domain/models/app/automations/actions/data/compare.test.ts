/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DataCompareActionSchema } from './compare'

describe('DataCompareActionSchema', () => {
  test('should accept left/right/key props', () => {
    const input = {
      name: 'diffInventory',
      type: 'data',
      operator: 'compare',
      props: {
        left: '{{trigger.data.previous}}',
        right: '{{trigger.data.current}}',
        key: 'sku',
      },
    }
    const result = Schema.decodeUnknownSync(DataCompareActionSchema)(input)
    expect(result.props.key).toBe('sku')
  })

  test('should reject missing key', () => {
    const input = {
      name: 'bad',
      type: 'data',
      operator: 'compare',
      props: { left: '{{a}}', right: '{{b}}' },
    }
    expect(() => Schema.decodeUnknownSync(DataCompareActionSchema)(input)).toThrow()
  })
})
