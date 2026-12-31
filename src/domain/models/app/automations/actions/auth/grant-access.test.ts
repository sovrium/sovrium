/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AuthGrantAccessActionSchema } from './grant-access'

const literalProps = { userId: 'user-123', table: 'projects', recordId: 'p-1', role: 'client' }

describe('AuthGrantAccessActionSchema', () => {
  test('should accept literal props', () => {
    const input = { name: 'access', type: 'auth', operator: 'grantAccess', props: literalProps }
    const result = Schema.decodeUnknownSync(AuthGrantAccessActionSchema)(input)
    expect(result.operator).toBe('grantAccess')
    expect(result.props).toEqual(literalProps)
  })

  test('should accept templated props', () => {
    const props = {
      userId: '{{trigger.data.userId}}',
      table: 'projects',
      recordId: '{{trigger.data.record.id}}',
      role: 'client',
    }
    const input = { name: 'access', type: 'auth', operator: 'grantAccess', props }
    expect(Schema.decodeUnknownSync(AuthGrantAccessActionSchema)(input).props).toEqual(props)
  })

  test('should reject a missing role', () => {
    const { role: _omitted, ...props } = literalProps
    const input = { name: 'bad', type: 'auth', operator: 'grantAccess', props }
    expect(() => Schema.decodeUnknownSync(AuthGrantAccessActionSchema)(input)).toThrow()
  })
})
