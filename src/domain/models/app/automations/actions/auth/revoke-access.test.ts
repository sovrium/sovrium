/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AuthRevokeAccessActionSchema } from './revoke-access'

const literalProps = { userId: 'user-123', table: 'projects', recordId: 'p-1' }

describe('AuthRevokeAccessActionSchema', () => {
  test('should accept literal props', () => {
    const input = { name: 'access', type: 'auth', operator: 'revokeAccess', props: literalProps }
    const result = Schema.decodeUnknownSync(AuthRevokeAccessActionSchema)(input)
    expect(result.operator).toBe('revokeAccess')
    expect(result.props).toEqual(literalProps)
  })

  test('should accept templated props', () => {
    const props = {
      userId: '{{trigger.data.userId}}',
      table: 'projects',
      recordId: '{{trigger.data.record.id}}',
    }
    const input = { name: 'access', type: 'auth', operator: 'revokeAccess', props }
    expect(Schema.decodeUnknownSync(AuthRevokeAccessActionSchema)(input).props).toEqual(props)
  })

  test('should accept an optional role, literal or templated', () => {
    for (const role of ['client', '{{trigger.data.role}}']) {
      const props = { ...literalProps, role }
      const input = { name: 'access', type: 'auth', operator: 'revokeAccess', props }
      expect(Schema.decodeUnknownSync(AuthRevokeAccessActionSchema)(input).props.role).toBe(role)
    }
  })

  test('should reject a role that is not a string', () => {
    const props = { ...literalProps, role: 42 }
    const input = { name: 'bad', type: 'auth', operator: 'revokeAccess', props }
    expect(() => Schema.decodeUnknownSync(AuthRevokeAccessActionSchema)(input)).toThrow()
  })

  test('should reject a missing recordId', () => {
    const { recordId: _omitted, ...props } = literalProps
    const input = { name: 'bad', type: 'auth', operator: 'revokeAccess', props }
    expect(() => Schema.decodeUnknownSync(AuthRevokeAccessActionSchema)(input)).toThrow()
  })
})
