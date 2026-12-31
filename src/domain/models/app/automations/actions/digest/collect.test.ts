/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DigestCollectActionSchema } from './collect'

describe('DigestCollectActionSchema', () => {
  test('should accept minimal input (digestKey + item)', () => {
    const input = {
      name: 'collect',
      type: 'digest',
      operator: 'collect',
      props: { digestKey: 'daily-summary', item: '{{trigger.data.message}}' },
    }
    const result = Schema.decodeUnknownSync(DigestCollectActionSchema)(input)
    expect(result.props.digestKey).toBe('daily-summary')
    expect(result.props.item).toBe('{{trigger.data.message}}')
  })

  test('should accept with deduplicateBy', () => {
    const input = {
      name: 'collect',
      type: 'digest',
      operator: 'collect',
      props: {
        digestKey: 'notifications',
        item: '{{trigger.data.text}}',
        deduplicateBy: '{{trigger.data.id}}',
      },
    }
    const result = Schema.decodeUnknownSync(DigestCollectActionSchema)(input)
    expect(result.props.deduplicateBy).toBe('{{trigger.data.id}}')
  })

  test('should reject missing digestKey', () => {
    const input = {
      name: 'collect',
      type: 'digest',
      operator: 'collect',
      props: { item: 'some-item' },
    }
    expect(() => Schema.decodeUnknownSync(DigestCollectActionSchema)(input)).toThrow()
  })
})
