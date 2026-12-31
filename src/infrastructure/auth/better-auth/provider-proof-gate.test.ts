/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { PROVIDER_ADDRESS_RULES } from '@/domain/models/app/auth/strategies/oauth/provider-address-service'
import { OAuthProviderSchema } from '@/domain/models/app/auth/strategies/oauth/providers'
import { buildSsoPlugin } from './plugins/sso'
import {
  ADDRESS_ROADS,
  judgeProviderIdentity,
  markedProvedBySso,
  PROVIDER_METHODS,
  providerProofGate,
  validateProviderIdentity,
  type ProviderIdentity,
} from './provider-proof-gate'
import type { Auth } from '@/domain/models/app/auth'

const oidc = {
  id: 'okta',
  type: 'oidc',
  label: 'Okta',
  domains: ['atelier.example'],
  oidc: { issuer: 'https://idp.example', clientId: 'id', clientSecret: 'secret' },
} as const

const saml = {
  id: 'studio-saml',
  type: 'saml',
  label: 'Studio',
  domains: ['atelier.example'],
  saml: { entityId: 'urn:idp', entryPoint: 'https://idp.example/sso', cert: 'CERT' },
} as const

const listed = {
  strategies: [{ type: 'emailAndPassword' }],
  allowedEmailDomains: ['atelier.example', 'reliure.example'],
  sso: [oidc, saml],
} as unknown as Auth

const unlisted = {
  strategies: [{ type: 'emailAndPassword' }],
  sso: [oidc, saml],
} as unknown as Auth

const identity = (
  method: string,
  action: string,
  user: ProviderIdentity['user'],
  sso?: ProviderIdentity['source']['sso']
): ProviderIdentity => ({ user, source: { action, method, ...(sso ? { sso } : {}) } })

/** A SAML assertion for `email`, as the gate judges it under the list. */
const samlAt = (email: string) =>
  judgeProviderIdentity(
    listed,
    identity('sso-saml', 'create-user', { email }, { providerId: 'studio-saml' })
  )

/** A social sign-up asserting `emailVerified`, as the gate judges it under the list. */
const socialAsserting = (emailVerified: unknown) =>
  judgeProviderIdentity(
    listed,
    identity('oauth', 'create-user', { email: 'lea@atelier.example', emailVerified })
  )

describe('a single sign-on provider attaches only to accounts on its own domains', () => {
  test.each([unlisted, listed])('an address outside them is never linked', (auth) => {
    const refused = judgeProviderIdentity(
      auth,
      identity(
        'sso-oidc',
        'link-account',
        { email: 'elise@reliure.example' },
        {
          providerId: 'okta',
          profile: { email_verified: true },
        }
      )
    )
    expect(refused?.error).toBe('account not linked')
  })

  test('a subdomain of its domain is on it', () => {
    expect(
      judgeProviderIdentity(
        listed,
        identity(
          'sso-oidc',
          'link-account',
          { email: 'lea@studio.atelier.example' },
          {
            providerId: 'okta',
            profile: { email_verified: true },
          }
        )
      )
    ).toBeUndefined()
  })
})

