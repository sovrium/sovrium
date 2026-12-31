/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { OAuthEnvSchema, isAnonymousClientRegistrationEnabled } from './oauth'

describe('OAuthEnvSchema', () => {
  test('should accept empty object (all optional)', () => {
    const result = Schema.decodeSync(OAuthEnvSchema)({})
    expect(result).toBeDefined()
  })

  test('should accept provider credentials', () => {
    const result = Schema.decodeSync(OAuthEnvSchema)({
      google: { clientId: 'google-id', clientSecret: 'google-secret' },
      github: { clientId: 'github-id' },
    })
    expect(result.google?.clientId).toBe('google-id')
    expect(result.github?.clientId).toBe('github-id')
  })
})

describe('isAnonymousClientRegistrationEnabled', () => {
  test('is false when the operator set nothing (DEC-092 default)', () => {
    // The whole point of the default: an instance nobody configured must not
    // accept unauthenticated RFC 7591 registration.
    expect(isAnonymousClientRegistrationEnabled({})).toBe(false)
  })

  test.each([
    ['true', true],
    ['TRUE', true],
    ['1', true],
    ['false', false],
    ['FALSE', false],
    ['0', false],
  ])('reads %s as %s', (value, expected) => {
    expect(
      isAnonymousClientRegistrationEnabled({ SOVRIUM_OAUTH_ANONYMOUS_CLIENT_REGISTRATION: value })
    ).toBe(expected)
  })

  test.each([['yes'], ['on'], ['enabled'], ['True '], [''], ['maybe']])(
    'refuses to read %p as an opt-in',
    (value) => {
      // The load-bearing case. A permissive coercion — anything non-empty is
      // truthy — would silently open the endpoint on a typo, which is the exact
      // failure this default exists to prevent. An unparseable value resolves to
      // the SAFE direction, not to the operator's apparent intent.
      expect(
        isAnonymousClientRegistrationEnabled({ SOVRIUM_OAUTH_ANONYMOUS_CLIENT_REGISTRATION: value })
      ).toBe(false)
    }
  )
})
