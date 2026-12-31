/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { ADMIN_TIER_ROLE_NAMES } from '../roles'
import {
  ADMIN_PLANE_ROLE_NAMES,
  validateEnterpriseAuth,
  validateSsoProvider,
} from './sso-validation'

describe('validateSsoProvider', () => {
  test('passes a coherent oidc provider', () => {
    expect(validateSsoProvider({ id: 'okta', type: 'oidc', oidc: {} })).toBeUndefined()
  })

  test('passes a saml provider described by metadata', () => {
    expect(
      validateSsoProvider({ id: 'acme', type: 'saml', saml: { metadata: '<EntityDescriptor/>' } })
    ).toBeUndefined()
  })

  test('names every missing piece of the saml triple', () => {
    expect(validateSsoProvider({ id: 'acme', type: 'saml', saml: {} })).toContain(
      'missing: entityId, entryPoint, cert'
    )
  })

  test('refuses a saml provider carrying an oidc block', () => {
    expect(
      validateSsoProvider({ id: 'acme', type: 'saml', oidc: {}, saml: { metadata: 'x' } })
    ).toContain('must not carry an oidc block')
  })
})

describe('validateEnterpriseAuth', () => {
  test('refuses the provider id the platform sign-in reserves', () => {
    expect(validateEnterpriseAuth({ sso: [{ id: 'sovrium-cloud' }] })).toMatch(
      /'sovrium-cloud' is reserved/
    )
    expect(validateEnterpriseAuth({ sso: [{ id: 'sovrium-cloud-staff' }] })).toBeUndefined()
  })

  test('passes an auth block with no enterprise options', () => {
    expect(validateEnterpriseAuth({})).toBeUndefined()
  })

  test('refuses a domain listed twice by the same provider', () => {
    expect(
      validateEnterpriseAuth({ sso: [{ id: 'okta', domains: ['acme.example', 'acme.example'] }] })
    ).toBe("SSO provider 'okta' lists domain 'acme.example' twice")
  })

  test('refuses scim.providers naming an undeclared provider', () => {
    expect(
      validateEnterpriseAuth({ sso: [{ id: 'okta' }], scim: { providers: ['entra-id'] } })
    ).toBe("auth.scim.providers names 'entra-id', which is not an auth.sso provider id")
  })

  test('passes scim.providers naming declared providers', () => {
    expect(
      validateEnterpriseAuth({ sso: [{ id: 'okta' }], scim: { providers: ['okta'] } })
    ).toBeUndefined()
  })

  test('refuses an undeclared role as the fallback', () => {
    expect(
      validateEnterpriseAuth({
        sso: [{ id: 'okta', roleMapping: { map: {}, default: 'editor' } }],
      })
    ).toContain("roleMapping.default 'editor' is not a built-in role")
  })
})

describe('ADMIN_PLANE_ROLE_NAMES', () => {
  test('holds admin and every admin-tier role', () => {
    expect([...ADMIN_PLANE_ROLE_NAMES].sort()).toEqual(['admin', ...ADMIN_TIER_ROLE_NAMES].sort())
  })
})
