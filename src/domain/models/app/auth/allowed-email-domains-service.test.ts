/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  accountStandsInAllowedDomains,
  emailDomainAllowed,
  restrictsEmailDomains,
  validateAllowedDomainsVerification,
  validateClaimsAreAllowed,
  validateSsoProvidersAreAllowed,
} from './allowed-email-domains-service'

const auth = { allowedEmailDomains: ['atelier-marceau.example', 'Marceau-Studio.example'] }

describe('emailDomainAllowed', () => {
  test('admits a listed domain in any case, and nothing else', () => {
    expect(emailDomainAllowed(auth, 'elise@ATELIER-MARCEAU.EXAMPLE')).toBe(true)
    expect(emailDomainAllowed(auth, 'bastien@marceau-studio.example')).toBe(true)
    expect(emailDomainAllowed(auth, 'yanis@freelance.example')).toBe(false)
    expect(emailDomainAllowed(auth, 'x@sub.atelier-marceau.example')).toBe(false)
    expect(emailDomainAllowed(auth, 'x@atelier-marceau.example.evil.example')).toBe(false)
    expect(emailDomainAllowed(auth, 'atelier-marceau.example@evil.example')).toBe(false)
    expect(emailDomainAllowed(auth, undefined)).toBe(false)
  })

  test('without a list every address is inside', () => {
    expect(restrictsEmailDomains({})).toBe(false)
    expect(emailDomainAllowed({}, 'anyone@anywhere.example')).toBe(true)
  })
})

describe('validateClaimsAreAllowed', () => {
  test('refuses a claim the list leaves out, naming it', () => {
    expect(validateClaimsAreAllowed({ ...auth, domains: [{ domain: 'other.example' }] })).toContain(
      'other.example'
    )
    expect(
      validateClaimsAreAllowed({ ...auth, domains: [{ domain: 'ATELIER-MARCEAU.EXAMPLE' }] })
    ).toBe(undefined)
  })
})

describe('an address counts in its ASCII form, and only once proved', () => {
  test('a domain that only lowercases into a listed one is outside the list', () => {
    const kraft = { allowedEmailDomains: ['kraft-reliure.example'] }
    expect(emailDomainAllowed(kraft, 'pierre@\u212araft-reliure.example')).toBe(false)
    expect(emailDomainAllowed(kraft, 'pierre@Kraft-reliure.example')).toBe(true)
  })

  test('requireEmailVerification: false beside the list is refused, naming both keys', () => {
    const refusal = validateAllowedDomainsVerification({
      ...auth,
      strategies: [{ type: 'emailAndPassword', requireEmailVerification: false }],
    })
    expect(refusal).toContain('requireEmailVerification')
    expect(refusal).toContain('allowedEmailDomains')
    expect(
      validateAllowedDomainsVerification({ ...auth, strategies: [{ type: 'emailAndPassword' }] })
    ).toBeUndefined()
  })
})

describe('validateSsoProvidersAreAllowed', () => {
  test('with the list, a provider declaring no domains is refused, naming it', () => {
    const refusal = validateSsoProvidersAreAllowed({ ...auth, sso: [{ id: 'studio-saml' }] })
    expect(refusal).toContain('studio-saml')
  })

  test('with the list, a provider naming a domain the list does not name is refused, naming both', () => {
    const refusal = validateSsoProvidersAreAllowed({
      ...auth,
      sso: [{ id: 'okta', domains: ['atelier-marceau.example', 'freelance.example'] }],
    })
    expect(refusal).toContain('okta')
    expect(refusal).toContain('freelance.example')
  })

  test('every provider on listed domains, or no list, is accepted', () => {
    expect(
      validateSsoProvidersAreAllowed({
        ...auth,
        sso: [{ id: 'okta', domains: ['marceau-studio.example'] }],
      })
    ).toBeUndefined()
    expect(validateSsoProvidersAreAllowed({ sso: [{ id: 'okta' }] })).toBeUndefined()
  })

  test('with the list, an OIDC provider mapping the address from another claim is refused, naming it and the key', () => {
    const refusal = validateSsoProvidersAreAllowed({
      ...auth,
      sso: [
        {
          id: 'okta',
          domains: ['marceau-studio.example'],
          oidc: { claimMapping: { email: 'preferred_username' } },
        },
      ],
    })
    expect(refusal).toContain('okta')
    expect(refusal).toContain('claimMapping.email')
    expect(refusal).toContain('preferred_username')
  })

  test('the standard email claim, or a remapped one without the list, is accepted', () => {
    const okta = { id: 'okta', domains: ['marceau-studio.example'] }
    expect(
      validateSsoProvidersAreAllowed({
        ...auth,
        sso: [{ ...okta, oidc: { claimMapping: { email: 'email' } } }],
      })
    ).toBeUndefined()
    expect(
      validateSsoProvidersAreAllowed({
        sso: [{ ...okta, oidc: { claimMapping: { email: 'preferred_username' } } }],
      })
    ).toBeUndefined()
  })
})

describe('accountStandsInAllowedDomains', () => {
  test('with the list, only a proved address of a listed domain stands', () => {
    expect(
      accountStandsInAllowedDomains(auth, {
        email: 'elise@atelier-marceau.example',
        emailVerified: true,
      })
    ).toBe(true)
    expect(
      accountStandsInAllowedDomains(auth, {
        email: 'elise@atelier-marceau.example',
        emailVerified: false,
      })
    ).toBe(false)
    expect(
      accountStandsInAllowedDomains(auth, { email: 'yanis@elsewhere.example', emailVerified: true })
    ).toBe(false)
    expect(accountStandsInAllowedDomains(auth, undefined)).toBe(false)
  })

  test('without the list, every account stands', () => {
    expect(accountStandsInAllowedDomains({}, { email: 'x@y.example', emailVerified: false })).toBe(
      true
    )
  })
})
