/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AuthSchema } from '..'
import { AuthSsoConfigSchema, SsoProviderSchema } from './sso'
import { envSecretReference } from './sso-fields'

const OKTA = {
  id: 'okta',
  type: 'oidc',
  label: 'Sign in with Okta',
  domains: ['acme.example'],
  oidc: {
    issuer: 'https://acme.okta.com',
    clientId: '$env.OKTA_CLIENT_ID',
    clientSecret: '$env.OKTA_CLIENT_SECRET',
  },
} as const

const ACME_SAML = {
  id: 'acme-saml',
  type: 'saml',
  label: 'Acme corporate account',
  saml: {
    entityId: 'https://idp.acme.test/metadata',
    entryPoint: 'https://idp.acme.test/sso',
    cert: '$env.ACME_SAML_CERT',
  },
} as const

const decodeProvider = Schema.decodeUnknownSync(SsoProviderSchema)

describe('SsoProviderSchema', () => {
  test('accepts an OIDC provider with an $env client secret', () => {
    expect(decodeProvider(OKTA)).toMatchObject({ id: 'okta', type: 'oidc' })
  })

  test('accepts a SAML provider described by entityId, entryPoint and cert', () => {
    expect(decodeProvider(ACME_SAML)).toMatchObject({ id: 'acme-saml', type: 'saml' })
  })

  test('accepts a SAML provider described by metadata alone', () => {
    const provider = { ...ACME_SAML, saml: { metadata: '$env.ACME_SAML_METADATA' } }
    expect(decodeProvider(provider).saml?.metadata).toBe('$env.ACME_SAML_METADATA')
  })

  test('refuses a literal client secret', () => {
    const provider = { ...OKTA, oidc: { ...OKTA.oidc, clientSecret: 'shhh-literal-secret' } }
    expect(() => decodeProvider(provider)).toThrow(/\$env\. reference/)
  })

  test('refuses an oidc provider without an oidc block', () => {
    const { oidc: _omitted, ...withoutBlock } = OKTA
    expect(() => decodeProvider(withoutBlock)).toThrow(/type oidc but no oidc block/)
  })

  test('refuses a provider carrying the other protocol block', () => {
    expect(() => decodeProvider({ ...OKTA, saml: ACME_SAML.saml })).toThrow(
      /must not carry a saml block/
    )
  })

  test('refuses a SAML provider with neither metadata nor the full triple', () => {
    const provider = { ...ACME_SAML, saml: { entityId: 'https://idp.acme.test/metadata' } }
    expect(() => decodeProvider(provider)).toThrow(/missing: entryPoint, cert/)
  })

  test('refuses an id that cannot sit in a callback URL', () => {
    expect(() => decodeProvider({ ...OKTA, id: 'Okta Prod' })).toThrow()
  })

  test('refuses an uppercase or @-prefixed domain', () => {
    expect(() => decodeProvider({ ...OKTA, domains: ['@acme.example'] })).toThrow()
    expect(() => decodeProvider({ ...OKTA, domains: ['ACME.example'] })).toThrow()
  })

  test('refuses an empty label', () => {
    expect(() => decodeProvider({ ...OKTA, label: '' })).toThrow()
  })
})

describe('SsoProviderSchema sessionLength', () => {
  test('accepts a session length of its own, from 15 minutes', () => {
    expect(decodeProvider({ ...OKTA, sessionLength: '8h' }).sessionLength).toBe('8h')
    expect(decodeProvider({ ...ACME_SAML, sessionLength: '15m' }).sessionLength).toBe('15m')
  })

  test('refuses a session length that is not a duration, naming the key', () => {
    expect(() => decodeProvider({ ...OKTA, sessionLength: '90 minutes' })).toThrow(
      /auth\.sso\[\]\.sessionLength: "90 minutes" is not a duration/
    )
  })

  test('refuses a session length under 15 minutes', () => {
    expect(() => decodeProvider({ ...OKTA, sessionLength: '10m' })).toThrow(
      /shorter than 15m, the shortest sessionLength allowed/
    )
  })
})

describe('envSecretReference', () => {
  const decode = Schema.decodeUnknownSync(envSecretReference('A secret.'))

  test('accepts $env.NAME', () => {
    expect(decode('$env.SCIM_TOKEN')).toBe('$env.SCIM_TOKEN')
  })

  test('refuses a literal, a lowercase name and an embedded reference', () => {
    expect(() => decode('plain-token')).toThrow()
    expect(() => decode('$env.scim_token')).toThrow()
    expect(() => decode('Bearer $env.SCIM_TOKEN')).toThrow()
  })
})

describe('AuthSchema.sso', () => {
  const decodeAuth = Schema.decodeUnknownSync(AuthSchema)
  const base = { strategies: [{ type: 'emailAndPassword' }] }

  test('accepts several providers', () => {
    expect(decodeAuth({ ...base, sso: [OKTA, ACME_SAML] }).sso).toHaveLength(2)
  })

  test('refuses two providers with the same id', () => {
    expect(() => decodeAuth({ ...base, sso: [OKTA, { ...ACME_SAML, id: 'okta' }] })).toThrow(
      /Duplicate SSO provider id 'okta'/
    )
  })

  test('refuses a domain claimed by two providers', () => {
    expect(() =>
      decodeAuth({ ...base, sso: [OKTA, { ...ACME_SAML, domains: ['acme.example'] }] })
    ).toThrow(/claimed by SSO providers 'okta' and 'acme-saml'/)
  })

  test('accepts a role mapping that grants admin through an explicit entry', () => {
    const provider = {
      ...OKTA,
      roleMapping: { claim: 'groups', map: { 'it-admins': 'admin', staff: 'member' } },
    }
    expect(decodeAuth({ ...base, sso: [provider] }).sso?.[0]?.roleMapping?.map).toEqual({
      'it-admins': 'admin',
      staff: 'member',
    })
  })

  test('refuses an admin role as the role-mapping fallback', () => {
    const provider = { ...OKTA, roleMapping: { claim: 'groups', map: {}, default: 'admin' } }
    expect(() => decodeAuth({ ...base, sso: [provider] })).toThrow(/an admin role/)
  })

  test('refuses an admin-tier role as the role-mapping fallback', () => {
    const provider = { ...OKTA, roleMapping: { claim: 'groups', map: {}, default: 'operator' } }
    expect(() => decodeAuth({ ...base, sso: [provider] })).toThrow(/an admin role/)
  })

  test('refuses a mapping to an undeclared role', () => {
    const provider = { ...OKTA, roleMapping: { claim: 'groups', map: { staff: 'editor' } } }
    expect(() => decodeAuth({ ...base, sso: [provider] })).toThrow(/role 'editor'/)
  })

  test('accepts a mapping to a declared custom role', () => {
    const provider = { ...OKTA, roleMapping: { claim: 'groups', map: { staff: 'editor' } } }
    const roles = [{ name: 'editor', level: 30 }]
    expect(decodeAuth({ ...base, roles, sso: [provider] }).sso).toHaveLength(1)
  })
})

describe('AuthSsoConfigSchema', () => {
  test('accepts an empty list', () => {
    expect(Schema.decodeSync(AuthSsoConfigSchema)([])).toEqual([])
  })
})
