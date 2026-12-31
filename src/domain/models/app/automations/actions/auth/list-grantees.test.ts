/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AuthListGranteesActionSchema } from './list-grantees'

const literalProps = { table: 'projects', recordId: 'p-1' }

describe('AuthListGranteesActionSchema', () => {
  test('should accept literal props', () => {
    const input = { name: 'access', type: 'auth', operator: 'listGrantees', props: literalProps }
    const result = Schema.decodeUnknownSync(AuthListGranteesActionSchema)(input)
    expect(result.operator).toBe('listGrantees')
    expect(result.props).toEqual(literalProps)
  })

  test('should accept templated props', () => {
    const props = {
      table: 'projects',
      recordId: '{{trigger.data.record.id}}',
      role: 'client',
    }
    const input = { name: 'access', type: 'auth', operator: 'listGrantees', props }
    expect(Schema.decodeUnknownSync(AuthListGranteesActionSchema)(input).props).toEqual(props)
  })

  test('should reject a missing table', () => {
    const { table: _omitted, ...props } = literalProps
    const input = { name: 'bad', type: 'auth', operator: 'listGrantees', props }
    expect(() => Schema.decodeUnknownSync(AuthListGranteesActionSchema)(input)).toThrow()
  })
})