describe('under the list a provider proves only its own domains', () => {
  test.each(['create-user', 'link-account', 'sign-in'])(
    'OIDC needs its verified claim, on its domains (%s)',
    (action) => {
      const on = (claim: unknown) =>
        judgeProviderIdentity(
          listed,
          identity(
            'sso-oidc',
            action,
            { email: 'lea@atelier.example' },
            {
              providerId: 'okta',
              profile: { email_verified: claim },
            }
          )
        )
      expect(on(true)).toBeUndefined()
      expect(on('true')).toBeUndefined()
      expect(on(false)).toBeDefined()
      expect(on(undefined)).toBeDefined()
      expect(
        judgeProviderIdentity(
          listed,
          identity(
            'sso-oidc',
            action,
            { email: 'noe@reliure.example' },
            {
              providerId: 'okta',
              profile: { email_verified: true },
            }
          )
        )
      ).toBeDefined()
    }
  )

  test('a SAML signed assertion proves its domains and no others', () => {
    expect(samlAt('lea@atelier.example')).toBeUndefined()
    expect(samlAt('noe@reliure.example')).toBeDefined()
  })

  test('a social provider proves by asserting the address verified', () => {
    expect(socialAsserting(true)).toBeUndefined()
    expect(socialAsserting(false)).toBeDefined()
    expect(socialAsserting(undefined)).toBeDefined()
  })

  test("the engine's own roads pass, and any other road may make only an unproved account", () => {
    for (const method of ADDRESS_ROADS) {
      expect(
        judgeProviderIdentity(
          listed,
          identity(method, 'create-user', { email: 'lea@atelier.example', emailVerified: true })
        )
      ).toBeUndefined()
    }
    expect(
      judgeProviderIdentity(
        listed,
        identity('siwe', 'create-user', { email: 'lea@atelier.example', emailVerified: true })
      )
    ).toBeDefined()
    expect(
      judgeProviderIdentity(
        listed,
        identity('siwe', 'create-user', { email: 'lea@atelier.example', emailVerified: false })
      )
    ).toBeUndefined()
  })

  test('without the list a social provider and a new single sign-on account are not judged', () => {
    expect(
      judgeProviderIdentity(
        unlisted,
        identity('oauth', 'create-user', { email: 'x@elsewhere.example', emailVerified: false })
      )
    ).toBeUndefined()
    expect(
      judgeProviderIdentity(
        unlisted,
        identity(
          'sso-oidc',
          'create-user',
          { email: 'x@elsewhere.example' },
          {
            providerId: 'okta',
          }
        )
      )
    ).toBeUndefined()
  })
})

describe('an address a single sign-on provider proved is stored proved', () => {
  test('in the same request only, and only for that address', () => {
    const gate = providerProofGate(listed)
    const context = {}
    const proved = identity(
      'sso-saml',
      'create-user',
      { email: 'Lea@Atelier.example' },
      {
        providerId: 'studio-saml',
      }
    )
    expect(gate(proved, context)).toBeUndefined()
    expect(markedProvedBySso({ email: 'lea@atelier.example' }, context)['emailVerified']).toBe(true)
    expect(markedProvedBySso({ email: 'lea@atelier.example' }, {})['emailVerified']).toBeUndefined()
    expect(markedProvedBySso({ email: 'noe@atelier.example' }, context)['emailVerified']).toBe(
      undefined
    )
  })

  test('a refused identity is never remembered', () => {
    const gate = providerProofGate(listed)
    const context = {}
    gate(
      identity(
        'sso-oidc',
        'create-user',
        { email: 'lea@atelier.example' },
        {
          providerId: 'okta',
          profile: { email_verified: false },
        }
      ),
      context
    )
    expect(markedProvedBySso({ email: 'lea@atelier.example' }, context)['emailVerified']).toBe(
      undefined
    )
  })
})

/** An endpoint context whose account `lea-1` is stored with `verified` and `email`, recording each update. */
const accountStore = (verified: boolean, email = 'lea@atelier.example') => {
  const updates: Array<{ readonly id: string; readonly data: unknown }> = []
  const context = {
    context: {
      internalAdapter: {
        findUserById: async () => ({ email, emailVerified: verified }),
        updateUser: async (id: string, data: unknown) => {
          updates.push({ id, data })
          return {}
        },
      },
    },
  }
  return { context, updates }
}

const returning = (
  method: 'sso-oidc' | 'sso-saml',
  profile: Record<string, unknown> | undefined,
  email = 'lea@atelier.example'
) =>
  identity(
    method,
    'sign-in',
    { id: 'lea-1', email },
    { providerId: method === 'sso-oidc' ? 'okta' : 'studio-saml', profile }
  ) as Parameters<ReturnType<typeof validateProviderIdentity>>[0]

