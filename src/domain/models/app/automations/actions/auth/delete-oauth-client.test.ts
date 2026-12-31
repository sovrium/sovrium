/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AuthDeleteOAuthClientActionSchema } from './delete-oauth-client'

const decode = Schema.decodeUnknownSync(AuthDeleteOAuthClientActionSchema)

describe('AuthDeleteOAuthClientActionSchema', () => {
  test('accepts a client id', () => {
    const result = decode({
      name: 'forget',
      type: 'auth',
      operator: 'deleteOAuthClient',
      props: { clientId: 'app-atelier-crm-3k9q' },
    })
    expect(result.operator).toBe('deleteOAuthClient')
  })

  test('refuses another operator name', () => {
    expect(() =>
      decode({
        name: 'forget',
        type: 'auth',
        operator: 'removeOAuthClient',
        props: { clientId: 'x' },
      })
    ).toThrow()
  })
})
