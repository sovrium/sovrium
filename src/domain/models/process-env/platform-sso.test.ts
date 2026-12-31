/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { RESERVED_PLATFORM_SSO_PROVIDER_ID } from '../app/auth/sso/sso-validation'
import { RESERVED_ENV_KEY_PREFIX } from '../app/env/env'
import {
  PLATFORM_SSO_PROVIDER_ID,
  PLATFORM_SSO_SCOPES,
  SOVRIUM_PLATFORM_SSO_PREFIX,
  isPlatformSsoVariable,
  parsePlatformSso,
  platformSsoEndpoints,
  platformSsoIssuerProblem,
} from './platform-sso'

const COMPLETE = {
  SOVRIUM_PLATFORM_SSO_ISSUER: 'https://cloud.sovrium.com/api/auth',
  SOVRIUM_PLATFORM_SSO_CLIENT_ID: 'app-atelier-crm-3k9q',
  SOVRIUM_PLATFORM_SSO_CLIENT_SECRET: 'cloud-client-secret-9d1f7a2c5e',
} as const

describe('parsePlatformSso', () => {
  test('a self-hosted app sets none of the variables and has no platform sign-in', () => {
    expect(parsePlatformSso({})).toBeUndefined()
    expect(parsePlatformSso({ SOVRIUM_PLATFORM_SSO_ISSUER: '  ' })).toBeUndefined()
  })

  test('the three required variables give the provider, its endpoints and the default name', () => {
    expect(parsePlatformSso(COMPLETE)).toEqual({
      providerId: 'sovrium-cloud',
      issuer: 'https://cloud.sovrium.com/api/auth',
      clientId: 'app-atelier-crm-3k9q',
      clientSecret: 'cloud-client-secret-9d1f7a2c5e',
      adminSubject: undefined,
      name: 'Sovrium Cloud',
      endpoints: {
        authorization: 'https://cloud.sovrium.com/api/auth/oauth2/authorize',
        token: 'https://cloud.sovrium.com/api/auth/oauth2/token',
        userInfo: 'https://cloud.sovrium.com/api/auth/oauth2/userinfo',
        jwks: 'https://cloud.sovrium.com/api/auth/jwks',
      },
    })
  })

  test('the admin subject is read when given; a trailing slash is dropped', () => {
    const config = parsePlatformSso({
      ...COMPLETE,
      SOVRIUM_PLATFORM_SSO_ISSUER: 'https://cloud.sovrium.com/api/auth/',
      SOVRIUM_PLATFORM_SSO_ADMIN_SUBJECT: ' cloud-user-amara-7f3k2 ',
    })
    expect(config?.issuer).toBe('https://cloud.sovrium.com/api/auth')
    expect(config?.adminSubject).toBe('cloud-user-amara-7f3k2')
    expect(config?.name).toBe('Sovrium Cloud')
  })

  test('a partial set is refused, naming what is missing and never a value', () => {
    expect(() =>
      parsePlatformSso({
        SOVRIUM_PLATFORM_SSO_ISSUER: COMPLETE.SOVRIUM_PLATFORM_SSO_ISSUER,
        SOVRIUM_PLATFORM_SSO_CLIENT_ID: COMPLETE.SOVRIUM_PLATFORM_SSO_CLIENT_ID,
      })
    ).toThrow(/SOVRIUM_PLATFORM_SSO_CLIENT_SECRET is not/)
    const refusal = (() => {
      try {
        parsePlatformSso({
          SOVRIUM_PLATFORM_SSO_CLIENT_SECRET: 'cloud-client-secret-never-printed',
          SOVRIUM_PLATFORM_SSO_ADMIN_SUBJECT: 'cloud-user-amara-7f3k2',
        })
        return ''
      } catch (error) {
        return error instanceof Error ? error.message : String(error)
      }
    })()
    expect(refusal).toContain('SOVRIUM_PLATFORM_SSO_ISSUER, SOVRIUM_PLATFORM_SSO_CLIENT_ID are not')
    expect(refusal).not.toContain('cloud-client-secret-never-printed')
    expect(refusal).not.toContain('cloud-user-amara-7f3k2')
  })

  test('the admin subject alone is a partial set', () => {
    expect(() =>
      parsePlatformSso({ SOVRIUM_PLATFORM_SSO_ADMIN_SUBJECT: 'cloud-user-amara-7f3k2' })
    ).toThrow(/SOVRIUM_PLATFORM_SSO_ISSUER/)
  })

  test('an issuer that is not https is refused, naming the variable', () => {
    expect(() =>
      parsePlatformSso({
        ...COMPLETE,
        SOVRIUM_PLATFORM_SSO_ISSUER: 'http://cloud.example.com/api/auth',
      })
    ).toThrow(/SOVRIUM_PLATFORM_SSO_ISSUER must use https/)
    expect(() =>
      parsePlatformSso({ ...COMPLETE, SOVRIUM_PLATFORM_SSO_ISSUER: 'cloud.example.com/api/auth' })
    ).toThrow(/SOVRIUM_PLATFORM_SSO_ISSUER is not an absolute URL/)
  })
})

describe('platformSsoIssuerProblem', () => {
  test('https anywhere and http on a loopback host are accepted', () => {
    expect(platformSsoIssuerProblem('https://cloud.sovrium.com/api/auth')).toBeUndefined()
    expect(platformSsoIssuerProblem('http://127.0.0.1:4810/api/auth')).toBeUndefined()
    expect(platformSsoIssuerProblem('http://localhost:4810/api/auth')).toBeUndefined()
    expect(platformSsoIssuerProblem('http://[::1]:4810/api/auth')).toBeUndefined()
  })

  test('a query, a fragment or credentials are refused', () => {
    expect(platformSsoIssuerProblem('https://cloud.sovrium.com/api/auth?x=1')).toMatch(/query/)
    expect(platformSsoIssuerProblem('https://cloud.sovrium.com/api/auth#x')).toMatch(/fragment/)
    expect(platformSsoIssuerProblem('https://a:b@cloud.sovrium.com/api/auth')).toMatch(
      /credentials/
    )
  })
})

describe('reserved names', () => {
  test('a sign-in asks for openid email profile and nothing more', () => {
    expect(PLATFORM_SSO_SCOPES).toEqual(['openid', 'email', 'profile'])
  })

  test('the endpoints sit below the issuer', () => {
    expect(platformSsoEndpoints('https://c.example/api/auth').jwks).toBe(
      'https://c.example/api/auth/jwks'
    )
  })

  test('the variable prefix and the provider id agree with the config rules that reserve them', () => {
    expect(RESERVED_ENV_KEY_PREFIX).toBe(SOVRIUM_PLATFORM_SSO_PREFIX)
    expect(RESERVED_PLATFORM_SSO_PROVIDER_ID).toBe(PLATFORM_SSO_PROVIDER_ID)
    expect(isPlatformSsoVariable('SOVRIUM_PLATFORM_SSO_CLIENT_SECRET')).toBe(true)
    expect(isPlatformSsoVariable('SOVRIUM_HOST_ACTIONS')).toBe(false)
  })
})
