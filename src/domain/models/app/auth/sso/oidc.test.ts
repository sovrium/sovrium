/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SsoOidcConfigSchema } from './oidc'

const decode = Schema.decodeUnknownSync(SsoOidcConfigSchema)
const okta = {
  issuer: 'https://acme.okta.com',
  clientId: '0oa1b2c3d4',
  clientSecret: '$env.OKTA_CLIENT_SECRET',
}

describe('SsoOidcConfigSchema', () => {
  test('accepts issuer, client id and an $env secret, with optional scopes, pkce and claim mapping', () => {
    const decoded = decode({
      ...okta,
      scopes: ['openid', 'email', 'groups'],
      pkce: false,
      claimMapping: { email: 'preferred_username', name: 'display_name' },
    })
    expect(decoded.claimMapping?.email).toBe('preferred_username')
  })

  test('refuses an issuer that is not an http(s) URL', () => {
    expect(() => decode({ ...okta, issuer: 'acme.okta.com' })).toThrow()
  })

  test('refuses an empty client id and a literal secret', () => {
    expect(() => decode({ ...okta, clientId: '' })).toThrow()
    expect(() => decode({ ...okta, clientSecret: 'plain' })).toThrow()
  })
})