describe('a returning sign-on that proves the address marks it proved', () => {
  test('an OIDC provider asserting it verified, for an address on its domains', async () => {
    const { context, updates } = accountStore(false)
    const answer = await validateProviderIdentity(listed)(
      returning('sso-oidc', { email_verified: true }),
      context
    )
    expect(answer).toBeUndefined()
    expect(updates).toEqual([{ id: 'lea-1', data: { emailVerified: true } }])
  })

  test('a SAML provider by its signed assertion, for an address on its domains', async () => {
    const { context, updates } = accountStore(false)
    expect(
      await validateProviderIdentity(listed)(returning('sso-saml', undefined), context)
    ).toBeUndefined()
    expect(updates).toEqual([{ id: 'lea-1', data: { emailVerified: true } }])
  })

  test('a sign-on that does not prove it is refused and changes nothing', async () => {
    const { context, updates } = accountStore(false)
    const unverified = await validateProviderIdentity(listed)(
      returning('sso-oidc', { email_verified: false }),
      context
    )
    const outside = await validateProviderIdentity(listed)(
      returning('sso-saml', undefined, 'lea@reliure.example'),
      context
    )
    expect(unverified).toBeDefined()
    expect(outside).toBeDefined()
    expect(updates).toEqual([])
  })

  test('an account already proved, or a sign-on without the list, writes nothing', async () => {
    const proved = accountStore(true)
    await validateProviderIdentity(listed)(
      returning('sso-oidc', { email_verified: true }),
      proved.context
    )
    expect(proved.updates).toEqual([])
    const open = accountStore(false)
    await validateProviderIdentity(unlisted)(
      returning('sso-oidc', { email_verified: true }),
      open.context
    )
    expect(open.updates).toEqual([])
  })

  test('the stored address in another letter case is the same address', async () => {
    const { context, updates } = accountStore(false, 'Lea@Atelier.Example')
    await validateProviderIdentity(listed)(returning('sso-oidc', { email_verified: true }), context)
    expect(updates).toEqual([{ id: 'lea-1', data: { emailVerified: true } }])
  })

  test('a sign-on asserting another address than the stored one proves nothing', async () => {
    const renamed = accountStore(false, 'lea.martin@atelier.example')
    const answer = await validateProviderIdentity(listed)(
      returning('sso-oidc', { email_verified: true }),
      renamed.context
    )
    expect(answer).toBeUndefined()
    expect(renamed.updates).toEqual([])
    const elsewhere = accountStore(false, 'lea@reliure.example')
    await validateProviderIdentity(listed)(returning('sso-saml', undefined), elsewhere.context)
    expect(elsewhere.updates).toEqual([])
  })

  test('an OIDC provider reading the address from another claim proves nothing', () => {
    const remapped = {
      ...listed,
      sso: [{ ...oidc, oidc: { ...oidc.oidc, claimMapping: { email: 'preferred_username' } } }],
    } as unknown as Auth
    expect(
      judgeProviderIdentity(
        remapped,
        identity(
          'sso-oidc',
          'create-user',
          { email: 'lea@atelier.example' },
          { providerId: 'okta', profile: { email_verified: true } }
        )
      )
    ).toBeDefined()
  })
})

/** Every `.js`/`.mjs` file under `dir`, recursively. */
const scriptsUnder = (dir: string): readonly string[] =>
  readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) return scriptsUnder(path)
    return /\.m?js$/.test(entry) ? [path] : []
  })

/**
 * The provisioning methods Better Auth names that this app never enables, or
 * that are no provisioning at all (a second factor's `otp`/`totp` answers).
 * They meet the "any other road" rule: an unproved account at most.
 */
const NOT_ENABLED = new Set(['anonymous', 'phone-number', 'siwe', 'test', 'otp', 'totp'])

