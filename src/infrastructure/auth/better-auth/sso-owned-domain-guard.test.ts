/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  refuseSocialIdentityOnSsoOwnedDomain,
  refuseSsoOwnedDomainSelfSignUp,
} from './sso-owned-domain-guard'
import type { Auth } from '@/domain/models/app/auth'

const authConfig = { sso: [{ id: 'acme', domains: ['acme.example'] }] } as unknown as Auth
const refuse = (email: string, path: string | undefined) => () =>
  refuseSsoOwnedDomainSelfSignUp(authConfig, { email }, path === undefined ? null : { path })

describe('refuseSsoOwnedDomainSelfSignUp', () => {
  test('refuses an account a sign-in link or code would open on an owned domain', () => {
    expect(refuse('ada@acme.example', '/magic-link/verify')).toThrow(
      'Email and password sign up is not enabled'
    )
    expect(refuse('ada@EU.Acme.example', '/sign-in/email-otp')).toThrow(
      'Email and password sign up is not enabled'
    )
  })

  test('lets other domains, SSO callbacks, administrators and seeds through', () => {
    expect(refuse('ada@other.example', '/magic-link/verify')).not.toThrow()
    expect(refuse('ada@acme.example', '/sso/callback/acme')).not.toThrow()
    expect(refuse('ada@acme.example', '/admin/create-user')).not.toThrow()
    expect(refuse('ada@acme.example', undefined)).not.toThrow()
  })

  test('does nothing on an app that declares no provider', () => {
    expect(() =>
      refuseSsoOwnedDomainSelfSignUp(
        {} as Auth,
        { email: 'ada@acme.example' },
        { path: '/magic-link/verify' }
      )
    ).not.toThrow()
  })
})

describe('refuseSocialIdentityOnSsoOwnedDomain', () => {
  const gate = refuseSocialIdentityOnSsoOwnedDomain(authConfig)
  const adding = (providerId: string, email: string, action = 'link-account') =>
    gate({ user: { email }, source: { action, method: 'oauth', oauth: { providerId } } })

  test('refuses adding a social identity to an account on an owned domain', () => {
    expect(adding('google', 'ada@acme.example')?.error).toBe(
      'EMAIL_DOMAIN_OWNED_BY_IDENTITY_PROVIDER'
    )
    expect(adding('github', 'ada@EU.Acme.example')?.error).toBe(
      'EMAIL_DOMAIN_OWNED_BY_IDENTITY_PROVIDER'
    )
  })

  test('lets other domains, the identity provider, sign-ins and new accounts through', () => {
    expect(adding('google', 'ada@other.example')).toBeUndefined()
    expect(adding('acme', 'ada@acme.example')).toBeUndefined()
    expect(adding('google', 'ada@acme.example', 'sign-in')).toBeUndefined()
    expect(adding('google', 'ada@acme.example', 'create-user')).toBeUndefined()
    expect(
      gate({
        user: { email: 'ada@acme.example' },
        source: { action: 'link-account', method: 'sso-oidc' },
      })
    ).toBeUndefined()
  })

  test('does nothing on an app that declares no provider', () => {
    expect(
      refuseSocialIdentityOnSsoOwnedDomain({} as Auth)({
        user: { email: 'ada@acme.example' },
        source: { action: 'link-account', method: 'oauth', oauth: { providerId: 'google' } },
      })
    ).toBeUndefined()
  })
})
