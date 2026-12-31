/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DataDeduplicateActionSchema } from './deduplicate'

describe('DataDeduplicateActionSchema', () => {
  test('should accept input/key props', () => {
    const input = {
      name: 'dedupByEmail',
      type: 'data',
      operator: 'deduplicate',
      props: { input: '{{trigger.data.contacts}}', key: 'email' },
    }
    const result = Schema.decodeUnknownSync(DataDeduplicateActionSchema)(input)
    expect(result.props.key).toBe('email')
  })

  test('should reject missing key', () => {
    const input = {
      name: 'bad',
      type: 'data',
      operator: 'deduplicate',
      props: { input: '{{trigger.data.contacts}}' },
    }
    expect(() => Schema.decodeUnknownSync(DataDeduplicateActionSchema)(input)).toThrow()
  })
})