describe('every road Better Auth provisions an account by is classified', () => {
  test('a method Better Auth gains fails here until it is classified', () => {
    const roots = ['better-auth', '@better-auth/sso', '@better-auth/scim', '@better-auth/passkey']
      .map((name) => join(process.cwd(), 'node_modules', name, 'dist'))
      .filter((root) => {
        try {
          return statSync(root).isDirectory()
        } catch {
          return false
        }
      })
    const methods = new Set(
      roots
        .flatMap(scriptsUnder)
        .flatMap((file) => [...readFileSync(file, 'utf8').matchAll(/method: "([a-z-]+)"/g)])
        .map((match) => match[1]!)
    )
    expect(methods.size).toBeGreaterThan(5)
    const unclassified = [...methods].filter(
      (method) =>
        !PROVIDER_METHODS.has(method) && !ADDRESS_ROADS.has(method) && !NOT_ENABLED.has(method)
    )
    expect(unclassified).toEqual([])
    // The provider roads: a social callback, an ID token handed to
    // `/sign-in/social` and the one-tap callback all name `oauth`.
    expect([...PROVIDER_METHODS].every((method) => methods.has(method))).toBe(true)
  })
})

describe('the single sign-on plugin', () => {
  test.each([listed, unlisted])('is built with trustEmailVerified off', (auth) => {
    const [plugin] = buildSsoPlugin(auth, {
      baseURL: 'http://localhost:3000',
      envLookup: () => 'secret',
    } as never) as unknown as readonly [
      { readonly options?: { readonly trustEmailVerified?: unknown } },
    ]
    expect(plugin?.options?.trustEmailVerified).toBe(false)
  })
})

/** A social identity from `providerId`, as Better Auth hands it to the gate. */
const social = (
  providerId: string,
  action: string,
  user: ProviderIdentity['user']
): ProviderIdentity => ({ user, source: { action, method: 'oauth', oauth: { providerId } } })

describe('the social providers, each judged by where its address came from', () => {
  const actions = ['create-user', 'sign-in', 'link-account'] as const

  test.each([listed, unlisted])(
    'a provider that gave no address makes, joins and signs in nothing, on every action',
    (auth) => {
      for (const provider of OAuthProviderSchema.literals) {
        for (const action of actions) {
          for (const email of [undefined, '', '1234567890@twitter.placeholder.invalid']) {
            const judged = judgeProviderIdentity(
              auth,
              social(provider, action, { email, emailVerified: true })
            )
            expect(judged, `${provider} ${action} ${String(email)}`).toBeDefined()
          }
        }
      }
    }
  )

  test('under the list, every provider is judged by its classification', () => {
    for (const provider of OAuthProviderSchema.literals) {
      for (const action of actions) {
        const asserted = judgeProviderIdentity(
          listed,
          social(provider, action, { email: 'lea@atelier.example', emailVerified: true })
        )
        const unasserted = judgeProviderIdentity(
          listed,
          social(provider, action, { email: 'lea@atelier.example', emailVerified: false })
        )
        // A provider that never proves stays unproved even if its identity says otherwise.
        expect(asserted === undefined, `${provider} ${action}`).toBe(
          PROVIDER_ADDRESS_RULES[provider].proof === 'verified-claim'
        )
        expect(unasserted, `${provider} ${action}`).toBeDefined()
      }
    }
  })

  test('without the list, a reachable address from any provider passes', () => {
    for (const provider of OAuthProviderSchema.literals) {
      const judged = judgeProviderIdentity(
        unlisted,
        social(provider, 'create-user', { email: 'lea@atelier.example', emailVerified: false })
      )
      expect(judged, provider).toBeUndefined()
    }
  })

  test("an engine road's unreachable address is refused too", () => {
    for (const method of ADDRESS_ROADS) {
      expect(
        judgeProviderIdentity(unlisted, identity(method, 'create-user', { email: '' }))
      ).toBeDefined()
    }
  })
})
