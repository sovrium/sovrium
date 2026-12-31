/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { StateDeleteActionSchema } from './delete'

describe('StateDeleteActionSchema', () => {
  test('should accept minimal input (key only)', () => {
    const input = {
      name: 'delKey',
      type: 'state',
      operator: 'delete',
      props: { key: 'expired-session' },
    }
    const result = Schema.decodeUnknownSync(StateDeleteActionSchema)(input)
    expect(result.props.key).toBe('expired-session')
  })

  test('should accept with namespace', () => {
    const input = {
      name: 'delKey',
      type: 'state',
      operator: 'delete',
      props: { key: '{{trigger.data.key}}', namespace: 'cache' },
    }
    const result = Schema.decodeUnknownSync(StateDeleteActionSchema)(input)
    expect(result.props.namespace).toBe('cache')
  })
})
