/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DataLookupActionSchema } from './lookup'

describe('DataLookupActionSchema', () => {
  test('should accept input/key/value props', () => {
    const input = {
      name: 'findUser',
      type: 'data',
      operator: 'lookup',
      props: {
        input: '{{trigger.data.users}}',
        key: 'email',
        value: '{{trigger.data.targetEmail}}',
      },
    }
    const result = Schema.decodeUnknownSync(DataLookupActionSchema)(input)
    expect(result.props.key).toBe('email')
  })

  test('should reject missing value', () => {
    const input = {
      name: 'bad',
      type: 'data',
      operator: 'lookup',
      props: { input: '{{trigger.data.users}}', key: 'email' },
    }
    expect(() => Schema.decodeUnknownSync(DataLookupActionSchema)(input)).toThrow()
  })
})
