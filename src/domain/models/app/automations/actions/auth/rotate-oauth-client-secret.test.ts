/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AuthRotateOAuthClientSecretActionSchema } from './rotate-oauth-client-secret'

const decode = Schema.decodeUnknownSync(AuthRotateOAuthClientSecretActionSchema)

describe('AuthRotateOAuthClientSecretActionSchema', () => {
  test('accepts a templated client id', () => {
    const result = decode({
      name: 'rotate',
      type: 'auth',
      operator: 'rotateOAuthClientSecret',
      props: { clientId: '{{trigger.data.record.sso_client_id}}' },
    })
    expect(result.props.clientId).toBe('{{trigger.data.record.sso_client_id}}')
  })

  test('refuses a step without a client id', () => {
    expect(() =>
      decode({ name: 'rotate', type: 'auth', operator: 'rotateOAuthClientSecret', props: {} })
    ).toThrow()
  })
})
