/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AuthActionSchema } from './auth-action'
import { AuthRegisterOAuthClientActionSchema } from './register-oauth-client'

const decode = Schema.decodeUnknownSync(AuthRegisterOAuthClientActionSchema)

describe('AuthRegisterOAuthClientActionSchema', () => {
  test('accepts a name and a templated return address', () => {
    const result = decode({
      name: 'register',
      type: 'auth',
      operator: 'registerOAuthClient',
      props: {
        name: '{{trigger.data.record.slug}}',
        redirectUri:
          'https://{{trigger.data.record.slug}}.cloud.example.com/api/auth/callback/sovrium-cloud',
      },
    })
    expect(result.operator).toBe('registerOAuthClient')
    expect(result.props.redirectUri).toContain('/api/auth/callback/sovrium-cloud')
  })

  test('refuses a step without a return address', () => {
    expect(() =>
      decode({
        name: 'register',
        type: 'auth',
        operator: 'registerOAuthClient',
        props: { name: 'crm' },
      })
    ).toThrow()
  })

  test('is one of the auth operators', () => {
    const result = Schema.decodeSync(AuthActionSchema)({
      name: 'register',
      type: 'auth',
      operator: 'registerOAuthClient',
      props: {
        name: 'crm',
        redirectUri: 'https://crm.example.com/api/auth/callback/sovrium-cloud',
      },
    })
    expect(result.operator).toBe('registerOAuthClient')
  })
})
