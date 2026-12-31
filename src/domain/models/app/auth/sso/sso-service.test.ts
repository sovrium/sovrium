/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  claimValues,
  emailDomainOf,
  isSsoProviderOn,
  offSsoProviderWarnings,
  ssoProvidersOn,
  ssoProviderVariables,
  refusesIdentityOnOwnedDomain,
  resolveSsoRole,
  ssoProviderForEmail,
  ssoSignUpAllowed,
} from './sso-service'

const providers: readonly { readonly id: string; readonly domains?: readonly string[] }[] = [
  { id: 'okta', domains: ['acme.example'] },
  { id: 'entra-id', domains: ['globex.example'] },
  { id: 'no-domain' },
]

const ADMIN_TIER = new Set(['admin'])
const isAdmin = (role: string): boolean => ADMIN_TIER.has(role)
const mapping = {
  claim: 'groups',
  map: { 'it-admins': 'admin', staff: 'member' },
  default: 'viewer',
}

describe('emailDomainOf', () => {
  test('reads the lowercase domain and refuses an address without one', () => {
    expect(emailDomainOf('Zoe@ACME.example')).toBe('acme.example')
    expect(emailDomainOf('zoe')).toBeUndefined()
    expect(emailDomainOf('zoe@')).toBeUndefined()
  })
})

describe('ssoProviderForEmail', () => {
  test('routes a domain, and its subdomains, to the provider owning it', () => {
    expect(ssoProviderForEmail(providers, 'zoe@acme.example')?.id).toBe('okta')
    expect(ssoProviderForEmail(providers, 'marc@eu.globex.example')?.id).toBe('entra-id')
  })

  test('routes nothing for a domain no provider owns', () => {
    expect(ssoProviderForEmail(providers, 'paul@initech.test')).toBeUndefined()
    expect(ssoProviderForEmail(providers, 'paul@notacme.example')).toBeUndefined()
  })
})

describe('claimValues', () => {
  test('keeps lists, wraps a string, ignores everything else', () => {
    expect(claimValues(['staff', 3, 'paris'])).toEqual(['staff', 'paris'])
    expect(claimValues('staff')).toEqual(['staff'])
    expect(claimValues('')).toEqual([])
    expect(claimValues(undefined)).toEqual([])
  })
})

describe('resolveSsoRole', () => {
  test('the first entry, in written order, that the user carries decides', () => {
    expect(resolveSsoRole(mapping, ['staff', 'it-admins'], 'member', isAdmin)).toBe('admin')
    expect(resolveSsoRole(mapping, ['staff'], 'member', isAdmin)).toBe('member')
  })

  test('an unlisted value falls back to the default, never upward', () => {
    expect(resolveSsoRole(mapping, ['superusers', 'root'], 'member', isAdmin)).toBe('viewer')
    expect(resolveSsoRole({ ...mapping, default: undefined }, [], 'member', isAdmin)).toBe('member')
  })

  test('an admin-tier default is never granted', () => {
    expect(resolveSsoRole({ ...mapping, default: 'admin' }, [], 'member', isAdmin)).toBe('member')
  })
})

describe('ssoSignUpAllowed', () => {
  test('the provider wins, then the app, then closed', () => {
    expect(ssoSignUpAllowed({ allowSignUp: false }, true)).toBe(false)
    expect(ssoSignUpAllowed({ allowSignUp: true }, undefined)).toBe(true)
    expect(ssoSignUpAllowed({}, true)).toBe(true)
    expect(ssoSignUpAllowed({}, false)).toBe(false)
    expect(ssoSignUpAllowed({}, undefined)).toBe(false)
  })
})

describe('refusesIdentityOnOwnedDomain', () => {
  test('a social identity is refused on an owned domain, subdomains and letter case included', () => {
    expect(
      refusesIdentityOnOwnedDomain(providers, { providerId: 'google', email: 'paul@acme.example' })
    ).toBe(true)
    expect(
      refusesIdentityOnOwnedDomain(providers, {
        providerId: 'github',
        email: 'Paul@EU.Acme.example',
      })
    ).toBe(true)
  })

  test('the password and the identity providers themselves are never refused', () => {
    expect(
      refusesIdentityOnOwnedDomain(providers, {
        providerId: 'credential',
        email: 'paul@acme.example',
      })
    ).toBe(false)
    expect(
      refusesIdentityOnOwnedDomain(providers, { providerId: 'okta', email: 'paul@acme.example' })
    ).toBe(false)
    expect(
      refusesIdentityOnOwnedDomain(providers, {
        providerId: 'entra-id',
        email: 'paul@acme.example',
      })
    ).toBe(false)
  })

  test('a domain no provider owns refuses nothing', () => {
    expect(
      refusesIdentityOnOwnedDomain(providers, {
        providerId: 'google',
        email: 'sam@freelance.example',
      })
    ).toBe(false)
    expect(
      refusesIdentityOnOwnedDomain([], { providerId: 'google', email: 'paul@acme.example' })
    ).toBe(false)
  })
})

describe('a provider is on once its environment is set', () => {
  const entra = {
    id: 'entra-id',
    oidc: { clientId: 'back-office', clientSecret: '$env.ENTRA_CLIENT_SECRET' },
  }
  const saml = {
    id: 'company',
    saml: {
      entityId: 'https://idp.example/$env.IDP_TENANT',
      entryPoint: 'https://idp.example/sso',
      cert: '$env.SSO_SAML_CERT',
    },
  }

  test('names every $env. variable its credentials and addresses read', () => {
    expect(ssoProviderVariables(entra)).toEqual(['ENTRA_CLIENT_SECRET'])
    expect(ssoProviderVariables(saml)).toEqual(['IDP_TENANT', 'SSO_SAML_CERT'])
    expect(
      ssoProviderVariables({ id: 'plain', oidc: { clientId: 'a', clientSecret: 'b' } })
    ).toEqual([])
  })

  test('is on only when each of them resolves to a value', () => {
    expect(isSsoProviderOn(entra, { ENTRA_CLIENT_SECRET: 's3cret' })).toBe(true)
    expect(isSsoProviderOn(entra, { ENTRA_CLIENT_SECRET: '' })).toBe(false)
    expect(isSsoProviderOn(entra, {})).toBe(false)
    // A value of spaces only counts as unset
    expect(isSsoProviderOn(entra, { ENTRA_CLIENT_SECRET: '   ' })).toBe(false)
    expect(isSsoProviderOn(entra, { ENTRA_CLIENT_SECRET: ' \t\n' })).toBe(false)
    expect(isSsoProviderOn(saml, { IDP_TENANT: 'acme', SSO_SAML_CERT: '' })).toBe(false)
    expect(ssoProvidersOn([entra, saml], { ENTRA_CLIENT_SECRET: 'x' })).toEqual([entra])
  })

  test('says once per provider that is off which variables to set, never a value', () => {
    const lines = offSsoProviderWarnings([entra, saml], { IDP_TENANT: 'acme-tenant-secret' })
    expect(lines).toEqual([
      'Single sign-on provider "entra-id" is off: set ENTRA_CLIENT_SECRET to turn it on.',
      'Single sign-on provider "company" is off: set SSO_SAML_CERT to turn it on.',
    ])
    expect(offSsoProviderWarnings([saml], {})).toEqual([
      'Single sign-on provider "company" is off: set IDP_TENANT and SSO_SAML_CERT to turn it on.',
    ])
    expect(lines.join('\n')).not.toContain('acme-tenant-secret')
  })
})
